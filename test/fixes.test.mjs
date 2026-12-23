// Regression tests for bugs found in the December 2026 test round. One test per fix.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { boot, signup, PASSWORD } from './helpers.mjs'
import { adapters } from '../src/channels/index.mjs'

let env, a, b, chA, orgA
const DAY = 86400_000
adapters.x.connect = async () => ({ handle: 'acme', externalId: '1', followers: 10 })
adapters.x.profile = async () => ({ handle: 'acme', followers: 10, posts: [] })

before(async () => {
  env = await boot()
  a = env.client()
  b = env.client()
  orgA = (await signup(a, 'a@acme.test', 'Acme')).org.id
  await signup(b, 'b@beta.test', 'Beta')
  chA = (await a.post('/api/v1/channels', { platform: 'x', credentials: { token: 'tok-a' } })).data
})
after(() => env.close())

test('audit chain still verifies after events whose details have several fields', async () => {
  // jsonb reorders object keys; hashing the caller's order broke Verify integrity on the first such event.
  assert.equal((await a.put('/api/v1/org', { name: 'Acme Foods', timezone: 'Asia/Kolkata', currency: 'INR', locale: 'en-IN' })).status, 200)
  assert.equal((await a.put('/api/v1/org/automation', { paused: false, weeklyReport: true })).status, 200)
  assert.equal((await a.post('/api/v1/leads', { contact: 'Priya', value: 10 })).status, 201)
  const v = await a.get('/api/v1/audit/verify')
  assert.deepEqual(v.data, { ok: true, checked: v.data.checked })
  assert.ok(v.data.checked >= 5)
})

test('audit entries written before the fix still verify; tampering is still caught', async () => {
  // Write one entry the way the old code did: meta hashed in insertion order, which jsonb does not keep.
  const sha = (x) => createHash('sha256').update(x).digest()
  const [prev] = await env.superDb`select hash from audit_log where org_id = ${orgA} order by id desc limit 1`
  const row = { org_id: orgA, actor_id: null, action: 'org.updated', target_type: 'org', target_id: orgA, meta: { name: 'Old', timezone: 'UTC', currency: 'USD', locale: 'en-US' }, created_at: new Date().toISOString() }
  const canonical = JSON.stringify([row.org_id, row.actor_id, row.action, row.target_type, row.target_id, row.meta, row.created_at])
  const hash = sha(Buffer.concat([prev.hash, Buffer.from(canonical)]))
  await env.superDb`insert into audit_log ${env.superDb({ ...row, meta: row.meta, prev_hash: prev.hash, hash })}`
  assert.equal((await a.get('/api/v1/audit/verify')).data.ok, true)

  // Same entry shape with a changed value must fail.
  const [last] = await env.superDb`select hash from audit_log where org_id = ${orgA} order by id desc limit 1`
  const forged = { ...row, meta: { name: 'Forged', timezone: 'UTC', currency: 'USD', locale: 'en-US' }, created_at: new Date().toISOString() }
  const fh = sha(Buffer.concat([last.hash, Buffer.from(JSON.stringify([row.org_id, null, row.action, row.target_type, row.target_id, row.meta, forged.created_at]))]))
  await env.superDb`insert into audit_log ${env.superDb({ ...forged, prev_hash: last.hash, hash: fh })}`
  assert.equal((await a.get('/api/v1/audit/verify')).data.ok, false)
})

test('an expired lockout starts a fresh count: one wrong password does not lock the account again', async () => {
  const c = env.client()
  await signup(c, 'lock@acme.test', 'Lock')
  const x = env.client()
  for (let i = 0; i < 5; i++) await x.post('/api/v1/auth/signin', { email: 'lock@acme.test', password: 'wrong-password-1' })
  assert.equal((await x.post('/api/v1/auth/signin', { email: 'lock@acme.test', password: PASSWORD })).status, 423)
  await env.superDb`update users set locked_until = now() - interval '1 second' where email = 'lock@acme.test'`
  assert.equal((await x.post('/api/v1/auth/signin', { email: 'lock@acme.test', password: 'wrong-password-1' })).status, 401)
  assert.equal((await x.post('/api/v1/auth/signin', { email: 'lock@acme.test', password: PASSWORD })).status, 200)
})

