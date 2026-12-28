// Competitor move alerts, computed in code from stored numbers and one-pass records. No model call.
//  - breakout: a post far above the account's usual engagement at the same age since publishing
//  - cadence:  an account posting far more often than its usual rate
//  - offer:    a fresh post that runs an offer, discount, giveaway or launch
// Precision comes first: every rule needs enough history, and a missing number means no alert.
import { tenant } from '../../db.mjs'
import { median, relative, cadence } from './features.mjs'

const HOUR = 3600_000
const DAY = 24 * HOUR
const WEEK = 7 * DAY

export const RULES = {
  breakoutRatio: 2, // at least 2x the account's median at the same age
  breakoutZ: 3, // and a robust z-score of at least 3 (median and MAD, so one viral post does not move the bar)
  breakoutMin: 20, // and at least 20 interactions, so 3 likes against a median of 1 is never a breakout
  minAgeHours: 2,
  lookbackDays: 14, // posts older than this are not alerted on
  matureDays: 7, // after a week, engagement has mostly settled, so settled posts can stand in as a baseline
  peers: 30, // the account's most recent posts before the target form its baseline
  cadenceShift: 1.5, // 4-week rate at least 1.5x the 12-week rate
  cadenceExtra: 3, // and at least 3 more posts in 4 weeks than the usual rate gives
  cadenceQuietDays: 28, // one cadence alert per account per 4 weeks
  offerFreshDays: 3,
}

/**
 * Interactions of one post at a given age, from its metric snapshots.
 * snaps: [{ age, value }] in ms since publishing, ascending. Rows are stored only when a number changes,
 * so the value holds from one snapshot to the next; `until` is the age at the latest sync (which saw no change).
 * Returns null when the post was not observed at or before that age (a post first seen when already old
 * gives no early numbers, which avoids comparing against invented values) or not observed that late.
 */
export function valueAt(snaps, age, until) {
  if (!Array.isArray(snaps) || !snaps.length || !Number.isFinite(age) || age < 0) return null
  if (age > until) return null
  let lo = null
  let hi = null
  for (const s of snaps) {
    if (s.age <= age) lo = s
    else {
      hi = s
      break
    }
  }
  if (!lo) return null
  if (!hi) return lo.value
  // Between two observed changes: assume steady growth between the two syncs.
  const f = (age - lo.age) / (hi.age - lo.age)
  return lo.value + f * (hi.value - lo.value)
}

/**
 * target: { snaps, until, value }   peers: [{ snaps, until, value }] (the account's earlier posts)
 * Same-age comparison first. When fewer than 5 peers were watched that young, a settled post (7 to 14
 * days old) is compared with settled peers instead. Returns the numbers and whether it is a breakout.
 */
export function breakout(target, peers, rules = RULES) {
  const age = target.until
  const value = Number.isFinite(target.value) ? target.value : valueAt(target.snaps, age, age)
  const out = (mode, base) => {
    const r = relative(value, base)
    const med = base.length ? median(base) : null
    const alert =
      age >= rules.minAgeHours * HOUR &&
      value >= rules.breakoutMin &&
      r.ratio != null &&
      r.ratio >= rules.breakoutRatio &&
      r.z != null &&
      r.z >= rules.breakoutZ
    return { alert, mode, value, median: med, ratio: r.ratio, z: r.z, n: r.n, ageHours: +(age / HOUR).toFixed(1) }
  }
  if (!Number.isFinite(value) || !Number.isFinite(age)) return { alert: false, mode: 'none', n: 0 }
  const same = peers.map((p) => valueAt(p.snaps, age, p.until)).filter((x) => x != null)
  if (same.length >= 5) return out('same-age', same)
  if (age >= rules.matureDays * DAY && age <= rules.lookbackDays * DAY) {
    const settled = peers.filter((p) => p.until >= rules.matureDays * DAY && Number.isFinite(p.value)).map((p) => p.value)
    if (settled.length >= 5) return out('settled', settled)
  }
  return { alert: false, mode: 'none', value, n: same.length, ageHours: +(age / HOUR).toFixed(1) }
}

/** A rise in posting rate. Needs 12 weeks of history, so a newly tracked account never looks like a rise. */
export function cadenceRise(times, now, earliestKnown, rules = RULES) {
  const c = cadence(times, now)
  const covered = earliestKnown != null && new Date(earliestKnown).getTime() <= now - 12 * WEEK
  const extra = (c.perWeek4 - c.perWeek12) * 4
  const alert = covered && c.shift != null && c.shift >= rules.cadenceShift && extra >= rules.cadenceExtra
  return { ...c, extra: +extra.toFixed(1), covered, alert }
}

