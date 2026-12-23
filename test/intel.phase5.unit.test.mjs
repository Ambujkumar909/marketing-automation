// Phase 5, pure parts: hook types, Spearman, nearest neighbours, the hook-lab backtest, and the
// festival calendar's dates, due items and goals.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

process.env.APP_SECRET ||= randomBytes(32).toString('base64')
process.env.DATABASE_URL ||= 'postgres://unused@127.0.0.1:1/unused'
const K = await import('../src/modules/intel/hooks.mjs')
const C = await import('../src/modules/intel/calendar.mjs')

function rng(seed) {
  let x = seed >>> 0
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}
const unit = (v) => v.map((x) => x / Math.hypot(...v))

describe('hook types (text only)', () => {
  const cases = [
    ['Ever tried makhana with chai?', 'question'],
    ['Kya aapne try kiya?', 'question'],
    ['क्या आपने चखा?', 'question'],
    ['20% off this Diwali', 'offer'],
    ['New flavour drop: peri peri', 'offer'],
    ['Happy New Year from all of us', 'none'],
    ['7g protein in every pack', 'number'],
    ['Three ways to snack better', 'number'],
    ['Crunch time.', 'none'],
    ['', 'none'],
    [null, 'none'],
  ]
  for (const [text, type] of cases) test(`${JSON.stringify(text)} → ${type}`, () => assert.equal(K.hookType(text), type))
  test('only the first line, up to 125 characters, is the hook', () => {
    assert.equal(K.opening('Crunch time.\nWhat is your favourite?'), 'Crunch time.')
    assert.equal(K.hookType('Crunch time.\nWhat is your favourite?'), 'none')
    assert.equal(K.opening('x'.repeat(300)).length, 125)
  })
})

describe('Spearman', () => {
  test('perfect, reversed and unrelated orders', () => {
    assert.equal(K.spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1)
    assert.equal(K.spearman([1, 2, 3, 4], [40, 30, 20, 10]), -1)
    assert.equal(K.spearman([1, 2, 3], [1, 2]), null)
    assert.equal(K.spearman([1, 1, 1], [1, 2, 3]), null, 'no spread')
  })
  test('ties take their average rank (matches the textbook value)', () => {
    // x ranks 1, 2.5, 2.5, 4; y ranks 1, 2, 3, 4 → rho = 0.949
    assert.equal(K.spearman([1, 2, 2, 3], [1, 2, 3, 4]), 0.949)
  })
})

describe('hook-lab backtest', () => {
  // Posts whose engagement follows their direction in embedding space: the backtest should pass.
  const make = (n, signal, seed) => {
    const r = rng(seed)
    return Array.from({ length: n }, () => {
      const a = r() * Math.PI
      const vec = unit([Math.cos(a), Math.sin(a), 0.2 * (r() - 0.5)])
      return { vec, ratio: signal ? 0.5 + 2 * (a / Math.PI) + 0.1 * r() : r() * 3 }
    })
  }
  test('passes when nearby openings did alike', () => {
    const b = K.backtest(make(80, true, 1))
    assert.equal(b.passes, true)
    assert.ok(b.spearman > 0.8, JSON.stringify(b))
  })
  test('fails when engagement has nothing to do with the opening', () => {
    const b = K.backtest(make(80, false, 2))
    assert.equal(b.passes, false)
    assert.ok(Math.abs(b.spearman) < 0.3, JSON.stringify(b))
  })
  test('needs 30 posts with numbers', () => {
    assert.deepEqual(K.backtest(make(20, true, 3)), { spearman: null, n: 20, passes: false })
    assert.equal(K.backtest(make(40, true, 4).map((x) => ({ ...x, ratio: null }))).n, 0)
  })
  test('nearest leaves out the post itself and orders by similarity', () => {
    const items = [{ vec: [1, 0] }, { vec: [0.9, 0.1] }, { vec: [0, 1] }]
    const n = K.nearest([1, 0], items, 2, items[0])
    assert.deepEqual(n.map((x) => x.item), [items[1], items[2]])
  })
  test('type stats: median per hook type, best first', () => {
    const s = K.typeStats([{ hookType: 'question', ratio: 2 }, { hookType: 'question', ratio: 3 }, { hookType: 'none', ratio: 1 }, { hookType: 'offer', ratio: null }])
    assert.deepEqual(s, [{ hookType: 'question', median: 2.5, n: 2 }, { hookType: 'none', median: 1, n: 1 }])
  })
})

describe('festival calendar maths', () => {
  test('zonedTime gives the local hour in the workspace time zone', () => {
    assert.equal(C.zonedTime('2027-10-29', 9, 'Asia/Kolkata').toISOString(), '2027-10-29T03:30:00.000Z')
    assert.equal(C.zonedTime('2027-03-14', 9, 'America/New_York').toISOString(), '2027-03-14T13:00:00.000Z', 'on the daylight-saving day')
    assert.equal(C.zonedTime('2027-01-01', 0, 'UTC').toISOString(), '2027-01-01T00:00:00.000Z')
  })
  test('localDay uses the workspace date, not UTC', () => {
    assert.equal(C.localDay(new Date('2026-12-21T20:00:00Z'), 'Asia/Kolkata'), '2026-12-22')
    assert.equal(C.localDay(new Date('2026-12-21T20:00:00Z'), 'UTC'), '2026-12-21')
  })
  test('due items: tomorrow up to the lead time, never twice, soonest first', () => {
    const items = [
      { ref: 'a', day: '2026-12-21' },
      { ref: 'b', day: '2026-12-29' },
      { ref: 'c', day: '2026-12-22' },
      { ref: 'd', day: '2026-12-28' },
      { ref: 'e', day: '2026-12-25' },
    ]
    assert.deepEqual(C.dueItems(items, { today: '2026-12-21', leadDays: 7, drafted: new Set(['e']) }).map((x) => x.ref), ['c', 'd'])
  })
  test('goals: festivals avoid made-up offers; brand dates carry the team’s notes', () => {
    assert.match(C.goalFor({ kind: 'festival', name: 'Diwali', day: '2027-10-29' }), /Mention an offer only if one is in the approved facts/)
    assert.match(C.goalFor({ kind: 'event', name: 'Store opening', day: '2027-02-01', note: 'Pune, 10 am' }), /Notes from the team: Pune, 10 am/)
  })
})