test("posts, leads and campaign drafts cannot point at another workspace's media or campaign", async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
  const foreignAsset = (await b.raw('POST', '/api/v1/assets/upload?title=Theirs', jpeg, { 'content-type': 'image/jpeg' })).data.id
  const foreignCampaign = (await b.post('/api/v1/campaigns', { name: 'Theirs' })).data.id
  const ownPost = (await a.post('/api/v1/posts', { action: 'draft', caption: 'ok', channelIds: [chA.id] })).data.ids[0]

  const p1 = await a.post('/api/v1/posts', { action: 'draft', caption: 'x', channelIds: [chA.id], assetId: foreignAsset })
  assert.equal(p1.status, 400)
  const p2 = await a.post('/api/v1/posts', { action: 'draft', caption: 'x', channelIds: [chA.id], campaignId: foreignCampaign })
  assert.equal(p2.status, 400)
  const p3 = await a.put('/api/v1/posts/' + ownPost, { version: 1, caption: 'x', assetId: foreignAsset })
  assert.equal(p3.status, 400)
  const l1 = await a.post('/api/v1/leads', { contact: 'Ravi', campaignId: foreignCampaign })
  assert.equal(l1.status, 400)
  const ownCampaign = (await a.post('/api/v1/campaigns', { name: 'Ours' })).data.id
  const g = await a.post(`/api/v1/campaigns/${ownCampaign}/generate`, { count: 1, writer: 'template', channelIds: [chA.id], assetIds: [foreignAsset] })
  assert.equal(g.status, 400)
  const [{ n }] = await env.superDb`select count(*)::int n from posts where asset_id = ${foreignAsset} or campaign_id = ${foreignCampaign}`
  assert.equal(n, 0, 'nothing in workspace A points at workspace B')
})

test("bulk-approving another workspace's campaign says it does not exist", async () => {
  const theirs = (await b.post('/api/v1/campaigns', { name: 'Hidden' })).data.id
  assert.equal((await a.post(`/api/v1/campaigns/${theirs}/approve`)).status, 404)
})

test('audit log paging rejects nonsense quietly instead of failing with 500', async () => {
  for (const q of ['limit=-5', 'limit=0', 'limit=abc', 'before=abc', 'limit=2.5'])
    assert.equal((await a.get('/api/v1/audit?' + q)).status, 200, q)
})

test('a campaign cannot end before it starts', async () => {
  const r = await a.post('/api/v1/campaigns', { name: 'Backwards', startsAt: '2027-02-10T00:00:00Z', endsAt: '2027-02-01T00:00:00Z' })
  assert.equal(r.status, 400)
  assert.equal(r.data.error.fields.endsAt, 'order')
})

test('updating a lead stage alone keeps its value, notes and campaign', async () => {
  const camp = (await a.post('/api/v1/campaigns', { name: 'Diwali' })).data.id
  const id = (await a.post('/api/v1/leads', { contact: 'Meera', value: 2500, notes: 'Wants 40 packs', campaignId: camp })).data.id
  assert.equal((await a.put('/api/v1/leads/' + id, { stage: 'won' })).status, 200)
  const l = (await a.get('/api/v1/leads')).data.find((x) => x.id === id)
  assert.deepEqual({ stage: l.stage, value: l.value, notes: l.notes, campaign: l.campaign }, { stage: 'won', value: 2500, notes: 'Wants 40 packs', campaign: 'Diwali' })
  assert.equal((await a.put('/api/v1/leads/' + id, { stage: 'won', value: 0, notes: '', campaignId: null })).status, 200)
  const cleared = (await a.get('/api/v1/leads')).data.find((x) => x.id === id)
  assert.deepEqual({ value: cleared.value, notes: cleared.notes, campaign: cleared.campaign }, { value: 0, notes: '', campaign: null })
})

test('Mastodon servers and competitor handles on private networks are refused', async () => {
  const r = await a.post('/api/v1/channels', { platform: 'mastodon', credentials: { server: 'https://127.0.0.1', token: 'x' } })
  assert.equal(r.status, 400)
  assert.match(r.data.error.message, /not reachable from Relay/)
  const k = await a.post('/api/v1/competitors', { platform: 'mastodon', handle: 'spy@localhost.localdomain' })
  assert.equal(k.status, 201)
  const { syncOrg } = await import('../src/worker.mjs')
  await syncOrg(env.sql, orgA)
  const row = (await a.get('/api/v1/competitors')).data.find((x) => x.id === k.data.id)
  assert.match(row.last_error, /could not be found|not reachable/)
})

