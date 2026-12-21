// Scores records against the gold labels, per field, and compares two arms with a paired bootstrap.
// Only fields a case's gold names are scored (null = ambiguous by design, left out).

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}₹%\s]/gu, ' ').replace(/\s+/g, ' ').trim()
const tokens = (s) => norm(s).split(' ').filter(Boolean)

export const FIELDS = ['format', 'hook_type', 'offer', 'offer_key', 'cta', 'people', 'setting', 'festival']

/** One case: { fields: {name: 0|1}, themeF1, screenRecall, smallPrint } (null where not scored). */
export function scoreCase(record, gold) {
  const f = {}
  if (!record) {
    for (const k of FIELDS) f[k] = 0
    return { fields: f, themeF1: 0, screenRecall: gold.screen ? 0 : null, smallPrint: gold.small ? 0 : null, failed: true }
  }
  f.format = gold.format.includes(record.format_detail) ? 1 : 0
  if (Array.isArray(gold.hook_type)) f.hook_type = gold.hook_type.includes(record.hook_type) ? 1 : 0
  f.offer = record.offer === gold.offer ? 1 : 0
  if (gold.offer_key) f.offer_key = norm(record.offer_text + ' ' + record.on_screen_text).replace(/\s/g, '').includes(norm(gold.offer_key).replace(/\s/g, '')) ? 1 : 0
  if (gold.cta) f.cta = record.cta === gold.cta ? 1 : 0
  if (gold.people) f.people = record.people === gold.people ? 1 : 0
  if (gold.setting) f.setting = record.setting === gold.setting ? 1 : 0
  const fest = norm(record.festival_or_event)
  if (!gold.festival) f.festival = fest ? 0 : 1
  else f.festival = [gold.festival, ...(gold.festival_alts || [])].some((n) => fest.includes(norm(n))) ? 1 : 0

  const got = new Set((record.themes || []).map((t) => t.slug))
  const ok = new Set(gold.themes)
  const core = new Set(gold.themes_core ?? gold.themes)
  const precision = got.size ? [...got].filter((s) => ok.has(s)).length / got.size : 0
  const recall = core.size ? [...core].filter((s) => got.has(s)).length / core.size : got.size === 0 || [...got].every((s) => ok.has(s)) ? 1 : 0
  const themeF1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0

  let screenRecall = null
  if (gold.screen) {
    const have = new Set(tokens(record.on_screen_text + ' ' + record.offer_text + ' ' + record.festival_or_event))
    const want = tokens(gold.screen)
    screenRecall = want.filter((w) => have.has(w)).length / want.length
  }
  const smallPrint = gold.small ? (norm(record.on_screen_text + ' ' + record.offer_text).includes(norm(gold.small)) ? 1 : 0) : null
  return { fields: f, themeF1, screenRecall, smallPrint, failed: false }
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

/** Aggregate metrics over scored cases. fieldAccuracy pools every scored field decision. */
export function aggregate(scored) {
  const perField = {}
  for (const k of FIELDS) {
    const xs = scored.map((s) => s.fields[k]).filter((x) => x != null)
    perField[k] = xs.length ? { acc: mean(xs), n: xs.length } : null
  }
  const all = scored.flatMap((s) => Object.values(s.fields).filter((x) => x != null))
  return {
    fieldAccuracy: mean(all),
    themeF1: mean(scored.map((s) => s.themeF1)),
    screenRecall: mean(scored.map((s) => s.screenRecall).filter((x) => x != null)),
    smallPrint: mean(scored.map((s) => s.smallPrint).filter((x) => x != null)),
    failures: scored.filter((s) => s.failed).length,
    perField,
    n: scored.length,
  }
}

export const DECISION_METRICS = ['fieldAccuracy', 'themeF1', 'screenRecall']

// Small deterministic PRNG so bootstrap intervals are reproducible.
function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s + 0x6d2b79f5) >>> 0), (((s ^ (s >>> 15)) * (1 | s)) >>> 0) / 4294967296)
}

/**
 * Paired bootstrap over posts: 95% interval of (arm - base) for each decision metric.
 * a and b are per-case score arrays in the same case order.
 */
export function pairedDiff(a, b, { iters = 4000, seed = 7 } = {}) {
  const n = a.length
  const r = rng(seed)
  const out = {}
  const point = (A, B) => {
    const x = aggregate(A)
    const y = aggregate(B)
    return Object.fromEntries(DECISION_METRICS.map((m) => [m, x[m] - y[m]]))
  }
  const base = point(a, b)
  const draws = Object.fromEntries(DECISION_METRICS.map((m) => [m, []]))
  for (let i = 0; i < iters; i++) {
    const A = []
    const B = []
    for (let j = 0; j < n; j++) {
      const k = Math.floor(r() * n)
      A.push(a[k])
      B.push(b[k])
    }
    const d = point(A, B)
    for (const m of DECISION_METRICS) draws[m].push(d[m])
  }
  for (const m of DECISION_METRICS) {
    const s = draws[m].filter(Number.isFinite).sort((x, y) => x - y)
    out[m] = { diff: base[m], lo: s[Math.floor(0.025 * s.length)], hi: s[Math.floor(0.975 * s.length)] }
  }
  return out
}

/** Wilson 95% interval for a proportion, for single-arm accuracy. */
export function wilson(p, n) {
  if (!n) return [null, null]
  const z = 1.96
  const d = 1 + (z * z) / n
  const c = p + (z * z) / (2 * n)
  const w = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  return [(c - w) / d, (c + w) / d]
}
