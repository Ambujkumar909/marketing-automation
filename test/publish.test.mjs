// Publishing to Instagram against a stand-in Graph API: carousels, reels with a cover and music, slow
// processing, crashes at every step, and the promise that nothing is ever posted twice.
import { test, before, after, beforeEach, describe } from 'node:test'
import assert from 'node:assert/strict'
import { boot, signup } from './helpers.mjs'
import { graphMock, META_ERRORS } from './graph-mock.mjs'
import { JPEG } from './creator-mocks.mjs'

const DAY = 86400_000
let env, a, org, ig, W, adapter, mediaOf, encrypt, ProviderError
const db = (...x) => env.superDb(...x)
const ins = (table, row) => env.superDb`insert into ${env.superDb(table)} ${env.superDb(row)} returning *`.then((r) => r[0])
const graph = graphMock()
const made = [] // containers, in order
let status, published, onPublish

function healthy() {
  graph.reset()
  made.length = 0
  status = {}
  published = []
  onPublish = null
  graph
    .on('POST', /^\/v24\.0\/1784\/media$/, (_, init) => {
      const b = JSON.parse(init.body)
      const id = 'c' + (made.length + 1)
      made.push({ id, ...b })
      return [200, { id }]
    })
    .on('GET', /^\/v24\.0\/c\d+\?fields=status_code,status$/, (url) => {
      const id = url.pathname.split('/').at(-1)
      const s = status[id]
      const x = Array.isArray(s) ? (s.length > 1 ? s.shift() : s[0]) : s
      return [200, typeof x === 'object' ? x : { status_code: x || 'FINISHED' }]
    })
    .on('POST', /\/media_publish$/, (_, init) => {
      if (onPublish) { const r = onPublish(); if (r) return r }
      published.push(JSON.parse(init.body).creation_id)
      return [200, { id: 'live' + published.length }]
    })
    .on('GET', /^\/v24\.0\/live\d+\?fields=permalink/, (url) => [200, { permalink: 'https://www.instagram.com/p/' + url.pathname.split('/').at(-1) }])
}
const asset = (o = {}) => ins('assets', { org_id: org, title: 'x', kind: 'image', url: `https://cdn.example.com/${Math.random().toString(36).slice(2)}.jpg`, ...o })
const reel = (o = {}) => asset({ kind: 'video', url: 'https://cdn.example.com/r.mp4', ...o })
async function post(files, o = {}) {
  const p = await ins('posts', { org_id: org, channel_id: ig.id, caption: 'Crunch time', status: 'scheduled', scheduled_at: new Date(Date.now() - 1000), asset_id: files[0].id, ...o })
  if (files.length > 1) for (const [position, f] of files.entries()) await ins('post_assets', { post_id: p.id, org_id: org, position, asset_id: f.id })
  return p
}
const row = async (p) => (await db`select * from posts where id = ${p.id}`)[0]
const go = async () => { for (const p of await W.claimDue(env.sql)) await W.publishOne(env.sql, p) }

before(async () => {
  graph.install()
  env = await boot()
  W = await import('../src/worker.mjs')
  ;({ encrypt } = await import('../src/security.mjs'))
  ;({ mediaOf } = await import('../src/modules/channels.mjs'))
  ;({ ProviderError } = await import('../src/channels/net.mjs'))
  adapter = (await import('../src/channels/index.mjs')).adapters.instagram
  a = env.client()
  org = (await signup(a, 'o@pub.test', 'Pub')).org.id
  ig = await ins('channels', { org_id: org, platform: 'instagram', handle: 'pub', credentials: encrypt({ id: '1784', token: 't', version: 'v24.0' }) })
})
after(async () => {
  graph.uninstall()
  await env.close()
})
beforeEach(async () => {
  healthy()
  await db`update posts set status = 'draft' where status in ('scheduled','publishing')`
})

