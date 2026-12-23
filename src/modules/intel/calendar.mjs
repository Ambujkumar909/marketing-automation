// Festival and brand-event calendar. Each day, for every festival a workspace posts for and every date
// of its own, Relay drafts one post a week ahead (the workspace's lead time), scheduled for the morning
// of the day. One Haiku caption (write, then review) per draft. Where it goes next:
//  - a platform that needs an image (Instagram): Relay makes it from the product photos and sends it for
//    approval; without usable photos the draft waits for a person to add one;
//  - a date that depends on the moon being sighted, or a caption the review flagged: waits for a person;
//  - otherwise: submitted for approval as a calendar post, which the calendar publishing policy may
//    approve on the owner's behalf if it is automatic and the post passes the checks.
import { outside, tenant } from '../../db.mjs'
import { audit } from '../audit.mjs'
import { bad, notFound, v } from '../../http.mjs'
import { savePlan } from './learn.mjs'
import { slotHour } from './playbook.mjs'

const DAY = 86400_000
export const MAKING = 'Relay is making the picture. It goes to approval when it is ready.'
export const MOON = 'This date depends on the moon being sighted; check it before approving.'

// Making a formatter costs far more than using it.
const formatters = new Map()
const formatter = (key, make) => formatters.get(key) || (formatters.set(key, make()), formatters.get(key))

/** The instant that is `hour`:00 on `day` (YYYY-MM-DD) in the given time zone. */
export function zonedTime(day, hour, timeZone) {
  const [y, m, d] = String(day).slice(0, 10).split('-').map(Number)
  let t = Date.UTC(y, m - 1, d, hour)
  // Two passes settle the offset, also across a daylight-saving change.
  for (let i = 0; i < 2; i++) {
    const parts = Object.fromEntries(
      formatter('t' + timeZone, () => new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }))
        .formatToParts(new Date(t))
        .map((p) => [p.type, p.value]),
    )
    const shown = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute)
    t += Date.UTC(y, m - 1, d, hour) - shown
  }
  return new Date(t)
}

/** Today's date (YYYY-MM-DD) in the time zone. */
export const localDay = (now, timeZone) => formatter('d' + timeZone, () => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })).format(now)
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)

/** Items due for a draft: from tomorrow up to the lead time, not drafted before. */
export function dueItems(items, { today, leadDays, drafted }) {
  const last = addDays(today, leadDays)
  return items.filter((x) => x.day > today && x.day <= last && !drafted.has(x.ref)).sort((a, b) => a.day.localeCompare(b.day))
}

export function goalFor(item) {
  return item.kind === 'festival'
    ? `A warm ${item.name} post from the brand for ${item.day}. Celebrate the occasion first and tie in the product lightly. Mention an offer only if one is in the approved facts.`
    : `A post for the brand's own date "${item.name}" on ${item.day}.${item.note ? ' Notes from the team: ' + item.note : ''}`
}

/**
 * One workspace's daily run. No transaction is open while a caption is written. write(db, { goal, platform, limit, day, kind, timeZone, now }) →
 * { caption, review, plan?, predicted?, problems? }: the planned caption pipeline (learn.planAndWrite).
 * A draft whose caption misses its plan waits for a person. limits: platform → character limit;
 * media: platforms that need an image. picture: how to make one (creative/start.mjs), or null.
 */
