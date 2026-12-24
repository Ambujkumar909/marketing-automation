// Autopilot over the days: comments, the computer having been off, festivals, and Instagram access running out.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, DAY, kolkata, dayOf } from './autopilot-world.mjs'
import { mail } from './helpers.mjs'

let w
const db = (...x) => w.db(...x)
before(async () => { w = await world({ start: '2027-01-17T19:00:00Z' }) }) // 00:30 on Monday 18 January in Kolkata
after(() => w.close())

describe('comments', () => {
  test('answered in the same run from the owner\'s words; others are left alone', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    await a.run(10, { sync: a.org })
    const p = a.ig.posts[0]
    a.ig.comment(p, 'asha', 'price please?')
    a.ig.comment(p, 'ravi', 'Kaha milega?')
    a.ig.comment(p, 'zed', 'My cat sat on it')
    w.ai.answers['Read one comment'] = () => ({ intent: 'other', sure: true })
    await a.run(1, { sync: a.org })
    assert.deepEqual(a.ig.replies.map((r) => r.text).sort(), ['Thank you! (price)', 'Thank you! (where_to_buy)'])
    assert.equal(a.ig.messages.length, 0, 'no private message')
    await a.run(3, { sync: a.org })
    assert.equal(a.ig.replies.length, 2, 'once each')
  })
  test('ones that came while the computer was off are answered within a day, older ones are not', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    a.ig.posts.push({ id: 'p999000', caption: 'old', at: new Date(Date.now() - 2 * DAY) })
    await a.run(1, { sync: a.org })
    a.ig.comment(a.ig.posts[0], 'early', 'price?')
    await w.skip(30 * HOUR)
    a.ig.comment(a.ig.posts[0], 'late', 'price?', new Date(Date.now() - 10 * HOUR))
    await a.run(1, { sync: a.org })
    assert.deepEqual(a.ig.replies.map((r) => a.ig.comments.find((c) => c.id === r.comment).from), ['late'])
  })
  test('none from before the switch was signed', async () => {
    const a = await w.fresh({}, null)
    a.ig.posts.push({ id: 'p999001', caption: 'old', at: new Date(Date.now() - 2 * DAY) })
    a.ig.comment(a.ig.posts[0], 'before', 'price?', new Date(Date.now() - 2 * HOUR))
    await a.on()
    await a.run(1, { sync: a.org })
    assert.equal(a.ig.replies.length, 0)
  })
})

describe('Relay was off', () => {
  test('three days off: no burst, today\'s place that is still ahead is used, and posting goes on', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 2, times: [9, 18] })
    await w.round()
    await w.skip(3 * DAY + 13 * HOUR) // back at 13:30
    await w.round()
    assert.equal(a.ig.posts.length, 0)
    await a.run(6)
    assert.deepEqual(a.ig.posts.map((p) => kolkata(p.at).slice(0, 2)), ['18'])
    await a.run(24)
    assert.equal(a.ig.posts.length, 3)
  })
  test('off over the morning post with free times: the evening is used instead', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1 })
    await w.round()
    // Whatever time was drawn, it is missed.
    const [x] = await a.places()
    await w.set(+x.scheduled_at + 2 * HOUR + 5 * MIN)
    await a.run(Math.ceil((20 * HOUR - (Date.now() + 5.5 * HOUR) % DAY) / HOUR) + 3)
    const today = a.ig.posts.filter((p) => dayOf(p.at) === x.day)
    if ((+x.scheduled_at + 5.5 * HOUR) % DAY < 16 * HOUR) assert.equal(today.length, 1)
    else assert.equal(today.length, 0)
  })
})

describe('festivals', () => {
  test('a fixed date is greeted on the day in the morning, a moon date the day after, both once', async () => {
    await w.set('2027-01-24T19:00:00Z')
    const a = await w.fresh({}, { perDay: 1 })
    await a.run(24 * 3)
    const day = a.ig.posts.find((p) => /Republic Day/.test(p.caption))
    assert.ok(day)
    assert.equal(dayOf(day.at), '2027-01-26')
    assert.ok(Number(kolkata(day.at).slice(0, 2)) < 12)
    await w.set('2027-03-08T19:00:00Z')
    await a.run(24 * 4)
    const eid = a.ig.posts.filter((p) => /Eid/.test(p.caption))
    assert.equal(eid.length, 1)
    assert.equal(dayOf(eid[0].at), '2027-03-11')
    assert.equal(a.ig.posts.filter((p) => /Republic Day/.test(p.caption)).length, 1)
  })
  test('the calendar leaves festivals to autopilot, and still drafts the brand\'s own dates', async () => {
    await w.set('2027-03-18T03:00:00Z')
    const a = await w.fresh({}, { perDay: 1 })
    await a.c.post('/api/v1/calendar/events', { title: 'Our birthday', day: '2027-03-22' })
    w.ai.answers['Write one original'] = () => ({ caption: 'It is our birthday, come and celebrate with us today.', angle: 'a', hypothesis: 'h', hookLine: 'Our birthday', cta: 'Join', visual: { scene: 's', productShot: 'p', onScreenText: 't', mood: 'm' }, beats: ['one'] })
    await w.W.runInsights(w.env.sql)
    const made = await db`select ref from calendar_drafts where org_id = ${a.org}`
    assert.ok(made.length <= 1 && made.every((x) => !x.ref.startsWith('festival')), JSON.stringify(made))
  })
  test('a festival switched off in the calendar is not greeted', async () => {
    await w.set('2027-08-13T19:00:00Z')
    const a = await w.fresh()
    await db`insert into org_festivals (org_id, festival_key, enabled) values (${a.org}, 'independence-day', false)`
    await a.run(48)
    assert.equal(a.ig.posts.filter((p) => /Independence/.test(p.caption)).length, 0)
    assert.equal(a.ig.posts.length, 2)
  })
})

describe('access to Instagram', () => {
  test('the earlier of the two end dates is stored, shown and warned about', async () => {
    const a = await w.fresh()
    const until = Math.floor(Date.now() / 1000) + 5 * 86400
    a.ig.tokenInfo = { expires_at: until + 50 * 86400, data_access_expires_at: until }
    mail.length = 0
    await w.W.checkTokens(w.env.sql)
    const [c] = await db`select token_expires_at, data_access_until from channels where org_id = ${a.org}`
    assert.equal(+c.data_access_until, until * 1000)
    assert.match(JSON.stringify(mail), /disconnects in 5 days/)
    const n = (await a.page()).need.find((x) => x.key === 'token')
    assert.equal(n.ok, false)
    assert.equal(+new Date(n.until), until * 1000)
    // A token with no end date at all.
    await db`update channels set token_checked_at = null, token_warned_at = null where org_id = ${a.org}`
    a.ig.tokenInfo = { expires_at: 0, data_access_expires_at: 0 }
    await w.W.checkTokens(w.env.sql)
    assert.equal((await a.page()).need.find((x) => x.key === 'token').ok, true)
  })
})
