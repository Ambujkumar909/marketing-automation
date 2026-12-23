// Content gap map, computed in code: which themes lift competitor engagement and how little of
// our own posting covers them. gap = lift × (1 − own share). No model call.
import { median } from './features.mjs'
import { groupOf } from './winners.mjs'

export const GAP_RULES = { days: 90, settleDays: 3, minPosts: 5, minAccounts: 2, minConfidence: 0.5 }

/**
 * posts: [{ accountKind: 'competitor'|'channel', accountId, themes: [slug], value }]
 * themes: [{ slug, label }]
 * Engagement is compared within each account (post ÷ that account's median), so a big account does
 * not drown out a small one. lift(theme) = median relative engagement of competitor posts in the theme
 * ÷ median relative engagement of all competitor posts.
 */
export function gapMap(posts, themes, rules = GAP_RULES) {
  const comp = posts.filter((p) => p.accountKind === 'competitor' && Number.isFinite(p.value))
  const own = posts.filter((p) => p.accountKind === 'channel')
  const byAccount = new Map()
  const key = (p) => p.group ?? p.accountId // creator posts are their own group within an account
  for (const p of comp) byAccount.set(key(p), [...(byAccount.get(key(p)) || []), p.value])
  const accMedian = new Map([...byAccount].map(([k, vs]) => [k, median(vs)]))
  const rel = comp
    .map((p) => ({ ...p, rel: accMedian.get(key(p)) > 0 ? p.value / accMedian.get(key(p)) : null }))
    .filter((p) => p.rel != null)
  const overall = rel.length ? median(rel.map((p) => p.rel)) : null
  const rows = themes.map((t) => {
    const inTheme = rel.filter((p) => p.themes.includes(t.slug))
    const accounts = new Set(inTheme.map((p) => p.accountId)).size
    const enough = inTheme.length >= rules.minPosts && accounts >= rules.minAccounts && overall > 0
    const lift = enough ? +(median(inTheme.map((p) => p.rel)) / overall).toFixed(2) : null
    const ownPosts = own.filter((p) => p.themes.includes(t.slug)).length
    const ownShare = own.length ? +(ownPosts / own.length).toFixed(2) : 0
    const gap = lift == null ? null : +(lift * (1 - ownShare)).toFixed(2)
    return { slug: t.slug, label: t.label, competitorPosts: inTheme.length, accounts, lift, ownPosts, ownShare, gap, enough }
  })
  return rows.sort((a, b) => (b.gap ?? -1) - (a.gap ?? -1) || b.competitorPosts - a.competitorPosts || a.slug.localeCompare(b.slug))
}

/** Reads the last 90 days of settled, categorised posts in the current workspace transaction. */
export async function loadGaps(tx, { now = new Date(), rules = GAP_RULES } = {}) {
  const themes = await tx`select slug, label from categories where facet = 'theme' and status = 'active' order by created_at, slug`
  const rows = await tx`select m.account_kind, m.account_id, m.engagement, coalesce(l.purpose, u.purpose) purpose,
      coalesce(array_agg(c.slug) filter (where c.slug is not null), '{}') themes
    from media m
    join media_understanding u on u.media_id = m.id
    left join purpose_labels l on l.media_id = m.id
    left join media_categories mc on mc.media_id = m.id and mc.confidence >= ${rules.minConfidence}
    left join categories c on c.id = mc.category_id and c.status = 'active'
    where m.published_at > ${new Date(now - rules.days * 86400_000)} and m.published_at <= ${new Date(now - rules.settleDays * 86400_000)}
      and not (m.account_kind = 'competitor' and coalesce(l.purpose, u.purpose) is not distinct from 'casual')
    group by m.id, l.purpose, u.purpose`
  const posts = rows.map((r) => ({ accountKind: r.account_kind, accountId: r.account_id, group: groupOf(r), themes: r.themes, value: r.engagement }))
  const ownAnalysed = posts.filter((p) => p.accountKind === 'channel').length
  return { themes: gapMap(posts, themes, rules), ownAnalysed, competitorAnalysed: posts.length - ownAnalysed }
}