test('competitor tracking without an own channel says what to connect, in plain English', async () => {
  const k = await b.post('/api/v1/competitors', { platform: 'bluesky', handle: 'rival.bsky.social' })
  assert.equal(k.status, 201)
  const { syncOrg } = await import('../src/worker.mjs')
  const orgB = (await b.get('/api/v1/org')).data.id
  await env.superDb`insert into competitors (org_id, platform, handle) values (${orgB}, 'instagram', 'someone')`
  adapters.bluesky.profile = async (c, handle) => ({ handle, followers: 1, posts: [] })
  await syncOrg(env.sql, orgB)
  const ig = (await b.get('/api/v1/competitors')).data.find((x) => x.platform === 'instagram')
  assert.equal(ig.last_error, 'Connect your own Instagram account in Channels to track this competitor.')
})

// Found by the go-live fuzz round (22 Dec 2026).
test('text with a NUL character is a 400, not a server error', async () => {
  const r = await a.post('/api/v1/leads', { contact: 'Pri\u0000ya' })
  assert.equal(r.status, 400, JSON.stringify(r.data))
  assert.equal((await a.post('/api/v1/posts', { action: 'draft', caption: 'a\u0000b', channelIds: [chA.id] })).status, 400)
})

test('workspace API responses are private to the browser; shared caches never store them', async () => {
  const r = await a.get('/api/v1/org')
  assert.equal(r.headers.get('cache-control'), 'private, no-cache')
  assert.ok(r.headers.get('etag'), 'revalidation still works')
})

test('an oversize body is refused from its declared length, and the connection is closed', { timeout: 5000 }, async () => {
  const { request } = await import('node:http')
  const res = await new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port: env.port, method: 'POST', path: '/api/v1/leads', headers: { origin: 'http://127.0.0.1:' + env.port, cookie: a.cookie, 'content-type': 'application/json', 'content-length': 10 * 1024 * 1024 } }, (r) => { r.resume(); ok(r) })
    req.on('error', fail)
    req.flushHeaders() // send no body: the server must answer from the header alone
  })
  assert.equal(res.statusCode, 413)
  assert.equal(res.headers.connection, 'close')
})

test('on this machine, localhost and 127.0.0.1 both work; other hosts and origins are still refused', async () => {
  const { request } = await import('node:http')
  const status = (host, headers = {}, method = 'GET', path = '/api/v1/org', body) => new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port: env.port, method, path, headers: { host, cookie: a.cookie, ...headers } }, (r) => { r.resume(); ok(r.statusCode) })
    req.on('error', fail)
    req.end(body)
  })
  assert.equal(await status('localhost:' + env.port), 200)
  assert.equal(await status('evil.example'), 421)
  assert.equal(await status('localhost:1'), 421, 'same name, other port')
  const json = { 'content-type': 'application/json' }
  assert.equal(await status('localhost:' + env.port, { ...json, origin: 'http://localhost:' + env.port }, 'POST', '/api/v1/leads', '{"contact":"Loop"}'), 201)
  assert.equal(await status('localhost:' + env.port, { ...json, origin: 'http://evil.example' }, 'POST', '/api/v1/leads', '{"contact":"x"}'), 403)
})

// Found by the owner in the preview (22 Dec 2026): one unreadable login stopped the whole sync with a 500.
test('a channel whose saved login cannot be read is marked for reconnection; everything else still syncs', async () => {
  const c = env.client()
  const org = (await signup(c, 'c@gamma.test', 'Gamma')).org.id
  const good = (await c.post('/api/v1/channels', { platform: 'x', credentials: { token: 'tok-c' } })).data
  const [broken] = await env.superDb`insert into channels (org_id, platform, handle, external_id, credentials)
    values (${org}, 'instagram', 'broken', 'broken', ${Buffer.from([0])}) returning id`
  await env.superDb`update channels set created_at = now() - interval '1 day' where id = ${broken.id}` // synced first
  adapters.bluesky.profile = async (creds, handle) => ({ handle, followers: 7, posts: [] })
  const rival = (await c.post('/api/v1/competitors', { platform: 'bluesky', handle: 'rival.bsky.social' })).data

  const r = await c.post('/api/v1/sync')
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.deepEqual(r.data.failed, { channels: ['Instagram @broken'], competitors: 0 })
  const list = (await c.get('/api/v1/channels')).data
  const bad = list.find((x) => x.id === broken.id)
  assert.deepEqual([bad.status, bad.errorCode], ['error', 'credentials_unreadable'])
  assert.match(bad.lastError, /Reconnect this account/)
  assert.equal(list.find((x) => x.id === good.id).status, 'active')
  assert.equal((await c.get('/api/v1/competitors')).data.find((x) => x.id === rival.id).followers, 7)

  const t = await c.post(`/api/v1/channels/${broken.id}/test`)
  assert.deepEqual([t.status, t.data.status], [200, 'error'])
  const { checkTokens } = await import('../src/worker.mjs')
  await checkTokens(env.sql)
  const [after] = await env.superDb`select token_checked_at from channels where id = ${broken.id}`
  assert.ok(after.token_checked_at)
})

