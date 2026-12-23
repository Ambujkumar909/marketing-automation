// Self-learning posting, in code. The playbook says which themes, visual formats, hook types and posting
// times lift engagement, from every analysed post: competitors' posts are the starting belief, and each
// of the brand's own posts moves it, until the brand's own results dominate. Each new draft is planned by
// sampling from that belief (Thompson sampling), so proven patterns are used most while untested ones
// still get an occasional try. After a post's engagement settles, its result feeds back in. No model
// is trained; no tokens are spent here.
import { median } from './features.mjs'

export const PLAY = {
  days: 120, // older posts only as a weak prior: at a 14-day half-life a 60-day-old post counts 5%
  halfLife: 14, // days: a post two weeks old counts half as much as today's, so the last two weeks dominate
  settleDays: 3,
  tau: 0.3, // how far the brand's own audience may differ from competitors' (log scale)
  sigma: 0.6, // spread of log engagement ratios when a value has too few posts to measure it
  minBaseline: 5, // posts an account needs before its median means anything
  examples: 5,
}

export const DAYPARTS = [
  ['morning', 6, 11, 9],
  ['afternoon', 12, 16, 13],
  ['evening', 17, 21, 19],
  ['night', 22, 5, 21],
]
export function slotOf(hour, weekday) {
  const part = DAYPARTS.find(([, from, to]) => (from <= to ? hour >= from && hour <= to : hour >= from || hour <= to))?.[0] ?? 'night'
  return `${weekday === 'Saturday' || weekday === 'Sunday' ? 'weekend' : 'weekday'}-${part}`
}
export const slotHour = (slot) => DAYPARTS.find(([p]) => slot.endsWith('-' + p))?.[3] ?? 9

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
// Making a formatter costs far more than using it, and this runs once per post.
const formatters = new Map()
export function localParts(date, timeZone) {
  if (!formatters.has(timeZone)) formatters.set(timeZone, new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: 'numeric', weekday: 'long' }))
  const p = Object.fromEntries(formatters.get(timeZone).formatToParts(date).map((x) => [x.type, x.value]))
  return { hour: Number(p.hour) % 24, weekday: WEEKDAYS.includes(p.weekday) ? p.weekday : 'Monday' }
}

export const DIMS = ['theme', 'format', 'hook', 'slot']
// The hook types a caption can carry by itself (visual hooks depend on the image).
export const TEXT_HOOKS = ['question', 'number', 'none']

/**
 * posts: [{ id, kind: 'competitor'|'channel', accountId, interactions, theme, format, hook, slot, ...display }]
 * Each post's engagement is relative to its own account's median, so big and small accounts compare.
 * Returns the posts with `ratio` (null when the account has too little history).
 */
export function withRatios(posts, rules = PLAY) {
  const by = new Map()
  // group: creator posts are compared with the account's other creator posts, not with its own content.
  const key = (p) => p.group ?? p.accountId
  for (const p of posts)
    if (Number.isFinite(p.interactions)) {
      if (!by.has(key(p))) by.set(key(p), [])
      by.get(key(p)).push(p.interactions)
    }
  const usual = new Map([...by].map(([k, xs]) => [k, xs.length >= rules.minBaseline ? median(xs) : null]))
  return posts.map((p) => {
    const m = usual.get(key(p)) ?? null
    return { ...p, ratio: m > 0 && Number.isFinite(p.interactions) ? p.interactions / m : null }
  })
}

const logr = (r) => Math.log(Math.max(0.05, r))
/** Recency weight: 1 for today's post, ½ at one half-life. Posts without an age count fully. */
export const recencyWeight = (ageDays, rules = PLAY) => (Number.isFinite(ageDays) ? 0.5 ** (Math.max(0, ageDays) / rules.halfLife) : 1)
// Weighted mean and spread. n is the effective sample size (Σw)² / Σw², so old posts count for less
// evidence as well as less in the mean; count is the plain number of posts, for display.
function summarise(items) {
  const count = items.length
  if (!count) return { n: 0, count: 0, mean: 0, sd: null }
  const W = items.reduce((a, x) => a + x.w, 0)
  const mean = items.reduce((a, x) => a + x.w * x.y, 0) / W
  const n = W ** 2 / items.reduce((a, x) => a + x.w ** 2, 0)
  const sd = count > 1 ? Math.sqrt((items.reduce((a, x) => a + x.w * (x.y - mean) ** 2, 0) / W) * (n / Math.max(1e-9, n - 1))) : null
  return { n, count, mean, sd }
}

