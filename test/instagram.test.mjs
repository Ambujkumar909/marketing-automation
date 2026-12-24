// The real Instagram, Threads and token-health code paths, run against a mocked Graph API.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { boot, signup, mail } from './helpers.mjs'
import { graphMock, META_ERRORS } from './graph-mock.mjs'

// Loaded after boot(), which sets the configuration these modules read on import.
let publishOne, syncOrg, checkTokens, decrypt

const DAY = 86400_000
const IG = { id: '17841400000000001', token: 'mock-ig-token', version: 'v24.0', pageId: '1000001' }
let env, owner, channel
const graph = graphMock()
const secs = (ms) => Math.floor((Date.now() + ms) / 1000)

const media = Array.from({ length: 3 }, (_, i) => ({
  id: 'm' + i,
  caption: 'Makhana post ' + i,
  like_count: 50 + i,
  comments_count: 4,
  media_type: i === 0 ? 'CAROUSEL_ALBUM' : 'IMAGE',
  permalink: 'https://www.instagram.com/p/m' + i,
  timestamp: new Date(Date.now() - (i + 1) * DAY).toISOString(),
}))

function healthyGraph({ expiresInDays = 30 } = {}) {
  graph.reset()
  graph
    .on('GET', new RegExp(`^/v24\\.0/${IG.id}\\?fields=username`), () => [200, { username: 'moomba.231', name: 'Moomba', followers_count: 1200, media: { data: media } }])
    .on('GET', /business_discovery\.username\(rival\.snacks\)/, () => [200, { business_discovery: { username: 'rival.snacks', name: 'Rival', followers_count: 9000, media: { data: [{ ...media[1], id: 'r1' }] } } }])
    .on('GET', /\/insights\?metric=reach,saved,shares,views$/, () => [200, { data: [{ name: 'reach', values: [{ value: 900 }] }, { name: 'saved', values: [{ value: 12 }] }, { name: 'shares', total_value: { value: 3 } }, { name: 'views', values: [{ value: 1500 }] }] }])
    .on('GET', /^\/v24\.0\/me\/accounts/, () => [200, { data: [{ id: IG.pageId, access_token: 'mock-page-token' }] }])
    .on('GET', /\/conversations\?platform=instagram/, () => [200, { data: [{ messages: { data: [
      { id: 'dm1', message: 'What is the price for 10 packs?', from: { id: '555', username: 'buyer.one' }, created_time: new Date().toISOString() },
      { id: 'dm2', message: 'our own outgoing message', from: { id: IG.id }, created_time: new Date().toISOString() },
    ] } }] }])
    .on('GET', /\/comments\?fields=/, () => [200, { data: [] }])
    .on('GET', /debug_token/, () => [200, { data: { is_valid: true, expires_at: secs(expiresInDays * DAY), scopes: ['instagram_basic', 'instagram_content_publish'] } }])
}

before(async () => {
  graph.install()
  healthyGraph()
  env = await boot()
  ;({ publishOne, syncOrg, checkTokens } = await import('../src/worker.mjs'))
  ;({ decrypt } = await import('../src/security.mjs'))
  owner = env.client()
  await signup(owner, 'owner@moomba.test', 'Moomba')
})
after(async () => {
  graph.uninstall()
  await env.close()
})

test('connecting Instagram validates the token, stores its expiry and never returns it', async () => {
  const r = await owner.post('/api/v1/channels', { platform: 'instagram', credentials: IG })
  assert.equal(r.status, 201, JSON.stringify(r.data))
  channel = r.data
  assert.equal(channel.handle, 'moomba.231')
  assert.equal(channel.followers, 1200)
  const left = new Date(channel.tokenExpiresAt) - Date.now()
  assert.ok(left > 29 * DAY && left <= 30 * DAY, 'expiry from debug_token is stored')
  assert.ok(!JSON.stringify(r.data).includes('mock-ig-token'))
  const sent = graph.calls.filter((c) => c.host === 'graph.facebook.com')
  assert.ok(sent.every((c) => c.headers.Authorization === 'Bearer mock-ig-token' && !c.path.includes('access_token=')), 'token goes in the header, never the URL')
})

