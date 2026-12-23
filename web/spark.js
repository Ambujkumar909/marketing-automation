// Pure series maths for the KPI dot sparklines and the weekly trend. No DOM; `node web/spark.js` checks it.

// Sum or mean of the known values, or the latest one for a level such as audience. All unknown stays null.
export const combine = (values, how) => {
  const known = values.filter((v) => v != null).map(Number)
  if (!known.length) return null
  if (how === 'last') return known.at(-1)
  return known.reduce((a, v) => a + v, 0) / (how === 'mean' ? known.length : 1)
}

// [start, end) index pairs of full 7-day weeks counted back from the last day; leftover early days are left out.
export const weeks = (n) => {
  const out = []
  for (let end = n; end >= 7; end -= 7) out.unshift([end - 7, end])
  return out
}

// Filled rows (0-8, null = unknown) per column, or null when there is no real series to draw.
// Columns can hold unequal numbers of days, so flows are averaged per day, never summed.
export function sparkLevels(values, cols, how) {
  if (values.length < 2 || !values.some((v) => Number(v))) return null
  const n = Math.min(values.length, cols)
  const buckets = Array.from({ length: n }, (_, i) => combine(values.slice(Math.floor((i * values.length) / n), Math.floor(((i + 1) * values.length) / n)), how === 'last' ? 'last' : 'mean'))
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
  for (const cols of [24, 12]) eq(sparkLevels(Array(31).fill(3), cols, 'sum'), Array(cols).fill(8))
  eq(combine([2, null, 4], 'mean'), 3)
  eq(sparkLevels([null, null, 1, 1], 2), [null, 8])
  eq(weeks(17), [[3, 10], [10, 17]])
  eq(weeks(31).length, 4)
  eq(weeks(6), [])
  console.log('spark.js ok')
}
