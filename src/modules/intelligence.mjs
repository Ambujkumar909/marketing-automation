import { bad, notFound, v } from '../http.mjs'
import { adapters } from '../channels/index.mjs'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
// CAROUSEL_ALBUM -> Carousel album
export const formatName = (f) => f.charAt(0) + f.slice(1).toLowerCase().replace(/_/g, ' ')
const median = (a) => {
  if (!a.length) return null
  const s = [...a].sort((x, y) => x - y)
  const i = s.length >> 1
  return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2
}
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

/**
 * Posting-frequency plan per platform, grounded in what competitors do and what works.
 * - Cadence: posts/week over the last 28 days for each tracked account.
 * - Target: cadence of the better-performing half of competitors (by interactions per post relative
 *   to audience), bounded 2–14/week. We ramp toward it at most +50% per fortnight so quality holds.
 * - Slots: weekday × 3-hour windows scored by each post's interactions relative to its own account's
 *   median (so large accounts do not dominate), own posts weighted double.
 */
export async function cadence(tx, org) {
  const tz = org.timezone
  const rows = await tx`
    select m.platform, m.account_kind kind, m.account_id, m.format, m.interactions,
      coalesce(c.followers, k.followers) followers,
      extract(dow from m.published_at at time zone ${tz})::int dow,
      (extract(hour from m.published_at at time zone ${tz})::int / 3) * 3 as hour,
      m.published_at > now() - interval '28 days' recent
    from media m
    left join channels c on m.account_kind = 'channel' and c.id = m.account_id
    left join competitors k on m.account_kind = 'competitor' and k.id = m.account_id
    where m.published_at > now() - interval '90 days'`
  const platforms = [...new Set(rows.map((r) => r.platform))]
  const plans = []
  for (const platform of platforms) {
    const pr = rows.filter((r) => r.platform === platform)
    const accounts = new Map()
    for (const r of pr) {
      const a = accounts.get(r.account_id) || { kind: r.kind, followers: r.followers, recent: 0, scores: [] }
      if (r.recent) a.recent++
      if (r.interactions != null) a.scores.push(r.interactions)
      accounts.set(r.account_id, a)
    }
    for (const a of accounts.values()) {
      a.perWeek = a.recent / 4
      a.median = median(a.scores) || 0
      a.rate = a.followers ? a.median / a.followers : null
    }
    const own = [...accounts.values()].filter((a) => a.kind === 'channel')
    const rivals = [...accounts.values()].filter((a) => a.kind === 'competitor' && a.recent > 0)
    const ownWeek = own.reduce((n, a) => n + a.perWeek, 0)
    const ranked = [...rivals].sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0))
    const leaders = ranked.slice(0, Math.max(1, Math.ceil(ranked.length / 2)))
    const benchmark = median(leaders.map((a) => a.perWeek))
    const target = Math.round(clamp(benchmark ?? Math.max(ownWeek, 3), 2, 14))
    const next = ownWeek >= target ? target : Math.min(target, Math.max(2, Math.ceil(ownWeek * 1.5) + 1))
    const ownRate = median(own.map((a) => a.rate).filter((x) => x != null))
    const rivalRate = median(rivals.map((a) => a.rate).filter((x) => x != null))

    // Slot scores relative to each account's own median.
    const cells = new Map()
    for (const r of pr) {
      const a = accounts.get(r.account_id)
      if (r.interactions == null || !a.median) continue
      const key = r.dow * 24 + r.hour
      const c = cells.get(key) || { dow: r.dow, hour: r.hour, values: [], n: 0 }
      const w = r.kind === 'channel' ? 2 : 1
      for (let i = 0; i < w; i++) c.values.push(r.interactions / a.median)
      c.n++
      cells.set(key, c)
    }
    const scored = [...cells.values()]
      .filter((c) => c.n >= 2)
      .map((c) => ({ dow: c.dow, hour: c.hour, score: +median(c.values).toFixed(2), n: c.n }))
      .sort((a, b) => b.score - a.score)
    // Spread the chosen slots across distinct days first.
    const slots = []
    for (const pass of [true, false])
      for (const c of scored) {
        if (slots.length >= next) break
        if (slots.includes(c)) continue
        if (pass && slots.some((s) => s.dow === c.dow)) continue
        slots.push(c)
      }
    // Not enough evidence yet: fall back to evenly spaced weekday evenings.
    const fallback = slots.length < next
    for (let i = 0; slots.length < next; i++) {
      const dow = [2, 4, 6, 1, 3, 5, 0][i % 7]
      const hour = 18
      if (!slots.some((s) => s.dow === dow && s.hour === hour)) slots.push({ dow, hour, score: null, n: 0 })
    }
    slots.sort((a, b) => a.dow - b.dow || a.hour - b.hour)

    // Format mix: share of posts by format weighted by relative performance.
    const fm = new Map()
    for (const r of pr) {
      const a = accounts.get(r.account_id)
      if (r.interactions == null || !a.median) continue
      const f = fm.get(r.format) || []
      f.push(r.interactions / a.median)
      fm.set(r.format, f)
    }
    const formats = [...fm]
      .filter(([, x]) => x.length >= 3)
      .map(([format, x]) => ({ format, lift: +median(x).toFixed(2), n: x.length }))
      .sort((a, b) => b.lift - a.lift)

    const reasons = []
    if (benchmark != null)
      reasons.push(`The better-performing competitors post about ${benchmark.toFixed(1)} times a week on ${adapters[platform]?.label || platform}; you post ${ownWeek.toFixed(1)}.`)
    else reasons.push('No competitor activity tracked here yet, so the plan starts from your own cadence.')
    if (next < target) reasons.push(`Ramp to ${next}/week first, then ${target}/week after two weeks if engagement per post holds.`)
    if (ownRate != null && rivalRate != null)
      reasons.push(`Your median interactions per follower are ${ownRate >= rivalRate ? 'ahead of' : 'behind'} competitors (${(ownRate * 100).toFixed(2)}% vs ${(rivalRate * 100).toFixed(2)}%).`)
    if (ownWeek > target * 1.5 && ownRate != null && rivalRate != null && ownRate < rivalRate)
      reasons.push('You post more often than leaders with lower engagement per post: fewer, stronger posts are likely to perform better.')
    if (formats[0] && formats[0].lift > 1.15) reasons.push(`${formatName(formats[0].format)} posts get ${formats[0].lift}× the typical result, so plan more of them.`)
    if (fallback) reasons.push('Some slots use default evening times until more posts are measured.')

    plans.push({
      platform,
      label: adapters[platform]?.label || platform,
      current: +ownWeek.toFixed(1),
      benchmark: benchmark == null ? null : +benchmark.toFixed(1),
      target,
      next,
      slots: slots.map((s) => ({ ...s, day: DAYS[s.dow], label: `${DAYS[s.dow].slice(0, 3)} ${String(s.hour).padStart(2, '0')}:00–${String(s.hour + 3).padStart(2, '0')}:00` })),
      formats,
      reasons,
      evidence: { ownPosts: own.reduce((n, a) => n + a.scores.length, 0), competitorPosts: rivals.reduce((n, a) => n + a.scores.length, 0) },
    })
  }
  return plans
}

