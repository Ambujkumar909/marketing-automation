// What is trending, computed in code from stored records: for competitors and for the brand, each
// theme's, format's and hook's share of posts and engagement lift in the last 14 days (a workspace
// setting) against the 14 days before, with weekly charts for context, the posting times that do best,
// offers and posting rate. Every number carries the ids of the posts behind it, so the page can open
// them. No model call.
import { median } from './features.mjs'
import { withRatios, slotOf, localParts, PLAY } from './playbook.mjs'
import { groupOf } from './winners.mjs'

export const TREND_RULES = { days: 14, weeks: 8, settleDays: 3, minPosts: 3, evidence: 12, minConfidence: 0.5, risingBy: 0.1 }
const DAY = 86400_000
const localDay = (d, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

/** Monday of the local week a moment falls in, as YYYY-MM-DD. */
export function weekOf(date, timeZone = 'UTC') {
  const t = Date.parse(localDay(date, timeZone) + 'T00:00:00Z')
  const dow = (new Date(t).getUTCDay() + 6) % 7 // Monday 0
  return new Date(t - dow * DAY).toISOString().slice(0, 10)
}

/** The `n` week starts ending with the week of `now`, oldest first. */
export function weekStarts(now, n, timeZone = 'UTC') {
  const last = Date.parse(weekOf(now, timeZone) + 'T00:00:00Z')
  return Array.from({ length: n }, (_, i) => new Date(last - (n - 1 - i) * 7 * DAY).toISOString().slice(0, 10))
}

const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : +x.toFixed(d))
const sideOf = (p) => (p.kind === 'channel' ? 'own' : 'competitor')
// The posts behind a number, strongest first, so the drawer opens on the best examples.
const idsOf = (posts, n) => [...posts].sort((a, b) => (b.interactions ?? -1) - (a.interactions ?? -1)).slice(0, n).map((p) => p.id)

/**
 * Rising, falling or steady, by share of posts. A side with too few posts in a period cannot show a
 * trend, except that a value common before and much rarer now is falling, and one absent before and
 * common now is new.
 */
export function direction(now, before, rules = TREND_RULES) {
  const d = +(now.share - before.share).toFixed(4)
  const enoughNow = now.n >= rules.minPosts
  const enoughBefore = before.n >= rules.minPosts
  if (enoughNow && before.n === 0) return 'new'
  if (enoughNow && enoughBefore) return d >= rules.risingBy ? 'rising' : d <= -rules.risingBy ? 'falling' : 'steady'
  if (enoughBefore && d <= -rules.risingBy) return 'falling'
  if (enoughNow && d >= rules.risingBy) return 'rising'
  return 'too few posts'
}

/**
 * posts: [{ id, kind: 'competitor'|'channel', accountId, handle, publishedAt, interactions, theme, format, hook, offer }]
 * Engagement is each post ÷ its account's median, counted only once a post has settled (3 days), so
 * the newest posts count toward shares but not yet toward lift.
 */