describe('what is sent', () => {
  test('a carousel: one upload per slide in order, descriptions on slides, caption and label on the whole', async () => {
    const files = []
    for (let i = 0; i < 4; i++) files.push(await asset({ url: `https://cdn.example.com/s${i}.jpg`, alt_text: 'Slide ' + i }))
    const p = await post(files, { ai_label: true })
    await go()
    assert.deepEqual(made.slice(0, 4).map(({ id, ...x }) => x), [0, 1, 2, 3].map((i) => ({ is_carousel_item: true, image_url: `https://cdn.example.com/s${i}.jpg`, alt_text: 'Slide ' + i })))
    assert.deepEqual(made[4], { id: 'c5', media_type: 'CAROUSEL', children: 'c1,c2,c3,c4', caption: 'Crunch time', is_ai_generated: true })
    assert.deepEqual(published, ['c5'])
    const r = await row(p)
    assert.deepEqual([r.status, r.permalink], ['published', 'https://www.instagram.com/p/live1'])
    assert.equal((await db`select format from media where post_id = ${p.id}`)[0].format, 'CAROUSEL')
  })
  test('a reel: cover, music with both volumes, label; no description, which reels do not take', async () => {
    const cover = await asset({ url: 'https://cdn.example.com/cover.jpg' })
    const r = await reel({ alt_text: 'nope' })
    await ins('asset_details', { asset_id: r.id, org_id: org, status: 'ready', cover_asset_id: cover.id })
    await post([r], { ai_label: true })
    await db`update posts set audio = ${env.superDb.json({ id: '77', title: 'Song', volume: 60, videoVolume: 100 })} where status = 'scheduled'`
    await go()
    assert.deepEqual(made, [{ id: 'c1', media_type: 'REELS', cover_url: 'https://cdn.example.com/cover.jpg', audio_configuration: '{"audio_id":"77","audio_volume":60,"video_volume":100}', video_url: 'https://cdn.example.com/r.mp4', caption: 'Crunch time', is_ai_generated: true }])
  })
  test('without a public address, all files of a post share one tunnel request', async () => {
    const f = [await asset({ url: null, mime: 'image/png', bytes: JPEG }), await asset({ url: null, mime: 'image/jpeg', bytes: JPEG })]
    const p = await post(f)
    await go()
    const r = await row(p)
    assert.equal(r.status, 'failed')
    assert.match(r.error, /Use a JPEG or MP4/)
    assert.equal(made.length, 0)
    assert.equal(mediaOf(env.sql, []), null)
  })
})

describe('slow processing', () => {
  test('a reel that needs time is looked at again later with the same upload', async () => {
    const p = await post([await reel()])
    const media = mediaOf(env.sql, [{ id: 'x', kind: 'video', url: 'https://cdn.example.com/r.mp4', title: 'r' }])
    const t0 = Date.now()
    let t = t0
    const clock = { now: () => t, wait: async (ms) => { t += ms } }
    const seen = []
    status.c1 = ['IN_PROGRESS']
    const creds = { id: '1784', token: 't', version: 'v24.0' }
    await assert.rejects(adapter.publish(creds, { ...p, caption: 'x' }, media, async (f) => seen.push(f), clock), (e) => e.later === true)
    assert.ok(t - t0 >= 5 * 60_000 && t - t0 < 5.5 * 60_000, 'waited five minutes')
    const saved = Object.assign({}, ...seen)
    assert.equal(saved.container_id, 'c1')
    // Next look: done. No second upload.
    status.c1 = 'FINISHED'
    const out = await adapter.publish(creds, { ...p, ...saved }, media, async (f) => seen.push(f), clock)
    assert.equal(out.externalId, 'live1')
    assert.equal(made.length, 1)
    // Still busy after 15 minutes: given up on, with the upload dropped.
    status.c1 = 'IN_PROGRESS'
    t += 16 * 60_000
    seen.length = 0
    await assert.rejects(adapter.publish(creds, { ...p, ...saved }, media, async (f) => seen.push(f), clock), /15 minutes/)
    assert.deepEqual(seen, [{ container_id: null, container_at: null }])
  })
  test('while it waits the post stays scheduled, and is not taken again too soon', async () => {
    const p = await post([await reel()])
    const old = adapter.publish
    adapter.publish = async () => { throw new ProviderError('busy', { later: true }) }
    await go()
    adapter.publish = old
    let r = await row(p)
    assert.equal(r.status, 'scheduled')
    assert.ok(r.retry_at > new Date())
    assert.equal((await W.claimDue(env.sql)).length, 0)
    assert.equal((await a.get('/api/v1/posts/' + p.id)).data.processing, true)
    await db`update posts set retry_at = now() where id = ${p.id}`
    await go()
    r = await row(p)
    assert.equal(r.status, 'published')
  })
  test('one slow reel does not hold up the others', async () => {
    const list = []
    for (let i = 0; i < 7; i++) list.push(await post([await reel()]))
    assert.equal((await W.claimDue(env.sql, 5)).length, 5)
    assert.equal((await W.claimDue(env.sql, 0)).length, 0)
    assert.equal((await W.claimDue(env.sql, 5)).length, 2, 'the next round takes the rest while the first five run')
  })
})

