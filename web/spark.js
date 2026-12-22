// Pure series maths for the KPI dot sparklines and the weekly trend. No DOM; `node web/spark.js` checks it.

// Sum of the known values, or the latest one for a level such as audience. All unknown stays null.
export const combine = (values, how) => {
  const known = values.filter((v) => v != null).map(Number)
  return !known.length ? null : how === 'last' ? known.at(-1) : known.reduce((a, v) => a + v, 0)
}

// [start, end) index pairs of 7 days counted back from the last one; only the first may be shorter.
export const weeks = (n) => {
  const out = []
  for (let end = n; end > 0; end -= 7) out.unshift([Math.max(0, end - 7), end])
  return out
}

// Filled rows (0-8, null = unknown) per column, or null when there is no real series to draw.
export function sparkLevels(values, cols, how) {
  if (values.length < 2 || !values.some((v) => Number(v))) return null
  const n = Math.min(values.length, cols)
  const buckets = Array.from({ length: n }, (_, i) => combine(values.slice(Math.floor((i * values.length) / n), Math.floor(((i + 1) * values.length) / n)), how))
  const max = Math.max(0, ...buckets)
  return buckets.map((v) => (v == null ? null : v <= 0 ? 0 : Math.max(1, Math.round((v / max) * 8))))
}

if (globalThis.process?.argv[1]?.endsWith('spark.js')) {
  const { deepStrictEqual: eq } = await import('node:assert')
  eq(sparkLevels([0, 0], 24), null)
  eq(sparkLevels(['0', '0'], 24), null)
  eq(sparkLevels([0, 5, 0], 24), [0, 8, 0])
  eq(sparkLevels(Array(90).fill(1), 24).length, 24)
  eq(sparkLevels(Array(90).fill(1), 12).length, 12)
  eq(combine(['2', null, '3'], 'sum'), 5)
  eq(weeks(17), [[0, 3], [3, 10], [10, 17]])
  console.log('spark.js ok')
}