export async function runCalendar(sql, orgId, { now = new Date(), write, limits = {}, media = new Set(), max = 3, picture = null } = {}) {
  const made = []
  const todo = await tenant(sql, orgId, async (tx) => {
    const [org] = await tx`select timezone, calendar_enabled, calendar_lead_days, calendar_post_hour, paused from orgs where id = ${orgId}`
    if (!org?.calendar_enabled || org.paused) return null
    const [ch] = await tx`select id, platform from channels where status = 'active' order by (platform = 'instagram') desc, created_at limit 1`
    if (!ch) return null
    const today = localDay(now, org.timezone)
    // With autopilot on, festivals are its work: a draft here would wait for a person, or post the day twice.
    const [auto] = await tx`select 1 from automation_policies where action = 'autopilot' and mode = 'auto'`
    const festivals = auto ? [] : await tx`select f.key, f.year, f.name, f.day::text as day, f.moon_dependent from festivals f
      left join org_festivals o on o.festival_key = f.key
      where coalesce(o.enabled, f.default_on) and f.day > ${today}::date and f.day <= ${addDays(today, org.calendar_lead_days)}::date`
    const events = await tx`select id, title, day::text as day, note from brand_events where day > ${today}::date and day <= ${addDays(today, org.calendar_lead_days)}::date`
    const items = [
      ...festivals.map((f) => ({ kind: 'festival', ref: `festival:${f.key}:${f.year}`, name: f.name, day: f.day, tentative: f.moon_dependent })),
      ...events.map((e) => ({ kind: 'event', ref: `event:${e.id}`, name: e.title, day: e.day, note: e.note, tentative: false })),
    ]
    const drafted = new Set((await tx`select ref from calendar_drafts where ref = any(${items.map((i) => i.ref)})`).map((r) => r.ref))
    return { org, ch, due: dueItems(items, { today, leadDays: org.calendar_lead_days, drafted }).slice(0, max) }
  })
  if (!todo) return made
  const { org, ch } = todo
  for (const item of todo.due) {
    const limit = limits[ch.platform] ?? 2200
    const out = await write(outside(sql, orgId), { goal: goalFor(item), platform: ch.platform, limit, day: item.day, kind: item.kind, timeZone: org.timezone, now })
    const caption = String(out.caption || '').slice(0, limit)
    if (!caption.trim()) continue
    const needsImage = media.has(ch.platform)
    const reviewed = out.review?.pass !== false
    const grounded = !(out.problems?.length)
    const draws = needsImage && picture
    const claim = draws && picture.captionProblem(caption)
    const status = needsImage || !reviewed || !grounded ? 'draft' : 'pending_approval'
    const note = !reviewed
      ? 'Review flagged: ' + String(out.review.reason || '').slice(0, 400)
      : claim
        ? claim
        : !grounded
          ? 'Plan check: ' + out.problems.join(' ').slice(0, 400)
          : draws
            ? MAKING
            : needsImage
              ? 'Add an image, then submit for approval.'
              : item.tentative
                ? MOON
                : null
    // The playbook's best time of day for that kind of day, once posts show one; otherwise the setting.
    const slot = out.plan?.picks?.slot
    const hour = slot && slot.own + slot.competitor > 0 ? slotHour(slot.value) : org.calendar_post_hour
    const post = await tenant(sql, orgId, async (tx) => {
      // Claimed first: a second server on the same day finds the date taken.
      const [mine] = await tx`insert into calendar_drafts ${tx({ org_id: orgId, ref: item.ref })} on conflict do nothing returning ref`
      if (!mine) return null
      const [post] = await tx`insert into posts ${tx({
        org_id: orgId,
        channel_id: ch.id,
        caption,
        status,
        source: item.tentative ? 'calendar_review' : 'calendar',
        scheduled_at: zonedTime(item.day, hour, org.timezone),
        review_note: note,
      })} returning id, status`
      if (out.plan) await savePlan(tx, orgId, post.id, out)
      await tx`update calendar_drafts set post_id = ${post.id} where ref = ${item.ref}`
      if (draws) await picture.start(tx, orgId, post.id, { medium: out.plan?.medium, submit: reviewed && grounded && !claim })
      return post
    })
    if (post) made.push({ ref: item.ref, postId: post.id, status: post.status })
  }
  for (const m of made) await audit(sql, { orgId, action: 'calendar.drafted', targetType: 'post', targetId: m.postId, meta: { ref: m.ref, status: m.status } })
  return made
}