/**
 * The belief per dimension and value. Competitor posts set the prior (worth `prior` own posts); own
 * posts update it. mean is log engagement ratio (0 = the account's usual); lift = exp(mean).
 */
export function buildPlaybook(posts, rules = PLAY) {
  const out = {}
  for (const dim of DIMS) {
    const values = new Map()
    for (const p of posts) {
      if (p.ratio == null || p[dim] == null) continue
      const v = values.get(p[dim]) || { comp: [], own: [], posts: [] }
      v[p.kind === 'channel' ? 'own' : 'comp'].push({ y: logr(p.ratio), w: recencyWeight(p.ageDays, rules) })
      v.posts.push(p)
      values.set(p[dim], v)
    }
    out[dim] = [...values].map(([value, v]) => {
      const c = summarise(v.comp)
      const o = summarise(v.own)
      // Normal-normal update on the log scale. Prior: competitors' mean, uncertain by tau (the brand may
      // differ) plus the competitors' own sampling error; with under 3 competitor posts, neutral (0)
      // with the full spread. Each own post then counts with weight 1 / sigma².
      const sigma = Math.min(rules.sigma, Math.max(0.2, o.sd ?? c.sd ?? rules.sigma))
      const priorMean = c.n >= 3 ? c.mean : 0
      const priorVar = c.n >= 3 ? rules.tau ** 2 + (c.sd ?? rules.sigma) ** 2 / c.n : rules.sigma ** 2
      const precision = 1 / priorVar + o.n / sigma ** 2
      const mean = (priorMean / priorVar + (o.n ? (o.n * o.mean) / sigma ** 2 : 0)) / precision
      const sd = Math.sqrt(1 / precision)
      // Evidence: the strongest recent posts (ratio × recency) behind the number. Examples: the winners among
      // them, the only posts a caption may learn from (winners.mjs), so a weak post never becomes a model.
      const strongest = v.posts.sort((a, b) => b.ratio * recencyWeight(b.ageDays, rules) - a.ratio * recencyWeight(a.ageDays, rules))
      const evidence = strongest.slice(0, rules.examples).map((p) => p.id)
      const examples = strongest.filter((p) => p.winner).slice(0, rules.examples).map((p) => p.id)
      return { value, mean: +mean.toFixed(4), sd: +sd.toFixed(4), lift: +Math.exp(mean).toFixed(2), own: o.count, competitor: c.count, ownLift: o.n ? +Math.exp(o.mean).toFixed(2) : null, competitorLift: c.n ? +Math.exp(c.mean).toFixed(2) : null, evidence, examples }
    }).sort((a, b) => b.mean - a.mean || b.own + b.competitor - (a.own + a.competitor))
  }
  return out
}

// Standard normal draws from a seeded generator (Box-Muller), so plans are repeatable in tests.
export function seeded(seed) {
  let x = seed >>> 0 || 1
  const u = () => ((x = (x * 1664525 + 1013904223) >>> 0) + 0.5) / 2 ** 32
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u())
}

/** Thompson sampling: draw each value's lift from its belief, take the best draw. */
export function choose(arms, normal, allowed = null) {
  const pool = arms.filter((a) => !allowed || allowed.includes(a.value))
  if (!pool.length) return null
  let best = null
  let bestDraw = -Infinity
  for (const a of pool) {
    const d = a.mean + a.sd * normal()
    if (d > bestDraw) (bestDraw = d), (best = a)
  }
  return best
}

/**
 * A plan for one draft. fixed: dimensions already decided (a festival's theme, a counter-post's theme).
 * allowed: per dimension, the values a draft may take (active themes; hook types a caption can carry).
 * Untried allowed values get a neutral belief, so they are still tried now and then.
 */
export function plan(playbook, { normal, fixed = {}, allowed = {}, rules = PLAY } = {}) {
  const picks = {}
  for (const dim of DIMS) {
    const known = playbook[dim] || []
    const extra = (allowed[dim] || []).filter((v) => !known.some((a) => a.value === v)).map((value) => ({ value, mean: 0, sd: rules.sigma, lift: 1, own: 0, competitor: 0, evidence: [] }))
    if (fixed[dim] != null) {
      picks[dim] = { ...(known.find((a) => a.value === fixed[dim]) || { value: fixed[dim], mean: 0, sd: rules.sigma, lift: 1, own: 0, competitor: 0, evidence: [] }), fixed: true }
      continue
    }
    picks[dim] = choose([...known, ...extra], normal, allowed[dim] || null)
  }
  const used = DIMS.map((d) => picks[d]).filter((a) => a && (a.own || a.competitor))
  const predicted = used.length ? +Math.exp(used.reduce((s, a) => s + a.mean, 0) / used.length).toFixed(2) : null
  return { picks, predicted }
}

