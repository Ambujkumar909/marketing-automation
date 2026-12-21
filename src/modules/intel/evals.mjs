// Scorers for the evaluation suite. Pure functions; the runner is scripts/eval.mjs and the CI
// checks are in test/intel.evals.test.mjs.

export const THRESHOLDS = {
  onepassFieldAccuracy: 0.9,
  onepassInventedClaims: 0,
  themeMacroF1: 0.8,
  retrievalRecallAt8: 0.85,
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
