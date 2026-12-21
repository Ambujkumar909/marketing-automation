// Scorers for the evaluation suite. Pure functions; the runner is scripts/eval.mjs and the CI
// checks are in test/intel.evals.test.mjs.

export const THRESHOLDS = {
  onepassFieldAccuracy: 0.9,
  onepassInventedClaims: 0,
  themeMacroF1: 0.8,
  retrievalRecallAt8: 0.85,
  alertPrecision: 0.9,
  alertRecall: 0.75,
  // Comment reader: precision on the comments it would answer automatically. The tuned list must stay
  // at 0.97; the holdout list (never tuned on) is a regression floor and is reported as measured.
  intentPrecision: 0.97,
  intentHoldoutPrecision: 0.9,
  intentRecall: 0.7,
}

/** Precision and recall of automatic answers. autoIntents: the intents a template can answer. */
export function scoreIntent(cases, classify, autoIntents) {
  let answered = 0,
    right = 0,
    answerable = 0,
    caught = 0
  const wrong = []
  for (const c of cases) {
    const r = classify(c.text)
    const auto = r.sure && autoIntents.includes(r.intent)
    if (auto) {
      answered++
      if (r.intent === c.gold) right++
      else wrong.push({ text: c.text, gold: c.gold, got: r.intent })
    }
    if (autoIntents.includes(c.gold)) {
      answerable++
      if (auto && r.intent === c.gold) caught++
    }
  }
  return { precision: answered ? right / answered : 1, recall: answerable ? caught / answerable : 1, answered, right, answerable, caught, wrong }
}

const H = 3600_000
const curveAt = (curve, h) => {
  if (h <= curve[0][0]) return curve[0][1] * (h / curve[0][0])
  for (let i = 1; i < curve.length; i++)
    if (h <= curve[i][0]) {
      const [h0, v0] = curve[i - 1]
      const [h1, v1] = curve[i]
      return v0 + ((h - h0) / (h1 - h0)) * (v1 - v0)
    }
  return curve.at(-1)[1]
}

/**
 * Turns one golden alert scenario into breakout() inputs. A peer first seen at firstSeenH gets one
 * snapshot then (its value at that age), then the curve's later points; peers are watched to 400 hours.
 */
export function alertCase(spec, gold) {
  const curve = gold.curves[spec.peers.curve]
  const scales = gold.scales[spec.peers.scales]
  const peers = scales.map((k) => {
    const seen = spec.peers.firstSeenH
    const points = [[seen, curveAt(curve, seen)], ...curve.filter(([h]) => h > seen)]
    const until = Math.max(400, seen)
    return { snaps: points.map(([h, v]) => ({ age: h * H, value: Math.round(v * k) })), until: until * H, value: Math.round(curveAt(curve, until) * k) }
  })
  const snaps = spec.target.snaps.map(([h, v]) => ({ age: h * H, value: v }))
  return { target: { snaps, until: spec.target.untilH * H, value: snaps.at(-1).value }, peers }
}

/** Precision and recall of an alert rule on the golden scenarios. */
export function scoreAlerts(gold, breakoutFn) {
  let tp = 0,
    fp = 0,
    fn = 0,
    tn = 0
  const misses = []
  for (const c of gold.cases) {
    const { target, peers } = alertCase(c, gold)
    const got = breakoutFn(target, peers).alert
    if (got && c.breakout) tp++
    else if (got) (fp++, misses.push({ name: c.name, got }))
    else if (c.breakout) (fn++, misses.push({ name: c.name, got }))
    else tn++
  }
  return { precision: tp + fp ? tp / (tp + fp) : 1, recall: tp + fn ? tp / (tp + fn) : 1, tp, fp, fn, tn, misses }
}

// Closed fields compared exactly; themes compared as sets. Only fields the gold record names count.
const CLOSED = ['format_detail', 'hook_type', 'offer', 'cta', 'people', 'setting']

export function scoreOnePass(cases) {
  let right = 0,
    total = 0,
    invented = 0
  const perTheme = new Map()
  const bump = (slug, k) => {
    const s = perTheme.get(slug) || { tp: 0, fp: 0, fn: 0 }
    s[k]++
    perTheme.set(slug, s)
  }
  for (const { gold, record, caption = '' } of cases) {
    if (!record) {
      total += CLOSED.filter((f) => gold[f] !== undefined).length + (gold.festival !== undefined ? 1 : 0)
      continue
    }
    for (const f of CLOSED)
      if (gold[f] !== undefined) {
        total++
        if (record[f] === gold[f]) right++
      }
    if (gold.festival !== undefined) {
      total++
      if (Boolean(record.festival_or_event) === Boolean(gold.festival)) right++
    }
    const src = (caption + ' ' + (record.on_screen_text || '')).toLowerCase().replace(/\s+/g, ' ')
    for (const c of record.claims || []) if (!src.includes(String(c).toLowerCase().replace(/\s+/g, ' ').trim())) invented++
    if (gold.themes) {
      const want = new Set(gold.themes)
      const got = new Set((record.themes || []).map((t) => t.slug))
      for (const s of got) bump(s, want.has(s) ? 'tp' : 'fp')
      for (const s of want) if (!got.has(s)) bump(s, 'fn')
    }
  }
  const f1s = [...perTheme.values()].map(({ tp, fp, fn }) => (tp === 0 ? 0 : (2 * tp) / (2 * tp + fp + fn)))
  return {
    fieldAccuracy: total ? +(right / total).toFixed(3) : null,
    inventedClaims: invented,
    themeMacroF1: f1s.length ? +(f1s.reduce((a, b) => a + b, 0) / f1s.length).toFixed(3) : null,
    cases: cases.length,
  }
}

// results: [{ question, relevant: [ids], got: [ids in rank order] }]
export function scoreRetrieval(results, k = 8) {
  let recall = 0,
    rr = 0
  for (const r of results) {
    const rel = new Set(r.relevant)
    const top = r.got.slice(0, k)
    recall += rel.size ? top.filter((id) => rel.has(id)).length / rel.size : 1
    const first = r.got.findIndex((id) => rel.has(id))
    rr += first >= 0 ? 1 / (first + 1) : 0
  }
  const n = results.length || 1
  return { recallAtK: +(recall / n).toFixed(3), mrr: +(rr / n).toFixed(3), k, questions: results.length }
}