test('sync records posts, insights, followers, DMs as leads, and a competitor via business_discovery', async () => {
  assert.equal((await owner.post('/api/v1/competitors', { platform: 'instagram', handle: '@Rival.Snacks' })).status, 201)
  await syncOrg(env.sql, (await owner.get('/api/v1/org')).data.id)
  const [m] = await env.superDb`select reach, saves, views, format from media where external_id = 'm0'`
  assert.deepEqual({ ...m }, { reach: 900, saves: 12, views: 1500, format: 'CAROUSEL' })
  const msgs = (await owner.get('/api/v1/messages')).data
  assert.equal(msgs.length, 1, 'our own outgoing DM is not imported')
  assert.equal(msgs[0].sender_name, 'buyer.one')
  assert.ok((await owner.get('/api/v1/leads')).data.some((l) => l.contact === 'buyer.one'))
  const conv = graph.calls.find((c) => c.path.includes('/conversations'))
  assert.equal(conv.headers.Authorization, 'Bearer mock-page-token', 'DMs use the linked Page token')
  const [k] = (await owner.get('/api/v1/competitors')).data
  assert.equal(k.followers, 9000)
  assert.equal(k.last_error, null)
})

test('a new competitor gets a one-time look back of up to 90 days, within the cap; later syncs fetch only new posts', async () => {
  const orgId = (await owner.get('/api/v1/org')).data.id
  const page = (handle, from, next) => ({
    business_discovery: {
      username: handle, name: handle, followers_count: 500,
      media: {
        data: Array.from({ length: 25 }, (_, i) => ({ ...media[1], id: `${handle}-${from + i}`, timestamp: new Date(Date.now() - (from + i) * DAY - 3600_000).toISOString() })),
        ...(next ? { paging: { cursors: { after: next }, next: 'https://graph.facebook.com/next' } } : {}),
      },
    },
  })
  const pager = (handle) => (u) => {
    const after = decodeURIComponent(u.search).match(/media\.after\((\w+)\)/)?.[1]
    const from = { undefined: 0, c1: 25, c2: 50, c3: 75, c4: 100 }[after]
    return [200, page(handle, from, from < 100 ? 'c' + (from / 25 + 1) : null)]
  }
  graph.on('GET', /business_discovery\.username\(deep\.snacks\)/, pager('deep.snacks')).on('GET', /business_discovery\.username\(capped\.snacks\)/, pager('capped.snacks'))
  const est = (await owner.get('/api/v1/intel/learning')).data
  assert.equal(est.backfillCap, 100)
  assert.ok(est.perCompetitor.usd > 0 && est.perCompetitor.usd < 0.1, JSON.stringify(est))
  assert.equal((await owner.post('/api/v1/competitors', { platform: 'instagram', handle: 'deep.snacks' })).status, 201)
  await env.superDb`update competitors set last_synced_at = now() where handle <> 'deep.snacks'`
  graph.calls.length = 0
  await syncOrg(env.sql, orgId)
  const deep = graph.calls.filter((c) => c.path.includes('deep.snacks'))
  assert.equal(deep.length, 4, 'first page and three older pages, stopping at 90 days')
  const [k] = await env.superDb`select id, backfilled_at, backfill_posts from competitors where handle = 'deep.snacks'`
  assert.ok(k.backfilled_at)
  assert.equal(k.backfill_posts, 90, 'posts of the last 90 days only')
  const [{ n, oldest }] = await env.superDb`select count(*)::int n, extract(epoch from max(now() - published_at))::float / 86400 oldest from media where account_id = ${k.id}`
  assert.equal(n, 90)
  assert.ok(oldest < 90, String(oldest))
  assert.ok((await env.superDb`select 1 from audit_log where action = 'competitor.backfilled' and target_id = ${String(k.id)}`).length === 1)
  // Later syncs: the newest page only.
  await env.superDb`update competitors set last_synced_at = null where id = ${k.id}`
  graph.calls.length = 0
  await syncOrg(env.sql, orgId)
  assert.equal(graph.calls.filter((c) => c.path.includes('deep.snacks')).length, 1)
  // The cap: 30 posts per competitor means the first page and 5 more.
  const put = await owner.put('/api/v1/intel/learning', { halfLife: 14, days: 120, trendDays: 14, backfillCap: 30 })
  assert.equal(put.status, 200)
  assert.equal((await owner.post('/api/v1/competitors', { platform: 'instagram', handle: 'capped.snacks' })).status, 201)
  await syncOrg(env.sql, orgId)
  const [c] = await env.superDb`select backfill_posts from competitors where handle = 'capped.snacks'`
  assert.equal(c.backfill_posts, 30)
  // Off: 0 means no look back.
  assert.equal((await owner.put('/api/v1/intel/learning', { halfLife: 14, days: 120, trendDays: 14, backfillCap: 0 })).status, 200)
  assert.equal((await owner.put('/api/v1/intel/learning', { halfLife: 30, days: 20, trendDays: 14, backfillCap: 0 })).status, 400, 'window shorter than half-life')
  assert.equal((await owner.put('/api/v1/intel/learning', { halfLife: 14, days: 120, trendDays: 14, backfillCap: 301 })).status, 400)
})

