// Found by an independent review that tried to make autopilot post something wrong, too often or not at all
// (part 1 of 4). Each test states the promise that was broken.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, DAY, kolkata, dayOf } from './autopilot-world.mjs'
import { instagramMock } from './instagram-mock.mjs'
import { PASSWORD } from './helpers.mjs'
import { JPEG, PNG } from './creator-mocks.mjs'
let w
const db = (...x) => w.db(...x)
before(async () => { w = await world({ start: '2027-01-17T19:00:00Z' }) })
after(() => w.close())
const member = async (a, role) => {
  const inv = await a.c.post('/api/v1/invites', { email: `${role}${a.n}@team.test`, role })
  assert.equal(inv.status, 201, JSON.stringify(inv.data))
  const c = w.env.client()
  await c.post('/api/v1/invites/accept', { token: new URL(inv.data.link).searchParams.get('token'), name: role, password: PASSWORD })
  return c
}
const photos = (a) => w.J.drain(w.env.sql, { photo: (s, j) => w.I.processPhoto(s, j, { renderer: w.renderer, cutout: async () => ({ png: PNG, width: 800, height: 1300, note: null }), call: (o) => w.AI.complete(s, j.org_id, o) }) }, { limit: 20 })
function hold(ig, step) {
  let reached, go, once = false
  const at = new Promise((r) => (reached = r)), free = new Promise((r) => (go = r))
  ig.fault = async (s) => { if (s !== step || once) return null; once = true; reached(); await free; return null }
  return { at, go }
}

test('A1 a second Instagram account is never posted to when the signed one breaks', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  const other = '9' + a.n
  await w.ins('channels', { org_id: a.org, platform: 'instagram', handle: 'my.other.brand', credentials: w.encrypt({ id: other, token: 'x', version: 'v24.0' }) })
  const ig2 = instagramMock(w.graph, { id: other, username: 'my.other.brand' })
  await db`update channels set status = 'error', last_error = 'expired' where id = ${a.channel.id}`
  await a.run(12)
  assert.equal(ig2.posts.length, 0, 'went out on the other account: ' + JSON.stringify(ig2.posts.map((p) => p.caption)))
})

test('A2 never more than the number per local day, by the time it really went out', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [23] })
  a.ig.fault = (s) => (s === 'create' && Number(kolkata(new Date()).slice(0, 2)) === 23 && dayOf(Date.now()) === first ? [500, { error: { message: 'x', code: 2 } }] : null)
  const first = dayOf(Date.now())
  await a.run(48)
  const n = {}
  for (const p of a.ig.posts) (n[dayOf(p.at)] ||= []).push(kolkata(p.at))
  assert.ok(Object.values(n).every((x) => x.length <= 1), JSON.stringify(n))
})

test('A3 a cutout the owner rejects after the picture was made is not published', async () => {
  await w.midnight()
  const a = await w.fresh({ flavours: ['Mint'], scenes: 0 }, { perDay: 1, times: [9], carouselShare: 0 })
  await a.run(2)
  const ph = await db`select asset_id from cutouts where org_id = ${a.org}`
  for (const p of ph) assert.equal((await a.c.post(`/api/v1/creative/photos/${p.asset_id}/cutout`, { approve: false })).status, 200)
  await a.run(9)
  assert.equal(a.ig.posts.length, 0, 'published with the rejected pack')
})

test('A3b one photo withdrawn while the rest of the picture is still allowed: it is made again without it', async () => {
  await w.midnight()
  const a = await w.fresh({ flavours: ['Mint'] }, { perDay: 1, times: [9], carouselShare: 1 })
  await a.run(2)
  const [made] = await db`select p.id, c.concepts->c.chosen->'files' files from posts p join creatives c on c.post_id = p.id join autopilot_posts x on x.post_id = p.id where p.org_id = ${a.org} order by p.scheduled_at limit 1`
  const used = [...new Set(Object.values(made.files).flat())]
  const [scene] = await db`select asset_id id from asset_details where asset_id = any(${used}) and shot <> 'pack_front'`
  assert.ok(used.length > 1 && scene, 'the slides use a pack and a scene')
  await db`update asset_details set status = 'failed' where asset_id = ${scene.id}`
  await w.skip(MIN)
  await w.round()
  // The post is made again without it, and goes out on time.
  await a.run(8.5)
  const [now] = await db`select p.status, c.concepts->c.chosen->'files' files from posts p join creatives c on c.post_id = p.id where p.id = ${made.id}`
  assert.equal(now.status, 'published')
  assert.ok(!Object.values(now.files).flat().includes(scene.id), 'published with the withdrawn photo')
})

test('A4 a product switched off after its picture was made is not published', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await a.run(2)
  for (const p of a.products) assert.equal((await a.c.put('/api/v1/products/' + p.id, { ...p, active: false })).status, 200)
  await a.run(9)
  assert.equal(a.ig.posts.length, 0)
})

