// Autopilot and time: daylight saving, midnight, a workspace that moves, a computer whose clock is wrong.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { world, HOUR, DAY, kolkata, dayOf } from './autopilot-world.mjs'

let w
const db = (...x) => w.db(...x)
before(async () => { w = await world({ start: '2027-01-17T19:00:00Z' }) })
after(() => w.close())

describe('clocks and calendars', () => {
  test('daylight saving: a time that does not exist, and one that comes twice, give one post each', async () => {
    await w.set('2027-03-13T05:30:00Z')
    const a = await w.fresh({}, null)
    await db`update orgs set timezone = 'America/New_York' where id = ${a.org}`
    await a.on({ perDay: 1, times: [2] }) // 2:00 does not exist there on 14 March 2027
    await a.run(60)
    const ny = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
    const n = {}
    for (const p of a.ig.posts) n[ny(p.at)] = (n[ny(p.at)] || 0) + 1
    assert.deepEqual(n, { '2027-03-13': 1, '2027-03-14': 1, '2027-03-15': 1 })
    await w.set('2027-11-05T04:30:00Z')
    const b = await w.fresh({}, null)
    await db`update orgs set timezone = 'America/New_York' where id = ${b.org}`
    await b.on({ perDay: 1, times: [1] }) // 1:00 comes twice on 7 November 2027
    await b.run(75)
    const m = {}
    for (const p of b.ig.posts) m[ny(p.at)] = (m[ny(p.at)] || 0) + 1
    assert.ok(Object.values(m).every((x) => x === 1) && m['2027-11-07'] === 1, JSON.stringify(m))
  })
  test('a post at 23:00 and one at 01:00 stay on their own days', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [23] })
    await a.run(47)
    assert.deepEqual(a.ig.posts.map((p) => kolkata(p.at).slice(0, 2)), ['23', '23'])
    await a.on({ perDay: 1, times: [0] })
    await a.run(48)
    const n = {}
    for (const p of a.ig.posts) n[dayOf(p.at)] = (n[dayOf(p.at)] || 0) + 1
    assert.ok(Object.values(n).every((x) => x === 1), JSON.stringify(n))
  })
  test('the workspace moves to another time zone: never more than the number for a day', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1 })
    const tzs = ['America/Los_Angeles', 'Asia/Tokyo', 'Europe/London', 'Pacific/Kiritimati', 'Asia/Kolkata']
    for (const tz of tzs) {
      await a.run(20)
      await db`update orgs set timezone = ${tz} where id = ${a.org}`
    }
    await a.run(30)
    const gaps = a.ig.posts.map((p, i, all) => (i ? p.at - all[i - 1].at : Infinity))
    assert.ok(gaps.every((g) => g >= HOUR), JSON.stringify(gaps.map((g) => g / HOUR)))
    assert.ok(a.ig.posts.length <= 7 && a.ig.posts.length >= 4, String(a.ig.posts.length))
  })
  test('the computer\'s clock is set back an hour, then a day: nothing goes out again', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 2, times: [9, 12] })
    await a.run(12)
    assert.equal(a.ig.posts.length, 2)
    await w.skip(-HOUR)
    await a.run(2)
    await w.skip(-DAY)
    await a.run(20)
    assert.equal(new Set(a.ig.posts.map((p) => p.caption)).size, a.ig.posts.length)
    assert.ok(a.ig.posts.length <= 4)
  })
})
