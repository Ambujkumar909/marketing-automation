const day = 86400000
function median(arr) {
  if (!arr.length) return null
  const v = [...arr].sort((a, b) => a - b)
  const i = Math.floor(v.length / 2)
  return v.length % 2 ? v[i] : (v[i - 1] + v[i]) / 2
}
const complete = (p) => Number.isFinite(p.likes) && Number.isFinite(p.comments)
const score = (p) => p.likes + p.comments
export function insightsFor(rows, asOf) {
  const times = new Map(),
    tags = new Map()
  const recent = rows.filter(
    (x) => x.published <= asOf && asOf - x.published < 28 * day,
  )
  const current = recent.filter((p) => asOf - p.published < 14 * day)
  const prior = recent.filter((p) => asOf - p.published >= 14 * day)
  for (const p of recent) {
    const age = asOf - p.published
    for (const t of new Set(
      p.caption.toLowerCase().match(/#[\p{L}\p{M}\d_]+/gu) || [],
    )) {
      const counts = tags.get(t) || { tag: t, previous: 0, current: 0 }
      counts[age < 14 * day ? 'current' : 'previous']++
      tags.set(t, counts)
    }
  }
  const eligible = rows.filter(
    (p) =>
      complete(p) &&
      asOf - p.published >= 2 * day &&
      asOf - p.published < 90 * day,
  )
  for (const p of eligible) {
    const h = Math.floor(new Date(p.published + 19800000).getUTCHours() / 4) * 4
    if (!times.has(h)) times.set(h, [])
    times.get(h).push(score(p))
  }
  const windows = [...times]
    .filter(([, v]) => v.length >= 3)
    .map(([hour, v]) => ({ hour, count: v.length, median: median(v) }))
    .sort((a, b) => b.median - a.median)
  return {
    current: current.length,
    previous: prior.length,
    asOf,
    median: median(recent.filter(complete).map(score)),
    complete: recent.filter(complete).length,
    windows: windows.length >= 2 && eligible.length >= 12 ? windows : [],
    tags: [...tags.values()]
      .filter((t) => t.current >= 2)
      .sort(
        (a, b) =>
          b.current - b.previous - (a.current - a.previous) ||
          b.current - a.current,
      )
      .slice(0, 8),
  }
}
