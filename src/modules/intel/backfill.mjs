// One-time look back when a competitor is first tracked: older pages of its posts, back to 90 days or
// up to the workspace's cap, are stored like any synced post and so analysed once each. Later syncs
// fetch only the newest page. The cost estimate uses the lean analysis's measured size per post.
export const BACKFILL = { days: 90, maxPages: 12 }
// Lean one-pass analysis per post (Haiku 5.5, $0.10 / $0.50 per million tokens): about 1,550 input
// tokens (a 504 px image is about 410 of them; cached instructions) and 250 output tokens, rounded up.
export const PER_POST_USD = 0.00025

/** What a look back costs: posts × lean analysis, per competitor and for several. */
export const backfillEstimate = (cap, competitors = 1) => ({ posts: cap * competitors, usd: +(cap * competitors * PER_POST_USD).toFixed(3) })

/**
 * Pages back from the first page's cursor until posts are older than 90 days, the cap is reached or
 * the account has no more. fetchPage(after) → { posts, next }; record(posts) stores them. Returns the
 * number of older posts stored (the first page is stored by the regular sync).
 */
export async function backfill({ first, fetchPage, record, cap, now = new Date(), rules = BACKFILL }) {
  const oldest = +now - rules.days * 86400_000
  let stored = first.posts.length
  let next = first.next
  let pages = 0
  let older = 0
  const tooOld = (ps) => ps.length && ps.every((p) => +p.publishedAt < oldest)
  if (tooOld(first.posts)) return 0
  while (next && stored < cap && pages < rules.maxPages) {
    const page = await fetchPage(next)
    pages++
    const keep = page.posts.filter((p) => +p.publishedAt >= oldest).slice(0, cap - stored)
    if (keep.length) await record(keep)
    stored += keep.length
    older += keep.length
    if (keep.length < page.posts.length) break // reached 90 days or the cap
    next = page.next
  }
  return older
}