// ---------- Staying signed in and connected ----------
async function channelRow(id) {
  return (await env.superDb`select * from channels where id = ${id}`)[0]
}

test('X access is renewed by itself, once, and the one-time refresh token is replaced', async () => {
  const { decrypt } = await import('../src/security.mjs')
  const { checkTokens, syncOrg } = await import('../src/worker.mjs')
  const c = env.client()
  const org = (await signup(c, 'd@delta.test', 'Delta')).org.id
  const real = adapters.x.refreshToken
  const used = []
  adapters.x.refreshToken = async (x) => {
    used.push(x.refreshToken)
    await new Promise((r) => setTimeout(r, 50))
    return { creds: { ...x, token: 't' + used.length, refreshToken: 'r' + used.length }, expiresAt: new Date(Date.now() + 2 * 3600_000) }
  }
  try {
    const half = await c.post('/api/v1/channels', { platform: 'x', credentials: { token: 't0', clientId: 'id' } })
    assert.equal(half.status, 400)
    const ch = (await c.post('/api/v1/channels', { platform: 'x', credentials: { token: 't0', refreshToken: 'r0', clientId: 'id' } })).data
    assert.deepEqual([ch.autoRenews, ch.tokenExpiresAt, used.length], [true, null, 1])

    await syncOrg(env.sql, org)
    assert.equal(used.length, 1, 'access that is still good is left alone')
    await env.superDb`update channels set token_expires_at = now() - interval '1 minute' where id = ${ch.id}`
    await Promise.all([syncOrg(env.sql, org), syncOrg(env.sql, org), syncOrg(env.sql, org)])
    assert.deepEqual(used, ['r0', 'r1'], 'three tasks at once renew once')
    const saved = decrypt((await channelRow(ch.id)).credentials)
    assert.deepEqual([saved.token, saved.refreshToken], ['t2', 'r2'])

    // No "expires soon" email for access that lasts two hours by design.
    await env.superDb`update channels set token_checked_at = null where id = ${ch.id}`
    await checkTokens(env.sql)
    assert.equal((await channelRow(ch.id)).token_warned_at, null)
  } finally {
    adapters.x.refreshToken = real
  }
})

test('a failed renewal never drops working access; a refused one asks for reconnection only after expiry', async () => {
  const { ProviderError } = await import('../src/channels/net.mjs')
  const { syncOrg } = await import('../src/worker.mjs')
  const c = env.client()
  const org = (await signup(c, 'e@eps.test', 'Eps')).org.id
  const real = adapters.x.refreshToken
  try {
    adapters.x.refreshToken = async (x) => ({ creds: x, expiresAt: new Date(Date.now() + 5 * 60_000) })
    const ch = (await c.post('/api/v1/channels', { platform: 'x', credentials: { token: 't0', refreshToken: 'r0', clientId: 'id' } })).data
    adapters.x.refreshToken = async () => {
      throw new ProviderError('X request failed (400).', { status: 400 })
    }
    await syncOrg(env.sql, org)
    assert.equal((await channelRow(ch.id)).status, 'active')
    await env.superDb`update channels set token_expires_at = now() - interval '1 minute' where id = ${ch.id}`
    adapters.x.refreshToken = async () => {
      throw new ProviderError('X did not respond in time.', { uncertain: true })
    }
    await syncOrg(env.sql, org)
    assert.equal((await channelRow(ch.id)).status, 'active', 'an outage is not a lost login')
    const t = (await c.post(`/api/v1/channels/${ch.id}/test`)).data
    assert.deepEqual([t.status, t.lastError], ['active', 'X did not respond in time.'])
    adapters.x.refreshToken = async () => {
      throw new ProviderError('X request failed (400).', { status: 400 })
    }
    await syncOrg(env.sql, org)
    const row = await channelRow(ch.id)
    assert.deepEqual([row.status, row.error_code], ['error', 'renewal_failed'])
  } finally {
    adapters.x.refreshToken = real
  }
})

