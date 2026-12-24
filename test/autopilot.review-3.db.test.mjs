// Found by an independent review that tried to make autopilot post something wrong, too often or not at all
// (part 3 of 4). Each test states the promise that was broken.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, DAY, kolkata, dayOf } from './autopilot-world.mjs'
import { mail, PASSWORD } from './helpers.mjs'
import { JPEG } from './creator-mocks.mjs'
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

test('C1 the owner keeps only a few lines: posting carries on, or the owner is told', async () => {
  await w.midnight()
  const a = await w.fresh({ products: ['Mint'], scenes: 3 }, { perDay: 1, times: [9] })
  const L = (await db`select signed from autopilot where org_id = ${a.org}`)[0].signed.lines
  const off = Object.entries(L.moments).flatMap(([id, m]) => (id === 'crunch' ? m.openers.slice(1).concat(m.bodies.slice(1)) : Object.values(m).flat())).concat(L.asks.slice(2), Object.values(L.festivals).flatMap((f) => f.slice(1).flat()))
  assert.equal((await a.c.put('/api/v1/autopilot/lines', { off })).status, 200)
  mail.length = 0
  await a.run(24 * 6, { step: 60 })
  assert.ok(a.ig.posts.length >= 5 || mail.length, `${a.ig.posts.length} posts in 6 days, ${mail.length} emails, page: ${(await a.page()).idle}`)
})
test('C2 comment replies off: complaints that need the model still count for the safety stop', async () => {
  for (const replies of [true, false]) {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9], replies })
    w.ai.answers['Classify one social media comment'] = () => ({ intent: 'complaint', confidence: 0.99 })
    await a.run(10, { sync: a.org })
    for (let i = 0; i < 4; i++) a.ig.comment(a.ig.posts[0], 'person' + i, 'Mine had something crawling in it, my kid is crying')
    await a.run(2, { sync: a.org })
    assert.equal((await a.policy()).trip_kind, 'complaints', 'with replies ' + replies)
  }
})
test('C3 a contributor cannot cut a slide out of a carousel that waits for its second try', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9], carouselShare: 100 })
  const c = await member(a, 'creator')
  await a.run(2)
  const [p] = await a.posts()
  const slides = await db`select asset_id from post_assets where post_id = ${p.id} order by position`
  assert.equal(slides.length, 4)
  let n = 0
  a.ig.fault = (s) => (s === 'create' && n++ === 0 ? META_ERRORS.rateLimit || [400, { error: { message: 'x', code: 4 } }] : null)
  await w.set(+p.scheduled_at + MIN)
  await w.publish()
  const r = await c.del('/api/v1/assets/' + slides[1].asset_id)
  await a.run(1.5)
  const sent = [...a.ig.containers.values()].find((x) => x.media_type === 'CAROUSEL')
  assert.ok(!sent || sent.children.split(',').length === 4, `delete answered ${r.status}; went out with ${sent?.children.split(',').length} slides`)
})
test('C4 fewer posts a day, halfway through the day: nothing is made that cannot go out', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 2 })
  // The second place of the day went out in the morning; the first is planned for the evening.
  await w.round()
  const day = dayOf(Date.now())
  const at = (h) => new Date(Date.parse(day + 'T00:00:00Z') + (h - 5.5) * HOUR)
  await db`update autopilot_posts set scheduled_at = ${at(9)} where org_id = ${a.org} and day = ${day}::date and n = 2`
  await db`update posts set scheduled_at = ${at(9)} where id = (select post_id from autopilot_posts where org_id = ${a.org} and day = ${day}::date and n = 2)`
  await db`update autopilot_posts set scheduled_at = ${at(19)} where org_id = ${a.org} and day = ${day}::date and n = 1`
  await db`update posts set scheduled_at = ${at(19)} where id = (select post_id from autopilot_posts where org_id = ${a.org} and day = ${day}::date and n = 1)`
  await a.run(9)
  assert.equal(a.ig.posts.length, 1)
  await a.on({ perDay: 1 })
  await a.run(1)
  const extra = (await a.places()).filter((x) => x.day === day && x.n === 1)
  assert.equal(extra.length, 0, 'planned although the day is full: ' + JSON.stringify(extra.map((x) => [x.n, x.status, kolkata(x.scheduled_at)])))
})
test('C5 a festival draft waiting from before the switch does not lose the greeting', async () => {
  await w.set('2028-01-24T19:00:00Z')
  const [f] = await db`select key, year, day::text as day from festivals where key = 'holi' order by day limit 1`
  await w.set(Date.parse(f.day + 'T00:00:00Z') - 2 * DAY - 5 * HOUR)
  const a = await w.fresh({}, null)
  const p = await w.ins('posts', { org_id: a.org, channel_id: a.channel.id, caption: 'Holi draft', status: 'pending_approval', source: 'calendar', scheduled_at: new Date(f.day + 'T03:30:00Z') })
  await w.ins('calendar_drafts', { org_id: a.org, ref: `festival:holi:${f.year}`, post_id: p.id })
  await a.on({ perDay: 1, times: [9] })
  await a.run(24 * 3)
  assert.equal(a.ig.posts.filter((x) => /Holi/.test(x.caption)).length, 1, JSON.stringify(a.ig.posts.map((x) => [dayOf(x.at), x.caption.split('\n')[0]])))
})
test('C6 a manager who may not sign cannot change what is on the picture (logo)', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  const c = await member(a, 'manager')
  w.ai.answers['Sort one photo'] = () => ({ shot: 'other', product: 0, packWords: '', x: 50, y: 40 })
  const f = (await c.raw('POST', '/api/v1/assets/upload?title=logo', JPEG, { 'content-type': 'image/jpeg' })).data
  assert.equal((await c.put('/api/v1/brand/look', { logoAssetId: f.id, companyLine: 'Test Foods', colour: '#2E7D32', language: 'english' })).status, 200)
  const n = w.rr.calls.length
  await a.run(10)
  const page = await a.page()
  assert.equal(a.ig.posts.length, 1)
  assert.ok(!w.rr.calls.slice(n).some((x) => x.spec?.files.logo) || page.changed, `drawn with the new logo; page.changed=${page.changed}`)
})
test('C7 deleting the workspace works with autopilot on, and leaves nothing', async () => {
  const a = await w.fresh({}, { perDay: 2 })
  await a.run(3)
  const [o] = await db`select name from orgs where id = ${a.org}`
  const r = await a.c.del('/api/v1/org', { confirm: o.name })
  assert.ok(r.status < 300, JSON.stringify(r.data))
  for (const t of ['autopilot', 'autopilot_posts', 'automation_policies', 'posts', 'assets', 'creatives']) assert.equal((await db`select 1 from ${db(t)} where org_id = ${a.org}`).length, 0, t)
})
test('C8 the picture maker is broken for five days: the owner hears about it', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 2, times: [9, 18] })
  mail.length = 0
  w.rr.status = 500
  await a.run(24 * 5, { step: 60 })
  const pg = await a.page()
  assert.ok(mail.length || pg.idle || pg.stop, `${a.ig.posts.length} posts, no email, no stop, no notice; needs: ${pg.need.filter((n) => !n.ok).map((n) => n.key)}; places ${JSON.stringify((await a.brief()).slice(0, 4))}`)
})
test('C9 a post a person scheduled for the same minute and autopilot\'s post are an hour apart', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9], carouselShare: 0 })
  await a.run(2)
  const [p] = await a.posts()
  const [x] = await db`insert into assets (org_id, title, kind, mime, bytes, size) values (${a.org}, 'm', 'image', 'image/jpeg', ${JPEG}, ${JPEG.length}) returning id`
  await w.ins('posts', { org_id: a.org, channel_id: a.channel.id, caption: 'Mine', status: 'scheduled', asset_id: x.id, scheduled_at: p.scheduled_at })
  await a.run(10)
  assert.equal(a.ig.posts.length, 2)
  assert.ok(Math.abs(a.ig.posts[1].at - a.ig.posts[0].at) >= HOUR, 'minutes apart: ' + Math.abs(a.ig.posts[1].at - a.ig.posts[0].at) / MIN)
})