test('publishing runs container → status → publish → permalink against Graph', async () => {
  healthyGraph()
  let containerBody
  graph
    .on('POST', new RegExp(`^/v24\\.0/${IG.id}/media$`), (u, init) => ((containerBody = JSON.parse(init.body)), [200, { id: 'container-1' }]))
    .on('GET', /^\/v24\.0\/container-1\?fields=status_code,status$/, () => [200, { status_code: 'FINISHED' }])
    .on('POST', new RegExp(`^/v24\\.0/${IG.id}/media_publish$`), () => [200, { id: 'ig-post-9' }])
    .on('GET', /^\/v24\.0\/ig-post-9\?fields=permalink$/, () => [200, { permalink: 'https://www.instagram.com/p/new9' }])
  const asset = (await owner.post('/api/v1/assets', { title: 'Pack shot', kind: 'image', url: 'https://cdn.example.com/pack.jpg' })).data
  const created = await owner.post('/api/v1/posts', { action: 'schedule', caption: 'New flavour #makhana', channelIds: [channel.id], assetId: asset.id, scheduledAt: new Date(Date.now() + DAY).toISOString() })
  assert.equal(created.status, 201, JSON.stringify(created.data))
  const [post] = await env.superDb`update posts set status = 'publishing' where id = ${created.data.ids[0]} returning *`
  await publishOne(env.sql, post)
  const [p] = await env.superDb`select status, permalink, container_id, error from posts where id = ${post.id}`
  assert.deepEqual({ ...p }, { status: 'published', permalink: 'https://www.instagram.com/p/new9', container_id: 'container-1', error: null })
  assert.deepEqual(containerBody, { image_url: 'https://cdn.example.com/pack.jpg', caption: 'New flavour #makhana' })
})

test('an expired token marks the channel with the expiry message, fails publishing cleanly and explains competitor errors', async () => {
  healthyGraph()
  graph.on('GET', /./, () => META_ERRORS.expired).on('POST', /./, () => META_ERRORS.expired)
  await env.superDb`update competitors set last_synced_at = null`
  const orgId = (await owner.get('/api/v1/org')).data.id
  await syncOrg(env.sql, orgId)
  const [ch] = (await owner.get('/api/v1/channels')).data
  assert.equal(ch.status, 'error')
  assert.equal(ch.errorCode, 'token_expired')
  assert.match(ch.lastError, /access token has expired.*reconnect Instagram/)
  const [k] = (await owner.get('/api/v1/competitors')).data
  assert.match(k.last_error, /access token has expired/)

  // A post that hits the expired token fails outright (Meta refused it), rather than going to review.
  await env.superDb`update channels set status = 'active'`
  const created = await owner.post('/api/v1/posts', { action: 'schedule', caption: 'Weekend offer', channelIds: [channel.id], assetId: (await owner.get('/api/v1/assets')).data[0].id, scheduledAt: new Date(Date.now() + DAY).toISOString() })
  const [post] = await env.superDb`update posts set status = 'publishing' where id = ${created.data.ids[0]} returning *`
  await publishOne(env.sql, post)
  const [p] = await env.superDb`select status, error from posts where id = ${post.id}`
  assert.equal(p.status, 'failed')
  assert.match(p.error, /expired/)

  // Test connection reports the same reason.
  const t = await owner.post(`/api/v1/channels/${channel.id}/test`)
  assert.equal(t.data.status, 'error')
  assert.equal(t.data.errorCode, 'token_expired')
})

test('other Meta failures get their own explanation on the channel', async () => {
  for (const [key, code, text] of [['passwordChanged', 'password_changed', /password was changed/], ['permission', 'permission_missing', /missing a permission/]]) {
    healthyGraph()
    graph.on('GET', new RegExp(`^/v24\\.0/${IG.id}\\?fields=username`), () => META_ERRORS[key])
    const t = await owner.post(`/api/v1/channels/${channel.id}/test`)
    assert.equal(t.data.errorCode, code)
    assert.match(t.data.lastError, text)
  }
  healthyGraph()
  const ok = await owner.post(`/api/v1/channels/${channel.id}/test`)
  assert.equal(ok.data.status, 'active')
  assert.equal(ok.data.errorCode, null)
})

