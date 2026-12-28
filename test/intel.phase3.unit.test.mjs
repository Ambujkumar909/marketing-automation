// Competitor intelligence, phase 3, pure parts: same-age engagement, breakout and cadence rules,
// explanations, the gap map, category proposals, fixed anchors, and the alert eval.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'

process.env.APP_SECRET ||= randomBytes(32).toString('base64')
process.env.DATABASE_URL ||= 'postgres://unused@127.0.0.1:1/unused'
const A = await import('../src/modules/intel/alerts.mjs')
const { gapMap } = await import('../src/modules/intel/gaps.mjs')
const D = await import('../src/modules/intel/discover.mjs')
const { scoreAlerts, alertCase, THRESHOLDS } = await import('../src/modules/intel/evals.mjs')
const { textTokens } = await import('../src/modules/intel/images.mjs')
const { STARTER_THEMES, recordSchema } = await import('../src/modules/intel/understand.mjs')

const H = 3600_000
const DAY = 24 * H
const s = (...pairs) => pairs.map(([h, v]) => ({ age: h * H, value: v }))
// Seeded random numbers, so property tests are repeatable.
function rng(seed) {
  let x = seed >>> 0
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

describe('valueAt', () => {
  const snaps = s([3, 10], [24, 70], [72, 95])
  test('holds the last value until the next change', () => assert.equal(A.valueAt(snaps, 80 * H, 100 * H), 95))
  test('interpolates between two observed changes', () => assert.equal(A.valueAt(snaps, 48 * H, 100 * H), 82.5))
  test('exact snapshot', () => assert.equal(A.valueAt(snaps, 24 * H, 100 * H), 70))
  test('null before the post was first seen (no invented early numbers)', () => assert.equal(A.valueAt(snaps, 2 * H, 100 * H), null))
  test('null after the last observation', () => assert.equal(A.valueAt(snaps, 101 * H, 100 * H), null))
  test('null without snapshots or with a bad age', () => {
    assert.equal(A.valueAt([], 5 * H, 10 * H), null)
    assert.equal(A.valueAt(null, 5 * H, 10 * H), null)
    assert.equal(A.valueAt(snaps, NaN, 10 * H), null)
    assert.equal(A.valueAt(snaps, -1, 10 * H), null)
  })
  test('property: stays between the bracketing snapshots and never decreases for growing counts', () => {
    const r = rng(7)
    for (let n = 0; n < 300; n++) {
      let age = 0,
        v = 0
      const list = []
      for (let i = 0; i < 2 + Math.floor(r() * 6); i++) {
        age += Math.ceil(r() * 30) * H
        v += Math.floor(r() * 50)
        list.push({ age, value: v })
      }
      const until = age + 10 * H
      let prev = -1
      for (let t = list[0].age; t <= until; t += 2 * H) {
        const x = A.valueAt(list, t, until)
        assert.ok(x >= list[0].value && x <= v, `value ${x} out of range`)
        assert.ok(x >= prev, 'decreased')
        prev = x
      }
    }
  })
})

describe('breakout', () => {
  const peers = (k = [0.7, 0.8, 0.9, 1, 1, 1.1, 1.2, 1.3], seen = 3) =>
    k.map((f) => ({ snaps: s([seen, Math.round(15 * f)], [24, Math.round(70 * f)], [72, Math.round(95 * f)], [168, Math.round(100 * f)]), until: 400 * H, value: Math.round(100 * f) }))
  const target = (v, h = 24) => ({ snaps: s([h, v]), until: h * H, value: v })
  test('flags a post far above the same-age median', () => {
    const b = A.breakout(target(300), peers())
    assert.equal(b.alert, true)
    assert.equal(b.mode, 'same-age')
    assert.equal(b.n, 8)
    assert.ok(b.ratio > 4)
  })
  test('compares at the same age, not against settled totals', () => {
    // 90 at 12 hours is over 2x what the account's posts had at 12 hours, though below their settled 100.
    const b = A.breakout(target(90, 12), peers())
    assert.equal(b.alert, true)
    assert.ok(b.median < 50)
  })
  test('needs at least 2x', () => assert.equal(A.breakout(target(130), peers()).alert, false))
  test('needs a robust z of 3 on a noisy account', () => {
    const noisy = peers([0.3, 0.5, 0.8, 1, 1, 1.2, 1.6, 2, 2.5, 3])
    const b = A.breakout(target(165), noisy)
    assert.ok(b.ratio >= 2)
    assert.equal(b.alert, false)
  })
  test('needs 20 interactions', () => {
    const tiny = [0.8, 0.9, 1, 1, 1.1, 1.2].map((f) => ({ snaps: s([3, 0], [24, Math.round(2 * f)]), until: 400 * H, value: 3 }))
    assert.equal(A.breakout(target(12), tiny).alert, false)
  })
  test('no alert with fewer than 5 comparable posts', () => {
    const b = A.breakout(target(500), peers([1, 1, 1, 1]))
    assert.equal(b.alert, false)
    assert.equal(b.mode, 'none')
  })
  test('backfilled peers never give same-age numbers', () => {
    const b = A.breakout(target(200), peers(undefined, 400))
    assert.equal(b.mode, 'none')
    assert.equal(b.alert, false)
  })
  test('settled mode after 7 days when peers were only seen old', () => {
    const b = A.breakout({ snaps: s([180, 400]), until: 200 * H, value: 400 }, peers(undefined, 400))
    assert.equal(b.mode, 'settled')
    assert.equal(b.alert, true)
  })
  test('settled mode stops after 14 days', () => {
    const b = A.breakout({ snaps: s([380, 400]), until: 15 * DAY, value: 400 }, peers(undefined, 400))
    assert.equal(b.mode, 'none')
  })
  test('too young to judge', () => assert.equal(A.breakout(target(300, 1), peers([1, 1, 1, 1, 1, 1].map((x) => x))).alert, false))
  test('garbage input never throws and never alerts', () => {
    for (const t of [{}, { snaps: [], until: NaN }, { snaps: null, until: 5, value: null }])
      assert.equal(A.breakout(t, []).alert, false)
  })
  test('property: lowering the target never turns a non-alert into an alert', () => {
    const r = rng(11)
    for (let n = 0; n < 200; n++) {
      const ps = peers(Array.from({ length: 5 + Math.floor(r() * 10) }, () => 0.3 + r() * 2))
      const v = Math.floor(r() * 600)
      const hi = A.breakout(target(v), ps).alert
      const lo = A.breakout(target(Math.floor(v * r())), ps).alert
      assert.ok(hi || !lo)
    }
  })
})

describe('cadence rise', () => {
  const now = Date.UTC(2026, 11, 21)
  const W = 7 * DAY
  const times = (perWeekOld, perWeekNew) => {
    const out = []
    for (let w = 0; w < 12; w++) {
      const n = w < 4 ? perWeekNew : perWeekOld
      for (let i = 0; i < n; i++) out.push(new Date(now - w * W - (i + 1) * (W / (n + 1))))
    }
    return out
  }
  test('flags a doubling with 12 weeks of history', () => {
    const c = A.cadenceRise(times(2, 5), now, new Date(now - 13 * W))
    assert.equal(c.alert, true)
    assert.ok(c.shift >= 1.5)
  })
  test('no alert without 12 weeks of history (a newly tracked account)', () => assert.equal(A.cadenceRise(times(2, 5), now, new Date(now - 5 * W)).alert, false))
  test('no alert for a small absolute change', () => assert.equal(A.cadenceRise(times(0, 1), now, new Date(now - 13 * W)).alert, false))
  test('no alert for a slowdown', () => assert.equal(A.cadenceRise(times(5, 1), now, new Date(now - 13 * W)).alert, false))
  test('no alert with no earliest date', () => assert.equal(A.cadenceRise(times(2, 6), now, null).alert, false))
})

describe('explanations', () => {
  const rec = (over = {}) => ({ format_detail: 'static', hook_type: 'none', themes: [{ slug: 'taste', confidence: 0.9 }], offer: 'none', people: 'none', setting: 'studio', ...over })
  test('differences name fields that break a clear habit', () => {
    const d = A.differences(rec({ format_detail: 'reel', hook_type: 'question', themes: [{ slug: 'festival', confidence: 0.8 }] }), Array.from({ length: 6 }, () => rec()))
    assert.deepEqual(d.map((x) => x.field), ['format', 'hook', 'theme'])
    assert.equal(d[0].usual, 'static')
  })
  test('no differences without a habit or enough records', () => {
    assert.deepEqual(A.differences(rec(), [rec(), rec()]), [])
    const mixed = ['reel', 'carousel', 'static', 'meme', 'ugc', 'recipe'].map((f) => rec({ format_detail: f }))
    assert.equal(A.differences(rec({ format_detail: 'unboxing' }), mixed).find((x) => x.field === 'format'), undefined)
    assert.deepEqual(A.differences(null, mixed), [])
  })
  test('breakout text gives the ratio, age, sample and capped length', () => {
    const t = A.explainBreakout('rival', { mode: 'same-age', ratio: 3.4, ageHours: 18, value: 300, median: 88, n: 24 }, [{ field: 'format', value: 'reel', usual: 'static' }], 'x'.repeat(900))
    assert.match(t, /^@rival's post is at 3.4× .* 18 hours after posting \(300 interactions against a median of 88 across 24 posts\)\. Unlike its usual posts, this one is a reel \(usually a photo\)\./)
    assert.ok(t.length <= 600)
  })
  test('breakout text reads as sentences: rounded, grouped, and no internal codes', () => {
    const b = { mode: 'settled', ratio: 4.775, ageHours: 200, value: 123398, median: 711.5, n: 24 }
    const all = ['format', 'hook', 'theme', 'offer', 'people', 'setting']
    const codes = [['talking-head', 'static'], ['bold-claim', 'question'], ['festival', 'other'], ['free-shipping', 'none'], ['one', 'none'], ['kitchen', 'studio']]
    const diffs = all.map((field, i) => ({ field, value: codes[i][0], usual: codes[i][1] }))
    assert.equal(
      A.explainBreakout('rival', b, diffs, 'A crunch test', { locale: 'en-IN', themes: { festival: 'Festivals and occasions' } }),
      "@rival's post settled at 4.8× the account's usual engagement (1,23,398 interactions against a median of 712 across 24 posts). Unlike its usual posts, this one is someone talking to the camera (usually a photo), opens with a bold claim (usually a question), is about “Festivals and occasions” (usually something else), has free shipping (usually no offer), shows one person (usually no people) and is set in a kitchen (usually in a studio). It shows: A crunch test.",
    )
    assert.match(A.explainBreakout('rival', b, [], 'Already ends.'), /It shows: Already ends\.$/)
  })
  test('every code a record can hold has words', () => {
    const { format_detail, hook_type, offer, people, setting } = recordSchema([]).properties
    for (const [field, { enum: codes }] of Object.entries({ format: format_detail, hook: hook_type, offer, people, setting }))
      for (const value of codes) {
        const said = A.explainBreakout('r', { mode: 'settled', ratio: 2, value: 1, median: 1, n: 5 }, [{ field, value, usual: value }], '').match(/this one (.+) \(usually (.+)\)\.$/)
        assert.ok(said[1].endsWith(said[2]) && (said[2] !== value.replace(/-/g, ' ') || value === 'free-shipping'), `${field} ${value}: ${said[2]}`)
      }
  })
  test('a rate rise is rounded', () => {
    assert.equal(A.explainCadence('rival', { perWeek4: 6.25, perWeek12: 2.08, shift: 3 }), '@rival is posting 6.3 times a week over the last 4 weeks, against 2.1 a week over 12 weeks (3×).')
  })
  test('offer text is quoted only when it is in the post', () => {
    const r = { offer: 'discount', offer_text: '20% off', on_screen_text: '', summary: 'Diwali box' }
    assert.equal(A.explainOffer('rival', r, 'Get 20%  OFF this Diwali'), '@rival posted a discount: "20% off". Diwali box.')
    assert.doesNotMatch(A.explainOffer('rival', { ...r, offer_text: '50% off' }, 'Get 20% off'), /50%/)
  })
  test('mondayOf gives the UTC week start', () => {
    assert.equal(A.mondayOf(Date.UTC(2026, 11, 21, 23)), '2026-12-21')
    assert.equal(A.mondayOf(Date.UTC(2026, 11, 27)), '2026-12-21')
    assert.equal(A.mondayOf(Date.UTC(2026, 11, 20)), '2026-12-14')
  })
})

describe('gap map', () => {
  const themes = [{ slug: 'festival', label: 'Festivals' }, { slug: 'taste', label: 'Taste' }, { slug: 'recipe', label: 'Recipes' }]
  const p = (kind, acc, t, value) => ({ accountKind: kind, accountId: acc, themes: t, value })
  const posts = [
    // Two competitors: festival posts do ~3x each account's usual.
    ...[100, 110, 90, 105, 95].map((v) => p('competitor', 'a', ['taste'], v)),
    ...[300, 320].map((v) => p('competitor', 'a', ['festival'], v)),
    ...[1000, 1100, 900, 1050].map((v) => p('competitor', 'b', ['taste'], v)),
    ...[3000, 2900, 3100].map((v) => p('competitor', 'b', ['festival'], v)),
    // Our own posts: all taste.
    ...[50, 60, 55].map((v) => p('channel', 'me', ['taste'], v)),
  ]
  const rows = gapMap(posts, themes)
  test('ranks an uncovered, high-lift theme first', () => {
    assert.equal(rows[0].slug, 'festival')
    assert.ok(rows[0].lift > 2)
    assert.equal(rows[0].ownShare, 0)
    assert.equal(rows[0].gap, rows[0].lift)
  })
  test('own coverage shrinks the gap', () => {
    const t = rows.find((r) => r.slug === 'taste')
    assert.equal(t.ownShare, 1)
    assert.equal(t.gap, 0)
  })
  test('thin themes are listed as not enough data, last', () => {
    const r = rows.find((x) => x.slug === 'recipe')
    assert.equal(r.enough, false)
    assert.equal(r.gap, null)
    assert.equal(rows.at(-1).slug, 'recipe')
  })
  test('one account alone is not enough', () => {
    const one = gapMap(posts.filter((x) => x.accountId !== 'b'), themes)
    assert.equal(one.find((r) => r.slug === 'festival').enough, false)
  })
  test('per-account scaling: a big account does not swamp a small one', () => {
    const r = gapMap(posts, themes).find((x) => x.slug === 'festival')
    assert.ok(r.lift > 2.5 && r.lift < 3.5)
  })
  test('empty input', () => {
    const r = gapMap([], themes)
    assert.ok(r.every((x) => x.gap === null && x.enough === false && x.ownShare === 0))
  })
})

describe('category proposals', () => {
  const refs = new Map(Array.from({ length: 10 }, (_, i) => [`p${i + 1}`, { id: `id${i + 1}`, accountId: i % 2 ? 'a' : 'b' }]))
  const existing = STARTER_THEMES.map(([slug, label, definition]) => ({ slug, label, definition }))
  const prop = (over = {}) => ({ slug: 'snack-hacks', label: 'Snack hacks', definition: 'Quick ways to use the snack', refs: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'], ...over })
  test('keeps a well-formed proposal and maps refs to posts', () => {
    const { kept } = D.checkProposals({ themes: [prop()] }, refs, existing)
    assert.equal(kept.length, 1)
    assert.deepEqual(kept[0].mediaIds, ['id1', 'id2', 'id3', 'id4', 'id5', 'id6'])
  })
  test('drops bad slugs, repeats of existing themes, unknown refs and small or one-account groups', () => {
    const cases = [
      prop({ slug: 'Snack Hacks' }),
      prop({ slug: 'a-b-c-d-e' }),
      prop({ slug: 'taste' }),
      prop({ slug: 'other' }),
      prop({ label: 'Taste and flavour', slug: 'flavour-talk' }),
      prop({ refs: ['p1', 'p2', 'p3', 'p4', 'p5', 'p99'] }),
      prop({ refs: ['p1', 'p1', 'p2', 'p3', 'p4', 'p5'] }),
      prop({ refs: ['p2', 'p4', 'p6', 'p8', 'p10', 'p10'] }),
      prop({ label: '' }),
    ]
    for (const c of cases) assert.equal(D.checkProposals({ themes: [c] }, refs, existing).kept.length, 0, JSON.stringify(c))
  })
  test('the same slug twice in one answer is kept once; at most 3 proposals', () => {
    assert.equal(D.checkProposals({ themes: [prop(), prop()] }, refs, existing).kept.length, 1)
    const many = ['a', 'b', 'c', 'd'].map((x) => prop({ slug: 'theme-' + x, label: 'Theme ' + x }))
    assert.equal(D.checkProposals({ themes: many }, refs, existing).kept.length, 3)
  })
  test('garbage answers', () => {
    for (const out of [null, {}, { themes: 'x' }, { themes: [null, 5, {}] }]) assert.deepEqual(D.checkProposals(out, refs, existing).kept, [])
  })
  test('the discovery prompt stays small', () => {
    const lines = Array.from({ length: 40 }, (_, i) => D.postLine({ handle: 'rival_snacks', other_label: 'snack hacks', summary: 'y'.repeat(300) }, i)).join('\n')
    const tokens = textTokens(D.discoverInstructions(existing)) + textTokens(lines)
    assert.ok(tokens < 4000, `~${tokens} tokens`)
    assert.match(D.postLine({ handle: 'h', other_label: 'l', summary: 's' }, 0), /^p1 \| @h \| l \| s$/)
  })
})

describe('relabel bar', () => {
  const unit = (v) => v.map((x) => x / Math.hypot(...v))
  test('leave-one-out: a post as close as the members are to each other qualifies', () => {
    const members = [[1, 0.1, 0], [1, -0.1, 0], [1, 0, 0.1], [1, 0, -0.1]].map(unit)
    const bar = D.relabelBar(members, 0.5)
    assert.ok(bar > 0.98 && bar < 1)
    const between = unit([1, 0.05, 0.05])
    const { cosine, mean, normalize } = { cosine: (a, b) => a.reduce((s, x, i) => s + x * b[i], 0), mean: (vs) => vs[0].map((_, i) => vs.reduce((s, v) => s + v[i], 0) / vs.length), normalize: unit }
    assert.ok(cosine(between, normalize(mean(members))) >= bar)
  })
  test('never below the minimum similarity; needs two members', () => {
    assert.equal(D.relabelBar([[1, 0], [0, 1]], 0.8), 0.8)
    assert.equal(D.relabelBar([[1, 0]]), null)
  })
})

describe('anchors', () => {
  test('32 fixed points on the unit sphere, well spread', () => {
    const pts = Array.from({ length: 32 }, (_, i) => D.anchorSlot(i))
    for (const p of pts) assert.ok(Math.abs(Math.hypot(...p) - 1) < 1e-3)
    let min = Infinity
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) min = Math.min(min, Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1], pts[i][2] - pts[j][2]))
    assert.ok(min > 0.5, `closest pair ${min}`)
    assert.deepEqual(D.anchorSlot(5), D.anchorSlot(5))
  })
  test('freeSlot skips taken points and runs out after 32', () => {
    const taken = [D.anchorSlot(0), D.anchorSlot(2)]
    assert.deepEqual(D.freeSlot(taken), D.anchorSlot(1))
    assert.equal(D.freeSlot(Array.from({ length: 32 }, (_, i) => D.anchorSlot(i))), null)
  })
})

describe('alert eval (golden scenarios)', () => {
  const gold = JSON.parse(readFileSync(new URL('./evals/alerts.json', import.meta.url)))
  test('scenario builder gives backfilled peers no early snapshot', () => {
    const c = gold.cases.find((x) => x.peers.firstSeenH === 400)
    const { peers } = alertCase(c, gold)
    assert.ok(peers.every((p) => p.snaps[0].age === 400 * H))
  })
  test(`precision ≥ ${THRESHOLDS.alertPrecision} and recall ≥ ${THRESHOLDS.alertRecall}`, () => {
    const r = scoreAlerts(gold, A.breakout)
    assert.ok(r.precision >= THRESHOLDS.alertPrecision, JSON.stringify(r))
    assert.ok(r.recall >= THRESHOLDS.alertRecall, JSON.stringify(r))
    assert.equal(r.tp + r.fp + r.fn + r.tn, gold.cases.length)
  })
  test('the set has both kinds and the known blind spots', () => {
    assert.ok(gold.cases.filter((c) => c.breakout).length >= 10)
    assert.ok(gold.cases.filter((c) => !c.breakout).length >= 10)
  })
})

describe('category view maths (web/orbit.js)', async () => {
  const O = await import('../web/orbit.js')
  test('rotation keeps length and a full turn returns the point', () => {
    const p = [0.3, -0.5, 0.8]
    const q = O.rotate(p, 1.1, -0.4)
    assert.ok(Math.abs(Math.hypot(...q) - Math.hypot(...p)) < 1e-9)
    const back = O.rotate(p, 2 * Math.PI, 0)
    p.forEach((v, i) => assert.ok(Math.abs(v - back[i]) < 1e-9))
  })
  test('projection: centre maps to the middle; nearer points are larger', () => {
    const v = { w: 600, h: 400, radius: 100 }
    assert.deepEqual([O.project([0, 0, 0], v).x, O.project([0, 0, 0], v).y], [300, 200])
    assert.ok(O.project([0, 0, 0.9], v).k > O.project([0, 0, -0.9], v).k)
    assert.ok(O.project([1, 0, 0], v).x > 300 && O.project([0, 1, 0], v).y < 200)
  })
  test('layout: posts settle near their theme, unsorted ones near the centre, same spot every time', () => {
    const themes = [{ id: 't1', anchor: [1, 0, 0] }, { id: 't2', anchor: [0, 1, 0] }]
    const posts = Array.from({ length: 50 }, (_, i) => ({ id: 'p' + i, category_id: i % 3 === 0 ? null : i % 3 === 1 ? 't1' : 't2' }))
    const a = O.layout(posts, themes)
    const b = O.layout(posts, themes)
    assert.deepEqual(a, b)
    for (const [i, p] of a.entries()) {
      const theme = themes.find((t) => t.id === posts[i].category_id)
      if (theme) assert.ok(Math.hypot(...p.target.map((v, d) => v - theme.anchor[d] * 0.82)) < 0.3, 'near its anchor')
      else assert.ok(Math.hypot(...p.target) < 0.4 && !p.sorted, 'near the centre')
      assert.ok(p.delay >= 0 && p.delay <= 0.5)
    }
  })
  test('churn starts at the centre and ends at the target', () => {
    const t = [0.5, 0.2, -0.4]
    assert.deepEqual(O.churn(t, 0).map((v) => Math.abs(+v.toFixed(9))), [0, 0, 0])
    O.churn(t, 1).forEach((v, i) => assert.ok(Math.abs(v - t[i]) < 1e-9))
    assert.equal(O.ease(-1), 0)
    assert.equal(O.ease(2), 1)
  })
  test('nearest finds the closest point within range only', () => {
    const pts = [{ x: 10, y: 10 }, { x: 20, y: 20 }]
    assert.equal(O.nearest(pts, 18, 18), pts[1])
    assert.equal(O.nearest(pts, 100, 100), null)
  })
})