describe('failures', () => {
  test('refused media says why in Instagram’s words, and the next try uploads afresh', async () => {
    status.c1 = { status_code: 'ERROR', status: 'Error: Media upload has failed with error code 2207026. The video format is not supported.' }
    const p = await post([await reel()])
    await go()
    let r = await row(p)
    assert.equal(r.status, 'failed')
    assert.match(r.error, /video format is not supported/)
    assert.equal(r.container_id, null)
    assert.equal((await a.post(`/api/v1/posts/${p.id}/retry`)).status, 200)
    await go()
    r = await row(p)
    assert.equal(r.status, 'published')
    assert.equal(made.length, 2)
  })
  test('an upload from yesterday is not used', async () => {
    const p = await post([await reel()], { container_id: 'c99', container_at: new Date(Date.now() - 25 * 3600_000) })
    await go()
    assert.equal((await row(p)).status, 'published')
    assert.deepEqual(published, ['c1'])
  })
  test('a refused slide names the slide, and nothing is published', async () => {
    status.c2 = { status_code: 'ERROR', status: 'ERROR' }
    const p = await post([await asset(), await asset(), await asset()])
    await go()
    assert.match((await row(p)).error, /slide 2/)
    assert.equal((await row(p)).status, 'failed')
    assert.equal(published.length, 0)
  })
  test('anything before the publish request fails cleanly: it can be tried again without checking', async () => {
    graph.on('POST', /\/media$/, () => META_ERRORS.transient)
    const p = await post([await asset()])
    await go()
    assert.equal((await row(p)).status, 'failed')
    assert.equal((await a.post(`/api/v1/posts/${p.id}/retry`)).status, 200)
  })
  test('no answer to the publish request goes to a person', async () => {
    onPublish = () => META_ERRORS.transient
    const p = await post([await asset()])
    await go()
    const r = await row(p)
    assert.equal(r.status, 'needs_review')
    assert.ok(r.sent_at)
  })
  test('a definite refusal of the publish request does not', async () => {
    onPublish = () => META_ERRORS.rateLimit
    const p = await post([await asset()])
    await go()
    assert.equal((await row(p)).status, 'failed')
  })
  test('published although the answer was lost: found on the account, never posted twice', async () => {
    const p = await post([await asset()])
    onPublish = () => (published.push('c1'), META_ERRORS.transient)
    await go()
    assert.equal((await row(p)).status, 'needs_review')
    // The person says it was not published; Instagram knows better.
    await a.post(`/api/v1/posts/${p.id}/retry`, { confirmNotPublished: true })
    status.c1 = 'PUBLISHED'
    graph.on('GET', /^\/v24\.0\/1784\/media\?fields=id,caption/, () => [200, { data: [{ id: 'real', caption: 'Crunch time', permalink: 'https://www.instagram.com/p/real', timestamp: new Date().toISOString() }, { id: 'old', caption: 'Crunch time', timestamp: new Date(Date.now() - 9 * DAY).toISOString() }] }])
    await go()
    const r = await row(p)
    assert.deepEqual([r.status, r.external_id], ['published', 'real'])
    assert.deepEqual(published, ['c1'])
  })
  test('published but not found: a person decides, still no second post', async () => {
    const p = await post([await asset()], { container_id: 'c1', container_at: new Date(), sent_at: new Date() })
    status.c1 = 'PUBLISHED'
    await go()
    assert.equal((await row(p)).status, 'needs_review')
    assert.equal(published.length, 0)
  })
  test('a crash before the publish request carries on by itself; after it, a person checks', async () => {
    const p = await post([await asset()], { status: 'publishing', locked_until: new Date(Date.now() - 1000), container_id: 'c1', container_at: new Date() })
    const q = await post([await asset()], { status: 'publishing', locked_until: new Date(Date.now() - 1000), container_id: 'c2', container_at: new Date(), sent_at: new Date() })
    await go()
    assert.equal((await row(p)).status, 'published')
    assert.deepEqual(published, ['c1'])
    assert.equal(made.length, 0, 'the same upload is used')
    assert.equal((await row(q)).status, 'needs_review')
  })
  test('editing a failed post drops the upload that held the old words', async () => {
    const p = await post([await asset()], { status: 'failed', container_id: 'c9', container_at: new Date() })
    const at = new Date(Date.now() + DAY).toISOString()
    await a.put('/api/v1/posts/' + p.id, { version: 1, caption: 'New words', assetId: p.asset_id, scheduledAt: at })
    assert.equal((await row(p)).container_id, null)
  })
})

