// Autopilot when something breaks: pictures refused or never made, Instagram refusing, answering late or not at
// all, and the stops that follow. In every case it ends by itself, and nothing goes out twice.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, dayOf } from './autopilot-world.mjs'
import { META_ERRORS } from './graph-mock.mjs'
import { mail } from './helpers.mjs'

let w
const db = (...x) => w.db(...x)
before(async () => { w = await world({ start: '2027-01-17T19:00:00Z' }) }) // 00:30 on Monday 18 January in Kolkata
after(() => w.close())

describe('pictures that fail', () => {
  test('refused by the picture maker: other words and photos, then the place is left empty', async () => {
    const a = await w.fresh()
    let n = 0
    w.rr.problems = () => (++n <= 2 ? ['The text runs over the pack.'] : [])
    await a.run(2)
    assert.ok((await a.posts()).every((p) => p.status === 'scheduled'), JSON.stringify(await a.brief()))
    const b = await w.fresh()
    w.rr.problems = () => ['The text runs over the pack.']
    await b.run(2)
    assert.ok((await b.places()).every((x) => x.status === 'dropped' && x.kind === 'picture'), JSON.stringify(await b.places()))
    assert.equal((await b.posts()).length, 0)
    assert.match((await b.places())[0].reason, /runs over the pack/)
  })
  test('the last look finds something: that picture never goes out, a clean one does', async () => {
    const a = await w.fresh()
    let n = 0
    w.ai.answers['Take a last look'] = () => ({ problems: ++n % 4 ? ['The pack looks bent.'] : [] })
    await a.run(4)
    for (const p of await a.posts()) assert.equal(p.status, 'scheduled')
    const c = await db`select status, problems from creatives where org_id = ${a.org}`
    assert.ok(c.every((x) => x.status === 'ready' && !x.problems.length))
  })
  test('an answer that is no answer counts as no look', async () => {
    const a = await w.fresh()
    w.ai.answers['Take a last look'] = () => ({ verdict: 'fine' })
    await a.run(6)
    assert.equal(a.ig.posts.length, 0)
    assert.ok((await a.posts()).every((p) => p.status === 'draft'))
  })
  for (const [what, stop] of [['the picture maker', (s) => (w.rr.status = s)], ['Claude', (s) => (w.ai.status = s)]])
    test(`${what} away for hours: waits, then carries on by itself`, async () => {
      await w.midnight()
      const a = await w.fresh({}, { perDay: 1, times: [19] })
      stop(500)
      await a.run(9)
      assert.ok((await a.posts()).length && (await a.posts()).every((p) => p.status === 'draft'))
      stop(200)
      await a.run(14)
      assert.equal(a.ig.posts.length, 1)
    })
  test('away past the time: that post is left out, the next one is made', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    w.rr.status = 500
    await a.run(14)
    assert.equal(a.ig.posts.length, 0)
    w.rr.status = 200
    await a.run(22)
    assert.equal(a.ig.posts.length, 1)
    assert.equal(dayOf(a.ig.posts[0].at), dayOf(Date.now()))
    assert.equal((await a.policy()).breaker_tripped_at, null)
  })
  test('no usable photo: says so and plans nothing; a photo later is enough', async () => {
    const a = await w.fresh({}, null)
    await a.on()
    await db`update cutouts set status = 'rejected' where org_id = ${a.org}`
    await db`update asset_details set status = 'reading' where org_id = ${a.org}`.catch(() => db`update asset_details set problem = 'x' where org_id = ${a.org}`)
    await a.run(1)
    assert.equal((await a.places()).length, 0)
    assert.match((await a.page()).idle, /photo|cutout/)
    await db`update cutouts set status = 'approved' where org_id = ${a.org}`
    await db`update asset_details set status = 'ready', problem = null where org_id = ${a.org}`
    await a.run(1)
    assert.equal((await a.places()).length, 2)
    assert.equal((await a.page()).idle, null)
  })
})

