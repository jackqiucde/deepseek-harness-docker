import http from 'node:http'
import net from 'node:net'
import { renderStartingPage } from './views.js'

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

const WIDGET_SCRIPT_TAG = '<script src="/_auth/widget.js" defer></script>'

function normalizeHost(rawHost, scheme) {
  if (typeof rawHost !== 'string' || !rawHost.trim()) return null
  try {
    return new URL(`${scheme}//${rawHost.trim()}`).host.toLowerCase()
  } catch {
    return null
  }
}

export function getExternalHost(req, trustProxy) {
  if (trustProxy) {
    const xfHost = req.headers['x-forwarded-host']
    if (typeof xfHost === 'string' && xfHost.trim()) {
      return xfHost.split(',')[0].trim()
    }
  }
  return typeof req.headers.host === 'string' ? req.headers.host.trim() : ''
}

export function isSameOriginRequest(req, trustProxy) {
  const secFetchSite = req.headers['sec-fetch-site']
  if (secFetchSite === 'cross-site') {
    return false
  }
  const origin = req.headers.origin
  if (!origin) return true
  if (origin === 'null') return false
  let originUrl
  try {
    originUrl = new URL(origin)
  } catch {
    return false
  }
  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
    return false
  }
  const extHost = getExternalHost(req, trustProxy)
  const expectedHost = normalizeHost(extHost, originUrl.protocol)
  return expectedHost !== null && originUrl.host.toLowerCase() === expectedHost
}

function buildUpstreamCookieHeader(rawCookieHeader, gatewayCookieName, dshCookiePair) {
  const kept = []
  if (typeof rawCookieHeader === 'string' && rawCookieHeader.length > 0) {
    for (const part of rawCookieHeader.split(';')) {
      const trimmed = part.trim()
      if (!trimmed) continue
      const eq = trimmed.indexOf('=')
      const name = eq === -1 ? trimmed : trimmed.slice(0, eq).trim()
      if (name === gatewayCookieName || name.startsWith('dsh-auth-')) continue
      kept.push(trimmed)
    }
  }
  if (dshCookiePair) kept.push(dshCookiePair)
  return kept.join('; ')
}

function filterUpstreamSetCookies(setCookieHeader) {
  if (!setCookieHeader) return undefined
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader]
  const kept = list.filter((entry) => !entry.trim().startsWith('dsh-auth-'))
  if (kept.length === 0) return undefined
  return kept.length === 1 ? kept[0] : kept
}

function isHtmlIndexPath(pathname) {
  return pathname === '/' || pathname === '/index.html'
}

export class DshProxy {
  constructor(config, dshRunner, { logger = console } = {}) {
    this.config = config
    this.dshRunner = dshRunner
    this.logger = logger
    this.socketsBySession = new Map() // tokenHash -> Set<Socket>
    this.socketsByUser = new Map() // userId -> Set<Socket>
  }

  _trackSocket(session, socket) {
    const tokenHash = session.tokenHash
    const userId = session.user.id

    let sessSet = this.socketsBySession.get(tokenHash)
    if (!sessSet) {
      sessSet = new Set()
      this.socketsBySession.set(tokenHash, sessSet)
    }
    sessSet.add(socket)

    let userSet = this.socketsByUser.get(userId)
    if (!userSet) {
      userSet = new Set()
      this.socketsByUser.set(userId, userSet)
    }
    userSet.add(socket)

    socket.once('close', () => {
      sessSet.delete(socket)
      if (sessSet.size === 0) this.socketsBySession.delete(tokenHash)
      userSet.delete(socket)
      if (userSet.size === 0) this.socketsByUser.delete(userId)
    })
  }

  revokeSession(tokenHash) {
    this.dshRunner.clearSessionCookie(tokenHash)
    const set = this.socketsBySession.get(tokenHash)
    if (!set) return
    for (const socket of [...set]) {
      try {
        socket.destroy()
      } catch {
        // ignore
      }
    }
    this.socketsBySession.delete(tokenHash)
  }

  revokeUser(userId, exceptTokenHash = null) {
    const set = this.socketsByUser.get(userId)
    if (!set) return
    const keep = exceptTokenHash ? this.socketsBySession.get(exceptTokenHash) : null
    for (const socket of [...set]) {
      if (keep && keep.has(socket)) continue
      try {
        socket.destroy()
      } catch {
        // ignore
      }
    }
  }

  closeAllSockets() {
    for (const set of this.socketsBySession.values()) {
      for (const socket of [...set]) {
        try {
          socket.destroy()
        } catch {
          // ignore
        }
      }
    }
    this.socketsBySession.clear()
    this.socketsByUser.clear()
  }

