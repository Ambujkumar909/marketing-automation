// Scale models: how often the cached prompt prefix is actually reused (it lives 5 minutes), and how
// many competitor posts several brands share. Monte Carlo over 4 weeks with a fixed seed.
//
// Relay's worker (src/worker.mjs, 21 Dec 2026) syncs competitors every 6 hours per workspace and own
// channels every 30 minutes; analysis jobs run right after capture, so posts reach the model in
// bursts. Inside a burst every call after the first reads the cache; a lone call pays the write.

function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s + 0x6d2b79f5) >>> 0), (((s ^ (s >>> 15)) * (1 | s)) >>> 0) / 4294967296)
}
function poisson(r, lambda) {
  let k = 0
  let p = Math.exp(-lambda)
  let cdf = p
  const u = r()
  while (u > cdf && k < 1000) {
    k++
    p *= lambda / k
    cdf += p
  }
  return k
}
const HOURS = 24 * 28
// Indian D2C brands post mostly 09:00-22:00 IST; weight by hour of day.
const hourWeight = (h) => (h >= 9 && h <= 22 ? 1 : 0.08)
const WEIGHT_SUM = Array.from({ length: 24 }, (_, h) => hourWeight(h)).reduce((a, b) => a + b, 0)

/** Arrival minutes of analysis calls for one workspace over 4 weeks. */
function workspaceCalls(r, { competitors, postsPerAccountWeek, ownPostsWeek, offsetMin }) {
  const calls = []
  const perHour = (weekly, h) => (weekly / 7) * (hourWeight(h % 24) / WEIGHT_SUM)
  // Competitor posts pile up until the next 6-hour sync, then are analysed one after another (~3 s each).
  let pending = 0
  for (let h = 0; h < HOURS; h++) {
    pending += poisson(r, perHour(competitors * postsPerAccountWeek, h))
    if ((h * 60 + offsetMin) % 360 < 60) {
      for (let i = 0; i < pending; i++) calls.push(h * 60 + (offsetMin % 60) + i * 0.05)
      pending = 0
    }
    // Own posts: synced every 30 minutes.
    const own = poisson(r, perHour(ownPostsWeek, h))
    for (let i = 0; i < own; i++) calls.push(h * 60 + 30 + i * 0.05)
  }
  return calls
}

/** Share of calls whose prefix was used by an earlier call within 5 minutes (same prefix key). */
function hitRate(streams) {
  let hits = 0
  let n = 0
  for (const calls of streams) {
    const t = [...calls].sort((a, b) => a - b)
    let last = -1e9
    for (const x of t) {
      n++
      if (x - last <= 5) hits++
      last = x
    }
  }
  return n ? hits / n : 0
}

export function cacheScenarios(seed = 11) {
  const r = rng(seed)
  const moomba = { competitors: 4, postsPerAccountWeek: 6, ownPostsWeek: 6, offsetMin: 17 }
  const m = workspaceCalls(r, moomba)
  const brands = Array.from({ length: 100 }, (_, i) => workspaceCalls(r, { competitors: 6, postsPerAccountWeek: 6, ownPostsWeek: 6, offsetMin: (i * 37) % 360 }))
  return {
    moomba: { postsPerMonth: Math.round((m.length / 28) * 30.4), hit: hitRate([m]) },
    brands100PerWorkspacePrefix: { postsPerMonth: Math.round((brands.flat().length / 28) * 30.4), hit: hitRate(brands) },
    brands100SharedPrefix: { postsPerMonth: Math.round((brands.flat().length / 28) * 30.4), hit: hitRate([brands.flat()]) },
    assumptions:
      'Moomba: 4 competitors x 6 posts/week + 6 own posts/week. 100 brands: 6 competitors each, same rates, syncs spread over the 6-hour cycle. Posting weighted to 09:00-22:00 IST.',
  }
}

/**
 * Shared analysis across brands: if each public post is analysed once for every workspace that tracks
 * the account, competitor calls fall to unique accounts / tracked accounts. Brands pick competitors
 * from a pool with Zipf-like popularity (big rivals are tracked by many brands).
 */
export function sharingScenarios(seed = 5) {
  const r = rng(seed)
  const out = []
  for (const pool of [100, 300, 1000]) {
    const w = Array.from({ length: pool }, (_, i) => 1 / (i + 1))
    const total = w.reduce((a, b) => a + b, 0)
    const pickOne = () => {
      let u = r() * total
      for (let i = 0; i < pool; i++) if ((u -= w[i]) <= 0) return i
      return pool - 1
    }
    const tracked = new Set()
    let links = 0
    for (let b = 0; b < 100; b++) {
      const mine = new Set()
      while (mine.size < 6) mine.add(pickOne())
      links += mine.size
      for (const x of mine) tracked.add(x)
    }
    out.push({ pool, trackedLinks: links, uniqueAccounts: tracked.size, competitorCallsSaved: +(1 - tracked.size / links).toFixed(3) })
  }
  return out
}
