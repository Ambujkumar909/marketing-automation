import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { boot, signup, mail, PASSWORD } from './helpers.mjs'

let env
before(async () => (env = await boot()))
after(() => env.close())

const lastLink = (kind) => {
  const m = [...mail].reverse().find((x) => x.text.includes('/' + kind + '?token='))
  return new URL(m.text.match(/https?:\/\/\S+/)[0]).searchParams.get('token')
}

test('signup creates user, workspace and owner session', async () => {
  const c = env.client()
  const s = await signup(c, 'owner@acme.test', 'Acme Foods')
  assert.equal(s.user.email, 'owner@acme.test')
  assert.equal(s.org.name, 'Acme Foods')
  assert.equal(s.org.role, 'owner')
  assert.ok(s.permissions.includes('members.manage'))
  assert.match(c.cookie, /^relay-\d+=/)
  const me = await c.get('/api/v1/session')
  assert.equal(me.data.user.email, 'owner@acme.test')
})

test('workspace takes regional defaults from signup and accepts modern time zone names', async () => {
  const c = env.client()
  const r = await c.post('/api/v1/auth/signup', { name: 'Asha', email: 'asha@acme.test', password: PASSWORD, orgName: 'Chai Co', timezone: 'Asia/Kolkata', currency: 'INR', locale: 'en-IN' })
  assert.equal(r.status, 201)
  let o = (await c.get('/api/v1/org')).data
  assert.deepEqual([o.timezone, o.currency, o.locale], ['Asia/Kolkata', 'INR', 'en-IN'])
  const junk = await c.post('/api/v1/orgs', { name: 'Second', timezone: 'Mars/Base', currency: 'XYZ1', locale: 'x'.repeat(50) })
  assert.equal(junk.status, 201, 'bad regional hints fall back to defaults instead of failing')
  o = (await c.get('/api/v1/org')).data
  assert.deepEqual([o.timezone, o.currency], ['UTC', 'USD'])
  assert.equal((await c.put('/api/v1/org', { name: 'Second', timezone: 'Europe/Kyiv', currency: 'UAH', locale: 'en-GB' })).status, 200)
  assert.equal((await c.put('/api/v1/org', { name: 'Second', timezone: 'Mars/Base', currency: 'UAH', locale: 'en-GB' })).status, 400)
})

test('signup validation: weak password, bad email, duplicate account', async () => {
  const c = env.client()
  let r = await c.post('/api/v1/auth/signup', { name: 'x', email: 'x@acme.test', password: 'short', orgName: 'X' })
  assert.equal(r.status, 400)
  assert.equal(r.data.error.fields.password, 'weak')
  r = await c.post('/api/v1/auth/signup', { name: 'x', email: 'not-an-email', password: PASSWORD, orgName: 'X' })
  assert.equal(r.status, 400)
  r = await c.post('/api/v1/auth/signup', { name: 'x', email: 'owner@acme.test', password: PASSWORD, orgName: 'X' })
  assert.equal(r.status, 409)
  assert.ok(r.data.requestId)
})

test('signin: generic errors, lockout after five failures, then success after unlock', async () => {
  const c = env.client()
  await signup(c, 'lock@acme.test')
  const bad = env.client()
  let r = await bad.post('/api/v1/auth/signin', { email: 'nobody@acme.test', password: 'whatever-whatever' })
  assert.equal(r.status, 401)
  const unknownMsg = r.data.error.message
  r = await bad.post('/api/v1/auth/signin', { email: 'lock@acme.test', password: 'wrong-password-1' })
  assert.equal(r.status, 401)
  assert.equal(r.data.error.message, unknownMsg, 'no account enumeration')
  for (let i = 0; i < 4; i++) await bad.post('/api/v1/auth/signin', { email: 'lock@acme.test', password: 'wrong-password-1' })
  r = await bad.post('/api/v1/auth/signin', { email: 'lock@acme.test', password: PASSWORD })
  assert.equal(r.status, 423)
  await env.superDb`update users set locked_until = null where email = 'lock@acme.test'`
  r = await bad.post('/api/v1/auth/signin', { email: 'lock@acme.test', password: PASSWORD })
  assert.equal(r.status, 200)
  assert.equal(r.data.user.email, 'lock@acme.test')
})

test('CSRF, content type and host protections', async () => {
  const c = env.client()
  await signup(c, 'csrf@acme.test')
  let r = await c.put('/api/v1/brand', { name: 'x' }, { origin: 'https://evil.example' })
  assert.equal(r.status, 403)
  assert.equal(r.data.error.code, 'bad_origin')
  r = await c.raw('PUT', '/api/v1/brand', 'name=x', { 'content-type': 'application/x-www-form-urlencoded' })
  assert.equal(r.status, 415)
  const { request } = await import('node:http')
  const status = await new Promise((ok) => request({ port: env.port, path: '/api/v1/session', headers: { host: 'evil.example' } }, (res) => ok(res.statusCode)).end())
  assert.equal(status, 421, 'DNS-rebinding host rejected')
})

