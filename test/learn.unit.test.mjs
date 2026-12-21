// Self-learning posting, pure parts: posting slots, relative engagement, the playbook's belief update,
// Thompson choice, plans, grounding checks, outcomes, next slot times, and the simulated learning eval.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

process.env.APP_SECRET ||= randomBytes(32).toString('base64')
process.env.DATABASE_URL ||= 'postgres://unused@127.0.0.1:1/unused'
const P = await import('../src/modules/intel/playbook.mjs')
const L = await import('../src/modules/intel/learn.mjs')
const { hookType, spearman } = await import('../src/modules/intel/hooks.mjs')
const { containment } = await import('../src/modules/automation/checks.mjs')
const { simulateLearning, simulateBacktest, THRESHOLDS } = await import('../src/modules/intel/evals.mjs')

describe('slots', () => {
  test('dayparts and weekends', () => {
    assert.equal(P.slotOf(9, 'Monday'), 'weekday-morning')
    assert.equal(P.slotOf(13, 'Saturday'), 'weekend-afternoon')
    assert.equal(P.slotOf(19, 'Friday'), 'weekday-evening')
    assert.equal(P.slotOf(23, 'Sunday'), 'weekend-night')
    assert.equal(P.slotOf(3, 'Tuesday'), 'weekday-night')
    assert.equal(P.slotHour('weekend-evening'), 19)
  })
  test('local time in the workspace time zone', () => {
    assert.deepEqual(P.localParts(new Date('2026-12-21T13:00:00Z'), 'Asia/Kolkata'), { hour: 18, weekday: 'Monday' })
    assert.deepEqual(P.localParts(new Date('2026-12-21T20:00:00Z'), 'Asia/Kolkata'), { hour: 1, weekday: 'Tuesday' })
  })
  test('next slot time: the next matching day at the slot hour, at least 2 hours away', () => {
    const now = new Date('2026-12-21T06:30:00Z') // Monday 12:00 in Kolkata
    assert.equal(L.nextSlotTime('weekday-evening', now, 'Asia/Kolkata').toISOString(), '2026-12-21T13:30:00.000Z', 'today 19:00')
    assert.equal(L.nextSlotTime('weekday-morning', now, 'Asia/Kolkata').toISOString(), '2026-12-22T03:30:00.000Z', 'tomorrow 09:00')
    assert.equal(L.nextSlotTime('weekend-afternoon', now, 'Asia/Kolkata').toISOString(), '2026-12-26T07:30:00.000Z', 'Saturday 13:00')
    assert.equal(L.nextSlotTime('weekday-afternoon', new Date('2026-12-21T06:00:00Z'), 'Asia/Kolkata').toISOString(), '2026-12-22T07:30:00.000Z', '13:00 today is under 2 hours away')
  })
})

describe('relative engagement and outcomes', () => {
  test('each post against its own account’s median; too little history gives none', () => {
    const posts = [...[10, 20, 30, 40, 50].map((x) => ({ accountId: 'a', interactions: x })), ...[1000, 2000].map((x) => ({ accountId: 'b', interactions: x }))]
    const r = P.withRatios(posts)
    assert.deepEqual(r.slice(0, 5).map((x) => x.ratio), [1 / 3, 2 / 3, 1, 4 / 3, 5 / 3])
    assert.ok(r.slice(5).every((x) => x.ratio === null))
  })
  test('outcome ratio once settled', () => {
    assert.equal(P.outcomeRatio(200, [100, 90, 110, 100, 95]), 2)
    assert.equal(P.outcomeRatio(200, [100, 90]), null)
    assert.equal(P.outcomeRatio(null, [1, 2, 3, 4, 5]), null)
    assert.equal(P.outcomeRatio(5, [0, 0, 0, 0, 0]), null)
  })
})