test('renewal requests match what X, LinkedIn and Meta document', async () => {
  const { graphMock } = await import('./graph-mock.mjs')
  const g = graphMock().install()
  try {
    g.on('POST', /^\/2\/oauth2\/token$/, () => [200, { access_token: 'x1', refresh_token: 'xr1', expires_in: 7200 }])
      .on('POST', /^\/oauth\/v2\/accessToken$/, () => [200, { access_token: 'l1', refresh_token: 'lr', expires_in: 5184000 }])
      .on('GET', /^\/v24\.0\/oauth\/access_token\?grant_type=fb_exchange_token&client_id=1&client_secret=s&fb_exchange_token=old$/, () => [200, { access_token: 'long', expires_in: 5184000 }])
      .on('GET', /^\/v24\.0\/9\?fields=access_token$/, () => [200, { access_token: 'page', id: '9' }])
    const x = await adapters.x.refreshToken({ token: 'x0', refreshToken: 'xr0', clientId: 'cid', clientSecret: 'sec' })
    assert.deepEqual([x.creds.token, x.creds.refreshToken], ['x1', 'xr1'])
    assert.equal(g.calls[0].headers.Authorization, 'Basic ' + Buffer.from('cid:sec').toString('base64'))
    assert.equal(String(g.calls[0].body), 'grant_type=refresh_token&refresh_token=xr0&client_id=cid')
    const l = await adapters.linkedin.refreshToken({ token: 'l0', refreshToken: 'lr', clientId: 'cid', clientSecret: 'sec' })
    assert.equal(l.creds.token, 'l1')
    assert.equal(g.calls[1].host, 'www.linkedin.com')
    const meta = { id: '9', token: 'old', version: 'v24.0', appId: '1', appSecret: 's' }
    assert.equal((await adapters.instagram.refreshToken(meta)).creds.token, 'long')
    const page = await adapters.facebook.refreshToken(meta)
    assert.deepEqual([page.creds.token, page.expiresAt], ['page', null])
  } finally {
    g.uninstall()
  }
})

test('a refused request (403) is not a lost login; a rejected token (401) is', async () => {
  const { graphMock } = await import('./graph-mock.mjs')
  const { call } = await import('../src/channels/net.mjs')
  const g = graphMock().install()
  try {
    g.on('POST', /^\/2\/tweets$/, () => [403, { detail: 'You are not allowed to create a Tweet with duplicate content.' }]).on('GET', /^\/2\/users/, () => [401, {}])
    await assert.rejects(call('X', 'https://api.x.com/2/tweets', { method: 'POST', json: {} }), (e) => !e.auth && /duplicate content/.test(e.message))
    await assert.rejects(call('X', 'https://api.x.com/2/users/me'), (e) => e.auth)
  } finally {
    g.uninstall()
  }
})

test('a sign-in is extended by every use and ends only after 30 days unused', async () => {
  const c = env.client()
  await signup(c, 'f@zeta.test', 'Zeta')
  const mine = env.superDb`user_id = (select id from users where email = 'f@zeta.test')`
  // Signed in long ago, last used 29 days ago: one day left.
  await env.superDb`update sessions set created_at = now() - interval '300 days', last_seen_at = now() - interval '29 days', expires_at = now() + interval '1 day' where ${mine}`
  assert.equal((await c.get('/api/v1/channels')).status, 200)
  const [s] = await env.superDb`select expires_at from sessions where ${mine}`
  assert.ok(s.expires_at - Date.now() > 29 * DAY)
  await env.superDb`update sessions set expires_at = now() - interval '1 second' where ${mine}`
  assert.equal((await c.get('/api/v1/channels')).status, 401)
})

test('competitors that failed on a broken channel sync again as soon as it is reconnected', async () => {
  const { syncOrg } = await import('../src/worker.mjs')
  const [k] = await env.superDb`insert into competitors (org_id, platform, handle) values (${orgA}, 'x', 'rival_x') returning id`
  const comp = async () => (await env.superDb`select last_error, last_synced_at, sync_failures from competitors where id = ${k.id}`)[0]
  // The channel's token is dead: its own sync fails, so the competitor cannot be fetched through it.
  const { ProviderError } = await import('../src/channels/net.mjs')
  const realProfile = adapters.x.profile
  adapters.x.profile = async () => { throw new ProviderError('Token expired.', { auth: true, reason: 'token_expired' }) }
  await env.superDb`update channels set status = 'error', last_error = 'Token expired.' where id = ${chA.id}`
  try {
    await syncOrg(env.sql, orgA)
  } finally {
    adapters.x.profile = realProfile
  }
  assert.match((await comp()).last_error, /needs reconnecting/)
  assert.equal((await comp()).sync_failures, 1)
  // Reconnecting makes it due at once; it does not wait out the 6-hour interval or the backoff.
  assert.equal((await a.post('/api/v1/channels', { platform: 'x', credentials: { token: 'tok-a2' } })).status, 201)
  await syncOrg(env.sql, orgA)
  const ok = await comp()
  assert.equal(ok.last_error, null)
  assert.equal(ok.sync_failures, 0)
  assert.ok(Date.now() - ok.last_synced_at < 60_000)
})

