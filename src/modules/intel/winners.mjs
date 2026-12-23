// Which posts are worth learning from, decided in code from stored numbers (no model call).
// A winner has settled, did well against its own account's usual, passed a floor that luck cannot reach,
// is planned brand content, and is among the account's best of its month. Weak posts are never deleted:
// "8 of 10 winners open with a question" means nothing if 8 of 10 flops do too, so they stay in the scores.
import { tenant } from '../../db.mjs'
import { median } from './features.mjs'
import { isGiveaway } from './purpose.mjs'

const DAY = 86400_000
export const WINNER_RULES = { settleDays: 3, ratio: 1.5, minInteractions: 20, perMonth: 5, minConfidence: 0.6, minPeers: 5, peers: 30, scanDays: 200 }

/** The set a stored post's engagement is compared within: its account, or its account's creator posts. */
export const groupOf = (r) => (r.account_kind === 'competitor' && r.purpose === 'creator' ? r.account_id + ':creator' : r.account_id)

/**
 * What a post is compared on. An account that hides its likes still shows comments, so its posts are
 * compared on comments with other posts' comments; likes and comments are never mixed with comments alone.
 */
const measure = (p) => (Number.isFinite(p.engagement) ? ['engagement', p.engagement] : Number.isFinite(p.comments) ? ['comments', p.comments] : null)

/** The account's usual around a post: the median of its up to 30 settled posts closest in time, without it. */
function usual(i, posts, key, rules) {
  const near = []
  for (let lo = i - 1, hi = i + 1; near.length < rules.peers && (lo >= 0 || hi < posts.length); ) {
    const dLo = lo >= 0 ? Math.abs(posts[i].publishedAt - posts[lo].publishedAt) : Infinity
    const dHi = hi < posts.length ? Math.abs(posts[hi].publishedAt - posts[i].publishedAt) : Infinity
    const v = posts[dLo <= dHi ? lo-- : hi++][key]
    if (Number.isFinite(v)) near.push(v)
  }
  return near.length >= rules.minPeers ? median(near) : null
}

/**
 * posts of ONE account: [{ id, publishedAt (ms), engagement, comments, purpose, confidence, giveaway, month }].
 * purpose null means not sorted yet. Returns a Map of id → { verdict, ratio, basis }.
 *
 * Creator posts are compared with the account's other creator posts only, because the creator's own audience
 * lifts them; casual posts are left out of the comparison altogether. A usual of 0 counts as 1, so a quiet
 * account's first post with a few comments is not "infinitely" better.
 */
export function judge(posts, now, rules = WINNER_RULES) {
  const out = new Map()
  const settledBy = +now - rules.settleDays * DAY
  const kindOf = (p) => (p.purpose === 'creator' ? 'creator' : p.purpose === 'casual' ? 'casual' : 'brand')
  for (const p of posts) if (p.publishedAt > settledBy) out.set(p.id, { verdict: 'settling', ratio: null, basis: null })
  for (const group of ['brand', 'creator', 'casual']) {
    const ps = posts.filter((p) => !out.has(p.id) && kindOf(p) === group).sort((a, b) => a.publishedAt - b.publishedAt)
    ps.forEach((p, i) => {
      if (group === 'casual') return out.set(p.id, { verdict: 'casual', ratio: null, basis: null })
      const m = measure(p)
      if (!m) return out.set(p.id, { verdict: 'unmeasured', ratio: null, basis: null })
      const [basis, value] = m
      const base = usual(i, ps, basis, rules)
      if (base == null) return out.set(p.id, { verdict: group === 'creator' ? 'creator' : 'few-posts', ratio: null, basis })
      const ratio = +(value / Math.max(1, base)).toFixed(3)
      const passes = ratio >= rules.ratio && value >= rules.minInteractions
      const verdict = group === 'creator' ? 'creator' : p.giveaway ? 'giveaway' : !passes ? 'usual' : p.purpose == null || !(p.confidence >= rules.minConfidence) ? 'unsure' : 'strong'
      out.set(p.id, { verdict, ratio, basis, value, month: p.month })
    })
  }
  // The best few of each month become winners. Ties go to the bigger post, then to the newer one.
  const at = new Map(posts.map((p) => [p.id, p.publishedAt]))
  const byMonth = new Map()
  for (const [id, v] of out) if (v.verdict === 'strong') byMonth.set(v.month, [...(byMonth.get(v.month) || []), [id, v]])
  for (const list of byMonth.values())
    list
      .sort(([a, x], [b, y]) => y.ratio - x.ratio || y.value - x.value || at.get(b) - at.get(a))
      .slice(0, rules.perMonth)
      .forEach(([, v]) => (v.verdict = 'winner'))
  return out
}

