import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import http from 'node:http'
import { createInterface } from 'node:readline'

const ANSI_ESCAPE = /\x1B\[[0-?]*[ -/]*[@-~]/g
const ENTRY_LINE_TOKEN_REGEX = /^\s*dsh web:\s*https?:\/\/\S+[?&]token=([A-Za-z0-9_-]{16,})/
const FALLBACK_TOKEN_REGEX = /https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]|[^/\s]+)(?::\d+)?\/\?token=([A-Za-z0-9_-]{16,})/
const REDACT_TOKEN_REGEX = /([?&]token=)([A-Za-z0-9_-]{16,})/g

function splitArgs(raw) {
  if (!raw) return []
  const out = []
  let current = ''
  let quote = null
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (current) {
        out.push(current)
        current = ''
      }
    } else {
      current += ch
    }
  }
  if (current) out.push(current)
  return out
}

export class DshRunner {
  constructor(config, { logger = console, externalUpstream = null } = {}) {
    this.config = config
    this.logger = logger
    this.externalUpstream = externalUpstream
    this.host = externalUpstream?.host ?? '127.0.0.1'
    this.port = externalUpstream?.port ?? config.dshInternalPort
    this.launchToken = externalUpstream?.launchToken ?? null
    this.ready = Boolean(externalUpstream?.launchToken)
    this.stopping = false
    this.child = null
    this.restartCount = 0
    this.restartTimer = null
    this.lastError = null
    this.readyWaiters = []
    this.cookieCache = new Map() // tokenHash -> dsh-auth-...=...
    this.inflightExchanges = new Map() // tokenHash -> Promise<string>
  }

  getStatus() {
    return {
      ready: this.ready && Boolean(this.launchToken),
      pid: this.child?.pid ?? null,
      restartCount: this.restartCount,
      lastError: this.lastError,
      host: this.host,
      port: this.port,
    }
  }

  async start() {
    if (this.externalUpstream) {
      this.ready = Boolean(this.launchToken)
      return
    }
    this.stopping = false
    mkdirSync(this.config.dshWorkspace, { recursive: true })
    mkdirSync(this.config.dshHome, { recursive: true })
    this._spawnChild()
  }

  _spawnChild() {
    if (this.stopping) return
    this.ready = false
    this.launchToken = null
    this.clearAllCookies()

    const args = [
      'web',
      '--host',
      '127.0.0.1',
      '--port',
      String(this.port),
      '--no-open',
    ]
    if (this.config.publicUrl) {
      args.push('--public-url', this.config.publicUrl)
    }
    const extra = splitArgs(this.config.dshExtraArgs)
    if (extra.length > 0) {
      args.push(...extra)
    }

    const env = {
      ...process.env,
      DSH_HOME: this.config.dshHome,
    }

    this.logger.log(`[dsh-runner] Starting DeepSeek Harness: ${this.config.dshBin} ${args.join(' ')}`)
    const child = spawn(this.config.dshBin, args, {
      cwd: this.config.dshWorkspace,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.child = child

    const handleLine = (stream, rawLine) => {
      const clean = rawLine.replace(ANSI_ESCAPE, '')
      const match = ENTRY_LINE_TOKEN_REGEX.exec(clean) || (!this.launchToken ? FALLBACK_TOKEN_REGEX.exec(clean) : null)
      if (match) {
        this.launchToken = match[1]
        this.ready = true
        this.restartCount = 0
        this.lastError = null
        this._flushReadyWaiters(true)
      }
      const safeLine = rawLine.replace(REDACT_TOKEN_REGEX, '$1[REDACTED]')
      if (stream === 'stderr') {
        this.logger.error(`[dsh] ${safeLine}`)
      } else {
        this.logger.log(`[dsh] ${safeLine}`)
      }
    }

    const rlOut = createInterface({ input: child.stdout })
    rlOut.on('line', (line) => handleLine('stdout', line))

    const rlErr = createInterface({ input: child.stderr })
    rlErr.on('line', (line) => handleLine('stderr', line))

    child.on('error', (err) => {
      this.lastError = err.message
      this.logger.error(`[dsh-runner] Failed to spawn dsh: ${err.message}`)
    })

    child.on('exit', (code, signal) => {
      rlOut.close()
      rlErr.close()
      if (this.child === child) {
        this.child = null
      }
      this.ready = false
      this.launchToken = null
      this.clearAllCookies()

      if (this.stopping) {
        this.logger.log(`[dsh-runner] dsh exited cleanly (code=${code}, signal=${signal})`)
        return
      }

      this.restartCount++
      this.lastError = `dsh exited unexpectedly (code=${code}, signal=${signal})`
      const delayMs = Math.min(30_000, 1000 * Math.pow(2, Math.min(this.restartCount - 1, 5)))
      this.logger.error(`[dsh-runner] ${this.lastError}; restarting in ${delayMs}ms (attempt #${this.restartCount})`)
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null
        this._spawnChild()
      }, delayMs)
      this.restartTimer.unref()
    })
  }