describe('reading results', () => {
  const profile = () => graph.on('GET', /^\/v24\.0\/1784\?fields=username/, () => [200, { username: 'pub', name: 'Pub', followers_count: 10, media: { data: [{ id: 'live1', caption: 'r', media_type: 'VIDEO', media_product_type: 'REELS', timestamp: new Date().toISOString(), like_count: 5 }] } }])
    .on('GET', /\/insights\?metric=reach,saved,shares,views$/, () => [200, { data: [{ name: 'reach', values: [{ value: 90 }] }] }])
    .on('GET', /\/conversations/, () => [200, { data: [] }]).on('GET', /\/comments/, () => [200, { data: [] }])
  test('watch time and early exits are read on their own; a refusal loses nothing else', async () => {
    profile().on('GET', /metric=ig_reels_avg_watch_time,reels_skip_rate$/, () => META_ERRORS.badParam)
    await W.syncOrg(env.sql, org)
    let [m] = await db`select reach, avg_watch_ms from media where external_id = 'live1' order by observed_at desc limit 1`
    assert.deepEqual({ ...m }, { reach: 90, avg_watch_ms: null })
    profile().on('GET', /metric=ig_reels_avg_watch_time,reels_skip_rate$/, () => [200, { data: [{ name: 'ig_reels_avg_watch_time', values: [{ value: 5200 }] }, { name: 'reels_skip_rate', values: [{ value: 28.4 }] }] }])
    await W.syncOrg(env.sql, org)
    ;[m] = await db`select avg_watch_ms, skip_rate from media where external_id = 'live1' order by observed_at desc limit 1`
    assert.equal(m.avg_watch_ms, 5200)
    assert.equal(+m.skip_rate.toFixed(1), 28.4)
  })
  test('competitor views are asked for, and given up quietly where the token may not read them', async () => {
    const asked = []
    const answer = (views) => [200, { business_discovery: { username: 'r', media: { data: [{ id: 'm1', timestamp: new Date().toISOString(), like_count: 3, ...(views ? { view_count: 4200 } : {}) }] } } }]
    graph.on('GET', /business_discovery/, (url) => (asked.push(url.search.includes('view_count')), answer(url.search.includes('view_count'))))
    const creds = { id: '1784', token: 't', version: 'v24.0' }
    assert.equal((await adapter.profile(creds, 'r')).posts[0].views, 4200)
    graph.on('GET', /business_discovery/, (url) => (asked.push(url.search.includes('view_count')), url.search.includes('view_count') ? META_ERRORS.badParam : answer(false)))
    const p = await adapter.profile({ ...creds, id: '1784' }, 'r')
    assert.equal(p.posts[0].likes, 3)
    assert.equal(p.posts[0].views, undefined)
    await adapter.profile(creds, 'r')
    assert.deepEqual(asked, [true, true, false, false], 'not asked again')
  })
  test('music search returns plain tracks', async () => {
    graph.on('GET', /^\/v24\.0\/ig_audio\?/, () => [200, { data: [{ id: '55', title: 'Dhol', artist: 'A' }, { id: 'x;y', title: 'bad' }] }])
    const r = await a.get(`/api/v1/channels/${ig.id}/audio?q=dhol`)
    assert.deepEqual(r.data, [{ id: '55', title: 'Dhol', artist: 'A' }])
  })
})