test('a failing competitor is retried with exponential backoff: 2, 4, 8, 16, then every 30 minutes', async () => {
  const { syncOrg } = await import('../src/worker.mjs')
  const { ProviderError } = await import('../src/channels/net.mjs')
  const [k] = await env.superDb`insert into competitors (org_id, platform, handle) values (${orgA}, 'x', 'rival_backoff') returning id`
  const comp = async () => (await env.superDb`select last_error, last_synced_at, sync_failures from competitors where id = ${k.id}`)[0]
  const realProfile = adapters.x.profile
  let calls = 0
  adapters.x.profile = async (c, handle) => { if (handle === 'rival_backoff') { calls++; throw new ProviderError('Rate limited.') } return realProfile(c, handle) }
  try {
    await syncOrg(env.sql, orgA) // first attempt fails
    assert.equal((await comp()).sync_failures, 1)
    for (const [failures, wait] of [[1, 2], [2, 4], [3, 8], [4, 16], [5, 30], [6, 30], [2000, 30]]) {
      await env.superDb`update competitors set sync_failures = ${failures}, last_synced_at = now() - ${wait - 1 + ' minutes'}::interval where id = ${k.id}`
      const before = calls
      await syncOrg(env.sql, orgA)
      assert.equal(calls, before, `after ${failures} failures, not retried before ${wait} minutes`)
      await env.superDb`update competitors set last_synced_at = now() - ${wait + ' minutes'}::interval where id = ${k.id}`
      await syncOrg(env.sql, orgA)
      assert.equal(calls, before + 1, `after ${failures} failures, retried at ${wait} minutes`)
      const c = await comp()
      assert.equal(c.sync_failures, failures + 1)
      assert.ok(Date.now() - c.last_synced_at < 60_000, 'the page shows the real time of the attempt')
    }
  } finally {
    adapters.x.profile = realProfile
  }
  // The first success clears the error and the count.
  await env.superDb`update competitors set last_synced_at = now() - interval '31 minutes' where id = ${k.id}`
  await syncOrg(env.sql, orgA)
  const done = await comp()
  assert.equal(done.last_error, null)
  assert.equal(done.sync_failures, 0)
})

test("a migration that updates existing rows reaches every workspace's rows", async () => {
  const { migrate } = await import('../src/db.mjs')
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { pathToFileURL } = await import('node:url')
  const [k] = await env.superDb`insert into competitors (org_id, platform, handle) values (${orgA}, 'x', 'rival_migration') returning id`
  const dir = mkdtempSync(join(tmpdir(), 'relay-mig-'))
  const name = `999_test_${Date.now()}.sql`
  writeFileSync(join(dir, name), "update competitors set sync_failures = 7 where handle = 'rival_migration';")
  try {
    await migrate(env.sql, pathToFileURL(dir + '/'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
    await env.superDb`delete from schema_migrations where name = ${name}`
  }
  const [row] = await env.superDb`select sync_failures from competitors where id = ${k.id}`
  assert.equal(row.sync_failures, 7, 'forced row-level security must not hide rows from migrations')
})

test('a task that never ends, as after the database was cut off mid-transaction, restarts the process', async () => {
  const { startWorker } = await import('../src/worker.mjs')
  const stuck = []
  let release
  const held = new Promise((r) => (release = r))
  const stop = startWorker({ begin: () => held }, { stuckAfter: 100, checkEvery: 20, onStuck: (name) => stuck.push(name) })
  await new Promise((r) => setTimeout(r, 1300))
  release([])
  await stop()
  assert.ok(stuck.includes('publish') && stuck.length, String(stuck.slice(0, 3)))
  // One that is only slow is left alone.
  const none = []
  const end = startWorker({ begin: () => new Promise((r) => setTimeout(() => r([]), 60)) }, { stuckAfter: 5000, checkEvery: 20, onStuck: (name) => none.push(name) })
  await new Promise((r) => setTimeout(r, 1300))
  await end()
  assert.deepEqual(none, [])
})
