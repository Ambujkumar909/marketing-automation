// Autopilot with several workers at once, uploads slower than their claim, the switch thrown halfway, and the
// database cut off. What went out is read from the stand-in account, not from Relay.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, kolkata, dayOf } from './autopilot-world.mjs'
import { connect } from '../src/db.mjs'

let w
const db = (...x) => w.db(...x)
before(async () => { w = await world({ start: '2027-01-17T19:00:00Z' }) })
after(() => w.close())

describe('several workers at once', () => {
  test('four workers racing through two days: each place once, each comment once', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 3, times: [8, 13, 18] })
    const pools = Array.from({ length: 4 }, () => connect(process.env.DATABASE_URL, { max: 4 }))
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    a.ig.processing = 1
    a.ig.fault = async () => { await wait(Math.random() * 8); return null }
    try {
      const from = Date.now()
      for (let t = 0; t < 48; t++) {
        await w.skip(HOUR)
        const last = a.ig.posts.at(-1)
        if (last && !a.ig.comments.some((c) => c.post === last.id)) for (const who of ['x', 'y', 'z']) a.ig.comment(last, who + last.id, 'price?')
        await Promise.all(pools.map(async (sql) => {
          await wait(Math.random() * 5)
          await w.pilot(sql)
          await w.draw(3, sql)
          await w.pilot(sql)
          await w.publish(sql)
          if (t % 2 === 0) await w.W.syncOrg(sql, a.org)
          await w.W.runAutomation(sql)
        }))
      }
      const days = {}
      for (const p of a.ig.posts) (days[dayOf(p.at)] ||= []).push(kolkata(p.at))
      for (const [d, at] of Object.entries(days)) assert.ok(at.length <= 3, d + ' ' + at)
      assert.ok(a.ig.posts.length >= 5, JSON.stringify(days))
      assert.equal(new Set(a.ig.posts.map((p) => p.caption)).size, a.ig.posts.length, 'the same post twice')
      assert.equal(new Set(a.ig.replies.map((r) => r.comment)).size, a.ig.replies.length, 'a comment answered twice')
      assert.ok(a.ig.replies.length >= 9)
      assert.ok(Date.now() > from)
    } finally { await Promise.all(pools.map((p) => p.end())) }
  })
  test('the switch, the stop and a round at the same moment: whichever wins, nothing is left behind', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 4 })
    for (let i = 0; i < 12; i++) {
      await Promise.all([w.pilot(), w.draw(5), w.pilot(), a.c.post('/api/v1/autopilot/stop'), w.pilot(), w.draw(5)])
      await w.pilot()
      assert.deepEqual([(await a.places()).length, (await a.posts()).length], [0, 0])
      await Promise.all([a.on({ perDay: 4 }), w.pilot(), a.on({ perDay: 2 }), w.pilot(), a.c.put('/api/v1/autopilot/lines', { off: [] })])
      await w.pilot()
      const [s] = await db`select per_day from autopilot where org_id = ${a.org}`
      const rows = await a.places()
      const hash = (await a.policy()).policy_hash
      assert.ok(rows.length && rows.every((x) => x.n <= s.per_day && x.policy_hash === hash))
      assert.equal((await a.posts()).length, rows.length)
    }
  })
})

const quiet = (p) => p.catch(() => {})

/** Holds Instagram's answer to one step until let go. */
function hold(ig, step) {
  let reached, go
  const at = new Promise((r) => (reached = r))
  const free = new Promise((r) => (go = r))
  let once = false
  ig.fault = async (s) => { if (s !== step || once) return null; once = true; reached(); await free; return null }
  return { at, go }
}

describe('slow, and stopped halfway', () => {
  for (const step of ['create', 'status'])
    test(`an upload that outlives its claim (at ${step}): a second worker publishes, the first finds it lost`, async () => {
      await w.midnight()
      const a = await w.fresh({}, { perDay: 1, times: [9] })
      await w.round()
      await w.skip(8.5 * HOUR + 10_000)
      const h = hold(a.ig, step)
      const slow = w.publish()
      await h.at
      await w.skip(13 * MIN)
      await w.publish()
      assert.equal(a.ig.posts.length, 1)
      h.go()
      await slow
      await w.round()
      assert.equal(a.ig.posts.length, 1)
      assert.equal((await a.places())[0].status, 'published')
      assert.equal((await a.posts()).find((p) => p.status === 'published').external_id, a.ig.posts[0].id)
    })
  test('the slow worker fails after the other one published: the post stays published', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    await w.round()
    await w.skip(8.5 * HOUR + 10_000)
    let reached, go, once = false
    const at = new Promise((r) => (reached = r))
    const free = new Promise((r) => (go = r))
    a.ig.fault = async (s) => { if (s !== 'status' || once) return null; once = true; reached(); await free; return [400, { error: { message: 'Bad', type: 'OAuthException', code: 100 } }] }
    const slow = w.publish()
    await at
    await w.skip(13 * MIN)
    await w.publish()
    go()
    await slow
    assert.equal((await a.posts()).find((p) => p.scheduled_at < Date.now()).status, 'published')
    await a.run(4)
    assert.equal(a.ig.posts.length, 1)
  })
  test('stopped while the picture is uploading: it does not go out', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    await w.round()
    await w.skip(8.5 * HOUR + 10_000)
    const h = hold(a.ig, 'create')
    const run = w.publish()
    await h.at
    // The page lives at the local address in this test; the upload has its links already.
    const r = await a.c.post('/api/v1/autopilot/stop')
    assert.equal(r.status, 200, JSON.stringify(r.data))
    h.go()
    await run
    assert.equal(a.ig.posts.length, 0)
    await a.run(4)
    assert.equal(a.ig.posts.length, 0)
    assert.equal((await a.posts()).length, 0)
  })
  test('paused, or tripped, while uploading: the same', async () => {
    for (const what of ['pause', 'trip']) {
      await w.midnight()
      const a = await w.fresh({}, { perDay: 1, times: [9] })
      await w.round()
      await w.skip(8.5 * HOUR + 10_000)
      const h = hold(a.ig, 'create')
      const run = w.publish()
      await h.at
      if (what === 'pause') await db`update orgs set paused = true where id = ${a.org}`
      else await db`update automation_policies set breaker_tripped_at = now(), breaker_reason = 'x' where org_id = ${a.org} and action = 'autopilot'`
      h.go()
      await run
      await a.run(3)
      assert.equal(a.ig.posts.length, 0, what)
    }
  })
  test('stopped after Instagram was asked: the post stays, and is on record', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    await w.round()
    await w.skip(8.5 * HOUR + 10_000)
    const h = hold(a.ig, 'publish')
    const run = w.publish()
    await h.at
    await a.c.post('/api/v1/autopilot/stop')
    h.go()
    await run
    await w.pilot()
    assert.equal(a.ig.posts.length, 1)
    assert.deepEqual((await a.places()).map((x) => x.status), ['published'])
  })
  test('the database is cut off at each step of a publish: it comes back and ends right', async () => {
    for (const step of ['create', 'status', 'publish', 'permalink']) {
      await w.midnight()
      const a = await w.fresh({}, { perDay: 1, times: [9] })
      await w.round()
      await w.skip(8.5 * HOUR + 10_000)
      const h = hold(a.ig, step)
      const run = quiet(w.publish())
      await h.at
      await db`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and usename = 'relay_app'`
      h.go()
      await run
      for (const m of [5, 13, 20, 20]) { await w.skip(m * MIN); await quiet(w.round()) }
      assert.equal(a.ig.posts.length, 1, step)
      assert.equal((await a.places())[0].status, 'published', step)
    }
  })
})