describe('playbook belief', () => {
  const posts = (kind, value, ratios) => ratios.map((ratio, i) => ({ id: `${kind}-${value}-${i}`, kind, theme: value, ratio }))
  test('competitors set the starting belief; the brand’s own posts move it', () => {
    const comp = posts('competitor', 'gifting', [2, 2.2, 1.8, 2, 2.1])
    const before = P.buildPlaybook(comp).theme[0]
    assert.ok(before.lift > 1.5 && before.own === 0 && before.competitor === 5)
    const after = P.buildPlaybook([...comp, ...posts('channel', 'gifting', Array(20).fill(0.8))]).theme[0]
    assert.ok(after.lift < 1, `20 weak own posts outweigh competitors: ${after.lift}`)
    assert.ok(after.sd < before.sd, 'more evidence, narrower belief')
  })
  test('under 3 competitor posts give no prior; a value with no number is ignored', () => {
    const pb = P.buildPlaybook([...posts('competitor', 'x', [5, 5]), { kind: 'channel', theme: 'y', ratio: null }])
    assert.equal(pb.theme[0].value, 'x')
    assert.ok(pb.theme[0].mean < Math.log(5) / 2, 'two posts barely move a neutral belief')
    assert.equal(pb.theme.find((a) => a.value === 'y'), undefined)
  })
  test('evidence lists the best posts first, at most 5', () => {
    const pb = P.buildPlaybook(posts('competitor', 'x', [1, 3, 2, 5, 4, 0.5, 6]))
    assert.deepEqual(pb.theme[0].evidence, ['competitor-x-6', 'competitor-x-3', 'competitor-x-4', 'competitor-x-1', 'competitor-x-2'])
  })
  test('Thompson choice is repeatable with a seed and respects the allowed list', () => {
    const arms = [{ value: 'a', mean: 0.5, sd: 0.01 }, { value: 'b', mean: 0, sd: 0.01 }]
    assert.equal(P.choose(arms, P.seeded(3)).value, 'a')
    assert.equal(P.choose(arms, P.seeded(3), ['b']).value, 'b')
    assert.equal(P.choose(arms, P.seeded(3), ['z']), null)
    const n1 = P.seeded(7)
    const n2 = P.seeded(7)
    assert.equal(n1(), n2())
  })
  test('plans: fixed dimensions stay, untried allowed values can be tried, prediction from used evidence', () => {
    const pb = P.buildPlaybook([...posts('competitor', 'gifting', [2, 2, 2, 2]), ...posts('competitor', 'taste', [1, 1, 1, 1])])
    const p = P.plan(pb, { normal: P.seeded(1), fixed: { theme: 'festival' }, allowed: { hook: ['question'] } })
    assert.equal(p.picks.theme.value, 'festival')
    assert.equal(p.picks.hook.value, 'question')
    assert.equal(p.predicted, null, 'nothing with evidence was chosen')
    const q = P.plan(pb, { normal: P.seeded(1), allowed: { theme: ['gifting', 'taste'] } })
    assert.ok(q.predicted > 0)
  })
  test('property: a much better arm with lots of evidence is chosen nearly always', () => {
    const arms = [{ value: 'good', mean: 0.6, sd: 0.05 }, { value: 'bad', mean: 0, sd: 0.05 }]
    const n = P.seeded(11)
    let good = 0
    for (let i = 0; i < 500; i++) if (P.choose(arms, n).value === 'good') good++
    assert.ok(good >= 495)
  })
})

describe('grounding checks', () => {
  const p = { picks: { hook: { value: 'question' } } }
  test('the caption must open with the planned hook type', () => {
    assert.deepEqual(P.groundingProblems('Ever tried makhana with chai?\nOrder now', p, { hookType, containment }), [])
    assert.match(P.groundingProblems('Makhana with chai.', p, { hookType, containment })[0], /question hook/)
  })
  test('visual hooks are not checked from text; copying an example is', () => {
    assert.deepEqual(P.groundingProblems('anything', { picks: { hook: { value: 'visual-surprise' } } }, { hookType, containment }), [])
    const ex = 'roasted makhana tossed in peri peri spice for your evening chai break'
    assert.match(P.groundingProblems('Roasted makhana tossed in peri peri spice for your evening chai break?', p, { hookType, containment, examples: [ex] })[0], /repeats an example/)
  })
})

describe('learning eval (simulated brand)', () => {
  test(`own results override misleading competitor evidence: best theme in ≥ ${THRESHOLDS.learningBestShare} of late drafts`, () => {
    let total = 0
    for (let seed = 1; seed <= 10; seed++) total += simulateLearning({ ...P, seed }).bestShare
    const avg = total / 10
    assert.ok(avg >= THRESHOLDS.learningBestShare, `average best-theme share ${avg}`)
  })
})