test('security headers and compression', async () => {
  const res = await fetch(`http://127.0.0.1:${env.port}/`, { headers: { 'accept-encoding': 'br' } })
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/)
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
  const etag = res.headers.get('etag')
  const again = await fetch(`http://127.0.0.1:${env.port}/`, { headers: { 'if-none-match': etag } })
  assert.equal(again.status, 304)
})

test('password reset revokes sessions; change password needs current one', async () => {
  const c = env.client()
  await signup(c, 'reset@acme.test')
  const anon = env.client()
  const r = await anon.post('/api/v1/auth/forgot', { email: 'reset@acme.test' })
  assert.equal(r.status, 202)
  const unknown = await anon.post('/api/v1/auth/forgot', { email: 'ghost@acme.test' })
  assert.equal(unknown.status, 202, 'same response for unknown emails')
  const token = lastLink('reset')
  assert.equal((await anon.post('/api/v1/auth/reset', { token, password: 'new-strong-password-9' })).status, 200)
  assert.equal((await anon.post('/api/v1/auth/reset', { token, password: 'another-strong-pass-9' })).status, 400, 'token single use')
  assert.equal((await c.get('/api/v1/org')).status, 401, 'old session revoked')
  const fresh = env.client()
  assert.equal((await fresh.post('/api/v1/auth/signin', { email: 'reset@acme.test', password: 'new-strong-password-9' })).status, 200)
  assert.equal((await fresh.post('/api/v1/auth/password', { current: 'wrong', password: 'x'.repeat(14) })).status, 400)
})

test('two-factor: enable, sign in with TOTP, recovery code works once', async () => {
  const { totpAt } = await import('../src/security.mjs')
  const c = env.client()
  await signup(c, 'mfa@acme.test')
  const setup = await c.post('/api/v1/auth/totp/setup')
  const secret = Buffer.from(
    setup.data.secret
      .replace(/ /g, '')
      .split('')
      .map((ch) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch).toString(2).padStart(5, '0'))
      .join('')
      .match(/.{8}/g)
      .map((b) => parseInt(b, 2)),
  )
  const step = Math.floor(Date.now() / 30000)
  assert.equal((await c.post('/api/v1/auth/totp/enable', { code: '000000' })).status, 400)
  const en = await c.post('/api/v1/auth/totp/enable', { code: totpAt(secret, step) })
  assert.equal(en.status, 200)
  assert.equal(en.data.recoveryCodes.length, 10)

  const d = env.client()
  const r = await d.post('/api/v1/auth/signin', { email: 'mfa@acme.test', password: PASSWORD })
  assert.equal(r.data.mfaRequired, true)
  assert.equal((await d.get('/api/v1/org')).status, 401, 'no access before second factor')
  assert.equal((await d.post('/api/v1/auth/mfa', { code: totpAt(secret, step) })).status, 401, 'replayed code rejected')
  const ok = await d.post('/api/v1/auth/mfa', { code: en.data.recoveryCodes[0] })
  assert.equal(ok.status, 200)
  assert.equal((await d.get('/api/v1/org')).status, 200)

  const e = env.client()
  await e.post('/api/v1/auth/signin', { email: 'mfa@acme.test', password: PASSWORD })
  assert.equal((await e.post('/api/v1/auth/mfa', { code: en.data.recoveryCodes[0] })).status, 401, 'recovery code single use')
})

test('sessions can be listed and revoked', async () => {
  const a = env.client()
  await signup(a, 'sess@acme.test')
  const b = env.client()
  await b.post('/api/v1/auth/signin', { email: 'sess@acme.test', password: PASSWORD })
  const list = await a.get('/api/v1/auth/sessions')
  assert.equal(list.data.length, 2)
  const other = list.data.find((s) => !s.current)
  assert.equal((await a.del('/api/v1/auth/sessions/' + other.id)).status, 204)
  assert.equal((await b.get('/api/v1/org')).status, 401)
})