const MODE_FIELDS = [
  ['format_detail', 'format'],
  ['hook_type', 'hook'],
  ['theme', 'theme'],
  ['offer', 'offer'],
  ['people', 'people'],
  ['setting', 'setting'],
]
const topTheme = (rec) => (rec?.themes || []).filter((t) => t.slug !== 'other').sort((a, b) => b.confidence - a.confidence)[0]?.slug || 'other'
const fieldOf = (rec, key) => (key === 'theme' ? topTheme(rec) : rec?.[key])

/** What sets the post apart from the account's usual posts: fields where it differs from a clear habit (40%+ of peers). */
export function differences(record, peerRecords) {
  if (!record) return []
  const recs = peerRecords.filter(Boolean)
  if (recs.length < 5) return []
  const out = []
  for (const [key, name] of MODE_FIELDS) {
    const value = fieldOf(record, key)
    if (value == null) continue
    const counts = new Map()
    for (const r of recs) {
      const v = fieldOf(r, key)
      if (v != null) counts.set(v, (counts.get(v) || 0) + 1)
    }
    const [usual, n] = [...counts].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0] || []
    if (usual != null && usual !== value && n / recs.length >= 0.4) out.push({ field: name, value, usual, share: +(n / recs.length).toFixed(2) })
  }
  return out
}