describe('recency', () => {
  const comp = (theme, ratio, ageDays) => ({ id: `${theme}${ageDays}`, kind: 'competitor', accountId: 'r', theme, ratio, ageDays })
  test('weight halves every half-life; no age counts fully', () => {
    assert.equal(P.recencyWeight(0), 1)
    assert.equal(P.recencyWeight(14), 0.5)
    assert.equal(P.recencyWeight(28), 0.25)
    assert.equal(P.recencyWeight(undefined), 1)
    assert.equal(P.recencyWeight(-3), 1, 'a future date counts as today')
    assert.equal(P.recencyWeight(45, { halfLife: 45 }), 0.5)
  })
  test('a theme that worked a month ago but not lately is believed less than one working now', () => {
    const posts = [
      ...[40, 41, 42, 43, 44, 45].map((a) => comp('old-hit', 4, a)),
      ...[1, 2, 3].map((a) => comp('old-hit', 0.8, a)),
      ...[1, 2, 3, 4].map((a) => comp('new-hit', 2, a)),
    ]
    const pb = P.buildPlaybook(posts)
    const lift = (v) => pb.theme.find((a) => a.value === v).lift
    assert.ok(lift('new-hit') > lift('old-hit'), `${lift('new-hit')} vs ${lift('old-hit')}`)
    // Without decay the old hit wins: that is what the half-life changes.
    const flat = P.buildPlaybook(posts, { ...P.PLAY, halfLife: 1e9 })
    assert.ok(flat.theme.find((a) => a.value === 'old-hit').lift > flat.theme.find((a) => a.value === 'new-hit').lift)
  })
  test('one viral post cannot dominate: shrinkage keeps a single 20x post near the usual', () => {
    const pb = P.buildPlaybook([comp('viral', 20, 1), ...[1, 2, 3, 4, 5].map((a) => comp('steady', 1.5, a))])
    const viral = pb.theme.find((a) => a.value === 'viral')
    assert.ok(viral.lift < 1.01 && viral.sd > 0.5, JSON.stringify(viral))
  })
  test('old posts count as fewer pieces of evidence, so the belief stays wider', () => {
    const fresh = P.buildPlaybook([1, 2, 3, 4].map((a) => ({ ...comp('t', 1.5, a), kind: 'channel' })))
    const stale = P.buildPlaybook([60, 61, 62, 63].map((a) => ({ ...comp('t', 1.5, a), kind: 'channel' })))
    assert.equal(fresh.theme[0].own, 4)
    assert.equal(stale.theme[0].own, 4, 'the count shown is still the number of posts')
    assert.ok(stale.theme[0].sd >= fresh.theme[0].sd - 1e-9)
  })
  test('evidence favours strong recent posts', () => {
    const pb = P.buildPlaybook([comp('t', 3, 60), comp('t', 2.5, 1), comp('t', 1, 2), comp('t', 1, 3)])
    assert.equal(pb.theme[0].evidence[0], 't1')
  })
})

describe('fixed picks and prediction', () => {
  test('a fixed value keeps its known numbers and counts toward the prediction', () => {
    const pb = { theme: [{ value: 'festival', mean: 0.4, sd: 0.1, lift: 1.49, own: 2, competitor: 5, evidence: [] }], format: [], hook: [], slot: [] }
    const p = P.plan(pb, { normal: P.seeded(1), fixed: { theme: 'festival' } })
    assert.equal(p.picks.theme.fixed, true)
    assert.equal(p.picks.theme.lift, 1.49)
    assert.equal(p.predicted, 1.49)
  })
  test('predictLog averages the beliefs of the values a post has', () => {
    const pb = { theme: [{ value: 'a', mean: 0.2, own: 1, competitor: 0 }], format: [{ value: 'reel', mean: 0.4, own: 0, competitor: 3 }], hook: [], slot: [] }
    assert.ok(Math.abs(P.predictLog(pb, { theme: 'a', format: 'reel', hook: 'none' }) - 0.3) < 1e-9)
    assert.equal(P.predictLog(pb, { theme: 'zzz' }), null)
  })
})

describe('backtest', () => {

  // A shift: until 20 days ago 'a' did 2x and 'b' 0.7x; since then it is the other way round.
  let k = 0
  const posts = []
  for (let age = 1; age < 120; age += 0.5) {
    const theme = k++ % 2 ? 'a' : 'b'
    const good = age < 20 ? theme === 'b' : theme === 'a'
    posts.push({ id: 'x' + k, kind: 'competitor', accountId: 'r', theme, ratio: (good ? 2 : 0.7) * (1 + 0.1 * Math.sin(k)), ageDays: age })
  }
  const r = P.backtest(posts, P.BACKTEST_SETTINGS, { spearman })
  const by = Object.fromEntries(r.map((x) => [x.name, x]))
  test('reports each setting with its sample, rank correlation and top-versus-bottom lift', () => {
    assert.equal(r.length, P.BACKTEST_SETTINGS.length)
    for (const x of r) assert.ok(x.n >= 6 && x.spearman != null && x.topVsBottom != null, JSON.stringify(x))
  })
  test('after a shift in taste, recent-weighted settings predict better than no decay', () => {
    assert.ok(by['14-day half-life, 120-day window'].spearman > by['no decay, 90-day window'].spearman, JSON.stringify(r))
    assert.ok(by['last 14 days only'].spearman > by['no decay, 90-day window'].spearman)
  })
  test('the playbook only sees posts settled before each test week (no peeking)', () => {
    const peek = posts.map((p) => ({ ...p })) // same data; a leak would let a test week's own posts in
    const only = P.backtest(peek.filter((p) => p.ageDays < 7), P.BACKTEST_SETTINGS.slice(0, 1), { spearman })
    assert.equal(only[0].spearman, null, 'with no history before the test weeks there is nothing to rank by')
  })
  test('too few test posts gives no score', () => {
    assert.equal(P.backtest(posts.slice(0, 3), P.BACKTEST_SETTINGS, { spearman })[0].spearman, null)
  })
})

