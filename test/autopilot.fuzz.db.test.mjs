// Autopilot against chance: hours of random acts by the owner, the team, Instagram, Claude and the picture
// maker, in an order nobody planned, with the promises checked after each. FUZZ_SEED=n runs one other order,
// FUZZ_STEPS makes it longer. A failure prints the acts that led to it.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, DAY } from './autopilot-world.mjs'
import { META_ERRORS } from './graph-mock.mjs'
import { seeded } from '../src/modules/intel/playbook.mjs'

let w
const db = (...x) => w.db(...x)
before(async () => { w = await world({ start: '2027-01-17T19:00:00Z' }) })
after(() => w.close())
const STEPS = Number(process.env.FUZZ_STEPS || 160)
const SEEDS = process.env.FUZZ_SEED ? [Number(process.env.FUZZ_SEED)] : [11, 12]

async function play(seed) {
  const normal = seeded(seed)
  const roll = () => { const x = Math.abs(normal() * 997.13); return x - Math.floor(x) }
  const pick = (list) => list[Math.floor(roll() * list.length)]
  const a = await w.fresh({}, null)
  const acts = []
  const state = { on: false, paused: false, tz: 'Asia/Kolkata', signed: [], struck: [], perDay: new Map() }
  const day = (d, tz = state.tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d)
  // The most posts a day the owner ever allowed for a day, whichever zone the workspace was in then.
  const allow = (n) => { for (const t of [0, DAY, 2 * DAY]) for (const tz of ['Asia/Kolkata', 'America/New_York']) { const k = day(Date.now() + t, tz); state.perDay.set(k, Math.max(state.perDay.get(k) || 0, n)) } }
  let trouble = 0
  a.ig.fault = (step) => (roll() < trouble ? pick(['lost', 'timeout', META_ERRORS.transient, META_ERRORS.rateLimit, META_ERRORS.badParam, [200, {}], step === 'publish' ? META_ERRORS.blocked : 'timeout']) : null)
  const ACTS = {
    wait: async () => { const m = pick([5, 20, 30, 45, 60, 90, 90, 110, 400]); await w.skip(m * MIN); if (roll() < 0.8) await ACTS.round(); return m },
    round: async () => { for (const x of await w.round({ sync: roll() < 0.4 && a.org })) assert.equal(x.error, undefined); allow(state.n || 0) },
    two: async () => { await Promise.all([w.pilot(), w.draw(3), w.publish(), w.pilot(), w.publish()]) },
    sign: async () => {
      const n = pick([1, 2, 3, 4])
      const r = await a.on({ perDay: n, times: roll() < 0.4 ? [6, 10, 14, 19].slice(0, n) : [], carouselShare: Math.floor(roll() * 101), replies: roll() < 0.8, products: roll() < 0.3 ? [pick(a.products.filter((p) => !p.off)).id] : null })
      assert.equal(r.status, 200, JSON.stringify(r.data))
      state.on = true
      state.n = n
      allow(n)
      state.signed.push((await db`select signed from autopilot where org_id = ${a.org}`)[0].signed)
      return n
    },
    stop: async () => { assert.equal((await a.c.post('/api/v1/autopilot/stop')).status, 200); state.on = false; state.n = 0; state.stoppedAt = Date.now() },
    strike: async () => {
      const [x] = await db`select recipe from autopilot_posts where org_id = ${a.org} order by random() limit 1`
      if (x?.recipe.opener) state.struck.push({ line: x.recipe.opener, at: Date.now() })
      const r = await a.c.put('/api/v1/autopilot/lines', { off: state.struck.map((s) => s.line) })
      assert.equal(r.status, 200, JSON.stringify(r.data))
    },
    pause: async () => { state.paused = !state.paused; await db`update orgs set paused = ${state.paused} where id = ${a.org}` },
    zone: async () => { state.tz = state.tz === 'Asia/Kolkata' ? 'America/New_York' : 'Asia/Kolkata'; await db`update orgs set timezone = ${state.tz} where id = ${a.org}`; if (state.n) allow(state.n); return state.tz },
    person: async () => {
      const [p] = await db`select * from posts where org_id = ${a.org} and status in ('draft','scheduled','failed','needs_review') order by random() limit 1`
      if (!p) return
      const what = pick(['delete', 'edit', 'unschedule', 'submit', 'approve', 'picture', 'retry'])
      const r = what === 'delete' ? await a.c.del('/api/v1/posts/' + p.id) : what === 'edit' ? await a.c.put('/api/v1/posts/' + p.id, { version: p.version, caption: 'Typed by a person ' + roll(), assetId: p.asset_id, scheduledAt: p.scheduled_at })
        : what === 'picture' ? await a.c.post(`/api/v1/posts/${p.id}/creative`, {}) : await a.c.post(`/api/v1/posts/${p.id}/${what}`)
      assert.ok(r.status < 500, `${what}: ${JSON.stringify(r.data)}`)
      return `${what} ${p.status} ${r.status}`
    },
    network: async () => (trouble = pick([0, 0, 0, 0.1, 0.4, 1])),
    services: async () => { w.ai.status = pick([200, 200, 200, 500, 529]); w.rr.status = pick([200, 200, 200, 500]); const bad = roll() < 0.3; w.rr.problems = () => (bad && roll() < 0.7 ? ['Text over the pack.'] : []); return [w.ai.status, w.rr.status, bad] },
    product: async () => { const p = pick(a.products.slice(1)); p.off = !p.off; await db`update products set active = ${!p.off} where id = ${p.id}` },
    back: async () => { await w.skip(-pick([10, 60]) * MIN) },
    page: async () => { const r = await a.c.get('/api/v1/autopilot'); assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.on, state.on) },
  }
  const odds = { wait: 16, round: 4, two: 2, sign: 1.5, stop: 1, strike: 1, pause: 1, zone: 0.5, person: 2.5, network: 1.5, services: 1, product: 0.5, back: 0.3, page: 2 }
  const total = Object.values(odds).reduce((x, y) => x + y, 0)
  let seen = 0
  const check = async () => {
    const auto = await db`select p.*, a.recipe, c.concepts, c.chosen from posts p join autopilot_posts a on a.post_id = p.id left join creatives c on c.post_id = p.id where p.org_id = ${a.org} and p.source = 'autopilot'`
    const typed = new Set((await db`select caption from posts where org_id = ${a.org} and source <> 'autopilot'`).map((x) => x.caption))
    assert.equal(new Set(a.ig.posts.map((p) => p.caption)).size, a.ig.posts.length, 'the same post twice')
    for (const p of a.ig.posts.slice(seen)) {
      if (typed.has(p.caption)) continue
      const row = auto.find((x) => x.caption === p.caption)
      // A post that was dropped as unconfirmed, or went out in the moment it was stopped, has no row; its words still count.
      if (row) assert.ok(state.signed.some((signed) => w.X.compose(signed, row.recipe)?.caption === p.caption), 'words nobody signed: ' + p.caption)
      assert.ok(state.on || +p.at === state.stoppedAt, 'posted while off')
      assert.ok(!state.paused || p.at <= Date.now(), 'posted while paused')
      for (const s of state.struck) if (s.at < +p.at) assert.ok(!p.caption.startsWith(s.line.replaceAll('{b}', 'Munchi')), 'a struck line: ' + s.line)
      for (const word of [/purest/i, /naturally/i, /fresh/i, /health/i, /\{/]) assert.doesNotMatch(p.caption, word)
    }
    seen = a.ig.posts.length
    const mine = a.ig.posts.filter((p) => !typed.has(p.caption))
    const byDay = {}
    for (const x of auto.filter((x) => x.external_id)) { const k = day(x.scheduled_at); (byDay[k] ||= []).push(x) }
    for (const [k, list] of Object.entries(byDay)) assert.ok(list.length <= (state.perDay.get(k) ?? 4) || new Set(list.map((x) => x.policy_hash)).size > 1, `${list.length} on ${k}`)
    // Never more than the largest number ever allowed (4) in any 24 hours, plus what two time zones can overlap.
    for (const p of mine) assert.ok(mine.filter((x) => x.at - p.at >= 0 && x.at - p.at < DAY - 4 * HOUR).length <= 5, 'a burst')
    assert.equal(new Set(a.ig.replies.map((r) => r.comment)).size, a.ig.replies.length)
  }
  try {
    await ACTS.sign()
    for (let i = 0; i < STEPS; i++) {
      let x = roll() * total
      // An owner who stopped or paused it comes back to it before long, or most of the time nothing would happen.
      const name = !state.on && roll() < 0.4 ? 'sign' : state.paused && roll() < 0.4 ? 'pause' : Object.keys(odds).find((k) => (x -= odds[k]) < 0) || 'round'
      acts.push(name)
      const r = await ACTS[name]()
      if (r !== undefined) acts[acts.length - 1] += ' ' + r
      await check()
      if (a.ig.posts.length && roll() < 0.05) a.ig.comment(a.ig.posts.at(-1), 'who' + i, 'price?')
    }
    // Everything well again: whatever was going on ends by itself, and posting goes on.
    acts.push('well again')
    trouble = 0
    w.ai.status = w.rr.status = 200
    w.rr.problems = () => []
    await db`update products set active = true where org_id = ${a.org}`
    await db`update orgs set paused = false where id = ${a.org}`
    await db`update channels set status = 'active' where org_id = ${a.org}`
    state.paused = false
    await a.c.put('/api/v1/autopilot/lines', { off: [] })
    state.struck = []
    await ACTS.sign()
    const n = a.ig.posts.length
    await a.run(47, { sync: a.org })
    await check()
    assert.ok(a.ig.posts.length > n, 'it did not start again')
    const stuck = (await a.places()).filter((x) => ['making', 'scheduled'].includes(x.status) && x.scheduled_at < Date.now() - 3 * HOUR)
    assert.deepEqual(stuck, [], 'left hanging')
    assert.equal((await db`select count(*)::int n from posts where org_id = ${a.org} and source = 'autopilot' and status in ('draft','failed','needs_review') and scheduled_at < now() - interval '3 hours'`)[0].n, 0)
    return a.ig.posts.length
  } catch (e) {
    e.message += `\nseed ${seed}: ` + acts.join(', ')
    throw e
  }
}

describe('random days', () => {
  for (const seed of SEEDS)
    test(`order ${seed}`, async (t) => { t.diagnostic(`${await play(seed)} posts`) })
})