// The record's codes as a person would say them. Themes are named by the workspace, so their labels are passed in.
const SAID = {
  format: {
    does: 'is', static: 'a photo', carousel: 'a carousel', reel: 'a reel', ugc: 'a customer video', recipe: 'a recipe', meme: 'a meme', 'before-after': 'a before and after',
    unboxing: 'an unboxing', 'talking-head': 'someone talking to the camera', 'product-close-up': 'a product close-up',
  },
  hook: { does: 'opens with', question: 'a question', 'bold-claim': 'a bold claim', number: 'a number', 'visual-surprise': 'a visual surprise', trend: 'a trend', offer: 'an offer', none: 'a plain statement' },
  theme: { does: 'is about', other: 'something else' },
  offer: { does: 'has', none: 'no offer', discount: 'a discount', bundle: 'a bundle', 'free-shipping': 'free shipping', giveaway: 'a giveaway', launch: 'a launch' },
  people: { does: 'shows', none: 'no people', one: 'one person', group: 'a group of people' },
  setting: { does: 'is set', studio: 'in a studio', kitchen: 'in a kitchen', outdoor: 'outdoors', home: 'at home', store: 'in a shop', event: 'at an event', graphic: 'on a graphic', other: 'somewhere else' },
}
const say = (field, code, themes) => (field === 'theme' && Object.hasOwn(themes, code) ? `“${themes[code]}”` : SAID[field]?.[code] || String(code).replace(/-/g, ' '))
const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
const sentence = (s) => (/[.!?…]["'”’)]*$/.test(s) ? s : s + '.')
const numbers = (locale, digits = 0) => (x) => new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(x)

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
const ageText = (h) => (h < 48 ? `${Math.round(h)} hours` : `${Math.round(h / 24)} days`)
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…')

/** themes: { slug: label }, the workspace's own names. locale: the workspace's, for its thousands and decimal marks. */
export function explainBreakout(handle, b, diffs, summary, { locale = 'en-US', themes = {} } = {}) {
  const n = numbers(locale)
  const times = numbers(locale, 1)(b.ratio)
  const against = `(${n(b.value)} interactions against a median of ${n(b.median)} across ${plural(b.n, 'post')})`
  const lead =
    b.mode === 'same-age'
      ? `@${handle}'s post is at ${times}× the account's usual engagement ${ageText(b.ageHours)} after posting ${against}.`
      : `@${handle}'s post settled at ${times}× the account's usual engagement ${against}.`
  const diff = diffs.length ? ` Unlike its usual posts, this one ${listed(diffs.map((d) => `${SAID[d.field]?.does || d.field} ${say(d.field, d.value, themes)} (usually ${say(d.field, d.usual, themes)})`))}.` : ''
  const what = summary ? ' It shows: ' + sentence(summary) : ''
  return clip(lead + diff + what, 600)
}

export function explainCadence(handle, c, { locale = 'en-US' } = {}) {
  const n = numbers(locale, 1)
  return clip(`@${handle} is posting ${n(c.perWeek4)} times a week over the last 4 weeks, against ${n(c.perWeek12)} a week over 12 weeks (${n(c.shift)}×).`, 600)
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

/** The offer text is quoted only when it appears word for word in the caption or on-screen text. */
export function explainOffer(handle, record, caption) {
  const kind = SAID.offer[record.offer] || 'an offer'
  const text = String(record.offer_text || '').trim()
  const quoted = text && norm(caption + ' ' + (record.on_screen_text || '')).includes(norm(text))
  return clip(`@${handle} posted ${quoted ? sentence(`${kind}: "${text}"`) : kind + '.'}${record.summary ? ' ' + sentence(record.summary) : ''}`, 600)
}

export const mondayOf = (t) => {
  const d = new Date(t)
  d.setUTCHours(0, 0, 0, 0)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

/**
 * Scans one workspace's tracked competitors and stores new alerts (each post or week once).
 * Returns the alerts created.
 */
export async function scanAlerts(sql, orgId, { now = new Date(), rules = RULES } = {}) {
  const t = now.getTime()
  return tenant(sql, orgId, async (tx) => {
    const created = []
    const accounts = await tx`select id, handle from competitors`
    const [{ locale }] = await tx`select locale from orgs where id = ${orgId}`
    const words = { locale, themes: Object.fromEntries((await tx`select slug, label from categories where facet = 'theme'`).map((c) => [c.slug, c.label])) }
    for (const acc of accounts) {
      const posts = await tx`select m.id, m.caption, m.published_at, m.observed_at, m.engagement, u.fields
        from media m left join media_understanding u on u.media_id = m.id
        where m.account_kind = 'competitor' and m.account_id = ${acc.id} and m.published_at <= ${now}
        order by m.published_at desc limit 200`
      if (!posts.length) continue
      const ids = posts.map((p) => p.id)
      const rows = await tx`select media_id, observed_at, coalesce(likes,0)+coalesce(comments,0)+coalesce(shares,0)+coalesce(saves,0) v
        from media_metrics where media_id = any(${ids}::uuid[]) and likes is not null order by media_id, observed_at`
      const byId = new Map(posts.map((p) => [p.id, p]))
      const snaps = new Map()
      for (const r of rows) {
        const p = byId.get(r.media_id)
        const list = snaps.get(r.media_id) || []
        list.push({ age: r.observed_at - p.published_at, value: r.v })
        snaps.set(r.media_id, list)
      }
      const view = (p) => ({ snaps: snaps.get(p.id) || [], until: Math.min(p.observed_at, now) - p.published_at, value: p.engagement })

      // Breakouts and offers on recent posts.
      for (let i = 0; i < posts.length; i++) {
        const p = posts[i]
        if (t - p.published_at > rules.lookbackDays * DAY) break
        const peers = posts.slice(i + 1, i + 1 + rules.peers)
        const b = breakout(view(p), peers.map(view), rules)
        if (b.alert) {
          const diffs = differences(p.fields, peers.map((x) => x.fields))
          const facts = { ...b, differences: diffs }
          const [a] = await tx`insert into intel_alerts ${tx({
            org_id: orgId,
            kind: 'breakout',
            account_id: acc.id,
            media_id: p.id,
            score: b.ratio,
            facts: tx.json(facts),
            explanation: explainBreakout(acc.handle, b, diffs, p.fields?.summary, words),
            created_at: now,
          })} on conflict (org_id, kind, media_id) where media_id is not null do nothing returning id, kind`
          if (a) created.push(a)
        }
        if (p.fields && p.fields.offer && p.fields.offer !== 'none' && t - p.published_at <= rules.offerFreshDays * DAY) {
          const [a] = await tx`insert into intel_alerts ${tx({
            org_id: orgId,
            kind: 'offer',
            account_id: acc.id,
            media_id: p.id,
            facts: tx.json({ offer: p.fields.offer }),
            explanation: explainOffer(acc.handle, p.fields, p.caption),
            created_at: now,
          })} on conflict (org_id, kind, media_id) where media_id is not null do nothing returning id, kind`
          if (a) created.push(a)
        }
      }

      // Posting-rate rise, at most once per 4 weeks per account.
      const [{ earliest }] = await tx`select min(published_at) earliest from media where account_kind = 'competitor' and account_id = ${acc.id}`
      const times = await tx`select published_at from media where account_kind = 'competitor' and account_id = ${acc.id}
        and published_at > ${new Date(t - 12 * WEEK)} and published_at <= ${now}`
      const c = cadenceRise(times.map((x) => x.published_at), t, earliest, rules)
      if (c.alert) {
        const [recent] = await tx`select 1 from intel_alerts where kind = 'cadence' and account_id = ${acc.id}
          and created_at > ${new Date(t - rules.cadenceQuietDays * DAY)}`
        if (!recent) {
          const [a] = await tx`insert into intel_alerts ${tx({
            org_id: orgId,
            kind: 'cadence',
            account_id: acc.id,
            period: mondayOf(t),
            score: c.shift,
            facts: tx.json(c),
            explanation: explainCadence(acc.handle, c, words),
            created_at: now,
          })} on conflict (org_id, kind, account_id, period) where period is not null do nothing returning id, kind`
          if (a) created.push(a)
        }
      }
    }
    return created
  })
}
