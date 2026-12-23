import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto'
import { promisify } from 'node:util'
import { config } from './config.mjs'

const derive = promisify(scrypt)
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const key = (purpose) => Buffer.from(hkdfSync('sha256', config.secret, Buffer.alloc(0), purpose, 32))
const encKey = key('relay:credentials')
const signKey = key('relay:signing')

export const sha256 = (data) => createHash('sha256').update(data).digest()
export const token = () => randomBytes(32).toString('base64url')

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const hash = await derive(password.normalize('NFKC'), salt, 64, SCRYPT)
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`
}

export async function verifyPassword(password, stored) {
  const [alg, N, r, p, salt, hash] = stored.split('$')
  if (alg !== 'scrypt') return false
  const expected = Buffer.from(hash, 'base64')
  const actual = await derive(password.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  })
  return timingSafeEqual(expected, actual)
}
// Used for unknown emails so response time does not reveal which accounts exist.
export const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'))

const COMMON = new Set(
  'password123 password1234 123456789012 qwertyuiopas iloveyou1234 letmein12345 welcome12345 administrator changeme1234 passwordpassword'.split(' '),
)
export function passwordProblem(password, email = '') {
  if (typeof password !== 'string' || password.length < 12) return 'Use at least 12 characters.'
  if (password.length > 256) return 'Use at most 256 characters.'
  const lower = password.toLowerCase()
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) return 'This password is too common.'
  const local = email.split('@')[0]?.toLowerCase()
  if (local && local.length >= 4 && lower.includes(local)) return 'Do not include your email in your password.'
  return null
}

// AES-256-GCM for stored platform credentials. Layout: iv(12) | tag(16) | ciphertext.
export function encrypt(obj) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', encKey, iv)
  const body = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body])
}
export function decrypt(buf) {
  const d = createDecipheriv('aes-256-gcm', encKey, buf.subarray(0, 12))
  d.setAuthTag(buf.subarray(12, 28))
  return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'))
}

// Short-lived signed URLs, e.g. so a social platform can fetch one media file.
export function sign(value) {
  return createHmac('sha256', signKey).update(value).digest('base64url')
}
export function signedOk(value, sig) {
  const expected = Buffer.from(sign(value))
  const given = Buffer.from(String(sig))
  return expected.length === given.length && timingSafeEqual(expected, given)
}

// RFC 6238 TOTP (SHA-1, 6 digits, 30 s), compatible with common authenticator apps.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function base32(buf) {
  let bits = 0,
    value = 0,
    out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}
export function totpAt(secret, step) {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(step))
  const h = createHmac('sha1', secret).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
// Returns the matched step (to block replay) or 0.
export function verifyTotp(secret, code, lastStep, now = Date.now()) {
  if (!/^\d{6}$/.test(String(code))) return 0
  const current = Math.floor(now / 30000)
  for (const step of [current - 1, current, current + 1]) {
    if (step > lastStep && timingSafeEqual(Buffer.from(totpAt(secret, step)), Buffer.from(String(code)))) return step
  }
  return 0
}

// Token buckets. capacity = max, refilled continuously at max/window, so bursts are allowed up to
// capacity and the sustained rate is exact (no fixed-window edge doubling).
// take(): in-process, O(1), LRU-bounded; used on the hot path (per-IP flood, per-user).
// takeShared(): one atomic Postgres statement, correct across replicas; used for named limits.
const SCALE = Number(process.env.RATE_LIMIT_SCALE || 1)
const MAX_KEYS = 100_000
const buckets = new Map()

export function limited(key, max, windowMs = 60_000, now = Date.now()) {
  const cap = max * SCALE
  const rate = cap / windowMs
  let b = buckets.get(key)
  if (b) {
    buckets.delete(key) // re-insert below keeps Map order = least recently used first
    b.tokens = Math.min(cap, b.tokens + Math.max(0, now - b.at) * rate) // a clock set back must not take tokens away
    b.at = now
  } else {
    b = { tokens: cap, at: now }
    if (buckets.size >= MAX_KEYS) buckets.delete(buckets.keys().next().value)
  }
  buckets.set(key, b)
  if (b.tokens >= 1) {
    b.tokens -= 1
    return 0
  }
  return Math.max(1, Math.ceil((1 - b.tokens) / rate / 1000))
}

export async function limitedShared(sql, key, max, windowMs = 60_000) {
  const cap = max * SCALE
  const rate = cap / (windowMs / 1000) // tokens per second
  const [b] = await sql`
    insert into rate_buckets as b (key, tokens, ok, at) values (${key}, ${cap - 1}, true, clock_timestamp())
    on conflict (key) do update set
      tokens = least(${cap}::float8, b.tokens + greatest(0, extract(epoch from clock_timestamp() - b.at)) * ${rate}::float8)
             - (least(${cap}::float8, b.tokens + greatest(0, extract(epoch from clock_timestamp() - b.at)) * ${rate}::float8) >= 1)::int,
      ok = least(${cap}::float8, b.tokens + greatest(0, extract(epoch from clock_timestamp() - b.at)) * ${rate}::float8) >= 1,
      at = clock_timestamp()
    returning tokens, ok`
  return b.ok ? 0 : Math.max(1, Math.ceil((1 - b.tokens) / rate))
}
