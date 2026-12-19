import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEY_LEN = 64
const SALT_LEN = 16

const SCRYPT_HASH_PATTERN = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([0-9a-f]+)\$([0-9a-f]+)$/

// Precomputed dummy hash to equalize verification timing when a username does not exist.
const DUMMY_HASH = hashPassword('dsh-gateway-timing-equalizer-placeholder')

export function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string')
  }
  const salt = randomBytes(SALT_LEN)
  const derived = scryptSync(password, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  })
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`
}

export function isValidScryptHash(value) {
  if (typeof value !== 'string') return false
  const match = SCRYPT_HASH_PATTERN.exec(value)
  if (!match) return false
  const N = Number(match[1])
  const r = Number(match[2])
  const p = Number(match[3])
  return N >= 1024 && N <= 131072 && r >= 1 && r <= 32 && p >= 1 && p <= 8
}

export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false
  const match = SCRYPT_HASH_PATTERN.exec(storedHash)
  if (!match) return false
  const N = Number(match[1])
  const r = Number(match[2])
  const p = Number(match[3])
  const salt = Buffer.from(match[4], 'hex')
  const expected = Buffer.from(match[5], 'hex')
  if (salt.length === 0 || expected.length === 0) return false
  try {
    const actual = scryptSync(password, salt, expected.length, { N, r, p })
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

export function verifyDummyPassword(password) {
  verifyPassword(typeof password === 'string' ? password : '', DUMMY_HASH)
}

export function generateToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url')
}

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex')
}

export function safeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

export function generateInitialPassword(length = 20) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*'
  const bytes = randomBytes(length * 2)
  let out = ''
  for (let i = 0; i < bytes.length && out.length < length; i++) {
    const idx = bytes[i]
    if (idx < Math.floor(256 / alphabet.length) * alphabet.length) {
      out += alphabet[idx % alphabet.length]
    }
  }
  while (out.length < length) {
    out += alphabet[randomBytes(1)[0] % alphabet.length]
  }
  return out
}