// Wall-clock time in a zone → UTC instant (two-pass offset correction handles DST).
export function zonedTime(y, m, d, h, tz) {
  let t = Date.UTC(y, m, d, h)
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
        .formatToParts(new Date(t))
        .map((x) => [x.type, Number(x.value)]),
    )
    t += Date.UTC(y, m, d, h) - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
  }
  return new Date(t)
}

// Next `count` concrete datetimes for a weekly slot pattern, starting after `from`.
export function nextSlots(slots, count, from, tz) {
  const out = []
  const start = new Date(from)
  for (let day = 0; out.length < count && day < 400; day++) {
    const local = new Date(start.getTime() + day * 86400_000)
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' })
        .formatToParts(local)
        .map((x) => [x.type, x.value]),
    )
    const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)
    for (const s of slots.filter((s) => s.dow === dow).sort((a, b) => a.hour - b.hour)) {
      // Aim for the middle of the 3-hour window.
      const t = zonedTime(Number(p.year), Number(p.month) - 1, Number(p.day), s.hour + 1, tz)
      if (t > start && out.length < count) out.push(t)
    }
  }
  return out
}

export function routes(app, { sql }) {
  app.route('GET', '/api/v1/competitors', { perm: 'content.view' }, (ctx) =>
    ctx.tx((tx) => tx`
      select k.id, k.platform, k.handle, k.display_name, k.followers, k.last_synced_at, k.last_error, k.created_at,
        (select count(*)::int from media m where m.account_id = k.id) posts,
        (select count(*)::int from media m where m.account_id = k.id and m.published_at > now() - interval '28 days') recent
      from competitors k order by k.created_at`),
  )

  app.route('POST', '/api/v1/competitors', { perm: 'competitors.manage' }, async (ctx) => {
    const platform = v.oneOf(ctx.body, 'platform', Object.keys(adapters).filter((p) => adapters[p].competitors), { label: 'platform' })
    let handle = v.str(ctx.body, 'handle', { max: 120, label: 'Handle' }).replace(/^@/, '').toLowerCase()
    if (platform === 'instagram' && !/^[a-z0-9._]{1,30}$/.test(handle)) throw bad('Enter a valid Instagram handle.', { handle: 'format' })
    if (platform === 'bluesky' && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(handle)) throw bad('Enter a full Bluesky handle, like brand.bsky.social.', { handle: 'format' })
    if (platform === 'mastodon' && !/^[\w.]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(handle)) throw bad('Enter a full Mastodon handle, like brand@mastodon.social.', { handle: 'format' })
    const row = await ctx.tx(async (tx) => {
      const [{ n }] = await tx`select count(*)::int n from competitors`
      if (n >= 25) throw bad('You can track up to 25 competitors per workspace.')
      if (platform === 'instagram') {
        const [c] = await tx`select 1 from channels where platform = 'instagram' and status = 'active' limit 1`
        if (!c) throw bad('Connect your own Instagram professional account first: Instagram only shares competitor data through it.')
      }
      const [r] = await tx`insert into competitors ${tx({ org_id: ctx.org.id, platform, handle })} returning *`
      return r
    })
    await sql`update orgs set next_sync_at = now() where id = ${ctx.org.id}`
    await ctx.audit('competitor.added', 'competitor', row.id, { platform, handle })
    ctx.res.statusCode = 201
    return row
  })

  app.route('DELETE', '/api/v1/competitors/:id', { perm: 'competitors.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'competitor')
    const [r] = await ctx.tx(async (tx) => {
      await tx`delete from media where account_kind = 'competitor' and account_id = ${id}`
      await tx`delete from audience_daily where account_kind = 'competitor' and account_id = ${id}`
      return tx`delete from competitors where id = ${id} returning handle, platform`
    })
    if (!r) throw notFound('Competitor')
    await ctx.audit('competitor.removed', 'competitor', id, r)
  })

  app.route('GET', '/api/v1/competitors/:id/posts', { perm: 'analytics.view' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'competitor')
    const offset = Math.max(0, Number(ctx.query.get('offset')) || 0)
    return ctx.tx((tx) => tx`select id, permalink, caption, format, published_at, likes, comments, shares, views, interactions
      from media where account_kind = 'competitor' and account_id = ${id} order by published_at desc limit 25 offset ${offset}`)
  })

  app.route('GET', '/api/v1/planner', { perm: 'analytics.view' }, (ctx) => ctx.tx((tx) => cadence(tx, ctx.org)))
}