export function routes(app) {
  app.route('GET', '/api/v1/calendar', { perm: 'content.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const [org] = await tx`select timezone, calendar_enabled, calendar_lead_days, calendar_post_hour from orgs where id = ${ctx.org.id}`
      const today = localDay(new Date(), org.timezone)
      const festivals = await tx`select f.key, f.name, f.day::text as day, f.moon_dependent, f.source, coalesce(o.enabled, f.default_on) enabled,
          d.post_id from festivals f left join org_festivals o on o.festival_key = f.key
          left join calendar_drafts d on d.ref = 'festival:' || f.key || ':' || f.year
        where f.day >= ${today}::date order by f.day limit 60`
      const events = await tx`select e.id, e.title, e.day::text as day, e.note, d.post_id from brand_events e
        left join calendar_drafts d on d.ref = 'event:' || e.id where e.day >= ${today}::date order by e.day`
      return { settings: { enabled: org.calendar_enabled, leadDays: org.calendar_lead_days, postHour: org.calendar_post_hour }, festivals, events }
    }),
  )
  app.route('PUT', '/api/v1/calendar/settings', { perm: 'campaigns.manage' }, async (ctx) => {
    const enabled = v.bool(ctx.body, 'enabled')
    const leadDays = v.num(ctx.body, 'leadDays', { min: 1, max: 30, int: true, label: 'Days ahead' })
    const postHour = v.num(ctx.body, 'postHour', { min: 0, max: 23, int: true, label: 'Posting hour' })
    await ctx.tx((tx) => tx`update orgs set calendar_enabled = ${enabled}, calendar_lead_days = ${leadDays}, calendar_post_hour = ${postHour} where id = ${ctx.org.id}`)
    await ctx.audit('calendar.settings_updated', 'org', ctx.org.id, { enabled, leadDays, postHour })
    return { enabled, leadDays, postHour }
  })
  app.route('PUT', '/api/v1/calendar/festivals/:key', { perm: 'campaigns.manage' }, async (ctx) => {
    const key = ctx.params.key
    const enabled = v.bool(ctx.body, 'enabled')
    await ctx.tx(async (tx) => {
      const [f] = await tx`select 1 from festivals where key = ${key} limit 1`
      if (!f) throw notFound('Festival')
      await tx`insert into org_festivals ${tx({ org_id: ctx.org.id, festival_key: key, enabled })}
        on conflict (org_id, festival_key) do update set enabled = excluded.enabled`
    })
    await ctx.audit('calendar.festival_set', 'org', ctx.org.id, { key, enabled })
    return { key, enabled }
  })
  app.route('POST', '/api/v1/calendar/events', { perm: 'campaigns.manage' }, async (ctx) => {
    const title = v.str(ctx.body, 'title', { max: 120, label: 'Title' })
    const day = v.str(ctx.body, 'day', { max: 10, label: 'Date' })
    const parsed = new Date(day + 'T00:00:00Z')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(parsed) || parsed.toISOString().slice(0, 10) !== day) throw bad('Choose a valid date.', { day: 'invalid' })
    const note = v.str(ctx.body, 'note', { max: 500, optional: true, label: 'Note' }) || ''
    const [e] = await ctx.tx((tx) => tx`insert into brand_events ${tx({ org_id: ctx.org.id, title, day, note, created_by: ctx.user.id })} returning id`)
    await ctx.audit('calendar.event_added', 'brand_event', e.id, { title, day })
    ctx.res.statusCode = 201
    return { id: e.id, title, day, note }
  })
  app.route('DELETE', '/api/v1/calendar/events/:id', { perm: 'campaigns.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'event')
    const [e] = await ctx.tx((tx) => tx`delete from brand_events where id = ${id} returning title`)
    if (!e) throw notFound('Event')
    await ctx.audit('calendar.event_deleted', 'brand_event', id, { title: e.title })
    return { deleted: true }
  })
}