test('token check warns owners and admins 7 days and 1 day ahead, once each', async () => {
  const before = mail.length
  healthyGraph({ expiresInDays: 6 })
  await env.superDb`update channels set token_checked_at = null, token_warned_at = null`
  await checkTokens(env.sql)
  const sent = mail.slice(before)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, 'owner@moomba.test')
  assert.match(sent[0].subject, /Instagram @moomba\.231 disconnects in 6 days/)
  assert.match(sent[0].text, /\/channels/)
  const [ch] = (await owner.get('/api/v1/channels')).data
  assert.ok(new Date(ch.tokenExpiresAt) - Date.now() < 7 * DAY)

  // Same day, nothing new: no second email even if checked again.
  await env.superDb`update channels set token_checked_at = null`
  await checkTokens(env.sql)
  assert.equal(mail.length, before + 1)

  // Final day: one last reminder.
  healthyGraph({ expiresInDays: 0.5 })
  await env.superDb`update channels set token_checked_at = null, token_warned_at = now() - interval '6 days'`
  await checkTokens(env.sql)
  assert.equal(mail.length, before + 2)
  assert.match(mail.at(-1).subject, /in 1 day/)
  const audit = await env.superDb`select action from audit_log where action = 'channel.token_expiry_warned'`
  assert.equal(audit.length, 2)
  assert.ok((await owner.get('/api/v1/audit/verify')).data.ok)
})

test('token check marks a revoked token as needing reconnection', async () => {
  healthyGraph()
  graph.on('GET', /debug_token/, () => [200, { data: { is_valid: false, error: { code: 190, subcode: 460, message: 'password changed' } } }])
  await env.superDb`update channels set token_checked_at = null`
  await checkTokens(env.sql)
  const [ch] = (await owner.get('/api/v1/channels')).data
  assert.equal(ch.status, 'error')
  assert.equal(ch.errorCode, 'password_changed')
})

test('Threads tokens are refreshed before they expire and the new token is stored encrypted', async () => {
  graph.reset()
  graph
    .on('GET', /^\/v1\.0\/777\?fields=username,name$/, () => [200, { username: 'moomba.threads', name: 'Moomba' }])
    .on('GET', /^\/v1\.0\/777\/threads\?/, () => [200, { data: [] }])
    .on('GET', /^\/v1\.0\/777\/threads_insights/, () => [200, { data: [{ total_value: { value: 40 } }] }])
    .on('GET', /^\/refresh_access_token\?grant_type=th_refresh_token&access_token=old-threads-token$/, () => [200, { access_token: 'new-threads-token', token_type: 'bearer', expires_in: 5184000 }])
  const r = await owner.post('/api/v1/channels', { platform: 'threads', credentials: { id: '777', token: 'old-threads-token' } })
  assert.equal(r.status, 201, JSON.stringify(r.data))
  // Refreshing needs a token at least a day old.
  await env.superDb`update channels set created_at = now() - interval '2 days', token_checked_at = null where platform = 'threads'`
  await checkTokens(env.sql)
  const [row] = await env.superDb`select credentials, token_expires_at from channels where platform = 'threads'`
  assert.equal(decrypt(row.credentials).token, 'new-threads-token')
  assert.ok(row.token_expires_at - Date.now() > 59 * DAY)
  assert.ok(!row.credentials.toString('latin1').includes('new-threads-token'))
  const refresh = graph.calls.find((c) => c.path.startsWith('/refresh_access_token'))
  assert.equal(refresh.host, 'graph.threads.net')
})

test('an unconfirmed Instagram reply keeps the attempted flag so nobody replies twice', async () => {
  healthyGraph()
  await env.superDb`update channels set status = 'active' where platform = 'instagram'`
  // Meta answered 200 without a message id: delivery is unknown.
  graph.on('POST', new RegExp(`^/v24\\.0/${IG.id}/messages$`), () => [200, {}])
  const [m] = (await owner.get('/api/v1/messages')).data
  const r = await owner.post(`/api/v1/messages/${m.id}/reply`, { text: 'It is ₹499 for 10 packs.' })
  assert.equal(r.status, 502)
  assert.equal(r.data.error.code, 'reply_unconfirmed')
  const [after] = (await owner.get('/api/v1/messages')).data
  assert.equal(after.reply_attempted, true)
  const again = await owner.post(`/api/v1/messages/${m.id}/reply`, { text: 'Second try' })
  assert.equal(again.status, 400)
  assert.match(again.data.error.message, /already attempted/)
})
