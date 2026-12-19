import { existsSync, readFileSync } from 'node:fs'
import { isValidScryptHash } from './crypto.js'

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{2,64}$/

function parseBoolean(value, fallback) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false
  }
  return fallback
}

function parseIntInRange(value, fallback, min, max, label) {
  if (value === undefined || value === null || value === '') return fallback
  const num = Number(value)
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`Invalid configuration for ${label}: expected integer between ${min} and ${max}, got ${JSON.stringify(value)}`)
  }
  return num
}

function loadJsonFile(filePath) {
  if (!filePath || !existsSync(filePath)) return {}
  let raw
  try {
    raw = readFileSync(filePath, 'utf8')
  } catch (error) {
    throw new Error(`Failed to read AUTH_CONFIG_FILE "${filePath}": ${error.message}`)
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`Failed to parse AUTH_CONFIG_FILE "${filePath}" as JSON: ${error.message}`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`AUTH_CONFIG_FILE "${filePath}" must contain a JSON object`)
  }
  return parsed
}

function pick(env, file, envKey, filePath, fallback) {
  if (env[envKey] !== undefined && env[envKey] !== '') return env[envKey]
  let cur = file
  for (const key of filePath) {
    if (cur && typeof cur === 'object' && key in cur) cur = cur[key]
    else {
      cur = undefined
      break
    }
  }
  return cur !== undefined && cur !== null && cur !== '' ? cur : fallback
}

export function loadConfig(env = process.env) {
  const defaultConfigPath = '/data/auth/config.json'
  const explicitConfigPath = env.AUTH_CONFIG_FILE
  const configFilePath = explicitConfigPath || (existsSync(defaultConfigPath) ? defaultConfigPath : '')

  if (explicitConfigPath && !existsSync(explicitConfigPath)) {
    throw new Error(`AUTH_CONFIG_FILE "${explicitConfigPath}" does not exist`)
  }

  const fileCfg = loadJsonFile(configFilePath)

  const adminUsername = String(pick(env, fileCfg, 'ADMIN_USERNAME', ['admin', 'username'], 'admin')).trim()
  if (!USERNAME_PATTERN.test(adminUsername)) {
    throw new Error(`Invalid ADMIN_USERNAME "${adminUsername}": must match ${USERNAME_PATTERN}`)
  }

  const hasEnvPassword = env.ADMIN_PASSWORD !== undefined && env.ADMIN_PASSWORD !== ''
  const hasEnvPasswordHash = env.ADMIN_PASSWORD_HASH !== undefined && env.ADMIN_PASSWORD_HASH !== ''
  const adminPassword = hasEnvPassword
    ? env.ADMIN_PASSWORD
    : hasEnvPasswordHash
      ? undefined
      : pick(env, fileCfg, 'ADMIN_PASSWORD', ['admin', 'password'], undefined)
  const adminPasswordHash = hasEnvPasswordHash
    ? env.ADMIN_PASSWORD_HASH
    : hasEnvPassword
      ? undefined
      : pick(env, fileCfg, 'ADMIN_PASSWORD_HASH', ['admin', 'passwordHash'], undefined)

  if (adminPasswordHash !== undefined && !isValidScryptHash(String(adminPasswordHash))) {
    throw new Error('Invalid ADMIN_PASSWORD_HASH format: expected scrypt$<N>$<r>$<p>$<saltHex>$<hashHex>')
  }

  const cookieSecureRaw = String(pick(env, fileCfg, 'COOKIE_SECURE', ['session', 'cookieSecure'], 'auto')).trim().toLowerCase()
  const cookieSecure = ['auto', 'true', 'false'].includes(cookieSecureRaw) ? cookieSecureRaw : 'auto'

  const port = parseIntInRange(pick(env, fileCfg, 'PORT', ['server', 'port'], 8080), 8080, 0, 65535, 'PORT')
  const dshInternalPort = parseIntInRange(
    pick(env, fileCfg, 'DSH_INTERNAL_PORT', ['dsh', 'internalPort'], 3080),
    3080,
    1,
    65535,
    'DSH_INTERNAL_PORT',
  )

  const publicUrlRaw = pick(env, fileCfg, 'PUBLIC_URL', ['dsh', 'publicUrl'], '')
  let publicUrl = ''
  if (publicUrlRaw) {
    try {
      const parsed = new URL(String(publicUrlRaw))
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('must use http:// or https://')
      }
      publicUrl = parsed.href
    } catch (error) {
      throw new Error(`Invalid PUBLIC_URL "${publicUrlRaw}": ${error.message}`)
    }
  }

  return {
    configFilePath: configFilePath || null,
    host: String(pick(env, fileCfg, 'HOST', ['server', 'host'], '0.0.0.0')),
    port,
    trustProxy: parseBoolean(pick(env, fileCfg, 'TRUST_PROXY', ['server', 'trustProxy'], false), false),
    showAuthBar: parseBoolean(pick(env, fileCfg, 'SHOW_AUTH_BAR', ['ui', 'showAuthBar'], true), true),
    appTitle: String(pick(env, fileCfg, 'APP_TITLE', ['ui', 'title'], 'DeepSeek Harness')),

    authDbPath: String(pick(env, fileCfg, 'AUTH_DB_PATH', ['database', 'path'], '/data/auth/users.db')),

    adminUsername,
    adminDisplayName: String(pick(env, fileCfg, 'ADMIN_DISPLAY_NAME', ['admin', 'displayName'], 'Administrator')),
    adminPassword: adminPassword !== undefined ? String(adminPassword) : undefined,
    adminPasswordHash: adminPasswordHash !== undefined ? String(adminPasswordHash) : undefined,
    adminSyncOnStart: parseBoolean(pick(env, fileCfg, 'ADMIN_SYNC_ON_START', ['admin', 'syncOnStart'], false), false),

    sessionTtlHours: parseIntInRange(
      pick(env, fileCfg, 'SESSION_TTL_HOURS', ['session', 'ttlHours'], 168),
      168,
      1,
      24 * 365,
      'SESSION_TTL_HOURS',
    ),
    cookieName: String(pick(env, fileCfg, 'COOKIE_NAME', ['session', 'cookieName'], 'dsh_gw_session')),
    cookieSecure,

    maxLoginAttempts: parseIntInRange(
      pick(env, fileCfg, 'MAX_LOGIN_ATTEMPTS', ['rateLimit', 'maxAttempts'], 10),
      10,
      1,
      1000,
      'MAX_LOGIN_ATTEMPTS',
    ),
    loginWindowMinutes: parseIntInRange(
      pick(env, fileCfg, 'LOGIN_WINDOW_MINUTES', ['rateLimit', 'windowMinutes'], 15),
      15,
      1,
      1440,
      'LOGIN_WINDOW_MINUTES',
    ),

    dshBin: String(pick(env, fileCfg, 'DSH_BIN', ['dsh', 'bin'], '/opt/dsh/bin/run-dsh.sh')),
    dshInternalPort,
    dshWorkspace: String(pick(env, fileCfg, 'DSH_WORKSPACE', ['dsh', 'workspace'], '/workspace')),
    dshHome: String(pick(env, fileCfg, 'DSH_HOME', ['dsh', 'home'], '/data/dsh')),
    dshExtraArgs: String(pick(env, fileCfg, 'DSH_EXTRA_ARGS', ['dsh', 'extraArgs'], '')).trim(),
    publicUrl,
  }
}

export { USERNAME_PATTERN }