test('RBAC: invitations, role limits and permission checks', async () => {
  const owner = env.client()
  await signup(owner, 'boss@team.test', 'Team Co')
  const inv = await owner.post('/api/v1/invites', { email: 'viewer@team.test', role: 'viewer' })
  assert.equal(inv.status, 201)
  const token = new URL(inv.data.link).searchParams.get('token')
  const preview = await env.client().post('/api/v1/invites/preview', { token })
  assert.equal(preview.data.org, 'Team Co')
  const viewer = env.client()
  const joined = await viewer.post('/api/v1/invites/accept', { token, name: 'Vee', password: PASSWORD })
  assert.equal(joined.status, 200)
  assert.equal(joined.data.org.role, 'viewer')
  assert.equal((await viewer.get('/api/v1/analytics/dashboard?range=30')).status, 200)
  assert.equal((await viewer.put('/api/v1/brand', { name: 'Nope' })).status, 403)
  assert.equal((await viewer.get('/api/v1/audit')).status, 403)
  assert.equal((await viewer.post('/api/v1/invites', { email: 'x@team.test', role: 'admin' })).status, 403)

  // Admin cannot promote anyone to owner or touch an owner.
  const adminInv = await owner.post('/api/v1/invites', { email: 'admin@team.test', role: 'admin' })
  const admin = env.client()
  await admin.post('/api/v1/invites/accept', { token: new URL(adminInv.data.link).searchParams.get('token'), name: 'Ad', password: PASSWORD })
  const mr = await admin.get('/api/v1/members')
  assert.equal(mr.status, 200, JSON.stringify(mr.data))
  const members = mr.data
  const boss = members.find((m) => m.email === 'boss@team.test')
  const vee = members.find((m) => m.email === 'viewer@team.test')
  assert.equal((await admin.put('/api/v1/members/' + boss.id, { role: 'viewer' })).status, 403)
  assert.equal((await admin.put('/api/v1/members/' + vee.id, { role: 'owner' })).status, 403)
  assert.equal((await admin.put('/api/v1/members/' + vee.id, { role: 'creator' })).status, 200)
  // Last owner cannot leave.
  assert.equal((await owner.del('/api/v1/members/' + boss.id)).status, 400)
})

test('tenant isolation: row-level security hides other workspaces', async () => {
  const a = env.client()
  await signup(a, 'a@iso.test', 'Org A')
  const b = env.client()
  await signup(b, 'b@iso.test', 'Org B')
  const asset = await a.post('/api/v1/assets', { title: 'Secret', kind: 'image', url: 'https://cdn.example.com/a.jpg' })
  assert.equal(asset.status, 201)
  assert.equal((await b.get('/api/v1/assets')).data.length, 0)
  assert.equal((await b.get(`/api/v1/assets/${asset.data.id}/file`)).status, 404)
  assert.equal((await b.del(`/api/v1/assets/${asset.data.id}`)).status, 404)
  // Even raw queries without a tenant context see nothing.
  const rows = await env.sql`select count(*)::int n from assets`
  assert.equal(rows[0].n, 0)
})

test('audit log: recorded, hash chain verifies, append-only, CSV export', async () => {
  const c = env.client()
  await signup(c, 'audit@acme.test', 'Audited')
  await c.put('/api/v1/brand', { name: 'Audited', voice: 'Warm' })
  const list = await c.get('/api/v1/audit')
  assert.ok(list.data.items.some((x) => x.action === 'brand.updated'))
  assert.ok(list.data.items.some((x) => x.action === 'auth.signup'))
  const v = (await c.get('/api/v1/audit/verify')).data
  assert.equal(v.ok, true)
  assert.ok(v.checked >= 2, 'verification walks real rows')
  // The database enforces tenancy on the audit trail: no context sees nothing, another workspace sees nothing.
  assert.equal((await env.sql`select count(*)::int n from audit_log`)[0].n, 0)
  const other = env.client()
  const o = await signup(other, 'nosy@acme.test', 'Nosy')
  const { tenant } = await import('../src/db.mjs')
  const seen = await tenant(env.sql, o.org.id, (tx) => tx`select distinct org_id from audit_log`)
  assert.deepEqual(seen.map((r) => r.org_id), [o.org.id])
  await assert.rejects(env.superDb`update audit_log set action = 'x'`, /append-only/)
  await assert.rejects(env.superDb`delete from audit_log`, /append-only/)
  const csv = await c.get('/api/v1/audit/export')
  assert.match(csv.data, /^id,time,actor,action/)
  // Tampering detection: bypass the trigger as superuser and check verification fails.
  await env.superDb`alter table audit_log disable trigger audit_no_update`
  await env.superDb`update audit_log set meta = '{"x":1}' where action = 'brand.updated'`
  await env.superDb`alter table audit_log enable trigger audit_no_update`
  assert.equal((await c.get('/api/v1/audit/verify')).data.ok, false)
})

test('shared token bucket is atomic under concurrent requests (multi-replica safe)', async () => {
  const { limitedShared } = await import('../src/security.mjs')
  const scale = Number(process.env.RATE_LIMIT_SCALE || 1)
  const key = 'race:' + Math.random()
  const results = await Promise.all(Array.from({ length: 40 }, () => limitedShared(env.sql, key, 20 / scale, 3600_000)))
  assert.equal(results.filter((w) => w === 0).length, 20, 'exactly capacity requests admitted')
  assert.ok(results.filter((w) => w > 0).every((w) => w >= 1))
})
