import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  generateInitialPassword,
  generateToken,
  hashPassword,
  sha256Hex,
  verifyDummyPassword,
  verifyPassword,
} from './crypto.js'
import { USERNAME_PATTERN } from './config.js'

const VALID_ROLES = new Set(['admin', 'user'])
const MIN_PASSWORD_LEN = 6
const MAX_PASSWORD_LEN = 128
const MAX_AUDIT_ROWS = 5000
const LAST_SEEN_THROTTLE_MS = 60 * 1000

export class AuthValidationError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.name = 'AuthValidationError'
    this.status = status
  }
}

export function validateUsername(username) {
  if (typeof username !== 'string') {
    throw new AuthValidationError('用户名必须为字符串')
  }
  const trimmed = username.trim()
  if (!USERNAME_PATTERN.test(trimmed)) {
    throw new AuthValidationError('用户名仅支持 2-64 位字母、数字、点(.)、下划线(_)和连字符(-)')
  }
  return trimmed
}

export function validatePassword(password) {
  if (typeof password !== 'string') {
    throw new AuthValidationError('密码必须为字符串')
  }
  if (password.length < MIN_PASSWORD_LEN || password.length > MAX_PASSWORD_LEN) {
    throw new AuthValidationError(`密码长度必须在 ${MIN_PASSWORD_LEN} 到 ${MAX_PASSWORD_LEN} 位之间`)
  }
  return password
}

export function validateRole(role) {
  if (!VALID_ROLES.has(role)) {
    throw new AuthValidationError('角色只能是 admin 或 user')
  }
  return role
}

export function validateDisplayName(displayName) {
  if (displayName === undefined || displayName === null) return ''
  if (typeof displayName !== 'string') {
    throw new AuthValidationError('显示名称必须为字符串')
  }
  const trimmed = displayName.trim()
  if (trimmed.length > 80) {
    throw new AuthValidationError('显示名称不能超过 80 个字符')
  }
  return trimmed
}

function nowIso() {
  return new Date().toISOString()
}

