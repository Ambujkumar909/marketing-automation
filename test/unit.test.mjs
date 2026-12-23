import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

process.env.APP_SECRET ||= randomBytes(32).toString('base64')
process.env.DATABASE_URL ||= 'postgres://unused'
const sec = await import('../src/security.mjs')
const { zonedTime, nextSlots } = await import('../src/modules/intelligence.mjs')
const { can, outranks } = await import('../src/modules/rbac.mjs')

test('TOTP matches RFC 6238 vector', () => {
  const secret = Buffer.from('12345678901234567890')
  assert.equal(sec.totpAt(secret, Math.floor(59 / 30)), '287082')
  assert.equal(sec.totpAt(secret, Math.floor(1111111109 / 30)), '081804')
  assert.equal(sec.verifyTotp(secret, '287082', 0, 59_000), 1)
  assert.equal(sec.verifyTotp(secret, '287082', 1, 59_000), 0, 'replay blocked')
})

test('credential encryption round-trips and detects tampering', () => {
  const box = sec.encrypt({ token: 'abc' })
  assert.deepEqual(sec.decrypt(box), { token: 'abc' })
  box[box.length - 1] ^= 1
  assert.throws(() => sec.decrypt(box))
})

test('password hashing and policy', async () => {
  const h = await sec.hashPassword('correct horse battery')
  assert.ok(await sec.verifyPassword('correct horse battery', h))
  assert.ok(!(await sec.verifyPassword('wrong horse battery', h)))
  assert.ok(sec.passwordProblem('short'))
  assert.ok(sec.passwordProblem('password1234'))
  assert.ok(sec.passwordProblem('jane.doe-secret-1', 'jane.doe@x.com'))
  assert.equal(sec.passwordProblem('violet-anchor-meadow-42'), null)
})

test('signed URLs', () => {
  const s = sec.sign('a.1')
  assert.ok(sec.signedOk('a.1', s))
  assert.ok(!sec.signedOk('a.2', s))
})

test('rate limiter window', () => {
  const k = 't' + Math.random()
  for (let i = 0; i < 3; i++) assert.equal(sec.limited(k, 3), 0)
  assert.ok(sec.limited(k, 3) > 0)
})

test('zoned time handles offsets and DST', () => {
  assert.equal(zonedTime(2026, 0, 15, 18, 'Asia/Kolkata').toISOString(), '2026-01-15T12:30:00.000Z')
  assert.equal(zonedTime(2026, 6, 1, 9, 'America/New_York').toISOString(), '2026-07-01T13:00:00.000Z')
  assert.equal(zonedTime(2026, 0, 1, 9, 'America/New_York').toISOString(), '2026-01-01T14:00:00.000Z')
})

test('nextSlots yields future times on the requested weekdays', () => {
  const from = new Date('2026-12-21T00:00:00Z') // Monday
  const out = nextSlots([{ dow: 2, hour: 18 }, { dow: 5, hour: 9 }], 4, from, 'Asia/Kolkata')
  assert.equal(out.length, 4)
  const days = out.map((d) => new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Asia/Kolkata' }).format(d))
  assert.deepEqual(days, ['Tue', 'Fri', 'Tue', 'Fri'])
  assert.ok(out.every((d) => d > from))
})

test('RBAC matrix', () => {
  assert.ok(can('owner', 'org.delete'))
  assert.ok(!can('admin', 'org.delete'))
  assert.ok(can('manager', 'content.approve'))
  assert.ok(!can('creator', 'content.approve'))
  assert.ok(can('creator', 'content.create'))
  assert.ok(!can('analyst', 'content.create'))
  assert.ok(can('viewer', 'analytics.view'))
  assert.ok(!can('viewer', 'inbox.view'))
  assert.ok(outranks('admin', 'manager') && !outranks('admin', 'owner'))
})

test('rate limits: a clock set back an hour does not lock anyone out', () => {
  const k = 'back' + Math.random()
  const t0 = Date.now()
  for (let i = 0; i < 6; i++) assert.equal(sec.limited(k, 60, 60_000, t0), 0)
  assert.equal(sec.limited(k, 60, 60_000, t0 - 3600_000), 0)
})

test('token bucket: burst up to capacity, then exact continuous refill', () => {
  const k = 'tb' + Math.random()
  const t0 = 1_000_000
  for (let i = 0; i < 6; i++) assert.equal(sec.limited(k, 6, 60_000, t0), 0)
  assert.equal(sec.limited(k, 6, 60_000, t0), 10, 'one token every 10s')
  assert.equal(sec.limited(k, 6, 60_000, t0 + 9_000), 1)
  assert.equal(sec.limited(k, 6, 60_000, t0 + 10_000), 0, 'refilled exactly one token')
  assert.ok(sec.limited(k, 6, 60_000, t0 + 10_001) > 0)
  // Idle long enough and capacity is restored but never exceeded.
  for (let i = 0; i < 6; i++) assert.equal(sec.limited(k, 6, 60_000, t0 + 3_600_000), 0)
  assert.ok(sec.limited(k, 6, 60_000, t0 + 3_600_000) > 0)
})