export const rulesOf = (o) => ({
  ...WINNER_RULES,
  settleDays: o.winner_settle_days,
  ratio: o.winner_ratio,
  minInteractions: o.winner_min_interactions,
  perMonth: o.winner_per_month,
  minConfidence: o.purpose_min_confidence,
})

/**
 * Judges every analysed post of the last 200 days in one workspace and stores what changed. It also brings
 * each settled post's stored engagement up to date: that number is first taken when a post is analysed, often
 * within hours of publishing, and the hook lab, the category view and search all read it.
 * Returns the winners among competitors' posts, newest first.
 */
export async function scanWinners(sql, orgId, { now = new Date() } = {}) {
  return tenant(sql, orgId, async (tx) => {
    const [o] = await tx`select * from orgs where id = ${orgId}`
    if (!o) return []
    const rules = rulesOf(o)
    const rows = await tx`select m.id, m.account_kind, m.account_id, m.caption, m.published_at, m.engagement, m.comments, u.ratio, u.verdict,
        to_char(m.published_at at time zone ${o.timezone}, 'YYYY-MM') as month, u.fields->>'offer' offer,
        coalesce(l.purpose, u.purpose) purpose, case when l.purpose is null then u.purpose_confidence else 1 end confidence,
        (u.computed->'engagement'->>'ratio')::real shown
      from media m join media_understanding u on u.media_id = m.id left join purpose_labels l on l.media_id = m.id
      where m.published_at > ${new Date(now - WINNER_RULES.scanDays * DAY)} and m.published_at <= ${now}`
    const accounts = new Map()
    for (const r of rows) {
      const p = { id: r.id, publishedAt: +r.published_at, engagement: r.engagement, comments: r.comments, purpose: r.purpose, confidence: r.confidence, giveaway: isGiveaway({ offer: r.offer }, r.caption), month: r.month }
      accounts.set(r.account_id, [...(accounts.get(r.account_id) || []), p])
    }
    const verdicts = new Map()
    for (const posts of accounts.values()) for (const [id, v] of judge(posts, now, rules)) verdicts.set(id, v)
    const near = (a, b) => (a == null || b == null ? a === b : Math.abs(a - b) < 0.0005)
    const changed = rows.filter((r) => {
      const v = verdicts.get(r.id)
      return r.verdict !== v.verdict || !near(r.ratio, v.ratio) || (v.ratio != null && !near(r.shown, v.ratio))
    })
    if (changed.length) {
      const v = changed.map((r) => verdicts.get(r.id))
      await tx`update media_understanding u set verdict = x.verdict, ratio = x.ratio, verdict_at = ${now},
          computed = case when x.ratio is null then u.computed else jsonb_set(u.computed, '{engagement}', coalesce(u.computed->'engagement', '{}') || jsonb_build_object('ratio', round(x.ratio::numeric, 3))) end
        from unnest(${changed.map((r) => r.id)}::uuid[], ${v.map((x) => x.verdict)}::text[], ${v.map((x) => x.ratio)}::real[]) x(id, verdict, ratio) where u.media_id = x.id`
    }
    return rows
      .filter((r) => r.account_kind === 'competitor' && verdicts.get(r.id).verdict === 'winner')
      .sort((a, b) => b.published_at - a.published_at)
      .map((r) => r.id)
  })
}
