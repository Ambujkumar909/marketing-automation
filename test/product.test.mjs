import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { boot, signup, PASSWORD } from './helpers.mjs'
import { adapters } from '../src/channels/index.mjs'
import { ProviderError } from '../src/channels/net.mjs'

let env, owner, orgId, channel
const DAY = 86400_000
const published = []
let failNext = null

// Deterministic fake network: X with a profile, competitors via public Bluesky.
adapters.x.connect = async () => ({ handle: 'acmefoods', externalId: '42', followers: 1000 })
adapters.x.profile = async () => ({
  handle: 'acmefoods',
  followers: 1000,
  posts: Array.from({ length: 12 }, (_, i) => ({
    externalId: 'own' + i,
    caption: i % 3 ? 'Crunchy snack time #snacks' : 'Which flavour wins? #poll',
    format: i % 2 ? 'VIDEO' : 'TEXT',
    publishedAt: new Date(Date.now() - (i * 2 + 1) * DAY),
    likes: i === 0 ? 400 : 40 + i * 3,
    comments: 5,
  })),
})
adapters.x.publish = async (creds, post) => {
  if (failNext) {
    const e = failNext
    failNext = null
    throw e
  }
  published.push(post.caption)
  return { externalId: 'pub' + published.length, permalink: 'https://x.com/i/status/' + published.length }
}
adapters.bluesky.profile = async (c, handle) => ({
  handle,
  followers: 5000,
  posts: Array.from({ length: 20 }, (_, i) => ({
    externalId: handle + i,
    caption: 'Rival post ' + i,
    format: 'TEXT',
    publishedAt: new Date(Date.now() - (i + 1) * DAY * 1.2),
    likes: 100 + (i % 4) * 20,
    comments: 10,
  })),
})

before(async () => {
  env = await boot()
  owner = env.client()
  const s = await signup(owner, 'ceo@acme.test', 'Acme Snacks')
  orgId = s.org.id
  const ch = await owner.post('/api/v1/channels', { platform: 'x', credentials: { token: 'test-token-123' } })
  assert.equal(ch.status, 201, JSON.stringify(ch.data))
  channel = ch.data
  // Bluesky competitors are public; add one and an own Bluesky-less X world.
  const k = await owner.post('/api/v1/competitors', { platform: 'bluesky', handle: 'rival.bsky.social' })
  assert.equal(k.status, 201, JSON.stringify(k.data))
  assert.equal((await owner.post('/api/v1/sync')).status, 200)
})
after(() => env.close())

test('channel credentials are encrypted at rest and never returned', async () => {
  const [row] = await env.superDb`select credentials from channels where id = ${channel.id}`
  assert.ok(!row.credentials.toString('latin1').includes('test-token-123'))
  const list = await owner.get('/api/v1/channels')
  assert.equal(JSON.stringify(list.data).includes('test-token'), false)
  assert.equal(list.data[0].followers, 1000)
})

test('platform rules: caption limit enforced when scheduling', async () => {
  const r = await owner.post('/api/v1/posts', {
    action: 'schedule',
    caption: 'x'.repeat(300),
    channelIds: [channel.id],
    scheduledAt: new Date(Date.now() + DAY).toISOString(),
  })
  assert.equal(r.status, 400)
  assert.match(r.data.error.message, /280 characters/)
})

