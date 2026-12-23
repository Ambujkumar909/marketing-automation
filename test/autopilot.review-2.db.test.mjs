// Found by an independent review that tried to make autopilot post something wrong, too often or not at all
// (part 2 of 4). Each test states the promise that was broken.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, DAY, kolkata, dayOf } from './autopilot-world.mjs'
import { mail, PASSWORD } from './helpers.mjs'
import { JPEG, PNG } from './creator-mocks.mjs'
import { META_ERRORS } from './graph-mock.mjs'
let w
const db = (...x) => w.db(...x)
before(async () => { w = await world({ start: '2027-01-17T19:00:00Z' }) })
after(() => w.close())
const member = async (a, role) => {
  const inv = await a.c.post('/api/v1/invites', { email: `${role}${a.n}@team.test`, role })
  const c = w.env.client()
  await c.post('/api/v1/invites/accept', { token: new URL(inv.data.link).searchParams.get('token'), name: role, password: PASSWORD })
  return c
}
const photos = (a) => w.J.drain(w.env.sql, { photo: (s, j) => w.I.processPhoto(s, j, { renderer: w.renderer, cutout: async () => ({ png: PNG, width: 800, height: 1300, note: null }), call: (o) => w.AI.complete(s, j.org_id, o) }) }, { limit: 20 })

test('B1 what may be signed can also be posted: a pack size in the product name', async () => {
  await w.midnight()
  const a = await w.fresh({ products: ['Mint'], scenes: 1 }, null)
  await a.c.put('/api/v1/products/' + a.products[0].id, { ...a.products[0], name: 'Crunchy Makhana 70 g' })
  const need = (await a.page()).need.find((n) => n.key === 'words')
  assert.equal((await a.on({ perDay: 2 })).status, 200)
  await a.run(24 * 3, { step: 60 })
  assert.ok(a.ig.posts.length > 0, `page said "${need.text}" ok=${need.ok}; places: ${JSON.stringify((await a.places()).map((x) => [x.status, x.kind, x.reason]).slice(0, 3))}; stop: ${(await a.policy()).breaker_reason}`)
})
test('B1b the same with a pack size in the closing line', async () => {
  await w.midnight()
  const a = await w.fresh({ products: ['Mint'], scenes: 1 }, null)
  await db`update brands set cta = '250g and 70g packs at munchi.test' where org_id = ${a.org}`
  assert.equal((await a.on({ perDay: 2 })).status, 200)
  await a.run(24 * 3, { step: 60 })
  assert.ok(a.ig.posts.length > 0, JSON.stringify((await a.places()).map((x) => [x.status, x.kind, x.reason]).slice(0, 2)))
})
test('B2 no health or price wording can be signed', async () => {
  const say = (cta) => w.X.signProblems(w.X.snapshot({ brand: { name: 'Moomba', cta, language: 'english' }, products: [{ id: 'a', name: 'Makhana', flavour: 'Mint' }] }))
  const ok = ['The weight-loss snack. moomba.in', 'Our fat-burning crunch', 'Blood-pressure friendly', 'Buy 2 get 1 free at moomba.in', 'Only ₹99 at moomba.in', 'Flat 50% off today', 'Low-fat, trans-fat free'].filter((x) => !say(x).length)
  assert.deepEqual(ok, [])
})
test('B3 one product, a festival, and the first picture refused once: the day still gets a post', async () => {
  await w.set('2027-01-24T19:00:00Z')
  const a = await w.fresh({ products: ['Mint'], scenes: 3 }, { perDay: 1, times: [9] })
  let n = 0
  w.ai.answers['Take a last look'] = (d) => (/Republic/.test(JSON.stringify(d)) && ++n <= 2 ? { problems: ['The pack looks cut off.'] } : { problems: [] })
  await a.run(24 * 2.5)
  const on26 = a.ig.posts.filter((p) => dayOf(p.at) === '2027-01-26')
  assert.equal(on26.length, 1, JSON.stringify((await a.places()).map((x) => [x.day, x.status, x.tries, x.reason])))
})
test('B4 a festival photo is only used for festivals', async () => {
  await w.set('2027-05-02T19:00:00Z')
  const a = await w.fresh({ products: ['Mint'], scenes: 0 }, { perDay: 1, carouselShare: 0 })
  w.ai.answers['Sort one photo'] = () => ({ shot: 'festival', product: 0, packWords: '', x: 50, y: 40 })
  const f = (await a.c.raw('POST', '/api/v1/assets/upload?title=diwali+lamps', JPEG, { 'content-type': 'image/jpeg' })).data
  await photos(a)
  await a.run(24 * 4, { step: 60 })
  const used = await db`select p.caption, c.hero_asset_id h from creatives c join posts p on p.id = c.post_id where p.org_id = ${a.org} and p.status = 'published'`
  assert.ok(!used.some((x) => x.h === f.id), 'on an ordinary day in May: ' + used.find((x) => x.h === f.id)?.caption.split('\n')[0])
})
test('B5 three complaints on a two-day-old post stop autopilot at four posts a day', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 4, times: [5, 9, 13, 17] })
  await a.run(24 * 2, { sync: a.org, step: 60 })
  const p = a.ig.posts[0]
  for (let i = 0; i < 5; i++) a.ig.comment(p, 'person' + i, 'Worst product ever, I want a refund')
  const from = a.ig.posts.length
  await a.run(24, { sync: a.org, step: 60 })
  assert.equal((await a.policy()).trip_kind, 'complaints', `${a.ig.posts.length - from} more posts went out; complaints Relay saw: ${(await db`select count(*)::int n from messages where org_id = ${a.org}`)[0].n}`)
})
test('B6 the account\'s own comment is not answered', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await a.run(10, { sync: a.org })
  a.ig.comment(a.ig.posts[0], a.channel.handle, 'Where to buy? munchi.test')
  await a.run(2, { sync: a.org })
  assert.equal(a.ig.replies.length, 0, JSON.stringify(a.ig.replies))
})
test('B7 the channel is deleted and connected again: posting goes on the same day', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [18] })
  await a.run(3)
  assert.equal((await a.c.del('/api/v1/channels/' + a.channel.id)).status < 300, true)
  await a.run(1)
  await w.ins('channels', { org_id: a.org, platform: 'instagram', handle: a.channel.handle, credentials: w.encrypt({ id: String(a.n), token: 'x', version: 'v24.0' }) })
  await a.run(42)
  assert.equal(a.ig.posts.length, 2, JSON.stringify(await a.brief()))
})
test('B8 a festival switched off the evening before is not greeted', async () => {
  await w.set('2027-01-24T19:00:00Z')
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await a.run(12)
  assert.equal((await a.c.put('/api/v1/calendar/festivals/republic-day', { enabled: false })).status, 200)
  await a.run(36)
  assert.equal(a.ig.posts.filter((p) => /Republic/.test(p.caption)).length, 0)
})
