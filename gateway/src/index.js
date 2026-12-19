import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './config.js'
import { AuthDatabase } from './db.js'
import { LoginRateLimiter } from './rate-limit.js'
import { DshRunner } from './dsh-runner.js'
import { DshProxy } from './proxy.js'
import { createAuthRouter } from './auth-routes.js'

export async function createGatewayServer(config, { logger = console, externalUpstream = null } = {}) {
  const db = new AuthDatabase(config.authDbPath)
  const adminResult = db.ensureBuiltinAdmin({
    username: config.adminUsername,
    displayName: config.adminDisplayName,
    password: config.adminPassword,
    passwordHash: config.adminPasswordHash,
    syncOnStart: config.adminSyncOnStart,
  })

  if (adminResult.created) {
    if (adminResult.generatedPassword) {
      logger.log('========================================================================')
      logger.log('[auth-gateway] Initial built-in admin account created (auto-generated):')
      logger.log(`[auth-gateway]   Username: ${adminResult.username}`)
      logger.log(`[auth-gateway]   Password: ${adminResult.generatedPassword}`)
      logger.log('[auth-gateway] Please log in and change this password immediately,')
      logger.log('[auth-gateway] or set ADMIN_PASSWORD / AUTH_CONFIG_FILE.')
      logger.log('========================================================================')
    } else {
      logger.log(`[auth-gateway] Seeded built-in admin account "${adminResult.username}" from configuration.`)
    }
  } else if (adminResult.synced) {
    logger.log(`[auth-gateway] Synced built-in admin account "${adminResult.username}" from configuration.`)
  } else {
    logger.log(`[auth-gateway] Using existing SQLite user store at ${config.authDbPath} (admin: "${adminResult.username}").`)
  }

  const rateLimiter = new LoginRateLimiter({
    maxAttempts: config.maxLoginAttempts,
    windowMs: config.loginWindowMinutes * 60 * 1000,
  })

  const dshRunner = new DshRunner(config, { logger, externalUpstream })
  const proxy = new DshProxy(config, dshRunner, { logger })
  const authRouter = createAuthRouter({ config, db, rateLimiter, dshRunner, proxy })

  const pruneTimer = setInterval(() => {
    try {
      db.pruneExpiredSessions()
    } catch (err) {
      logger.error(`[auth-gateway] Failed to prune expired sessions: ${err.message}`)
    }
  }, 15 * 60 * 1000)
  pruneTimer.unref()

  const server = http.createServer((req, res) => {
    let urlObj
    try {
      urlObj = new URL(req.url || '/', 'http://gateway.invalid')
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('Bad Request')
      return
    }
    void authRouter.handle(req, res, urlObj).catch((err) => {
      logger.error(`[auth-gateway] Unhandled request error: ${err.stack || err.message}`)
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'Internal server error' }))
      } else if (!res.writableEnded) {
        res.destroy()
      }
    })
  })

  // Never cut off long-lived SSE or streaming LLM responses.
  server.requestTimeout = 0
  server.keepAliveTimeout = 65_000
  server.headersTimeout = 66_000

  server.on('upgrade', (req, socket, head) => {
    const { session } = authRouter.getRequestSession(req)
    if (!session) {
      socket.end(
        'HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 12\r\n\r\nunauthorized',
      )
      return
    }
    void proxy.proxyUpgrade(req, socket, head, session).catch((err) => {
      logger.error(`[auth-gateway] Upgrade error: ${err.message}`)
      if (!socket.destroyed) socket.destroy()
    })
  })

  await dshRunner.start()

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(config.port, config.host, () => {
      server.off('error', reject)
      resolve()
    })
  })

  const address = server.address()
  const actualPort = typeof address === 'object' && address ? address.port : config.port
  logger.log(`[auth-gateway] Listening on http://${config.host}:${actualPort} (login: /login, admin: /_auth/admin)`)

  let closed = false
  async function close() {
    if (closed) return
    closed = true
    clearInterval(pruneTimer)
    rateLimiter.close()
    proxy.closeAllSockets()
    await new Promise((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections?.()
    })
    await dshRunner.stop()
    db.close()
  }

  return {
    server,
    port: actualPort,
    db,
    dshRunner,
    proxy,
    adminResult,
    close,
  }
}

async function main() {
  const config = loadConfig(process.env)
  const gateway = await createGatewayServer(config)

  let shuttingDown = false
  const shutdown = (signal) => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`[auth-gateway] Received ${signal}, shutting down gracefully...`)
    void gateway
      .close()
      .then(() => {
        process.exit(0)
      })
      .catch((err) => {
        console.error(`[auth-gateway] Error during shutdown: ${err.stack || err.message}`)
        process.exit(1)
      })
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(`[auth-gateway] Fatal startup error: ${err.stack || err.message}`)
    process.exit(1)
  })
}