test('approval workflow: creator drafts and submits, manager approves, worker publishes', async () => {
  const inv = await owner.post('/api/v1/invites', { email: 'writer@acme.test', role: 'creator' })
  const writer = env.client()
  await writer.post('/api/v1/invites/accept', { token: new URL(inv.data.link).searchParams.get('token'), name: 'Wri', password: PASSWORD })
  const when = new Date(Date.now() + 2 * DAY).toISOString()
  const denied = await writer.post('/api/v1/posts', { action: 'schedule', caption: 'Hello', channelIds: [channel.id], scheduledAt: when })
  assert.equal(denied.status, 403)
  const created = await writer.post('/api/v1/posts', { action: 'submit', caption: 'Fresh batch is here', channelIds: [channel.id], scheduledAt: when })
  assert.equal(created.status, 201)
  const id = created.data.ids[0]
  assert.equal((await owner.get('/api/v1/counts')).data.approvals, 1, 'approval badge counts the submitted post')
  const one = await owner.get(`/api/v1/posts/${id}`)
  assert.equal(one.status, 200)
  assert.equal(one.data.caption, 'Fresh batch is here')
  assert.equal((await owner.get('/api/v1/posts/00000000-0000-4000-8000-000000000000')).status, 404)
  assert.equal((await writer.post(`/api/v1/posts/${id}/approve`)).status, 403)
  const rej = await owner.post(`/api/v1/posts/${id}/reject`, {})
  assert.equal(rej.status, 400, 'rejection needs a note')
  assert.equal((await owner.post(`/api/v1/posts/${id}/reject`, { note: 'Add the CTA' })).status, 200)
  let posts = (await writer.get('/api/v1/posts')).data
  const p = posts.find((x) => x.id === id)
  assert.equal(p.status, 'draft')
  assert.equal(p.review_note, 'Add the CTA')
  // Optimistic concurrency
  assert.equal((await writer.put(`/api/v1/posts/${id}`, { version: p.version + 5, caption: 'x', scheduledAt: when })).status, 409)
  assert.equal((await writer.put(`/api/v1/posts/${id}`, { version: p.version, caption: 'Fresh batch is here. Order now!', scheduledAt: when })).status, 200)
  assert.equal((await writer.post(`/api/v1/posts/${id}/submit`)).status, 200)
  assert.equal((await owner.post(`/api/v1/posts/${id}/approve`)).status, 200)

  // Make it due and run the publisher.
  await env.superDb`update posts set scheduled_at = now() - interval '1 minute' where id = ${id}`
  const { publishOne } = await import('../src/worker.mjs')
  const [row] = await env.superDb`update posts set status = 'publishing' where id = ${id} returning *`
  await publishOne(env.sql, row)
  posts = (await owner.get('/api/v1/posts?status=published')).data
  assert.ok(posts.some((x) => x.id === id && x.permalink))
  assert.deepEqual(published, ['Fresh batch is here. Order now!'])
  const audit = (await owner.get('/api/v1/audit')).data.items.map((x) => x.action)
  assert.ok(audit.includes('post.published') && audit.includes('post.approve') && audit.includes('post.reject'))
})

test('uncertain publish goes to review and retry needs explicit confirmation', async () => {
  const r = await owner.post('/api/v1/posts', { action: 'schedule', caption: 'Uncertain', channelIds: [channel.id], scheduledAt: new Date(Date.now() + DAY).toISOString() })
  const id = r.data.ids[0]
  const [row] = await env.superDb`update posts set status = 'publishing' where id = ${id} returning *`
  failNext = new ProviderError('X did not respond in time.', { uncertain: true })
  const { publishOne } = await import('../src/worker.mjs')
  await publishOne(env.sql, row)
  let p = (await owner.get('/api/v1/posts?status=attention')).data.find((x) => x.id === id)
  assert.equal(p.status, 'needs_review')
  assert.equal((await owner.post(`/api/v1/posts/${id}/retry`)).status, 400)
  assert.equal((await owner.post(`/api/v1/posts/${id}/retry`, { confirmNotPublished: true })).status, 200)
  // Definite failure is plain failed.
  const [row2] = await env.superDb`update posts set status = 'publishing' where id = ${id} returning *`
  failNext = new ProviderError('X request failed (400).')
  await publishOne(env.sql, row2)
  p = (await owner.get('/api/v1/posts?status=attention')).data.find((x) => x.id === id)
  assert.equal(p.status, 'failed')
})

test('dashboard KPIs, insights and drill-downs reflect synced data', async () => {
  const d = await owner.get('/api/v1/analytics/dashboard?range=30')
  assert.equal(d.status, 200, JSON.stringify(d.data))
  const k = d.data.kpis
  assert.equal(k.followers.value, 1000)
  assert.ok(k.posts.value >= 12)
  assert.ok(k.interactions.value > 0)
  // Share of voice compares accounts on the same platforms; the only rival is on Bluesky.
  assert.equal(k.shareOfVoice.value, 100)
  assert.equal(d.data.series.labels.length, 31)
  assert.ok(d.data.heatmap.length > 0)
  assert.ok(d.data.competitors.some((c) => c.kind === 'competitor' && c.handle === 'rival.bsky.social'))
  assert.ok(Array.isArray(d.data.insights))
  for (const key of ['followers', 'interactions', 'reach', 'posts', 'engagementRate', 'shareOfVoice', 'leads', 'revenue', 'responseTime']) {
    const m = await owner.get(`/api/v1/analytics/metric/${key}?range=30`)
    assert.equal(m.status, 200, key + ' ' + JSON.stringify(m.data))
    assert.ok(Array.isArray(m.data.series))
  }
  assert.equal((await owner.get('/api/v1/analytics/metric/bogus?range=30')).status, 404)
  assert.equal((await owner.get('/api/v1/analytics/dashboard?range=3')).status, 400)
  // ETag: unchanged dashboard returns 304.
  const again = await owner.get('/api/v1/analytics/dashboard?range=30', { 'if-none-match': d.headers.get('etag') })
  assert.equal(again.status, 304)
})

