import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadConfig } from '../src/config.js'
import { hashPassword } from '../src/crypto.js'
import { createGatewayServer } from '../src/index.js'

const silentLogger = { log() {}, error() {}, warn() {} }

/**
 * Simulates DeepSeek Harness's strict Host/Origin fence, launch-token exchange,
 * signed dsh-auth-* cookie verification, HTTP RPC, and WebSocket upgrade.
 */
async function startMockDshServer() {
  const launchToken = 'mock_launch_token_1234567890abcdef'
  let cookieCounter = 0
  let validCookies = new Set()

  const server = http.createServer((req, res) => {
    const addr = server.address()
    const expectedHost = `127.0.0.1:${addr.port}`

    if (req.headers.host !== expectedHost) {
      res.writeHead(403)
      res.end('host fence rejected')
      return
    }
    if (req.headers.origin && req.headers.origin !== `http://${expectedHost}`) {
      res.writeHead(403)
      res.end('origin fence rejected')
      return
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') {
      res.writeHead(403)
      res.end('cross-site fence rejected')
      return
    }

    const url = new URL(req.url || '/', `http://${expectedHost}`)

    // Token exchange: GET /?token=...
    if (url.pathname === '/' && url.searchParams.has('token')) {
      if (url.searchParams.get('token') !== launchToken) {
        res.writeHead(401)
        res.end('bad token')
        return
      }
      const val = `v1.mockcookie.${++cookieCounter}`
      const name = `dsh-auth-${createHash('sha256').update(expectedHost).digest('base64url')}`
      validCookies.add(`${name}=${val}`)
      res.writeHead(303, {
        location: './',
        'set-cookie': `${name}=${val}; Path=/; HttpOnly; SameSite=Strict`,
      })
      res.end()
      return
    }

    const cookieHeader = String(req.headers.cookie || '')
    // Ensure gateway session cookie is NEVER leaked upstream
    if (cookieHeader.includes('dsh_gw_session=')) {
      res.writeHead(500)
      res.end('gateway cookie leaked to upstream!')
      return
    }

    const hasValidCookie = [...validCookies].some((pair) => cookieHeader.includes(pair))
    if (!hasValidCookie) {
      res.writeHead(401)
      res.end('dsh web authentication required')
      return
    }

    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><html><head><title>DSH</title></head><body><div id="root">DSH_APP_OK</div></body></html>')
      return
    }

    if (url.pathname === '/api/echo' && req.method === 'POST') {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, echo: Buffer.concat(chunks).toString('utf8') }))
      })
      return
    }

    res.writeHead(404)
    res.end('not found')
  })

  const upgradedSockets = new Set()
  server.on('upgrade', (req, socket) => {
    const addr = server.address()
    const expectedHost = `127.0.0.1:${addr.port}`
    const cookieHeader = String(req.headers.cookie || '')
    const hasValidCookie = [...validCookies].some((pair) => cookieHeader.includes(pair))

    if (req.headers.host !== expectedHost || !hasValidCookie) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      return
    }
    if (req.headers.origin && req.headers.origin !== `http://${expectedHost}`) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }

    upgradedSockets.add(socket)
    socket.once('close', () => upgradedSockets.delete(socket))
    socket.on('error', () => socket.destroy())
    socket.once('end', () => socket.end())

    const key = req.headers['sec-websocket-key'] || 'dGhlIHNhbXBsZSBub25jZQ=='
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    socket.on('data', (chunk) => {
      socket.write(chunk) // Echo raw bytes back over upgraded tunnel
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return {
    port,
    launchToken,
    invalidateAllCookies() {
      validCookies = new Set()
    },
    close() {
      return new Promise((resolve) => {
        for (const s of upgradedSockets) s.destroy()
        server.close(() => resolve())
        server.closeAllConnections?.()
      })
    },
  }
}

function httpRequest({ port, method = 'GET', path = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      })
    })
    req.on('error', reject)
    if (body !== null) req.write(body)
    req.end()
  })
}

