// Autopilot when the ground moves: the process killed at every single step, several workers at once, uploads
// slower than their claim, the switch thrown mid-publish, the database cut off, clocks and time zones. The one
// question each time: did the account get exactly what it should, by its own record?
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, dayOf } from './autopilot-world.mjs'

let w
const db = (...x) => w.db(...x)
before(async () => { w = await world({ start: '2027-01-17T19:00:00Z' }) })
after(() => w.close())

/** The database as a process sees it that is killed at its nth transaction, just before or just after it is saved. */
function mortal(sql, n, when) {
  const life = { dead: false, count: 0 }
  const die = () => { life.dead = true; throw Error('killed') }
  const at = (fn) => async (...x) => {
    if (life.dead) die()
    const mine = ++life.count === n
    if (mine && when === 'before') die()
    const r = await fn(...x)
    if (life.dead || mine) die()
    return r
  }
  return { life, sql: new Proxy(sql, { get: (t, k) => (k === 'begin' ? at(t.begin.bind(t)) : t[k]), apply: (t, _, x) => (life.dead ? Promise.reject(Error('killed')) : t(...x)) }) }
}
const quiet = (p) => p.catch(() => {})

describe('killed at every step', () => {
  test('while publishing: once on the account whatever the moment, or not at all when nobody can know', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    const lost = []
    let steps = 0
    for (let n = 1; n < 40; n++)
      for (const when of ['before', 'after']) {
        await w.midnight()
        await w.round()
        const day = dayOf(Date.now())
        await w.skip(8.5 * HOUR + 10_000)
        const { life, sql } = mortal(w.env.sql, n, when)
        // Nothing leaves a dead process.
        a.ig.fault = () => (life.dead ? 'timeout' : null)
        await quiet(w.publish(sql))
        await quiet(w.pilot(sql))
        a.ig.fault = () => null
        if (!life.dead) { steps = n - 1; break }
        for (const m of [5, 13, 13, 20, 20]) { await w.skip(m * MIN); await w.round() }
        const out = a.ig.posts.filter((p) => dayOf(p.at) === day)
        const [x] = (await a.places()).filter((p) => p.day === day)
        assert.ok(out.length <= 1, `twice after ${when} ${n}`)
        assert.equal(x.status, out.length ? 'published' : 'dropped', `${when} ${n}: ${JSON.stringify(x)}`)
        if (!out.length) { assert.equal(x.kind, 'unconfirmed'); lost.push(`${when} ${n}`) }
      }
    assert.ok(steps >= 8, 'every step was tried: ' + steps)
    // Only between writing down "asking now" and asking is a post given up on.
    assert.equal(lost.length, 1, lost.join(', '))
    assert.equal((await db`select count(*)::int n from media where org_id = ${a.org} and external_id in (select external_id from posts)`)[0].n <= a.ig.posts.length, true)
  })
  test('while planning, drawing and checking: the day still gets its one post', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    let steps = 0
    for (let n = 1; n < 80; n++)
      for (const when of ['before', 'after']) {
        await db`delete from autopilot_posts where org_id = ${a.org}`
        await db`delete from posts where org_id = ${a.org} and status <> 'published'`
        await w.midnight()
        const day = dayOf(Date.now())
        const { life, sql } = mortal(w.env.sql, n, when)
        await quiet(w.pilot(sql))
        for (let i = 0; i < 4; i++) await quiet(w.draw(10, sql))
        await quiet(w.pilot(sql))
        if (!life.dead) { steps = n - 1; break }
        for (const m of [1, 10, 16, 240, 245, 30]) { await w.skip(m * MIN); await w.round() }
        assert.equal(a.ig.posts.filter((p) => dayOf(p.at) === day).length, 1, `${when} ${n}: ${JSON.stringify(await a.places())}`)
      }
    assert.ok(steps >= 15, 'every step was tried: ' + steps)
    assert.equal(new Set(a.ig.posts.map((p) => p.caption)).size, a.ig.posts.length)
  })
  test('while answering a comment: never answered twice', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [9] })
    a.ig.posts.push({ id: 'p777', caption: 'x', at: new Date(Date.now() - HOUR) })
    let steps = 0
    for (let n = 1; n < 40; n++)
      for (const when of ['before', 'after']) {
        const who = `${when}${n}`
        a.ig.comment(a.ig.posts[0], who, 'price please?')
        const { life, sql } = mortal(w.env.sql, n, when)
        a.ig.fault = () => (life.dead ? 'timeout' : null)
        await quiet(w.W.syncOrg(sql, a.org))
        await quiet(w.W.runAutomation(sql))
        a.ig.fault = () => null
        const over = !life.dead
        if (over) steps = n - 1
        await w.skip(10 * MIN)
        await w.W.syncOrg(w.env.sql, a.org)
        await w.W.runAutomation(w.env.sql)
        const mine = a.ig.comments.find((c) => c.from === who).id
        assert.ok(a.ig.replies.filter((r) => r.comment === mine).length <= 1, 'answered twice after ' + who)
        // Room for the next one: the daily cap is not what is tested here.
        await db`delete from automation_runs where org_id = ${a.org}`
        if (over) { n = 99; break }
      }
    assert.ok(steps >= 5, String(steps) + JSON.stringify(await db`select body, intent, sender_name, reply_attempted, received_at from messages where org_id = ${a.org}`))
  })
  test('while answering a message by a keyword rule: never answered twice', async () => {
    const a = await w.fresh({}, null)
    await a.c.post('/api/v1/rules', { keyword: 'menu', reply: 'Here is our menu' })
    let steps = 0
    for (let n = 1; n < 40 && !steps; n++)
      for (const when of ['before', 'after']) {
        const who = `9${when === 'after' ? 1 : 0}${n}`
        a.ig.dm(who, 'Can I see the menu?')
        const { life, sql } = mortal(w.env.sql, n, when)
        await quiet(w.W.syncOrg(sql, a.org))
        const over = !life.dead
        await w.skip(5 * MIN)
        await w.W.syncOrg(w.env.sql, a.org)
        const sent = a.ig.messages.filter((m) => m.recipient.id === who)
        assert.ok(sent.length <= 1, 'answered twice after ' + who)
        if (over) { assert.equal(sent.length, 1); steps = n - 1; break }
      }
    assert.ok(steps >= 4, String(steps))
  })
})