  async proxyHttp(req, res, session, urlObj) {
    const method = (req.method || 'GET').toUpperCase()
    const pathname = urlObj.pathname

    // Enforce same-origin checks on mutating requests and /api/* (mirroring dsh's trust fence).
    if ((method !== 'GET' && method !== 'HEAD') || pathname.startsWith('/api')) {
      if (!isSameOriginRequest(req, this.config.trustProxy)) {
        res.writeHead(403, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        })
        res.end(JSON.stringify({ error: 'Cross-origin request forbidden' }))
        return
      }
    }

    if (!this.dshRunner.getStatus().ready) {
      if (method === 'GET' && (req.headers.accept || '').includes('text/html')) {
        const html = renderStartingPage({ appTitle: this.config.appTitle })
        res.writeHead(503, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'retry-after': '2',
        })
        res.end(html)
      } else {
        res.writeHead(503, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'retry-after': '2',
        })
        res.end(JSON.stringify({ error: 'DeepSeek Harness is starting up, please retry shortly.' }))
      }
      return
    }

    let dshCookie
    try {
      dshCookie = await this.dshRunner.getOrMintDshCookie(session.tokenHash, req.headers)
    } catch (error) {
      this.logger.error(`[proxy] Failed to mint dsh session cookie: ${error.message}`)
      res.writeHead(502, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      res.end(JSON.stringify({ error: 'Upstream DeepSeek Harness authentication handshake failed' }))
      return
    }

    const canSelfHeal401 = (method === 'GET' || method === 'HEAD') && isHtmlIndexPath(pathname)
    await this._forwardHttpOnce(req, res, session, pathname, dshCookie, canSelfHeal401)
  }

  _forwardHttpOnce(req, res, session, pathname, dshCookie, allowRetryOn401) {
    return new Promise((resolve) => {
      const upstreamHost = `${this.dshRunner.host}:${this.dshRunner.port}`
      const method = (req.method || 'GET').toUpperCase()
      const shouldInjectWidget = this.config.showAuthBar && method === 'GET' && isHtmlIndexPath(pathname)
      const isCrossSiteTopLevelNav =
        (method === 'GET' || method === 'HEAD') &&
        !pathname.startsWith('/api') &&
        req.headers['sec-fetch-site'] === 'cross-site' &&
        req.headers['sec-fetch-mode'] === 'navigate' &&
        req.headers['sec-fetch-dest'] === 'document'

      const headers = {}
      const connTokens = new Set()
      if (typeof req.headers.connection === 'string') {
        for (const t of req.headers.connection.split(',')) {
          const clean = t.trim().toLowerCase()
          if (clean) connTokens.add(clean)
        }
      }

      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined) continue
        const lower = key.toLowerCase()
        if (HOP_BY_HOP_HEADERS.has(lower) || connTokens.has(lower)) continue
        if (lower === 'host' || lower === 'origin' || lower === 'cookie') continue
        if (shouldInjectWidget && lower === 'accept-encoding') continue
        if (isCrossSiteTopLevelNav && lower === 'sec-fetch-site') continue
        headers[lower] = value
      }

      headers.host = upstreamHost
      if (req.headers.origin) {
        headers.origin = `http://${upstreamHost}`
      }
      if (shouldInjectWidget) {
        headers['accept-encoding'] = 'identity'
      }
      const upstreamCookie = buildUpstreamCookieHeader(req.headers.cookie, this.config.cookieName, dshCookie)
      if (upstreamCookie) {
        headers.cookie = upstreamCookie
      }

      const proxyReq = http.request(
        {
          hostname: this.dshRunner.host,
          port: this.dshRunner.port,
          path: req.url || '/',
          method,
          headers,
        },
        (proxyRes) => {
          // Self-heal once if dsh restarted or rotated its session while gateway session is still valid.
          if (proxyRes.statusCode === 401 && allowRetryOn401) {
            proxyRes.resume()
            this.dshRunner.clearSessionCookie(session.tokenHash)
            this.dshRunner
              .getOrMintDshCookie(session.tokenHash, req.headers)
              .then((freshCookie) => this._forwardHttpOnce(req, res, session, pathname, freshCookie, false))
              .then(resolve)
              .catch((err) => {
                this.logger.error(`[proxy] Retry handshake failed: ${err.message}`)
                if (!res.headersSent) {
                  res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
                  res.end(JSON.stringify({ error: 'Upstream authentication retry failed' }))
                }
                resolve()
              })
            return
          }

          const outHeaders = {}
          for (const [key, value] of Object.entries(proxyRes.headers)) {
            if (value === undefined) continue
            const lower = key.toLowerCase()
            if (lower === 'set-cookie') {
              const filtered = filterUpstreamSetCookies(value)
              if (filtered !== undefined) outHeaders['set-cookie'] = filtered
              continue
            }
            outHeaders[lower] = value
          }

          const contentType = String(proxyRes.headers['content-type'] || '').toLowerCase()
          const isHtmlResponse = shouldInjectWidget && proxyRes.statusCode === 200 && contentType.includes('text/html')

          if (isHtmlResponse) {
            const chunks = []
            proxyRes.on('data', (chunk) => chunks.push(chunk))
            proxyRes.on('end', () => {
              let html = Buffer.concat(chunks).toString('utf8')
              if (html.includes('</body>')) {
                html = html.replace('</body>', `${WIDGET_SCRIPT_TAG}</body>`)
              } else {
                html += WIDGET_SCRIPT_TAG
              }
              const bodyBuf = Buffer.from(html, 'utf8')
              delete outHeaders['content-encoding']
              delete outHeaders['transfer-encoding']
              outHeaders['content-length'] = String(bodyBuf.byteLength)
              outHeaders['cache-control'] = 'no-store'
              if (!res.headersSent) {
                res.writeHead(proxyRes.statusCode || 200, outHeaders)
              }
              res.end(bodyBuf)
              resolve()
            })
            proxyRes.on('error', () => {
              if (!res.writableEnded) res.destroy()
              resolve()
            })
            return
          }

          if (!res.headersSent) {
            res.writeHead(proxyRes.statusCode || 502, outHeaders)
          }
          proxyRes.pipe(res)
          proxyRes.on('end', resolve)
          proxyRes.on('error', () => {
            if (!res.writableEnded) res.destroy()
            resolve()
          })
        },
      )

      proxyReq.setTimeout(0)

      proxyReq.on('error', (err) => {
        this.logger.error(`[proxy] Upstream HTTP error (${method} ${pathname}): ${err.message}`)
        if (!res.headersSent) {
          res.writeHead(502, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          })
          res.end(JSON.stringify({ error: 'Upstream DeepSeek Harness unavailable' }))
        } else if (!res.writableEnded) {
          res.destroy()
        }
        resolve()
      })

      res.on('close', () => {
        if (!res.writableEnded) {
          proxyReq.destroy()
        }
      })

      if (method === 'GET' || method === 'HEAD') {
        proxyReq.end()
      } else {
        req.pipe(proxyReq)
        req.on('error', () => {
          proxyReq.destroy()
          resolve()
        })
      }
    })
  }

  async proxyUpgrade(req, socket, head, session) {
    if (!isSameOriginRequest(req, this.config.trustProxy)) {
      socket.end(
        'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 9\r\n\r\nforbidden',
      )
      return
    }

    if (!this.dshRunner.getStatus().ready) {
      socket.end(
        'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 19\r\n\r\nservice unavailable',
      )
      return
    }

    let dshCookie
    try {
      dshCookie = await this.dshRunner.getOrMintDshCookie(session.tokenHash, req.headers)
    } catch (error) {
      this.logger.error(`[proxy] Upgrade handshake failed: ${error.message}`)
      socket.end(
        'HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 11\r\n\r\nbad gateway',
      )
      return
    }

    if (socket.destroyed) return

    const upstreamHost = `${this.dshRunner.host}:${this.dshRunner.port}`
    const targetUrl = (req.url || '/').replace(/[\r\n]/g, '')
    const lines = [`${req.method || 'GET'} ${targetUrl} HTTP/${req.httpVersion || '1.1'}`]

    const rawHeaders = req.rawHeaders || []
    let sawOrigin = false
    for (let i = 0; i < rawHeaders.length; i += 2) {
      const name = rawHeaders[i]
      const value = rawHeaders[i + 1]
      const lower = name.toLowerCase()
      if (lower === 'host' || lower === 'cookie') continue
      if (lower === 'origin') {
        sawOrigin = true
        continue
      }
      lines.push(`${name}: ${value}`)
    }
    lines.push(`Host: ${upstreamHost}`)
    if (sawOrigin) {
      lines.push(`Origin: http://${upstreamHost}`)
    }
    const upstreamCookie = buildUpstreamCookieHeader(req.headers.cookie, this.config.cookieName, dshCookie)
    if (upstreamCookie) {
      lines.push(`Cookie: ${upstreamCookie}`)
    }
    const headerPayload = `${lines.join('\r\n')}\r\n\r\n`

    const upstream = net.connect(this.dshRunner.port, this.dshRunner.host)
    socket.setNoDelay?.(true)
    upstream.setNoDelay(true)
    this._trackSocket(session, socket)
    this._trackSocket(session, upstream)

    const teardown = () => {
      if (!socket.destroyed) socket.destroy()
      if (!upstream.destroyed) upstream.destroy()
    }

    socket.on('error', teardown)
    upstream.on('error', (err) => {
      this.logger.error(`[proxy] Upstream WS error (${targetUrl}): ${err.message}`)
      teardown()
    })
    socket.on('close', () => {
      if (!upstream.destroyed) upstream.destroy()
    })
    upstream.on('close', () => {
      if (!socket.destroyed) socket.destroy()
    })

    upstream.on('connect', () => {
      if (socket.destroyed) {
        upstream.destroy()
        return
      }
      upstream.write(headerPayload)
      if (head && head.length > 0) {
        upstream.write(head)
      }
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
  }
}