function extractCookie(setCookieHeader, name) {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : []
  for (const item of list) {
    const pair = item.split(';')[0].trim()
    if (pair.startsWith(`${name}=`)) return pair
  }
  return null
}

function openRawUpgrade({ port, path = '/api/remote.mux', cookie = '', host = null, origin = null }) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1')
    const h = host || `127.0.0.1:${port}`
    const lines = [
      `GET ${path} HTTP/1.1`,
      `Host: ${h}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
      'Sec-WebSocket-Version: 13',
    ]
    if (origin) lines.push(`Origin: ${origin}`)
    if (cookie) lines.push(`Cookie: ${cookie}`)

    let buf = ''
    const onData = (chunk) => {
      buf += chunk.toString('utf8')
      const idx = buf.indexOf('\r\n\r\n')
      if (idx !== -1) {
        sock.off('data', onData)
        const headerPart = buf.slice(0, idx)
        const statusLine = headerPart.split('\r\n')[0]
        const status = Number(statusLine.split(' ')[1])
        resolve({ status, headersText: headerPart, socket: sock })
      }
    }
    sock.on('error', reject)
    sock.on('data', onData)
    sock.on('connect', () => {
      sock.write(`${lines.join('\r\n')}\r\n\r\n`)
    })
  })
}

test('full gateway flow: login, proxy, host/origin fence, websocket, multi-user SQLite CRUD & instant revocation', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-gw-test-'))
  const mockDsh = await startMockDshServer()

  const config = loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    AUTH_DB_PATH: join(tmpDir, 'users.db'),
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'AdminPass123!',
    MAX_LOGIN_ATTEMPTS: '3',
    SHOW_AUTH_BAR: 'true',
  })

  const gateway = await createGatewayServer(config, {
    logger: silentLogger,
    externalUpstream: { host: '127.0.0.1', port: mockDsh.port, launchToken: mockDsh.launchToken },
  })

  try {
    // 1. Unauthenticated GET / redirects to /login
    const unauthHome = await httpRequest({
      port: gateway.port,
      path: '/',
      headers: { accept: 'text/html' },
    })
    assert.equal(unauthHome.status, 302)
    assert.equal(unauthHome.headers.location, '/login')

    // 2. Unauthenticated API & WebSocket get 401
    const unauthApi = await httpRequest({ port: gateway.port, path: '/api/echo', method: 'POST' })
    assert.equal(unauthApi.status, 401)
    const unauthWs = await openRawUpgrade({ port: gateway.port })
    assert.equal(unauthWs.status, 401)
    unauthWs.socket.destroy()

    // 3. Login with wrong password fails + open redirect sanitized
    const badLogin = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/_auth/api/login',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrong' }),
    })
    assert.equal(badLogin.status, 401)

    // 4. Admin login succeeds and sanitizes malicious next URL
    const adminLogin = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/_auth/api/login',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'AdminPass123!', next: '//evil.example/steal' }),
    })
    assert.equal(adminLogin.status, 200)
    const adminLoginJson = JSON.parse(adminLogin.body)
    assert.equal(adminLoginJson.ok, true)
    assert.equal(adminLoginJson.redirect, '/')
    const adminCookie = extractCookie(adminLogin.headers['set-cookie'], 'dsh_gw_session')
    assert.ok(adminCookie, 'expected session cookie')
    assert.match(String(adminLogin.headers['set-cookie']), /HttpOnly/)
    assert.match(String(adminLogin.headers['set-cookie']), /SameSite=Lax/)

    // 5. Proxy GET / with arbitrary external Host passes dsh Host fence & injects widget
    const extHost = 'dsh.company.internal:8080'
    const homeRes = await httpRequest({
      port: gateway.port,
      path: '/',
      headers: { host: extHost, cookie: adminCookie, accept: 'text/html' },
    })
    assert.equal(homeRes.status, 200)
    assert.match(homeRes.body, /DSH_APP_OK/)
    assert.match(homeRes.body, /\/_auth\/widget\.js/)
    // Ensure internal dsh-auth cookie is NOT exposed to browser
    assert.equal(extractCookie(homeRes.headers['set-cookie'], 'dsh-auth-'), null)

    // 5a. Widget script is valid JS, defaults to top:50px, and supports pointer dragging
    const widgetRes = await httpRequest({
      port: gateway.port,
      path: '/_auth/widget.js',
      headers: { host: extHost, cookie: adminCookie },
    })
    assert.equal(widgetRes.status, 200)
    assert.doesNotThrow(() => new Function(widgetRes.body))
    assert.match(widgetRes.body, /top:50px/)
    assert.match(widgetRes.body, /pointerdown/)

    // 5b. Cross-site top-level link navigation (e.g. clicking link from NPM/bookmarks) is allowed,
    // while cross-site iframe/fetch remains blocked (403)
    const crossSiteNav = await httpRequest({
      port: gateway.port,
      path: '/',
      headers: {
        host: extHost,
        cookie: adminCookie,
        accept: 'text/html',
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      },
    })
    assert.equal(crossSiteNav.status, 200)
    assert.match(crossSiteNav.body, /DSH_APP_OK/)

    const crossSiteIframe = await httpRequest({
      port: gateway.port,
      path: '/',
      headers: {
        host: extHost,
        cookie: adminCookie,
        accept: 'text/html',
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'iframe',
      },
    })
    assert.equal(crossSiteIframe.status, 403)

    // 6. Proxy POST /api/echo with matching external Origin succeeds; cross-origin gets 403
    const rpcOk = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/api/echo',
      headers: {
        host: extHost,
        origin: `http://${extHost}`,
        cookie: adminCookie,
        'content-type': 'text/plain',
      },
      body: 'hello-harness',
    })
    assert.equal(rpcOk.status, 200)
    assert.deepEqual(JSON.parse(rpcOk.body), { ok: true, echo: 'hello-harness' })

    const rpcCrossOrigin = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/api/echo',
      headers: {
        host: extHost,
        origin: 'https://attacker.example',
        cookie: adminCookie,
      },
      body: 'x',
    })
    assert.equal(rpcCrossOrigin.status, 403)

    // 7. Self-healing when upstream dsh invalidates its cookie
    mockDsh.invalidateAllCookies()
    const healedRes = await httpRequest({
      port: gateway.port,
      path: '/',
      headers: { host: extHost, cookie: adminCookie, accept: 'text/html' },
    })
    assert.equal(healedRes.status, 200)
    assert.match(healedRes.body, /DSH_APP_OK/)

    // 8. Fetch CSRF token for admin operations
    const meRes = await httpRequest({
      port: gateway.port,
      path: '/_auth/api/me',
      headers: { cookie: adminCookie },
    })
    assert.equal(meRes.status, 200)
    const { csrfToken: adminCsrf, user: adminUser } = JSON.parse(meRes.body)
    assert.ok(adminCsrf)

    // Mutating admin route without CSRF token is rejected
    const noCsrfRes = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/_auth/api/admin/users',
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'Password123!' }),
    })
    assert.equal(noCsrfRes.status, 403)

    // 9. Admin creates user "alice"
    const createRes = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/_auth/api/admin/users',
      headers: {
        cookie: adminCookie,
        'x-csrf-token': adminCsrf,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ username: 'alice', displayName: 'Alice', password: 'AlicePass123!', role: 'user' }),
    })
    assert.equal(createRes.status, 201)
    const { user: alice } = JSON.parse(createRes.body)
    assert.equal(alice.username, 'alice')
    assert.equal(alice.role, 'user')

    // Admin cannot delete self or disable self
    const selfDel = await httpRequest({
      port: gateway.port,
      method: 'DELETE',
      path: `/_auth/api/admin/users/${adminUser.id}`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
    })
    assert.equal(selfDel.status, 400)

    // 10. Alice logs in, accesses DSH & WebSocket, but gets 403 on admin API
    const aliceLogin = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/_auth/api/login',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'AlicePass123!' }),
    })
    assert.equal(aliceLogin.status, 200)
    const aliceCookie = extractCookie(aliceLogin.headers['set-cookie'], 'dsh_gw_session')
    assert.ok(aliceCookie)

    const aliceAdminDeny = await httpRequest({
      port: gateway.port,
      path: '/_auth/api/admin/users',
      headers: { cookie: aliceCookie },
    })
    assert.equal(aliceAdminDeny.status, 403)

    // Alice opens WebSocket tunnel to /api/remote.mux
    const ws = await openRawUpgrade({
      port: gateway.port,
      cookie: aliceCookie,
      host: extHost,
      origin: `http://${extHost}`,
    })
    assert.equal(ws.status, 101)

    const echoReply = await new Promise((resolve, reject) => {
      ws.socket.once('data', (d) => resolve(d.toString('utf8')))
      ws.socket.once('error', reject)
      ws.socket.write('ping-mux-frame')
    })
    assert.equal(echoReply, 'ping-mux-frame')

    // 11. Admin disables Alice -> Alice's WebSocket closes immediately & HTTP is rejected
    const wsClosedPromise = new Promise((resolve) => {
      ws.socket.once('close', () => resolve(true))
    })
    const disableRes = await httpRequest({
      port: gateway.port,
      method: 'PATCH',
      path: `/_auth/api/admin/users/${alice.id}`,
      headers: {
        cookie: adminCookie,
        'x-csrf-token': adminCsrf,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ isActive: false }),
    })
    assert.equal(disableRes.status, 200)
    assert.equal(await wsClosedPromise, true)

    const aliceAfterDisable = await httpRequest({
      port: gateway.port,
      path: '/api/echo',
      method: 'POST',
      headers: { cookie: aliceCookie },
    })
    assert.equal(aliceAfterDisable.status, 401)

    // 12. Admin re-enables Alice & resets password; Alice changes own password
    const enableRes = await httpRequest({
      port: gateway.port,
      method: 'PATCH',
      path: `/_auth/api/admin/users/${alice.id}`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf, 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: true }),
    })
    assert.equal(enableRes.status, 200)

    const resetRes = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: `/_auth/api/admin/users/${alice.id}/reset-password`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf, 'content-type': 'application/json' },
      body: JSON.stringify({ newPassword: 'ResetPass456!' }),
    })
    assert.equal(resetRes.status, 200)

    const aliceNewLogin = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/_auth/api/login',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'ResetPass456!' }),
    })
    assert.equal(aliceNewLogin.status, 200)
    const aliceNewCookie = extractCookie(aliceNewLogin.headers['set-cookie'], 'dsh_gw_session')

    // Alice changes her own password
    const aliceMe = await httpRequest({
      port: gateway.port,
      path: '/_auth/api/me',
      headers: { cookie: aliceNewCookie },
    })
    assert.equal(aliceMe.status, 200)
    const { csrfToken: aliceCsrf } = JSON.parse(aliceMe.body)
    const changePwRes = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/_auth/api/password',
      headers: { cookie: aliceNewCookie, 'x-csrf-token': aliceCsrf, 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'ResetPass456!', newPassword: 'SelfChanged789!' }),
    })
    assert.equal(changePwRes.status, 200)

    // Explicit logout revokes session
    const logoutRes = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/_auth/api/logout',
      headers: { cookie: aliceNewCookie, 'x-csrf-token': aliceCsrf },
    })
    assert.equal(logoutRes.status, 200)
    const afterLogout = await httpRequest({
      port: gateway.port,
      path: '/_auth/api/me',
      headers: { cookie: aliceNewCookie },
    })
    assert.equal(afterLogout.status, 401)

    // Re-login with self-changed password succeeds
    const relogin = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/_auth/api/login',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'SelfChanged789!' }),
    })
    assert.equal(relogin.status, 200)
    const aliceReloginCookie = extractCookie(relogin.headers['set-cookie'], 'dsh_gw_session')

    // 13. Admin deletes Alice & verifies audit logs exist
    const delRes = await httpRequest({
      port: gateway.port,
      method: 'DELETE',
      path: `/_auth/api/admin/users/${alice.id}`,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
    })
    assert.equal(delRes.status, 200)

    const aliceAfterDel = await httpRequest({
      port: gateway.port,
      path: '/_auth/api/me',
      headers: { cookie: aliceReloginCookie },
    })
    assert.equal(aliceAfterDel.status, 401)

    const auditRes = await httpRequest({
      port: gateway.port,
      path: '/_auth/api/admin/audit?limit=20',
      headers: { cookie: adminCookie },
    })
    assert.equal(auditRes.status, 200)
    const { logs } = JSON.parse(auditRes.body)
    assert.ok(logs.some((l) => l.action === 'user_create' && l.targetUsername === 'alice'))
    assert.ok(logs.some((l) => l.action === 'user_delete' && l.targetUsername === 'alice'))

    // 14. Rate limiting triggers 429 after MAX_LOGIN_ATTEMPTS failures
    for (let i = 0; i < 3; i++) {
      const r = await httpRequest({
        port: gateway.port,
        method: 'POST',
        path: '/_auth/api/login',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'ratetest', password: 'bad' }),
      })
      assert.equal(r.status, 401)
    }
    const blocked = await httpRequest({
      port: gateway.port,
      method: 'POST',
      path: '/_auth/api/login',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'ratetest', password: 'bad' }),
    })
    assert.equal(blocked.status, 429)
    assert.ok(Number(blocked.headers['retry-after']) >= 1)
  } finally {
    await gateway.close()
    await mockDsh.close()
    rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('config file admin seeding, ADMIN_PASSWORD_HASH, and ADMIN_SYNC_ON_START', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-gw-cfg-'))
  const dbPath = join(tmpDir, 'users.db')
  const cfgPath = join(tmpDir, 'config.json')
  const mockDsh = await startMockDshServer()

  writeFileSync(
    cfgPath,
    JSON.stringify({
      admin: {
        username: 'boss',
        displayName: 'Big Boss',
        passwordHash: hashPassword('FileHashPass99!'),
      },
      database: { path: dbPath },
      server: { host: '127.0.0.1', port: 0 },
    }),
  )

  const cfg1 = loadConfig({ AUTH_CONFIG_FILE: cfgPath })
  const gw1 = await createGatewayServer(cfg1, {
    logger: silentLogger,
    externalUpstream: { host: '127.0.0.1', port: mockDsh.port, launchToken: mockDsh.launchToken },
  })
  try {
    const login1 = await httpRequest({
      port: gw1.port,
      method: 'POST',
      path: '/_auth/api/login',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'boss', password: 'FileHashPass99!' }),
    })
    assert.equal(login1.status, 200)
  } finally {
    await gw1.close()
  }

  // Restart with ADMIN_SYNC_ON_START=true and env ADMIN_PASSWORD overriding config file's passwordHash
  const cfg2 = loadConfig({
    AUTH_CONFIG_FILE: cfgPath,
    ADMIN_PASSWORD: 'SyncedNewPass88!',
    ADMIN_SYNC_ON_START: 'true',
  })
  assert.equal(cfg2.adminPasswordHash, undefined)
  assert.equal(cfg2.adminPassword, 'SyncedNewPass88!')

  const gw2 = await createGatewayServer(cfg2, {
    logger: silentLogger,
    externalUpstream: { host: '127.0.0.1', port: mockDsh.port, launchToken: mockDsh.launchToken },
  })
  try {
    const oldLogin = await httpRequest({
      port: gw2.port,
      method: 'POST',
      path: '/_auth/api/login',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'boss', password: 'FileHashPass99!' }),
    })
    assert.equal(oldLogin.status, 401)

    const newLogin = await httpRequest({
      port: gw2.port,
      method: 'POST',
      path: '/_auth/api/login',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'boss', password: 'SyncedNewPass88!' }),
    })
    assert.equal(newLogin.status, 200)
  } finally {
    await gw2.close()
    await mockDsh.close()
    rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('DshRunner spawns child process, parses launch token, and redacts token from logs', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'dsh-gw-spawn-'))
  const fakeDshScript = join(tmpDir, 'fake-dsh.mjs')
  const fakeBin = join(tmpDir, 'fake-dsh.sh')
  const loggedLines = []

  // Pick a free ephemeral port for our spawned fake dsh server
  const probe = net.createServer()
  await new Promise((r) => probe.listen(0, '127.0.0.1', r))
  const freePort = probe.address().port
  await new Promise((r) => probe.close(r))

  writeFileSync(
    fakeDshScript,
    `
import http from 'node:http';
const portIdx = process.argv.indexOf('--port');
const port = Number(process.argv[portIdx + 1]);
const token = 'super_secret_spawn_token_9876543210';
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1:' + port);
  if (u.pathname === '/' && u.searchParams.get('token') === token) {
    res.writeHead(303, { location: './', 'set-cookie': 'dsh-auth-test=valid_cookie_1; Path=/; HttpOnly' });
    res.end();
    return;
  }
  if ((req.headers.cookie || '').includes('dsh-auth-test=valid_cookie_1')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<html><body>SPAWNED_DSH_OK</body></html>');
    return;
  }
  res.writeHead(401);
  res.end('unauthorized');
});
server.listen(port, '127.0.0.1', () => {
  console.log('dsh web: http://127.0.0.1:' + port + '/?token=' + token);
});
process.on('SIGTERM', () => { server.close(() => process.exit(0)); });
`,
  )
  writeFileSync(fakeBin, `#!/bin/sh\nexec "${process.execPath}" "${fakeDshScript}" "$@"\n`, { mode: 0o755 })

  const cfg = loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    DSH_BIN: fakeBin,
    DSH_INTERNAL_PORT: String(freePort),
    DSH_WORKSPACE: join(tmpDir, 'workspace'),
    DSH_HOME: join(tmpDir, 'dsh-home'),
    AUTH_DB_PATH: join(tmpDir, 'users.db'),
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'SpawnPass123!',
  })

  const gw = await createGatewayServer(cfg, {
    logger: {
      log(msg) {
        loggedLines.push(String(msg))
      },
      error(msg) {
        loggedLines.push(String(msg))
      },
    },
  })

  try {
    const ready = await gw.dshRunner.waitForReady(10_000)
    assert.equal(ready, true)

    // Verify token was REDACTED in logs
    assert.ok(loggedLines.some((l) => l.includes('[REDACTED]')))
    assert.ok(!loggedLines.some((l) => l.includes('super_secret_spawn_token_9876543210')))

    // Login & access spawned upstream
    const login = await httpRequest({
      port: gw.port,
      method: 'POST',
      path: '/_auth/api/login',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'SpawnPass123!' }),
    })
    assert.equal(login.status, 200)
    const cookie = extractCookie(login.headers['set-cookie'], 'dsh_gw_session')

    const home = await httpRequest({
      port: gw.port,
      path: '/',
      headers: { cookie, accept: 'text/html' },
    })
    assert.equal(home.status, 200)
    assert.match(home.body, /SPAWNED_DSH_OK/)
  } finally {
    await gw.close()
    rmSync(tmpDir, { recursive: true, force: true })
  }
})
