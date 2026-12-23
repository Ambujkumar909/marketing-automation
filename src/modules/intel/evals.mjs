// Scorers for the evaluation suite. Pure functions; the runner is scripts/eval.mjs and the CI
// checks are in test/intel.evals.test.mjs.

export const THRESHOLDS = {
  onepassFieldAccuracy: 0.9,
  onepassInventedClaims: 0,
  // What a post is for, on the same captions. The live check on posts a person labelled is the one that counts.
  purposeAccuracy: 0.9,
  themeMacroF1: 0.8,
  retrievalRecallAt8: 0.85,
  alertPrecision: 0.9,
  alertRecall: 0.75,
  // Comment reader: precision on the comments it would answer automatically. The tuned list must stay
  // at 0.97; the holdout list (never tuned on) is a regression floor and is reported as measured.
  intentPrecision: 0.97,
  intentHoldoutPrecision: 0.9,
  intentRecall: 0.7,
  // Self-learning posting, simulated: share of the last 20 drafts that use the truly best theme, when
  // competitors point at a different one. Averaged over 10 seeds. Random choice would give 0.25.
  learningBestShare: 0.6,
  // Winner filter, simulated: share of its winners whose idea really was strong. A regression
  // floor under the first measurement (0.73; raw likes 0.35, chance 0.23), not a goal: luck sets the ceiling.
  winnerPrecision: 0.7,
}

/**
 * Winner filter on simulated competitors whose true idea strength is known: 6 accounts from 800 to 80,000
 * followers, some growing fast, 90 posts each over 180 days, with luck, giveaways that double engagement and
 * casual posts. "Strong" means the idea alone lifts a post 1.3 times or more. Compares the filter with the
 * obvious alternative, taking the same number of posts by raw likes.
 */
export function simulateWinners({ judge, seeded, seeds = 10, luck = 0.3 } = {}) {
  const DAY = 86400_000
  const now = Date.parse('2026-12-23T00:00:00Z')
  const totals = { picked: 0, right: 0, naive: 0, accounts: new Set(), naiveAccounts: new Set(), strong: 0 }
  for (let seed = 1; seed <= seeds; seed++) {
    const z = seeded(seed * 104729)
    const all = []
    for (const [a, [base, growth]] of [[20, 0], [60, 0.8], [200, 0], [500, 0.3], [1200, 0], [2400, 0.6]].entries()) {
      const posts = Array.from({ length: 90 }, (_, i) => {
        const age = 4 + i * 2
        const idea = 0.45 * z()
        const kind = Math.abs(z())
        const giveaway = kind > 1.9
        const casual = !giveaway && kind > 1.4
        const at = now - age * DAY
        return { id: `${seed}-${a}-${i}`, account: `${seed}-${a}`, publishedAt: at, idea, giveaway, purpose: casual ? 'casual' : 'brand_content', confidence: 0.9, comments: 5, month: new Date(at).toISOString().slice(0, 7), engagement: Math.round(base * Math.exp(growth * (1 - age / 180) + idea + luck * z() + (giveaway ? 0.7 : 0))) }
      })
      const v = judge(posts, now)
      for (const p of posts) all.push(Object.assign(p, { won: v.get(p.id).verdict === 'winner' }))
    }
    const strong = (p) => p.idea >= Math.log(1.3) && !p.giveaway && p.purpose !== 'casual'
    const won = all.filter((p) => p.won)
    const naive = [...all].sort((x, y) => y.engagement - x.engagement).slice(0, won.length)
    totals.picked += won.length
    totals.right += won.filter(strong).length
    totals.naive += naive.filter(strong).length
    totals.strong += all.filter(strong).length
    for (const p of won) totals.accounts.add(p.account)
    for (const p of naive) totals.naiveAccounts.add(p.account)
  }
  const r = (x) => +x.toFixed(3)
  return { precision: r(totals.right / totals.picked), byRawLikes: r(totals.naive / totals.picked), byChance: r(totals.strong / (seeds * 540)), picked: totals.picked, accountsWithWinners: totals.accounts.size, accountsByRawLikes: totals.naiveAccounts.size, accounts: seeds * 6 }
}