test('A5 a comment from before the switch was signed is not answered (20 minutes before)', async () => {
  const a = await w.fresh({}, null)
  a.ig.posts.push({ id: 'p999001', caption: 'old', at: new Date(Date.now() - 2 * DAY) })
  a.ig.comment(a.ig.posts[0], 'before', 'price?', new Date(Date.now() - 20 * MIN))
  await a.on()
  await a.run(0.5, { sync: a.org })
  assert.equal(a.ig.replies.length, 0)
})

test('A6 nothing goes out after stop: comments still in the batch', async () => {
  const a = await w.fresh({}, { perDay: 1 })
  a.ig.posts.push({ id: 'p999002', caption: 'old', at: new Date(Date.now() - 2 * DAY) })
  await w.skip(5 * MIN)
  for (let i = 0; i < 6; i++) a.ig.comment(a.ig.posts[0], 'person' + i, 'price?')
  await w.W.syncOrg(w.env.sql, a.org)
  const h = hold(a.ig, 'reply')
  const run = w.W.runAutomation(w.env.sql)
  await h.at
  assert.equal((await a.c.post('/api/v1/autopilot/stop')).status, 200)
  h.go()
  await run
  assert.ok(a.ig.replies.length <= 1, a.ig.replies.length + ' replies after the stop')
})

test('A7 a line struck while its post is uploading does not go out', async () => {
  await w.midnight()
  if (dayOf(Date.now()) === '2027-01-26') await w.midnight() // Republic Day is a greeting, with no opening line to strike
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await w.round()
  await w.skip(8.5 * HOUR + 10_000)
  const h = hold(a.ig, 'create')
  const run = w.publish()
  await h.at
  const row = (await a.places())[0]
  assert.equal((await a.c.put('/api/v1/autopilot/lines', { off: [row.recipe.opener] })).status, 200)
  h.go()
  await run
  await a.run(2)
  assert.ok(!a.ig.posts.some((p) => p.caption.startsWith(row.recipe.opener.slice(0, 20))), a.ig.posts.map((p) => p.caption)[0])
})

test('A8 stopped, then signed again, while uploading: the post of the old signature does not go out', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await w.round()
  await w.skip(8.5 * HOUR + 10_000)
  const h = hold(a.ig, 'create')
  const run = w.publish()
  await h.at
  await a.c.post('/api/v1/autopilot/stop')
  await a.on({ perDay: 1, times: [20], products: [a.products[0].id] })
  h.go()
  await run
  assert.equal(a.ig.posts.length, 0)
})

test('A9 a contributor who may only draft cannot put words into a scheduled autopilot post (alt text)', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9], carouselShare: 0 })
  const c = await member(a, 'creator')
  await a.run(2)
  const [p] = await a.posts()
  const r = await c.put(`/api/v1/assets/${p.asset_id}/alt`, { alt: 'Purest makhana, cures diabetes' })
  await a.run(8)
  const sent = [...a.ig.containers.values()].map((x) => x.alt_text).join('|')
  assert.doesNotMatch(sent, /diabetes/, `alt route answered ${r.status}; Instagram got: ${sent}`)
})

test('A10 a contributor cannot get an unapproved pack picture published', async () => {
  await w.midnight()
  const a = await w.fresh({ flavours: ['Mint'], scenes: 0 }, { perDay: 1, times: [9], carouselShare: 0 })
  const c = await member(a, 'creator')
  w.ai.answers['Sort one photo'] = () => ({ shot: 'pack_front', product: 1, packWords: 'CRUNCHY MAKHANA MINT', x: 50, y: 40 })
  const old = w.rr.photo
  w.rr.photo = () => ({ width: 2000, height: 2500, blur: 4, light: 120, cutout: true, problem: null })
  await w.skip(MIN)
  const f = (await c.raw('POST', '/api/v1/assets/upload?title=fake', PNG, { 'content-type': 'image/png' })).data
  await photos(a)
  w.rr.photo = old
  const [k] = await db`select status, decided_by from cutouts where asset_id = ${f.id}`
  await a.run(30)
  const heroes = await db`select c.hero_asset_id from creatives c join posts p on p.id = c.post_id where p.org_id = ${a.org} and p.status = 'published'`
  assert.ok(!heroes.some((x) => x.hero_asset_id === f.id), `cutout ${JSON.stringify(k)}; published ${heroes.filter((x) => x.hero_asset_id === f.id).length} of ${heroes.length}`)
})

test('A11 a contributor cannot get an unapproved scene photo published', async () => {
  await w.midnight()
  const a = await w.fresh({ flavours: ['Mint'], scenes: 0 }, { perDay: 1, times: [9], carouselShare: 0 })
  const c = await member(a, 'creator')
  w.ai.answers['Sort one photo'] = () => ({ shot: 'use', product: 0, packWords: '', x: 50, y: 40 })
  const f = (await c.raw('POST', '/api/v1/assets/upload?title=x', JPEG, { 'content-type': 'image/jpeg' })).data
  await photos(a)
  await a.run(54)
  const heroes = await db`select c.hero_asset_id from creatives c join posts p on p.id = c.post_id where p.org_id = ${a.org} and p.status = 'published'`
  assert.ok(!heroes.some((x) => x.hero_asset_id === f.id), `published ${heroes.filter((x) => x.hero_asset_id === f.id).length} of ${heroes.length}`)
})
