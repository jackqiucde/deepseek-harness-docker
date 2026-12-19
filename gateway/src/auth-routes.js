import { AuthValidationError } from './db.js'
import { safeEqualStrings } from './crypto.js'
import { isSameOriginRequest } from './proxy.js'
import {
  renderAccountPage,
  renderAdminPage,
  renderLoginPage,
  renderWidgetScript,
} from './views.js'

const MAX_AUTH_JSON_BODY = 64 * 1024

export function parseCookies(cookieHeader) {
  const map = new Map()
  if (typeof cookieHeader !== 'string' || !cookieHeader) return map
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const val = part.slice(idx + 1).trim()
    if (key && !map.has(key)) map.set(key, val)
  }
  return map
}

export function getClientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for']
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim()
    }
    const realIp = req.headers['x-real-ip']
    if (typeof realIp === 'string' && realIp.trim()) {
      return realIp.trim()
    }
  }
  return req.socket?.remoteAddress || 'unknown'
}

export function isSecureRequest(req, config) {
  if (config.cookieSecure === 'true') return true
  if (config.cookieSecure === 'false') return false
  if (req.socket?.encrypted) return true
  if (config.trustProxy) {
    const proto = req.headers['x-forwarded-proto']
    if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
      return true
    }
  }
  return false
}

export function sanitizeNextUrl(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return '/'
  }
  if (raw === '/login' || raw.startsWith('/login?') || raw.startsWith('/_auth/api/') || raw === '/_auth/logout') {
    return '/'
  }
  return raw
}

function buildSessionCookie(name, value, maxAgeSeconds, secure) {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ]
  if (maxAgeSeconds <= 0) {
    parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT')
  }
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(data), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': String(body.byteLength),
    ...extraHeaders,
  })
  res.end(body)
}

function sendHtml(res, status, html, extraHeaders = {}) {
  const body = Buffer.from(html, 'utf8')
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'same-origin',
    'content-length': String(body.byteLength),
    ...extraHeaders,
  })
  res.end(body)
}

function sendRedirect(res, location, extraHeaders = {}) {
  res.writeHead(302, {
    location,
    'cache-control': 'no-store',
    ...extraHeaders,
  })
  res.end()
}

async function readJsonBody(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_AUTH_JSON_BODY) {
      throw new AuthValidationError('请求体过大', 413)
    }
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('not an object')
    }
    return parsed
  } catch {
    throw new AuthValidationError('无效的 JSON 请求体', 400)
  }
}

function verifyCsrf(req, session, trustProxy) {
  if (!isSameOriginRequest(req, trustProxy)) {
    throw new AuthValidationError('跨站请求被拒绝', 403)
  }
  const headerToken = req.headers['x-csrf-token']
  if (typeof headerToken !== 'string' || !safeEqualStrings(headerToken, session.csrfToken)) {
    throw new AuthValidationError('无效或缺失的 CSRF Token，请刷新页面后重试', 403)
  }
}