test('post analysis benchmarks a breakout post against its format median', async () => {
  const list = await owner.get('/api/v1/analytics/posts?range=30&sort=multiple')
  const top = list.data[0]
  assert.ok(top.multiple > 2, 'own0 has 400 likes vs ~60 median')
  const a = await owner.get('/api/v1/analytics/posts/' + top.id)
  assert.equal(a.status, 200)
  assert.ok(a.data.benchmark.formatMedian > 0)
  assert.ok(a.data.features.hashtags >= 1)
  const comp = await owner.get('/api/v1/analytics/posts?range=30&kind=competitor')
  assert.ok(comp.data.length > 0)
})

test('cadence planner recommends a target from competitors with concrete slots', async () => {
  const plans = (await owner.get('/api/v1/planner')).data
  const x = plans.find((p) => p.platform === 'x')
  assert.ok(x)
  assert.ok(x.next >= 2 && x.next <= 14)
  assert.equal(x.slots.length, x.next)
  assert.ok(x.reasons.length > 0)
})

test('campaign generation fills planner slots with UTM-tagged drafts and bulk approval', async () => {
  const c = await owner.post('/api/v1/campaigns', { name: 'Peri-Peri launch', offer: 'Peri-Peri makhana', goal: 'Drive orders', link: 'https://shop.example.com/peri', budget: 500 })
  assert.equal(c.status, 201)
  const g = await owner.post(`/api/v1/campaigns/${c.data.id}/generate`, { count: 4, writer: 'template', channelIds: [channel.id] })
  assert.equal(g.status, 201, JSON.stringify(g.data))
  assert.equal(g.data.ids.length, 4)
  const posts = (await owner.get('/api/v1/posts?campaign=' + c.data.id)).data
  assert.ok(posts.every((p) => p.status === 'draft' && new Date(p.scheduled_at) > new Date()))
  assert.ok(posts.every((p) => p.caption.includes('utm_campaign=' + c.data.id)))
  const ap = await owner.post(`/api/v1/campaigns/${c.data.id}/approve`)
  assert.equal(ap.data.approved + ap.data.problems.length, 4)
  const list = (await owner.get('/api/v1/campaigns')).data
  assert.equal(list.find((x) => x.id === c.data.id).posts, 4)
})

test('inbox: buying intent becomes a lead, pipeline and revenue roll into KPIs', async () => {
  const { captureLead, isLead } = await import('../src/modules/inbox.mjs')
  assert.ok(isLead('What is the price for 10 packs?'))
  assert.ok(isLead('kitna rate hai bhai'))
  assert.ok(!isLead('Love this flavour!'))
  const { tenant } = await import('../src/db.mjs')
  await tenant(env.sql, orgId, async (tx) => {
    const [m] = await tx`insert into messages ${tx({ org_id: orgId, channel_id: channel.id, external_id: 'm1', sender_name: 'priya', body: 'Can I order 20 boxes? price?', received_at: new Date() })} returning *`
    await captureLead(tx, orgId, m)
  })
  const leads = (await owner.get('/api/v1/leads')).data
  const lead = leads.find((l) => l.contact === 'priya')
  assert.ok(lead)
  assert.equal((await owner.put('/api/v1/leads/' + lead.id, { stage: 'won', value: 2500 })).status, 200)
  const d = await owner.get('/api/v1/analytics/dashboard?range=7')
  assert.equal(d.data.kpis.revenue.value, 2500)
  assert.equal(d.data.kpis.leads.value, 1)
  assert.ok(d.data.insights.some((i) => i.severity === 'critical'), 'unanswered or attention item surfaces')
})

test('media upload validates file signatures and serves with immutable caching', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(100).fill(1)])
  const up = await owner.raw('POST', '/api/v1/assets/upload?title=Pack%20shot', jpeg, { 'content-type': 'image/jpeg' })
  assert.equal(up.status, 201, JSON.stringify(up.data))
  const fake = await owner.raw('POST', '/api/v1/assets/upload?title=Fake', Buffer.from('not an image'), { 'content-type': 'image/jpeg' })
  assert.equal(fake.status, 400)
  const f = await owner.get(`/api/v1/assets/${up.data.id}/file`)
  assert.match(f.headers.get('cache-control'), /immutable/)
  const pub = await env.client().get(`/media/public/${up.data.id}?exp=${Date.now() + 1000}&sig=forged`)
  assert.equal(pub.status, 404, 'unsigned public media rejected')
})

test('AI endpoints fail cleanly without a key', async () => {
  const r = await owner.post('/api/v1/ai/caption', { goal: 'Sell', platform: 'x' })
  assert.equal(r.status, 503)
  assert.equal(r.data.error.code, 'ai_unavailable')
})