/** Does the caption carry the plan? Code checks only: the hook type and originality against the examples. */
export function groundingProblems(caption, p, { hookType, containment, examples = [] }) {
  const problems = []
  const want = p.picks.hook?.value
  if (TEXT_HOOKS.includes(want) && hookType(caption) !== want) problems.push(`The plan asked for a ${want} hook; the caption opens with a ${hookType(caption)} hook.`)
  const copied = Math.max(0, ...examples.map((e) => containment(caption, e)))
  if (copied >= 0.5) problems.push('The caption repeats an example post word for word.')
  return problems
}

/** A post's predicted lift from a playbook: the mean of its known dimensions' beliefs (log scale). */
export function predictLog(playbook, post) {
  const ms = DIMS.map((d) => post[d] != null && (playbook[d] || []).find((a) => a.value === post[d])).filter((a) => a && (a.own || a.competitor))
  return ms.length ? ms.reduce((s, a) => s + a.mean, 0) / ms.length : null
}

/**
 * Backtest on history: for each of the last `folds` weeks, build the playbook from the posts settled
 * before that week (as it would have been then) and rank that week's posts. Reports, per setting, the
 * rank correlation between predicted and actual lift, and how much better the top third did than the
 * bottom third. posts need ageDays (days before `now`) and ratio. settings: [{ name, days, halfLife }].
 */
export function backtest(posts, settings, { folds = 4, minTest = 6, rules = PLAY, spearman } = {}) {
  return settings.map((st) => {
    const r = { ...rules, ...st }
    const preds = []
    for (let f = folds; f >= 1; f--) {
      const end = (f - 1) * 7
      const start = f * 7
      const test = posts.filter((p) => p.ratio != null && p.ageDays >= end && p.ageDays < start)
      // As of the start of the test week: only posts settled by then, ages counted from then.
      const train = posts.filter((p) => p.ageDays >= start + r.settleDays && p.ageDays < start + r.days).map((p) => ({ ...p, ageDays: p.ageDays - start }))
      if (test.length < minTest || !train.length) continue
      const pb = buildPlaybook(train, r)
      for (const p of test) {
        const y = predictLog(pb, p)
        if (y != null) preds.push({ y, actual: Math.log(Math.max(0.05, p.ratio)) })
      }
    }
    if (preds.length < minTest) return { name: st.name, setting: st, n: preds.length, spearman: null, topVsBottom: null }
    const sorted = [...preds].sort((a, b) => b.y - a.y)
    const k = Math.max(1, Math.floor(sorted.length / 3))
    const mean = (xs) => xs.reduce((a, x) => a + x.actual, 0) / xs.length
    return {
      name: st.name,
      setting: st,
      n: preds.length,
      // null when every prediction (or every result) was the same: nothing to rank.
      spearman: spearman(preds.map((p) => p.y), preds.map((p) => p.actual)),
      topVsBottom: +Math.exp(mean(sorted.slice(0, k)) - mean(sorted.slice(-k))).toFixed(2),
    }
  })
}

/**
 * Which time setting to use: the configured one, unless the backtest on this history ranked enough posts
 * (minN) and another setting beat it by a clear margin. Returns the setting and the evidence.
 */
export function chooseSetting(results, configured, { minN = 60, margin = 0.05 } = {}) {
  const base = results.find((r) => r.name === configured.name)
  const best = results.filter((r) => r.spearman != null && r.n >= minN).sort((a, b) => b.spearman - a.spearman)[0]
  if (!best || !base || base.spearman == null || best.name === base.name || best.spearman - base.spearman < margin) return { ...configured, chosenBy: 'setting', result: base ?? null }
  return { ...best.setting, name: best.name, chosenBy: 'backtest', result: best }
}

export const BACKTEST_SETTINGS = [
  { name: 'last 14 days only', days: 14, halfLife: 1e9 },
  { name: '14-day half-life, 120-day window', days: 120, halfLife: 14 },
  { name: '7-day half-life, 120-day window', days: 120, halfLife: 7 },
  { name: '30-day half-life, 120-day window', days: 120, halfLife: 30 },
  { name: 'no decay, 90-day window', days: 90, halfLife: 1e9 },
]

/** Engagement of a published post relative to the account's usual, once settled. */
export function outcomeRatio(interactions, previous, rules = PLAY) {
  const xs = previous.filter(Number.isFinite)
  if (!Number.isFinite(interactions) || xs.length < rules.minBaseline) return null
  const m = median(xs)
  return m > 0 ? +(interactions / m).toFixed(3) : null
}
