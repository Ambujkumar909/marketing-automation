// The one-time look back for a new competitor: stops at 90 days, at the cap, when pages run out, and
// after a page limit; and its cost estimate.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backfill, backfillEstimate, PER_POST_USD, BACKFILL } from '../src/modules/intel/backfill.mjs'

const DAY = 86400_000
const NOW = new Date('2026-12-21T06:00:00Z')
const pageOf = (from, size = 10, next = 'n') => ({ posts: Array.from({ length: size }, (_, i) => ({ id: from + i, publishedAt: new Date(+NOW - (from + i) * DAY) })), next })
function source(total) {
  const asked = []
  return { asked, fetchPage: async (after) => (asked.push(after), pageOf(Number(after), 10, Number(after) + 10 < total ? String(Number(after) + 10) : null)) }
}
const run = async (o) => {
  const src = source(o.total ?? 1000)
  const got = []
  const older = await backfill({ first: o.first ?? pageOf(0, 10, '10'), fetchPage: src.fetchPage, record: async (ps) => got.push(...ps), cap: o.cap ?? 100, now: NOW, rules: o.rules })
  return { older, got, asked: src.asked }
}

test('stops at 90 days, keeping only posts inside it', async () => {
  const r = await run({ cap: 1000 })
  assert.equal(r.older, 81, 'days 10 to 90, the boundary included')
  assert.ok(r.got.every((p) => +p.publishedAt >= +NOW - 90 * DAY))
  assert.deepEqual(r.asked, ['10', '20', '30', '40', '50', '60', '70', '80', '90'])
})
test('stops at the cap, counting the first page', async () => {
  const r = await run({ cap: 25 })
  assert.equal(r.older, 15)
  assert.equal(r.asked.length, 2)
})
test('stops when the account has no more posts', async () => {
  const r = await run({ total: 30 })
  assert.equal(r.older, 20)
})
test('a first page already older than 90 days, or no cursor, fetches nothing more', async () => {
  assert.equal((await run({ first: { posts: [{ publishedAt: new Date(+NOW - 120 * DAY) }], next: 'x' } })).asked.length, 0)
  assert.equal((await run({ first: pageOf(0, 10, null) })).asked.length, 0)
})
test('a page limit bounds the calls', async () => {
  const r = await run({ cap: 1000, rules: { ...BACKFILL, maxPages: 2 } })
  assert.equal(r.asked.length, 2)
})
test('estimate: posts times the lean analysis cost', () => {
  assert.ok(PER_POST_USD > 0.0002 && PER_POST_USD < 0.0006)
  assert.deepEqual(backfillEstimate(100, 5), { posts: 500, usd: +(500 * PER_POST_USD).toFixed(3) })
  assert.equal(backfillEstimate(0, 5).usd, 0)
})
