// Trends math: week starts in the workspace's time zone, trending now (last 14 days against the 14
// before) per theme, format and hook and per side, posting times, offers, posting rate, and the
// evidence ids behind each number.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { weekOf, weekStarts, computeTrends, direction, TREND_RULES } from '../src/modules/intel/trends.mjs'

const DAY = 86400_000
const NOW = new Date('2026-12-21T06:30:00Z') // a Monday, 12:00 in Kolkata
let n = 0
const P = (o) => ({ id: 'p' + n++, kind: 'competitor', accountId: 'r', handle: 'rival', interactions: 100, theme: 'taste', format: 'static', hook: 'none', offer: 'none', ...o, publishedAt: new Date(+NOW - o.daysAgo * DAY) })
const own = (o) => P({ kind: 'channel', accountId: 'me', handle: 'moomba', interactions: 50, ...o })

describe('weeks', () => {
  test('a week starts on Monday in the workspace time zone', () => {
    assert.equal(weekOf(new Date('2026-12-21T06:30:00Z'), 'Asia/Kolkata'), '2026-12-21')
    assert.equal(weekOf(new Date('2026-12-20T20:00:00Z'), 'Asia/Kolkata'), '2026-12-21', 'Sunday 20:00 UTC is Monday 01:30 in Kolkata')
    assert.equal(weekOf(new Date('2026-12-20T20:00:00Z'), 'UTC'), '2026-12-14')
    assert.equal(weekOf(new Date('2027-01-01T12:00:00Z'), 'UTC'), '2026-12-28', 'weeks run across a new year')
  })
  test('week starts are consecutive Mondays, oldest first, ending this week', () => {
    const w = weekStarts(NOW, 8, 'Asia/Kolkata')
    assert.equal(w.length, 8)
    assert.equal(w.at(-1), '2026-12-21')
    assert.equal(w[0], '2026-11-02')
    for (let i = 1; i < w.length; i++) assert.equal(Date.parse(w[i]) - Date.parse(w[i - 1]), 7 * DAY)
  })
})

describe('direction', () => {
  const r = TREND_RULES
  test('needs enough posts in both periods; a value absent before is new', () => {
    assert.equal(direction({ n: 3, share: 0.3 }, { n: 0, share: 0 }, r), 'new')
    assert.equal(direction({ n: 2, share: 0.5 }, { n: 0, share: 0 }, r), 'too few posts')
    assert.equal(direction({ n: 5, share: 0.5 }, { n: 2, share: 0.1 }, r), 'rising', 'common now, rare before')
    assert.equal(direction({ n: 0, share: 0 }, { n: 8, share: 0.6 }, r), 'falling', 'common before, gone now')
    assert.equal(direction({ n: 1, share: 0.1 }, { n: 1, share: 0.1 }, r), 'too few posts')
    assert.equal(direction({ n: 2, share: 0.3 }, { n: 4, share: 0.3 }, r), 'too few posts', 'not enough now to call it steady')
    assert.equal(direction({ n: 5, share: 0.5 }, { n: 4, share: 0.3 }, r), 'rising')
    assert.equal(direction({ n: 5, share: 0.2 }, { n: 4, share: 0.3 }, r), 'falling')
    assert.equal(direction({ n: 5, share: 0.32 }, { n: 4, share: 0.3 }, r), 'steady')
  })
})

