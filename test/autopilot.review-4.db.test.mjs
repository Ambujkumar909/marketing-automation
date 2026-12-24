// Found by an independent review that tried to make autopilot post something wrong, too often or not at all
// (part 4 of 4). Each test states the promise that was broken.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, DAY, kolkata, dayOf } from './autopilot-world.mjs'
import { metaError } from '../src/channels/net.mjs'
let w
const db = (...x) => w.db(...x)
before(async () => { w = await world({ start: '2027-01-17T19:00:00Z' }) })
after(() => w.close())

test('D1 this computer\'s clock is 3 minutes fast, and the answer to a publish is lost: the post is still found', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  a.ig.fault = (s) => (s === 'publish' ? 'lost' : null)
  const push = a.ig.posts.push.bind(a.ig.posts)
  a.ig.posts.push = (p) => push({ ...p, at: new Date(p.at - 3 * MIN) }) // Instagram's own, right, clock
  await a.run(11)
  assert.equal(a.ig.posts.length, 1)
  assert.equal((await a.places())[0].status, 'published', JSON.stringify((await a.places()).slice(0, 1).map((x) => [x.status, x.kind, x.reason])))
})
test('D2 what Instagram answers when it suspects spam is read as a block', () => {
  assert.equal(metaError('Instagram', { code: 4, error_subcode: 2207051, message: 'We restrict certain activity to protect our community.' }, 403).reason, 'blocked')
})
test('D3 a place freed by "late" on a day that is already full never publishes a second post (holds)', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 2 })
  await w.round()
  const day = dayOf(Date.now())
  const at = (h) => new Date(Date.parse(day + 'T00:00:00Z') + (h - 5.5) * HOUR)
  for (const [n, h] of [[2, 9], [1, 19]]) {
    await db`update autopilot_posts set scheduled_at = ${at(h)} where org_id = ${a.org} and day = ${day}::date and n = ${n}`
    await db`update posts set scheduled_at = ${at(h)} where id = (select post_id from autopilot_posts where org_id = ${a.org} and day = ${day}::date and n = ${n})`
  }
  await a.run(9)
  await a.on({ perDay: 1 })
  await a.run(14)
  assert.equal(a.ig.posts.filter((p) => dayOf(p.at) === day).length, 1)
})
test('D4 the third errors stop in a week waits for a person', () => {
  const now = new Date()
  assert.equal(w.P.resumeAt('errors', [{ kind: 'errors', at: new Date(now - DAY) }, { kind: 'errors', at: new Date(now - 2 * DAY) }], now), null)
})
test('D5 paused while a batch of comments is being answered: the rest is not sent', async () => {
  const a = await w.fresh({}, { perDay: 1 })
  a.ig.posts.push({ id: 'p999002', caption: 'old', at: new Date(Date.now() - 2 * DAY) })
  await w.skip(5 * MIN)
  for (let i = 0; i < 6; i++) a.ig.comment(a.ig.posts[0], 'person' + i, 'price?')
  await w.W.syncOrg(w.env.sql, a.org)
  let once = false
  a.ig.fault = async (s) => { if (s === 'reply' && !once) { once = true; await db`update orgs set paused = true where id = ${a.org}` } return null }
  await w.W.runAutomation(w.env.sql)
  assert.ok(a.ig.replies.length <= 1, a.ig.replies.length + ' replies')
})