/**
 * A simulated brand: competitors' results favour one theme, the brand's own audience another. Each
 * round, Relay plans a draft from the playbook, the post gets a noisy result, and that result goes
 * back in. Returns the share of the last `tail` drafts that used the truly best theme.
 */
export function simulateLearning({ buildPlaybook, plan, seeded, rounds = 60, tail = 20, seed = 1, noise = 0.5 } = {}) {
  const own = { a: 0, b: 0.4, c: -0.2, d: 0.1 } // log lift for the brand's own audience: b is best
  const comp = { a: 0.2, b: 0, c: 0, d: 0.5 } // competitors' results point at d
  const normal = seeded(seed)
  const noiseDraw = seeded(seed + 1000)
  const posts = []
  for (const [theme, m] of Object.entries(comp)) for (let i = 0; i < 8; i++) posts.push({ kind: 'competitor', theme, ratio: Math.exp(m + noise * noiseDraw()) })
  const picks = []
  for (let r = 0; r < rounds; r++) {
    const pb = buildPlaybook(posts)
    const p = plan(pb, { normal, allowed: { theme: Object.keys(own) } })
    const theme = p.picks.theme.value
    picks.push(theme)
    posts.push({ kind: 'channel', theme, ratio: Math.exp(own[theme] + noise * noiseDraw()) })
  }
  const last = picks.slice(-tail)
  return { bestShare: last.filter((t) => t === 'b').length / last.length, firstPicks: picks.slice(0, 10), lastPicks: last }
}

/**
 * Backtest of the playbook's time settings on simulated histories: 120 days of posts from 5 competitor
 * accounts and the brand, 4 themes, noisy results. In "shift", tastes changed 35 days ago (the best
 * theme becomes the worst); in "stable", they never change. Each setting ranks the last 4 weeks' posts
 * from what it knew before each week. Returns mean rank correlation per setting and scenario.
 */
export function simulateBacktest({ backtest, settings, spearman, seeded, seeds = 10, noise = 0.6, shiftAge = 35 } = {}) {
  const before = { a: 0.5, b: 0.1, c: -0.1, d: -0.3 }
  const after = { a: -0.3, b: 0.1, c: 0.4, d: 0 }
  const out = {}
  for (const scenario of ['shift', 'stable']) {
    const sums = Object.fromEntries(settings.map((x) => [x.name, []]))
    for (let seed = 1; seed <= seeds; seed++) {
      const z = seeded(seed * 7919)
      const posts = []
      let k = 0
      for (let age = 0.5; age < 120; age += 0.25) {
        const theme = 'abcd'[Math.floor(Math.abs(z() * 1000)) % 4]
        const m = scenario === 'shift' && age < shiftAge ? after[theme] : before[theme]
        const acct = k % 6
        posts.push({ id: 's' + k++, kind: acct === 5 ? 'channel' : 'competitor', accountId: 'a' + acct, theme, ratio: Math.exp(m + noise * z()), ageDays: age })
      }
      for (const r of backtest(posts, settings, { spearman })) if (r.spearman != null) sums[r.name].push(r.spearman)
    }
    out[scenario] = Object.fromEntries(Object.entries(sums).map(([name, xs]) => [name, xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(3) : null]))
  }
  return out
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
const CLOSED = ['purpose', 'format_detail', 'hook_type', 'offer', 'cta', 'people', 'setting']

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
  const sorted = cases.filter((c) => c.gold.purpose)
  const f1s = [...perTheme.values()].map(({ tp, fp, fn }) => (tp === 0 ? 0 : (2 * tp) / (2 * tp + fp + fn)))
  return {
    fieldAccuracy: total ? +(right / total).toFixed(3) : null,
    inventedClaims: invented,
    purposeAccuracy: sorted.length ? +(sorted.filter((c) => c.record?.purpose === c.gold.purpose).length / sorted.length).toFixed(3) : null,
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