export function computeTrends(posts, { now = new Date(), timeZone = 'UTC', rules = TREND_RULES } = {}) {
  const weeks = weekStarts(now, rules.weeks, timeZone)
  const span = Math.max(rules.weeks * 7 + 7, 2 * rules.days, 28) * DAY
  const settledCut = +now - rules.settleDays * DAY
  const inWindow = posts.filter((p) => +p.publishedAt > +now - span && +p.publishedAt <= +now)
  const all = withRatios(inWindow.map((p) => ({ ...p, interactions: +p.publishedAt <= settledCut ? p.interactions : null })), { ...PLAY, minBaseline: 5 }).map((p, i) => {
    const t = localParts(p.publishedAt, timeZone)
    return { ...p, interactions: inWindow[i].interactions, age: (+now - p.publishedAt) / DAY, week: weekOf(p.publishedAt, timeZone), slot: slotOf(t.hour, t.weekday) }
  })
  const sides = ['competitor', 'own']
  const periods = {
    now: (p) => p.age < rules.days,
    before: (p) => p.age >= rules.days && p.age < 2 * rules.days,
  }
  // Casual posts (team photos, greetings) count toward posting rate only: they say nothing about content.
  const content = (side) => all.filter((p) => sideOf(p) === side && !p.casual)
  const pick = (side, period) => content(side).filter(periods[period])
  const stat = (ps, base) => {
    const rated = ps.map((p) => p.ratio).filter((r) => r != null)
    return { n: ps.length, share: base.length ? round(ps.length / base.length) : null, lift: rated.length >= rules.minPosts ? round(median(rated)) : null, rated: rated.length, ids: idsOf(ps, rules.evidence) }
  }

  // Trending now, per dimension: this period against the one before, per side.
  const trending = (dim) => {
    const out = []
    for (const s of sides) {
      const base = { now: pick(s, 'now'), before: pick(s, 'before') }
      const inWeeks = content(s).filter((p) => weeks.includes(p.week))
      const values = [...new Set([...base.now, ...base.before].map((p) => p[dim]).filter(Boolean))]
      for (const v of values) {
        const cur = stat(base.now.filter((p) => p[dim] === v), base.now)
        const before = stat(base.before.filter((p) => p[dim] === v), base.before)
        out.push({
          value: v,
          side: s,
          now: cur,
          before,
          change: cur.share == null || before.share == null ? null : round(cur.share - before.share),
          direction: direction({ n: cur.n, share: cur.share ?? 0 }, { n: before.n, share: before.share ?? 0 }, rules),
          weeks: weeks.map((w) => {
            const wk = inWeeks.filter((p) => p.week === w)
            const hit = wk.filter((p) => p[dim] === v)
            return { week: w, n: hit.length, share: wk.length ? round(hit.length / wk.length) : null, ids: idsOf(hit, rules.evidence) }
          }),
        })
      }
    }
    const order = { new: 0, rising: 1, steady: 2, falling: 3, 'too few posts': 4 }
    return out.sort((a, b) => a.side.localeCompare(b.side) || order[a.direction] - order[b.direction] || (b.now.lift ?? 0) - (a.now.lift ?? 0) || b.now.n - a.now.n || String(a.value).localeCompare(String(b.value)))
  }

  // Posting times over both periods (two weeks alone is too few posts per time slot to judge).
  const times = []
  for (const s of sides) {
    const ps = content(s).filter((p) => p.age < 2 * rules.days && p.ratio != null)
    for (const slot of [...new Set(ps.map((p) => p.slot))].sort()) {
      const hit = ps.filter((p) => p.slot === slot)
      times.push({ slot, side: s, n: hit.length, lift: hit.length >= rules.minPosts ? round(median(hit.map((p) => p.ratio))) : null, ids: idsOf(hit, rules.evidence) })
    }
  }
  const best = Object.fromEntries(sides.map((s) => [s, times.filter((t) => t.side === s && t.lift != null).sort((a, b) => b.lift - a.lift || b.n - a.n)[0]?.slot ?? null]))

  // Offers: how many, of what kind, now against before, and per week.
  const isOffer = (p) => p.offer && p.offer !== 'none'
  const offerStat = (ps) => ({ n: ps.length, kinds: [...new Set(ps.map((p) => p.offer))].sort(), ids: idsOf(ps, rules.evidence) })
  const offers = sides.map((s) => ({
    side: s,
    now: offerStat(pick(s, 'now').filter(isOffer)),
    before: offerStat(pick(s, 'before').filter(isOffer)),
    weeks: weeks.map((w) => ({ week: w, ...offerStat(content(s).filter((p) => p.week === w && isOffer(p))) })),
  }))

  // Posting rate per account: posts per week now against before.
  const accounts = new Map()
  for (const p of all) accounts.set(p.accountId, { accountId: p.accountId, handle: p.handle, side: sideOf(p) })
  const perWeek = (n) => round(n / (rules.days / 7), 1)
  const cadence = [...accounts.values()].map((a) => {
    const ps = all.filter((p) => p.accountId === a.accountId)
    const n = ps.filter(periods.now)
    const b = ps.filter(periods.before)
    return { ...a, now: perWeek(n.length), before: perWeek(b.length), ids: idsOf(n, rules.evidence), weeks: weeks.map((w) => ({ week: w, n: ps.filter((p) => p.week === w).length })) }
  }).sort((a, b) => a.side.localeCompare(b.side) || b.now - a.now || String(a.handle).localeCompare(String(b.handle)))

  return {
    days: rules.days,
    weeks,
    counts: Object.fromEntries(sides.map((s) => [s, { now: pick(s, 'now').length, before: pick(s, 'before').length }])),
    themes: trending('theme'),
    formats: trending('format'),
    hooks: trending('hook'),
    times,
    best,
    offers,
    cadence,
  }
}

/** Reads the window's analysed posts in the current workspace transaction. */
export async function loadTrends(tx, { now = new Date(), timeZone = 'UTC', rules } = {}) {
  if (!rules) {
    const [o] = await tx`select trend_days from orgs where id = app_org()`
    rules = { ...TREND_RULES, days: o?.trend_days ?? TREND_RULES.days }
  }
  const since = new Date(+now - Math.max(rules.weeks * 7 + 7, 2 * rules.days, 28) * DAY)
  const rows = await tx`select m.id, m.account_kind, m.account_id, m.published_at, m.engagement interactions, coalesce(l.purpose, u.purpose) purpose,
      coalesce(k.handle, c.handle) handle, u.fields->>'format_detail' format, u.fields->>'hook_type' hook, u.fields->>'offer' offer,
      (select x.slug from media_categories mc join categories x on x.id = mc.category_id and x.status = 'active'
        where mc.media_id = m.id and mc.confidence >= ${rules.minConfidence} order by mc.confidence desc limit 1) theme
    from media m join media_understanding u on u.media_id = m.id left join purpose_labels l on l.media_id = m.id
    left join competitors k on m.account_kind = 'competitor' and k.id = m.account_id
    left join channels c on m.account_kind = 'channel' and c.id = m.account_id
    where m.published_at > ${since} and m.published_at <= ${now}`
  const posts = rows.map((r) => ({ id: r.id, kind: r.account_kind, accountId: r.account_id, handle: r.handle, publishedAt: r.published_at, interactions: r.interactions, theme: r.theme, format: r.format, hook: r.hook, offer: r.offer, group: groupOf(r), casual: r.account_kind === 'competitor' && r.purpose === 'casual' }))
  const labels = Object.fromEntries((await tx`select slug, label from categories where facet = 'theme'`).map((c) => [c.slug, c.label]))
  return { ...computeTrends(posts, { now, timeZone, rules }), labels }
}