describe('trending now', () => {
  // Before (14–27 days ago): rival posts 8 taste. Now (last 14 days): 4 taste and 4 recipe reels with
  // question hooks doing 3x. Moomba posts taste throughout.
  const posts = [
    ...Array.from({ length: 8 }, (_, i) => P({ daysAgo: 14.5 + i * 1.5, theme: 'taste' })),
    ...Array.from({ length: 4 }, (_, i) => P({ daysAgo: 4 + i * 2, theme: 'taste' })),
    ...Array.from({ length: 4 }, (_, i) => P({ daysAgo: 5 + i * 2, theme: 'recipe', format: 'reel', hook: 'question', interactions: 300 })),
    ...Array.from({ length: 6 }, (_, i) => own({ daysAgo: 4 + i * 4, theme: 'taste' })),
    P({ daysAgo: 1, theme: 'fresh', interactions: 99999 }),
    P({ daysAgo: 200, theme: 'old' }),
  ]
  const t = computeTrends(posts, { now: NOW, timeZone: 'Asia/Kolkata' })
  const row = (list, side, v) => list.find((r) => r.side === side && r.value === v)

  test('counts per side and period; old posts fall outside', () => {
    assert.deepEqual(t.counts.competitor, { now: 9, before: 8 })
    assert.equal(t.counts.own.now + t.counts.own.before, 6)
    assert.equal(row(t.themes, 'competitor', 'old'), undefined)
    assert.equal(t.days, 14)
  })
  test('a theme that appeared in the last 14 days is new, with its lift and posts', () => {
    const r = row(t.themes, 'competitor', 'recipe')
    assert.equal(r.direction, 'new')
    assert.equal(r.now.n, 4)
    assert.equal(r.before.n, 0)
    assert.ok(r.now.lift > 2.5, 'recipe does about 3x the account median: ' + r.now.lift)
    assert.equal(r.now.ids.length, 4)
    assert.equal(t.themes.filter((x) => x.side === 'competitor')[0].value, 'recipe', 'new and rising first')
  })
  test('a theme losing share is falling', () => {
    const r = row(t.themes, 'competitor', 'taste')
    assert.equal(r.direction, 'falling')
    assert.ok(r.change < -0.3, String(r.change))
  })
  test('an unsettled post counts toward share but not lift', () => {
    const r = row(t.themes, 'competitor', 'fresh')
    assert.equal(r.now.n, 1)
    assert.equal(r.now.lift, null)
    assert.equal(r.direction, 'too few posts')
  })
  test('formats and hooks use the same method', () => {
    assert.equal(row(t.formats, 'competitor', 'reel').direction, 'new')
    assert.equal(row(t.hooks, 'competitor', 'question').now.n, 4)
  })
  test('own side is separate', () => {
    assert.equal(row(t.themes, 'own', 'recipe'), undefined)
    assert.ok(row(t.themes, 'own', 'taste'))
  })
  test('weekly shares add up to 1 across a side, ids match counts', () => {
    for (const s of ['competitor', 'own'])
      for (const [i, w] of t.weeks.entries()) {
        const rows = t.themes.filter((r) => r.side === s)
        const n = rows.reduce((a, r) => a + r.weeks[i].n, 0)
        if (!n) continue
        assert.ok(Math.abs(rows.reduce((a, r) => a + r.weeks[i].share, 0) - 1) < 0.03, `${s} ${w}`)
        for (const r of rows) assert.equal(r.weeks[i].ids.length, Math.min(r.weeks[i].n, TREND_RULES.evidence))
      }
  })
  test('evidence ids are the strongest posts first', () => {
    const byId = new Map(posts.map((p) => [p.id, p]))
    const xs = row(t.themes, 'competitor', 'taste').before.ids.map((id) => byId.get(id).interactions)
    assert.deepEqual(xs, [...xs].sort((a, b) => b - a))
  })
  test('the period is a setting', () => {
    const w = computeTrends(posts, { now: NOW, timeZone: 'Asia/Kolkata', rules: { ...TREND_RULES, days: 7 } })
    assert.equal(w.days, 7)
    assert.ok(w.counts.competitor.now < t.counts.competitor.now)
  })
})

describe('times, offers and posting rate', () => {
  const base = new Date('2026-12-21T00:00:00Z')
  const at = (daysAgo, utcHour, o = {}) => ({ ...P({ daysAgo: 0, ...o }), publishedAt: new Date(+base - daysAgo * DAY + utcHour * 3600_000) })
  // Evenings (19:00 Kolkata) on weekdays 17, 15, 11 and 10 December do 3x; mornings (09:00) do 1x.
  const posts = [
    ...[5, 7, 9, 12, 13, 15].map((d) => at(d, 3.5)),
    ...[4, 6, 10, 11].map((d) => at(d, 13.5, { interactions: 300 })),
    at(4, 3.5, { offer: 'discount' }),
    at(20, 3.5, { offer: 'giveaway' }),
    ...[5, 6, 7].map((d) => at(d, 13.5, { kind: 'channel', accountId: 'me', handle: 'moomba', interactions: 40 })),
  ]
  const t = computeTrends(posts, { now: NOW, timeZone: 'Asia/Kolkata' })

  test('best posting time per side by median engagement', () => {
    const ev = t.times.find((x) => x.side === 'competitor' && x.slot === 'weekday-evening')
    assert.equal(ev.n, 4)
    assert.ok(ev.lift > 2)
    assert.equal(t.best.competitor, 'weekday-evening')
    assert.equal(t.best.own, null, 'too few own posts with a baseline')
  })
  test('offers now against before, with their kinds', () => {
    const c = t.offers.find((o) => o.side === 'competitor')
    assert.deepEqual([c.now.n, c.now.kinds], [1, ['discount']])
    assert.deepEqual([c.before.n, c.before.kinds], [1, ['giveaway']])
    assert.equal(c.weeks.reduce((a, w) => a + w.n, 0), 2)
    assert.equal(t.offers.find((o) => o.side === 'own').now.n, 0)
  })
  test('posting rate per week, now against before', () => {
    const r = t.cadence.find((x) => x.handle === 'rival')
    assert.equal(r.now, 5, '10 posts in 14 days')
    assert.equal(r.before, 1, '2 posts in the 14 days before')
    assert.equal(t.cadence.find((x) => x.handle === 'moomba').side, 'own')
  })
  test('no posts gives empty tables, not errors', () => {
    const e = computeTrends([], { now: NOW })
    assert.deepEqual([e.themes, e.formats, e.hooks, e.times, e.cadence], [[], [], [], [], []])
    assert.deepEqual(e.best, { competitor: null, own: null })
    assert.equal(e.offers[0].weeks.length, 8)
  })
})