export class AuthDatabase {
  constructor(dbPath) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this._migrate()
    this._prepareStatements()
  }

  _migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL DEFAULT '',
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin', 'user')),
        is_active INTEGER NOT NULL DEFAULT 1,
        is_builtin INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_login_at TEXT
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        csrf_token TEXT NOT NULL,
        ip TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_username TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL,
        target_username TEXT NOT NULL DEFAULT '',
        ip TEXT NOT NULL DEFAULT '',
        detail TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
    `)
  }

  _prepareStatements() {
    this.stmt = {
      findUserByUsername: this.db.prepare('SELECT * FROM users WHERE username = ?'),
      findUserById: this.db.prepare('SELECT * FROM users WHERE id = ?'),
      countActiveAdmins: this.db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND is_active = 1"),
      insertUser: this.db.prepare(`
        INSERT INTO users (username, display_name, password_hash, role, is_active, is_builtin, created_at, updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?, ?)
      `),
      updateUser: this.db.prepare(`
        UPDATE users
        SET display_name = ?, role = ?, is_active = ?, updated_at = ?
        WHERE id = ?
      `),
      updatePassword: this.db.prepare(`
        UPDATE users
        SET password_hash = ?, updated_at = ?
        WHERE id = ?
      `),
      syncBuiltinAdmin: this.db.prepare(`
        UPDATE users
        SET display_name = ?, password_hash = ?, role = 'admin', is_active = 1, is_builtin = 1, updated_at = ?
        WHERE id = ?
      `),
      touchLastLogin: this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?'),
      deleteUser: this.db.prepare('DELETE FROM users WHERE id = ?'),
      listUsers: this.db.prepare(`
        SELECT
          u.id,
          u.username,
          u.display_name,
          u.role,
          u.is_active,
          u.is_builtin,
          u.created_at,
          u.updated_at,
          u.last_login_at,
          (
            SELECT COUNT(*)
            FROM sessions s
            WHERE s.user_id = u.id AND s.expires_at > ?
          ) AS active_sessions
        FROM users u
        ORDER BY u.is_builtin DESC, CASE u.role WHEN 'admin' THEN 0 ELSE 1 END, u.id ASC
      `),
      insertSession: this.db.prepare(`
        INSERT INTO sessions (token_hash, user_id, csrf_token, ip, user_agent, created_at, expires_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getSession: this.db.prepare(`
        SELECT
          s.token_hash,
          s.user_id,
          s.csrf_token,
          s.expires_at,
          s.last_seen_at,
          u.username,
          u.display_name,
          u.role,
          u.is_active,
          u.is_builtin
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1
      `),
      touchSession: this.db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?'),
      listSessionHashesByUser: this.db.prepare('SELECT token_hash FROM sessions WHERE user_id = ?'),
      deleteSession: this.db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
      deleteSessionsByUser: this.db.prepare('DELETE FROM sessions WHERE user_id = ?'),
      deleteOtherSessionsByUser: this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?'),
      pruneExpiredSessions: this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
      insertAudit: this.db.prepare(`
        INSERT INTO audit_logs (actor_username, action, target_username, ip, detail, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `),
      listAudit: this.db.prepare(`
        SELECT id, actor_username, action, target_username, ip, detail, created_at
        FROM audit_logs
        ORDER BY id DESC
        LIMIT ?
      `),
      pruneAudit: this.db.prepare(`
        DELETE FROM audit_logs
        WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT ?)
      `),
    }
  }

  ensureBuiltinAdmin({ username, displayName, password, passwordHash, syncOnStart }) {
    const cleanUsername = validateUsername(username)
    const cleanDisplayName = validateDisplayName(displayName || 'Administrator')
    const existing = this.stmt.findUserByUsername.get(cleanUsername)
    const now = nowIso()

    if (!existing) {
      let hash
      let generatedPassword = null
      if (passwordHash) {
        hash = passwordHash
      } else if (password) {
        validatePassword(password)
        hash = hashPassword(password)
      } else {
        generatedPassword = generateInitialPassword(20)
        hash = hashPassword(generatedPassword)
      }
      const res = this.stmt.insertUser.run(
        cleanUsername,
        cleanDisplayName,
        hash,
        'admin',
        1,
        now,
        now,
      )
      this.logAudit({
        actorUsername: 'system',
        action: 'admin_seed',
        targetUsername: cleanUsername,
        detail: generatedPassword ? 'seeded with generated initial password' : 'seeded from configuration',
      })
      return {
        id: Number(res.lastInsertRowid),
        username: cleanUsername,
        created: true,
        synced: false,
        generatedPassword,
      }
    }

    if (syncOnStart && (passwordHash || password)) {
      const hash = passwordHash || hashPassword(validatePassword(password))
      this.stmt.syncBuiltinAdmin.run(cleanDisplayName || existing.display_name, hash, now, existing.id)
      this.stmt.deleteSessionsByUser.run(existing.id)
      this.logAudit({
        actorUsername: 'system',
        action: 'admin_sync',
        targetUsername: existing.username,
        detail: 'synced builtin admin password from configuration',
      })
      return {
        id: Number(existing.id),
        username: existing.username,
        created: false,
        synced: true,
        generatedPassword: null,
      }
    }

    return {
      id: Number(existing.id),
      username: existing.username,
      created: false,
      synced: false,
      generatedPassword: null,
    }
  }

  authenticateUser(username, password) {
    if (typeof username !== 'string' || typeof password !== 'string') {
      verifyDummyPassword(password)
      return null
    }
    const cleanUsername = username.trim()
    const row = cleanUsername ? this.stmt.findUserByUsername.get(cleanUsername) : undefined
    if (!row) {
      verifyDummyPassword(password)
      return null
    }
    const ok = verifyPassword(password, row.password_hash)
    if (!ok || !row.is_active) return null
    this.stmt.touchLastLogin.run(nowIso(), row.id)
    return {
      id: Number(row.id),
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      isActive: Boolean(row.is_active),
      isBuiltin: Boolean(row.is_builtin),
    }
  }

  createSession({ userId, ip = '', userAgent = '', ttlMs }) {
    const token = generateToken(32)
    const tokenHash = sha256Hex(token)
    const csrfToken = generateToken(24)
    const now = Date.now()
    const expiresAt = now + ttlMs
    this.stmt.insertSession.run(
      tokenHash,
      userId,
      csrfToken,
      String(ip).slice(0, 128),
      String(userAgent).slice(0, 256),
      new Date(now).toISOString(),
      expiresAt,
      now,
    )
    return { token, tokenHash, csrfToken, expiresAt }
  }

  getSession(rawToken) {
    if (typeof rawToken !== 'string' || rawToken.length < 16) return null
    const tokenHash = sha256Hex(rawToken)
    const now = Date.now()
    const row = this.stmt.getSession.get(tokenHash, now)
    if (!row) return null
    if (now - row.last_seen_at > LAST_SEEN_THROTTLE_MS) {
      this.stmt.touchSession.run(now, tokenHash)
    }
    return {
      tokenHash: row.token_hash,
      csrfToken: row.csrf_token,
      expiresAt: row.expires_at,
      user: {
        id: Number(row.user_id),
        username: row.username,
        displayName: row.display_name,
        role: row.role,
        isActive: Boolean(row.is_active),
        isBuiltin: Boolean(row.is_builtin),
      },
    }
  }

  deleteSessionByToken(rawToken) {
    if (typeof rawToken !== 'string' || rawToken.length === 0) return null
    const tokenHash = sha256Hex(rawToken)
    this.stmt.deleteSession.run(tokenHash)
    return tokenHash
  }

  deleteSessionsByUserId(userId, exceptTokenHash = null) {
    const hashes = this.stmt.listSessionHashesByUser
      .all(userId)
      .map((r) => r.token_hash)
      .filter((h) => !exceptTokenHash || h !== exceptTokenHash)
    if (exceptTokenHash) {
      this.stmt.deleteOtherSessionsByUser.run(userId, exceptTokenHash)
    } else {
      this.stmt.deleteSessionsByUser.run(userId)
    }
    return hashes
  }

  pruneExpiredSessions() {
    this.stmt.pruneExpiredSessions.run(Date.now())
  }

  listUsers() {
    const rows = this.stmt.listUsers.all(Date.now())
    return rows.map((row) => ({
      id: Number(row.id),
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      isActive: Boolean(row.is_active),
      isBuiltin: Boolean(row.is_builtin),
      activeSessions: Number(row.active_sessions),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastLoginAt: row.last_login_at,
    }))
  }

  findUserById(id) {
    const row = this.stmt.findUserById.get(id)
    if (!row) return null
    return {
      id: Number(row.id),
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      isActive: Boolean(row.is_active),
      isBuiltin: Boolean(row.is_builtin),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastLoginAt: row.last_login_at,
    }
  }

  createUser({ username, displayName = '', password, role = 'user' }) {
    const cleanUsername = validateUsername(username)
    const cleanDisplayName = validateDisplayName(displayName)
    validatePassword(password)
    const cleanRole = validateRole(role)
    const now = nowIso()

    if (this.stmt.findUserByUsername.get(cleanUsername)) {
      throw new AuthValidationError(`用户名 "${cleanUsername}" 已存在`, 409)
    }

    const res = this.stmt.insertUser.run(
      cleanUsername,
      cleanDisplayName,
      hashPassword(password),
      cleanRole,
      0,
      now,
      now,
    )
    return this.findUserById(Number(res.lastInsertRowid))
  }

  updateUser(id, patch, actorUserId) {
    const target = this.stmt.findUserById.get(id)
    if (!target) {
      throw new AuthValidationError('用户不存在', 404)
    }

    const nextDisplayName = patch.displayName !== undefined
      ? validateDisplayName(patch.displayName)
      : target.display_name
    const nextRole = patch.role !== undefined ? validateRole(patch.role) : target.role
    const nextActive = patch.isActive !== undefined ? Boolean(patch.isActive) : Boolean(target.is_active)

    if (Number(target.id) === Number(actorUserId)) {
      if (!nextActive) {
        throw new AuthValidationError('不能禁用当前正在登录的管理员账号', 400)
      }
      if (nextRole !== 'admin') {
        throw new AuthValidationError('不能取消当前正在登录账号的管理员权限', 400)
      }
    }

    const wasActiveAdmin = target.role === 'admin' && Boolean(target.is_active)
    const staysActiveAdmin = nextRole === 'admin' && nextActive
    if (wasActiveAdmin && !staysActiveAdmin) {
      const { count } = this.stmt.countActiveAdmins.get()
      if (Number(count) <= 1) {
        throw new AuthValidationError('系统至少需要保留一个启用状态的管理员账号', 400)
      }
    }

    this.stmt.updateUser.run(nextDisplayName, nextRole, nextActive ? 1 : 0, nowIso(), target.id)
    const revokedTokenHashes = !nextActive ? this.deleteSessionsByUserId(target.id) : []
    return {
      user: this.findUserById(Number(target.id)),
      revokedSessions: !nextActive,
      revokedTokenHashes,
    }
  }

  changeOwnPassword(userId, currentPassword, newPassword, keepTokenHash) {
    const target = this.stmt.findUserById.get(userId)
    if (!target) {
      throw new AuthValidationError('用户不存在', 404)
    }
    if (!verifyPassword(currentPassword, target.password_hash)) {
      throw new AuthValidationError('当前密码不正确', 400)
    }
    validatePassword(newPassword)
    this.stmt.updatePassword.run(hashPassword(newPassword), nowIso(), target.id)
    return this.deleteSessionsByUserId(target.id, keepTokenHash)
  }

  resetUserPassword(id, newPassword) {
    const target = this.stmt.findUserById.get(id)
    if (!target) {
      throw new AuthValidationError('用户不存在', 404)
    }
    validatePassword(newPassword)
    this.stmt.updatePassword.run(hashPassword(newPassword), nowIso(), target.id)
    const revokedTokenHashes = this.deleteSessionsByUserId(target.id)
    return {
      user: this.findUserById(Number(target.id)),
      revokedTokenHashes,
    }
  }

  deleteUser(id, actorUserId) {
    const target = this.stmt.findUserById.get(id)
    if (!target) {
      throw new AuthValidationError('用户不存在', 404)
    }
    if (Number(target.id) === Number(actorUserId)) {
      throw new AuthValidationError('不能删除当前正在登录的账号', 400)
    }
    if (target.role === 'admin' && Boolean(target.is_active)) {
      const { count } = this.stmt.countActiveAdmins.get()
      if (Number(count) <= 1) {
        throw new AuthValidationError('不能删除系统最后一个启用状态的管理员账号', 400)
      }
    }
    const revokedTokenHashes = this.stmt.listSessionHashesByUser.all(target.id).map((r) => r.token_hash)
    this.stmt.deleteUser.run(target.id)
    return {
      id: Number(target.id),
      username: target.username,
      revokedTokenHashes,
    }
  }

  logAudit({ actorUsername = '', action, targetUsername = '', ip = '', detail = '' }) {
    this.stmt.insertAudit.run(
      String(actorUsername).slice(0, 64),
      String(action).slice(0, 64),
      String(targetUsername).slice(0, 64),
      String(ip).slice(0, 128),
      String(detail).slice(0, 256),
      nowIso(),
    )
    this.stmt.pruneAudit.run(MAX_AUDIT_ROWS)
  }

  listAuditLogs(limit = 50) {
    const bounded = Math.max(1, Math.min(200, Number(limit) || 50))
    return this.stmt.listAudit.all(bounded).map((row) => ({
      id: Number(row.id),
      actorUsername: row.actor_username,
      action: row.action,
      targetUsername: row.target_username,
      ip: row.ip,
      detail: row.detail,
      createdAt: row.created_at,
    }))
  }

  close() {
    this.db.close()
  }
}