describe('reasons in plain words', () => {
  test('each pick gets a line with its numbers', () => {
    const picks = {
      theme: { value: 'recipe', lift: 2.1, own: 0, competitor: 6, competitorLift: 2.4, ownLift: null },
      format: { value: 'reel', lift: 1.4, own: 3, competitor: 5, competitorLift: 1.5, ownLift: 1.3 },
      hook: { value: 'question', lift: 1, own: 0, competitor: 0 },
      slot: { value: 'weekday-evening', lift: 1.2, own: 2, competitor: 9, competitorLift: 1.2, ownLift: 1.1 },
    }
    const lines = L.whyLines(picks, { labels: { recipe: 'Recipes' }, halfLife: 14 })
    assert.match(lines[0], /^Theme: Recipes\. competitors' 6 posts did 2\.4× their usual; you have not tried it yet\. Expected 2\.1×/)
    assert.match(lines[1], /your 3 did 1\.3× yours/)
    assert.match(lines[2], /not tried yet by anyone tracked/)
    assert.match(lines[3], /^Time: weekday evening \(19:00\)/)
    assert.equal(L.slotWords('weekend-morning'), 'weekend morning (09:00)')
  })
  test('a fixed value with no history says the occasion set it', () => {
    assert.match(L.whyLines({ theme: { value: 'festival', fixed: true, own: 0, competitor: 0 } })[0], /set by the occasion/)
  })
  test('media types in plain words', () => {
    assert.deepEqual(['REELS', 'VIDEO', 'CAROUSEL_ALBUM', 'IMAGE', null].map(L.mediumOf), ['reel', 'reel', 'carousel', 'photo', 'photo'])
  })
})

describe('backtest edge cases', () => {
  test('identical predictions give no correlation rather than an error', () => {
    const flat = Array.from({ length: 80 }, (_, i) => ({ id: 'f' + i, kind: 'competitor', accountId: 'r', theme: 't', ratio: 1 + (i % 3) / 10, ageDays: 1 + i }))
    const r = P.backtest(flat, P.BACKTEST_SETTINGS.slice(0, 2), { spearman, folds: 1 })
    for (const x of r) assert.equal(x.spearman, null)
  })
})

describe('choosing the time setting from the backtest', () => {
  const configured = { name: 'mine', halfLife: 14, days: 120 }
  const res = (rows) => rows.map(([name, spearman, n, setting = { days: 14, halfLife: 1e9 }]) => ({ name, spearman, n, setting }))
  test('keeps the configured setting until enough posts are ranked', () => {
    const c = P.chooseSetting(res([['mine', 0.1, 30], ['last 14 days only', 0.4, 30]]), configured)
    assert.equal(c.chosenBy, 'setting')
    assert.equal(c.halfLife, 14)
  })
  test('switches only for a clear margin', () => {
    assert.equal(P.chooseSetting(res([['mine', 0.3, 80], ['last 14 days only', 0.33, 80]]), configured).chosenBy, 'setting')
    const c = P.chooseSetting(res([['mine', 0.2, 80], ['last 14 days only', 0.3, 80]]), configured)
    assert.equal(c.chosenBy, 'backtest')
    assert.equal(c.name, 'last 14 days only')
    assert.deepEqual([c.days, c.halfLife], [14, 1e9])
  })
  test('no score for the configured setting keeps it', () => {
    assert.equal(P.chooseSetting(res([['mine', null, 80], ['x', 0.5, 80]]), configured).chosenBy, 'setting')
    assert.equal(P.chooseSetting([], configured).chosenBy, 'setting')
  })
})

describe('time-setting eval (simulated histories)', () => {
  test('after a change in taste, short memory beats no decay; in stable times, all settings rank posts', () => {
    const r = simulateBacktest({ backtest: P.backtest, settings: P.BACKTEST_SETTINGS, spearman, seeded: P.seeded })
    assert.ok(r.shift['last 14 days only'] > r.shift['no decay, 90-day window'] + 0.1, JSON.stringify(r))
    assert.ok(r.shift['14-day half-life, 120-day window'] > r.shift['no decay, 90-day window'], JSON.stringify(r))
    for (const v of Object.values(r.stable)) assert.ok(v > 0.25, JSON.stringify(r.stable))
  })
})