export function createAuthRouter({ config, db, rateLimiter, dshRunner, proxy }) {
  const ttlMs = config.sessionTtlHours * 3600 * 1000
  const ttlSeconds = config.sessionTtlHours * 3600

  function getRequestSession(req) {
    const cookies = parseCookies(req.headers.cookie)
    const rawToken = cookies.get(config.cookieName)
    if (!rawToken) return { rawToken: null, session: null }
    const session = db.getSession(rawToken)
    return { rawToken, session }
  }

  async function handle(req, res, urlObj) {
    const method = (req.method || 'GET').toUpperCase()
    const pathname = urlObj.pathname
    const ip = getClientIp(req, config.trustProxy)
    const { rawToken, session } = getRequestSession(req)

    // 1. Public health endpoint (for Docker HEALTHCHECK & startup splash)
    if (pathname === '/_auth/health' && (method === 'GET' || method === 'HEAD')) {
      const status = dshRunner.getStatus()
      if (method === 'HEAD') {
        res.writeHead(200, { 'cache-control': 'no-store' })
        res.end()
        return true
      }
      sendJson(res, 200, { ok: true, dshReady: status.ready })
      return true
    }

    // 2. Public login page
    if (pathname === '/login' && (method === 'GET' || method === 'HEAD')) {
      const nextUrl = sanitizeNextUrl(urlObj.searchParams.get('next') || '/')
      if (session) {
        sendRedirect(res, nextUrl)
        return true
      }
      const html = renderLoginPage({ appTitle: config.appTitle, nextUrl })
      if (method === 'HEAD') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        res.end()
        return true
      }
      sendHtml(res, 200, html)
      return true
    }

    // 3. Public login API
    if (pathname === '/_auth/api/login' && method === 'POST') {
      if (!isSameOriginRequest(req, config.trustProxy)) {
        sendJson(res, 403, { error: '跨站登录请求被拒绝' })
        return true
      }
      try {
        const body = await readJsonBody(req)
        const username = typeof body.username === 'string' ? body.username.trim() : ''
        const password = typeof body.password === 'string' ? body.password : ''
        const nextUrl = sanitizeNextUrl(body.next || '/')

        const limit = rateLimiter.check(ip, username)
        if (!limit.allowed) {
          sendJson(
            res,
            429,
            { error: `尝试次数过多，请在 ${limit.retryAfterSeconds} 秒后重试` },
            { 'retry-after': String(limit.retryAfterSeconds) },
          )
          return true
        }

        if (!username || !password) {
          sendJson(res, 400, { error: '请输入用户名和密码' })
          return true
        }

        const user = db.authenticateUser(username, password)
        if (!user) {
          rateLimiter.recordFailure(ip, username)
          db.logAudit({
            actorUsername: username,
            action: 'login_failed',
            targetUsername: username,
            ip,
            detail: 'invalid credentials or inactive user',
          })
          sendJson(res, 401, { error: '用户名或密码错误，或账号已被禁用' })
          return true
        }

        rateLimiter.recordSuccess(ip, user.username)
        const created = db.createSession({
          userId: user.id,
          ip,
          userAgent: String(req.headers['user-agent'] || ''),
          ttlMs,
        })

        // Best-effort pre-warm of dsh's internal cookie before redirecting to '/'.
        if (dshRunner.getStatus().ready) {
          await dshRunner.getOrMintDshCookie(created.tokenHash, req.headers).catch(() => {})
        }

        db.logAudit({
          actorUsername: user.username,
          action: 'login_success',
          targetUsername: user.username,
          ip,
        })

        const secure = isSecureRequest(req, config)
        sendJson(
          res,
          200,
          {
            ok: true,
            redirect: nextUrl,
            user: {
              id: user.id,
              username: user.username,
              displayName: user.displayName,
              role: user.role,
            },
          },
          { 'set-cookie': buildSessionCookie(config.cookieName, created.token, ttlSeconds, secure) },
        )
        return true
      } catch (err) {
        const status = err instanceof AuthValidationError ? err.status : 500
        sendJson(res, status, { error: err instanceof AuthValidationError ? err.message : '登录服务异常' })
        return true
      }
    }

    // 4. Gate: everything else requires an authenticated session!
    if (!session) {
      const clearHeaders = rawToken
        ? { 'set-cookie': buildSessionCookie(config.cookieName, '', 0, isSecureRequest(req, config)) }
        : {}

      const wantsHtml = (method === 'GET' || method === 'HEAD') && String(req.headers.accept || '').includes('text/html')
      const isBrowserPage =
        pathname === '/' ||
        pathname === '/index.html' ||
        pathname === '/admin' ||
        pathname === '/_auth/admin' ||
        pathname === '/_auth/account'

      if ((wantsHtml || isBrowserPage) && !pathname.startsWith('/api/') && !pathname.startsWith('/_auth/api/')) {
        const target = sanitizeNextUrl(`${pathname}${urlObj.search}`)
        const loginUrl = target === '/' ? '/login' : `/login?next=${encodeURIComponent(target)}`
        sendRedirect(res, loginUrl, clearHeaders)
        return true
      }

      sendJson(res, 401, { error: '请先登录后访问' }, clearHeaders)
      return true
    }

    // 5. Convenience redirect /admin -> /_auth/admin
    if (pathname === '/admin' && method === 'GET') {
      sendRedirect(res, '/_auth/admin')
      return true
    }

    // 6. Authenticated gateway UI & widget routes
    if (pathname === '/_auth/widget.js' && method === 'GET') {
      const js = Buffer.from(renderWidgetScript(), 'utf8')
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-length': String(js.byteLength),
      })
      res.end(js)
      return true
    }

    if (pathname === '/_auth/account' && method === 'GET') {
      sendHtml(res, 200, renderAccountPage({ appTitle: config.appTitle, user: session.user }))
      return true
    }

    if (pathname === '/_auth/admin' && method === 'GET') {
      if (session.user.role !== 'admin') {
        sendRedirect(res, '/_auth/account')
        return true
      }
      sendHtml(res, 200, renderAdminPage({ appTitle: config.appTitle, user: session.user }))
      return true
    }

    // 7. Authenticated user APIs
    if (pathname === '/_auth/api/me' && method === 'GET') {
      sendJson(res, 200, {
        user: {
          id: session.user.id,
          username: session.user.username,
          displayName: session.user.displayName,
          role: session.user.role,
          isBuiltin: session.user.isBuiltin,
        },
        csrfToken: session.csrfToken,
      })
      return true
    }

    if (pathname === '/_auth/api/logout' && method === 'POST') {
      try {
        verifyCsrf(req, session, config.trustProxy)
      } catch (err) {
        sendJson(res, err.status || 403, { error: err.message })
        return true
      }
      db.deleteSessionByToken(rawToken)
      proxy.revokeSession(session.tokenHash)
      db.logAudit({
        actorUsername: session.user.username,
        action: 'logout',
        targetUsername: session.user.username,
        ip,
      })
      sendJson(
        res,
        200,
        { ok: true, redirect: '/login' },
        { 'set-cookie': buildSessionCookie(config.cookieName, '', 0, isSecureRequest(req, config)) },
      )
      return true
    }

    if (pathname === '/_auth/api/password' && method === 'POST') {
      try {
        verifyCsrf(req, session, config.trustProxy)
        const body = await readJsonBody(req)
        const revokedHashes = db.changeOwnPassword(
          session.user.id,
          String(body.currentPassword || ''),
          String(body.newPassword || ''),
          session.tokenHash,
        )
        for (const h of revokedHashes) proxy.revokeSession(h)
        proxy.revokeUser(session.user.id, session.tokenHash)
        db.logAudit({
          actorUsername: session.user.username,
          action: 'password_change',
          targetUsername: session.user.username,
          ip,
        })
        sendJson(res, 200, { ok: true })
        return true
      } catch (err) {
        const status = err instanceof AuthValidationError ? err.status : 500
        sendJson(res, status, { error: err instanceof AuthValidationError ? err.message : '修改密码失败' })
        return true
      }
    }

    // 8. Admin-only APIs
    if (pathname.startsWith('/_auth/api/admin/')) {
      if (session.user.role !== 'admin') {
        sendJson(res, 403, { error: '需要管理员权限' })
        return true
      }

      try {
        if (pathname === '/_auth/api/admin/users' && method === 'GET') {
          sendJson(res, 200, { users: db.listUsers() })
          return true
        }

        if (pathname === '/_auth/api/admin/audit' && method === 'GET') {
          const limit = Number(urlObj.searchParams.get('limit') || 50)
          sendJson(res, 200, { logs: db.listAuditLogs(limit) })
          return true
        }

        if (pathname === '/_auth/api/admin/users' && method === 'POST') {
          verifyCsrf(req, session, config.trustProxy)
          const body = await readJsonBody(req)
          const created = db.createUser({
            username: body.username,
            displayName: body.displayName,
            password: body.password,
            role: body.role || 'user',
          })
          db.logAudit({
            actorUsername: session.user.username,
            action: 'user_create',
            targetUsername: created.username,
            ip,
            detail: `role=${created.role}`,
          })
          sendJson(res, 201, { user: created })
          return true
        }

        const userMatch = /^\/_auth\/api\/admin\/users\/(\d+)$/.exec(pathname)
        if (userMatch) {
          const targetId = Number(userMatch[1])
          if (method === 'PATCH') {
            verifyCsrf(req, session, config.trustProxy)
            const body = await readJsonBody(req)
            const { user: updated, revokedSessions, revokedTokenHashes } = db.updateUser(targetId, body, session.user.id)
            for (const h of revokedTokenHashes) proxy.revokeSession(h)
            if (revokedSessions) {
              proxy.revokeUser(targetId)
            }
            db.logAudit({
              actorUsername: session.user.username,
              action: 'user_update',
              targetUsername: updated.username,
              ip,
              detail: `role=${updated.role}, active=${updated.isActive}`,
            })
            sendJson(res, 200, { user: updated })
            return true
          }

          if (method === 'DELETE') {
            verifyCsrf(req, session, config.trustProxy)
            const deleted = db.deleteUser(targetId, session.user.id)
            for (const h of deleted.revokedTokenHashes) proxy.revokeSession(h)
            proxy.revokeUser(targetId)
            db.logAudit({
              actorUsername: session.user.username,
              action: 'user_delete',
              targetUsername: deleted.username,
              ip,
            })
            sendJson(res, 200, { ok: true, deleted: { id: deleted.id, username: deleted.username } })
            return true
          }
        }

        const resetMatch = /^\/_auth\/api\/admin\/users\/(\d+)\/reset-password$/.exec(pathname)
        if (resetMatch && method === 'POST') {
          verifyCsrf(req, session, config.trustProxy)
          const targetId = Number(resetMatch[1])
          const body = await readJsonBody(req)
          const { user: updated, revokedTokenHashes } = db.resetUserPassword(targetId, body.newPassword)
          for (const h of revokedTokenHashes) proxy.revokeSession(h)
          proxy.revokeUser(targetId)
          db.logAudit({
            actorUsername: session.user.username,
            action: 'password_reset',
            targetUsername: updated.username,
            ip,
          })
          sendJson(res, 200, { ok: true, user: updated })
          return true
        }

        const revokeMatch = /^\/_auth\/api\/admin\/users\/(\d+)\/revoke-sessions$/.exec(pathname)
        if (revokeMatch && method === 'POST') {
          verifyCsrf(req, session, config.trustProxy)
          const targetId = Number(revokeMatch[1])
          const target = db.findUserById(targetId)
          if (!target) throw new AuthValidationError('用户不存在', 404)
          const keepSelf = targetId === session.user.id ? session.tokenHash : null
          const revokedHashes = db.deleteSessionsByUserId(targetId, keepSelf)
          for (const h of revokedHashes) proxy.revokeSession(h)
          proxy.revokeUser(targetId, keepSelf)
          db.logAudit({
            actorUsername: session.user.username,
            action: 'session_revoke',
            targetUsername: target.username,
            ip,
          })
          sendJson(res, 200, { ok: true })
          return true
        }

        sendJson(res, 404, { error: '接口不存在' })
        return true
      } catch (err) {
        const status = err instanceof AuthValidationError ? err.status : 500
        sendJson(res, status, { error: err instanceof AuthValidationError ? err.message : '操作失败' })
        return true
      }
    }

    // 9. Not an auth route — forward to DeepSeek Harness with verified session!
    await proxy.proxyHttp(req, res, session, urlObj)
    return true
  }

  return {
    getRequestSession,
    handle,
  }
}