describe('publishing that fails', () => {
  test('refused for a while: the same post is tried again and goes out once', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    let n = 0
    a.ig.fault = (step) => (step === 'create' && ++n <= 2 ? META_ERRORS.rateLimit : null)
    await a.run(12, { step: 10 })
    assert.equal(a.ig.posts.length, 1)
    assert.equal((await a.brief())[0].split(' ')[2], 'published')
  })
  test('refused for good: left out after two hours, never late', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    a.ig.fault = (step) => (step === 'create' ? META_ERRORS.badParam : null)
    await a.run(20, { step: 10 })
    a.ig.fault = () => null
    assert.match((await a.brief())[0], /dropped publish/)
    assert.equal(a.ig.posts.length, 0)
  })
  test('published but the answer was lost: found on the account, counted once', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    a.ig.fault = (step) => (step === 'publish' ? 'lost' : null)
    await a.run(12)
    assert.equal(a.ig.posts.length, 1)
    const [x] = await a.places()
    assert.equal(x.status, 'published')
    const [p] = await db`select status, external_id, permalink from posts where id = ${x.post_id}`
    assert.deepEqual([p.status, p.external_id], ['published', a.ig.posts[0].id])
  })
  test('no answer and not on the account: left out after half an hour, never sent again', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    let asked = 0
    a.ig.fault = (step) => (step === 'publish' ? (asked++, 'timeout') : null)
    await a.run(20)
    assert.equal(asked, 1)
    assert.match((await a.brief())[0], /dropped unconfirmed/)
  })
  test('no answer and Instagram cannot be asked: waits, and finds it when it can', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    a.ig.fault = (step) => (step === 'publish' ? 'lost' : step === 'list' ? META_ERRORS.transient : null)
    await a.run(16)
    assert.equal((await a.posts()).filter((p) => p.status === 'needs_review').length, 1)
    a.ig.fault = () => null
    await a.run(1)
    assert.equal((await a.places())[0].status, 'published')
    assert.equal(a.ig.posts.length, 1)
  })
  test('the token stops working: nothing is lost or late, it says why, and reconnecting is enough', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    a.ig.fault = () => META_ERRORS.expired
    await a.run(30, { sync: a.org })
    assert.match((await a.page()).idle, /Instagram needs reconnecting/)
    assert.equal(a.ig.posts.length, 0)
    a.ig.fault = () => null
    await db`update channels set status = 'active', last_error = null where org_id = ${a.org}`
    await w.midnight()
    await a.run(12)
    assert.equal(a.ig.posts.length, 1)
  })
})

describe('the safety stop', () => {
  test('three places in a row fail: pauses six hours, tells the owner, starts again by itself; the third time in a week a person looks', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 4, times: [5, 9, 13, 17] })
    w.rr.problems = () => ['The text runs over the pack.']
    mail.length = 0
    await w.round()
    await w.round()
    for (let i = 0; i < 4; i++) await a.run(1)
    let p = await a.policy()
    assert.equal(p.trip_kind, 'errors')
    assert.ok(p.breaker_tripped_at && p.resume_at - p.breaker_tripped_at === 6 * HOUR)
    assert.match(JSON.stringify(mail), /Autopilot paused/)
    assert.match((await a.page()).stop.reason, /could not be made/)
    await a.run(7)
    p = await a.policy()
    assert.ok((await db`select 1 from audit_log where org_id = ${a.org} and action = 'autopilot.resumed'`).length)
    await a.run(24 * 4, { step: 60 })
    p = await a.policy()
    assert.ok(p.breaker_tripped_at)
    assert.equal(p.resume_at, null, 'a person has to look')
    w.rr.problems = () => []
    await a.run(24 * 3, { step: 60 })
    assert.equal(a.ig.posts.length, 0)
    await a.on()
    await a.run(30)
    assert.ok(a.ig.posts.length >= 1)
  })
  test('Instagram blocks the account: two days of quiet, not one more try', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 2, times: [9, 15] })
    let asked = 0
    a.ig.fault = (step) => (step === 'create' ? (asked++, META_ERRORS.blocked) : null)
    await a.run(40)
    assert.equal(asked, 1)
    const p = await a.policy()
    assert.equal(p.trip_kind, 'blocked')
    assert.equal(p.resume_at - p.breaker_tripped_at, 48 * HOUR)
    a.ig.fault = () => null
    await a.run(48)
    assert.ok(a.ig.posts.length >= 1)
  })
  test('three complaints on a post: stops until a person looks', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    await a.run(10)
    for (let i = 0; i < 3; i++) a.ig.comment(a.ig.posts[0], 'person' + i, 'Worst product ever, I want a refund')
    await w.skip(31 * MIN)
    await a.run(48, { sync: a.org })
    const p = await a.policy()
    assert.equal(p.trip_kind, 'complaints')
    assert.equal(p.resume_at, null)
    assert.equal(a.ig.posts.length, 1)
    assert.equal(a.ig.replies.length, 0, 'a complaint is never answered by itself')
  })
})

