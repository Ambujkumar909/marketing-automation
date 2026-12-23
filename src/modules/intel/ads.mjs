// Ads a person picked by hand in Meta's Ad Library. Relay never visits the library: the person adds the
// picture or clip, the words and the start date. The library publishes no results, so an ad has no score and
// stays out of every engagement number; how long it has run is the only hint that it pays.
import { bad, notFound, v } from '../../http.mjs'
import { NOTES, brief } from './deep.mjs'
import { localDay } from './calendar.mjs'

export const AD_RULES = { freshDays: 60, forWriter: 2, max: 200 }

const day = (body, k, label) => {
  const x = body[k]
  const t = typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? Date.parse(x + 'T00:00:00Z') : NaN
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== x) throw bad(`${label} must be a date.`, { [k]: 'date' })
  return x
}

const cols = (tx) => tx`a.id, a.advertiser, a.competitor_id, a.body, a.link, to_char(a.started_on, 'YYYY-MM-DD') started_on, to_char(a.last_seen_on, 'YYYY-MM-DD') last_seen_on,
  a.last_seen_on - a.started_on days, a.created_at, d.id read_id, d.status, d.certainty, d.record, d.transcript, d.speech, d.duration, d.note`

/** Up to two ads that ran for the workspace's "long" number of days and were seen lately, for the caption writer. */
export async function longRunning(tx, { now = new Date() } = {}) {
  const rows = await tx`select a.id, a.advertiser, a.body, a.last_seen_on - a.started_on days, d.record, d.certainty
    from picked_ads a join deep_reads d on d.ad_id = a.id and d.status = 'done' join orgs o on o.id = a.org_id
    where a.last_seen_on - a.started_on >= o.ad_long_running_days and a.last_seen_on > ${new Date(now - AD_RULES.freshDays * 86400_000)}
    order by days desc, a.created_at desc limit ${AD_RULES.forWriter}`
  return rows.map((r) => ({ id: r.id, advertiser: r.advertiser, body: r.body, days: r.days, hook: r.record.hook?.line || r.record.hook?.visual || '', deep: brief(r.record, r.certainty) }))
}

export function routes(app) {
  app.route('GET', '/api/v1/intel/ads', { perm: 'analytics.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const [o] = await tx`select ad_long_running_days from orgs where id = ${ctx.org.id}`
      const ads = await tx`select ${cols(tx)} from picked_ads a join deep_reads d on d.ad_id = a.id order by days desc, a.created_at desc limit ${AD_RULES.max}`
      return { longDays: o.ad_long_running_days, ads }
    }),
  )

  app.route('POST', '/api/v1/intel/ads', { perm: 'competitors.manage' }, async (ctx) => {
    const b = ctx.body
    const today = localDay(new Date(), ctx.org.timezone)
    const f = {
      advertiser: v.str(b, 'advertiser', { max: 120, label: 'Advertiser' }),
      body: v.str(b, 'body', { max: 5000, optional: true, label: 'Ad text' }) || '',
      link: v.https(b, 'link', { optional: true, label: 'Link' }),
      started_on: day(b, 'startedOn', 'Start date'),
      last_seen_on: today,
    }
    if (f.started_on > today) throw bad('The start date cannot be in the future.', { startedOn: 'range' })
    if (f.started_on < '2010-01-01') throw bad('Check the start date.', { startedOn: 'range' })
    const competitor = b.competitorId ? v.uuid(b.competitorId, 'competitor') : null
    const out = await ctx.tx(async (tx) => {
      const [{ n }] = await tx`select count(*)::int n from picked_ads`
      if (n >= AD_RULES.max) throw bad(`A workspace can hold ${AD_RULES.max} ads. Remove old ones first.`)
      if (competitor && !(await tx`select 1 from competitors where id = ${competitor}`).length) throw bad('That competitor is no longer tracked.', { competitorId: 'choice' })
      const [a] = await tx`insert into picked_ads ${tx({ org_id: ctx.org.id, competitor_id: competitor, ...f, created_by: ctx.user.id })} returning id`
      const [r] = await tx`insert into deep_reads ${tx({ org_id: ctx.org.id, ad_id: a.id, status: 'needs_file', note: NOTES.waiting })} returning id`
      return { id: a.id, readId: r.id }
    })
    await ctx.audit('intel.ad_added', 'ad', out.id, { advertiser: f.advertiser, startedOn: f.started_on })
    ctx.res.statusCode = 201
    return out
  })

  // Someone looked again and the ad is still running: its run gets longer. Relay never checks by itself.
  app.route('POST', '/api/v1/intel/ads/:id/seen', { perm: 'competitors.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'ad')
    const [a] = await ctx.tx((tx) => tx`update picked_ads set last_seen_on = greatest(last_seen_on, ${localDay(new Date(), ctx.org.timezone)}::date) where id = ${id} returning last_seen_on - started_on days`)
    if (!a) throw notFound('Ad')
    await ctx.audit('intel.ad_seen', 'ad', id, { days: a.days })
    return a
  })

  app.route('DELETE', '/api/v1/intel/ads/:id', { perm: 'competitors.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'ad')
    const [a] = await ctx.tx((tx) => tx`delete from picked_ads where id = ${id} returning advertiser`)
    if (!a) throw notFound('Ad')
    await ctx.audit('intel.ad_removed', 'ad', id, a)
  })
}