  _flushReadyWaiters(ok) {
    const waiters = this.readyWaiters.splice(0)
    for (const waiter of waiters) {
      clearTimeout(waiter.timer)
      waiter.resolve(ok)
    }
  }

  waitForReady(timeoutMs = 30_000) {
    if (this.ready && this.launchToken) return Promise.resolve(true)
    return new Promise((resolve) => {
      const waiter = {
        resolve,
        timer: setTimeout(() => {
          const idx = this.readyWaiters.indexOf(waiter)
          if (idx !== -1) this.readyWaiters.splice(idx, 1)
          resolve(false)
        }, timeoutMs),
      }
      waiter.timer.unref()
      this.readyWaiters.push(waiter)
    })
  }

  clearSessionCookie(sessionKey) {
    this.cookieCache.delete(sessionKey)
  }

  clearAllCookies() {
    this.cookieCache.clear()
    this.inflightExchanges.clear()
  }

  async getOrMintDshCookie(sessionKey, clientHeaders = {}) {
    const cached = this.cookieCache.get(sessionKey)
    if (cached) return cached

    if (!this.ready || !this.launchToken) {
      throw new Error('DeepSeek Harness is not ready yet')
    }

    const existing = this.inflightExchanges.get(sessionKey)
    if (existing) return existing

    const promise = this._exchangeToken(clientHeaders)
      .then((cookiePair) => {
        this.cookieCache.set(sessionKey, cookiePair)
        return cookiePair
      })
      .finally(() => {
        this.inflightExchanges.delete(sessionKey)
      })

    this.inflightExchanges.set(sessionKey, promise)
    return promise
  }

  _exchangeToken(clientHeaders) {
    const token = this.launchToken
    if (!token) return Promise.reject(new Error('No dsh launch token available'))

    const headers = {
      host: `${this.host}:${this.port}`,
    }
    const forwardKeys = [
      'user-agent',
      'sec-ch-ua',
      'sec-ch-ua-mobile',
      'sec-ch-ua-platform',
      'sec-ch-ua-platform-version',
      'sec-ch-ua-model',
    ]
    for (const key of forwardKeys) {
      const val = clientHeaders[key]
      if (typeof val === 'string' && val.length > 0) {
        headers[key] = val
      }
    }

    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: this.host,
          port: this.port,
          path: `/?token=${encodeURIComponent(token)}`,
          method: 'GET',
          headers,
          timeout: 10_000,
        },
        (res) => {
          res.resume()
          const setCookies = res.headers['set-cookie']
          const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : []
          const minted = list
            .map((entry) => entry.split(';')[0].trim())
            .find((pair) => {
              if (!pair.startsWith('dsh-auth-')) return false
              const eq = pair.indexOf('=')
              return eq !== -1 && pair.slice(eq + 1).length > 0
            })
          if (minted) {
            resolve(minted)
          } else {
            reject(new Error(`Token exchange failed (status=${res.statusCode}); no dsh-auth cookie returned`))
          }
        },
      )
      req.on('timeout', () => {
        req.destroy(new Error('Token exchange timed out'))
      })
      req.on('error', reject)
      req.end()
    })
  }

  async stop() {
    this.stopping = true
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    this._flushReadyWaiters(false)
    this.clearAllCookies()

    if (!this.child) return
    const child = this.child
    await new Promise((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(killTimer)
        resolve()
      }
      child.once('exit', done)
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
        done()
      }, 5000)
      killTimer.unref()
      try {
        child.kill('SIGTERM')
      } catch {
        done()
      }
    })
  }
}
