import { bad, notFound, v } from '../http.mjs'
import { cadence, formatName } from './intelligence.mjs'

const DAY = 86400_000
const pct = (a, b) => (b ? +(((a - b) / Math.abs(b)) * 100).toFixed(1) : a ? null : 0)
const n = (x) => (x == null ? null : Number(x))

function window(days) {
  const to = new Date()
  const from = new Date(to - days * DAY)
  const prev = new Date(from - days * DAY)
  return { to, from, prev, days }
}
function rangeParam(ctx) {
  const d = Number(ctx.query.get('range') || 30)
  if (![7, 14, 30, 90, 180, 365].includes(d)) throw bad('Choose a range of 7, 14, 30, 90, 180 or 365 days.')
  return d
}

// Daily buckets in the org's time zone.
async function days(tx, tz, w) {
  return (await tx`select to_char(d, 'YYYY-MM-DD') as day from generate_series(
    (${w.from}::timestamptz at time zone ${tz})::date, (${w.to}::timestamptz at time zone ${tz})::date, interval '1 day') d`).map((r) => r.day)
}
const fill = (labels, rows, key = 'value') => {
  const m = new Map(rows.map((r) => [r.day, n(r[key])]))
  return labels.map((day) => ({ day, value: m.get(day) ?? 0 }))
}

async function followersSeries(tx, tz, w, kind = 'channel') {
  // Carry each account's last observation forward, then sum per day.
  const rows = await tx`
    with d as (select generate_series((${w.from}::timestamptz at time zone ${tz})::date, (${w.to}::timestamptz at time zone ${tz})::date, interval '1 day')::date as day),
    acc as (select distinct account_id from audience_daily where account_kind = ${kind})
    select to_char(d.day, 'YYYY-MM-DD') as day, sum(x.followers)::bigint value
    from d cross join acc
    left join lateral (select followers from audience_daily a where a.account_kind = ${kind} and a.account_id = acc.account_id
      and a.day <= d.day and a.followers is not null order by a.day desc limit 1) x on true
    group by d.day order by d.day`
  return rows.map((r) => ({ day: r.day, value: n(r.value) }))
}

export async function kpis(tx, org, w) {
  const tz = org.timezone
  const [own] = await tx`
    select
      count(*) filter (where m.published_at >= ${w.from})::int posts,
      count(*) filter (where m.published_at < ${w.from})::int prev_posts,
      coalesce(sum(m.interactions) filter (where m.published_at >= ${w.from}), 0)::bigint inter,
      coalesce(sum(m.interactions) filter (where m.published_at < ${w.from}), 0)::bigint prev_inter,
      sum(m.reach) filter (where m.published_at >= ${w.from})::bigint reach,
      sum(m.reach) filter (where m.published_at < ${w.from})::bigint prev_reach,
      avg(m.interactions::float / nullif(c.followers, 0)) filter (where m.published_at >= ${w.from}) er,
      avg(m.interactions::float / nullif(c.followers, 0)) filter (where m.published_at < ${w.from}) prev_er
    from media m left join channels c on c.id = m.account_id
    where m.account_kind = 'channel' and m.published_at >= ${w.prev}`
  const [rival] = await tx`
    select coalesce(sum(interactions) filter (where published_at >= ${w.from}), 0)::bigint inter,
      coalesce(sum(interactions) filter (where published_at < ${w.from}), 0)::bigint prev_inter
    from media where account_kind = 'competitor' and published_at >= ${w.prev}
      and platform in (select platform from channels)`
  const fol = await followersSeries(tx, tz, w)
  const [{ total }] = await tx`select coalesce(sum(followers), 0)::bigint total from channels`
  const [{ startf }] = await tx`select coalesce(sum(x.followers), 0)::bigint startf from channels c left join lateral
    (select followers from audience_daily a where a.account_kind = 'channel' and a.account_id = c.id and a.day <= ${w.from} and followers is not null order by day desc limit 1) x on true`
  const [{ prevf }] = await tx`select coalesce(sum(x.followers), 0)::bigint prevf from channels c left join lateral
    (select followers from audience_daily a where a.account_kind = 'channel' and a.account_id = c.id and a.day <= ${w.prev} and followers is not null order by day desc limit 1) x on true`
  const [leads] = await tx`
    select count(*) filter (where created_at >= ${w.from})::int new,
      count(*) filter (where created_at < ${w.from} and created_at >= ${w.prev})::int prev_new,
      coalesce(sum(value) filter (where stage = 'won' and updated_at >= ${w.from}), 0)::float won,
      coalesce(sum(value) filter (where stage = 'won' and updated_at < ${w.from} and updated_at >= ${w.prev}), 0)::float prev_won,
      coalesce(sum(value) filter (where stage in ('new','qualified','proposal')), 0)::float pipeline,
      count(*) filter (where stage = 'won' and updated_at >= ${w.from})::int won_count
    from leads`
  const [resp] = await tx`
    select percentile_cont(0.5) within group (order by extract(epoch from replied_at - received_at) / 60)
        filter (where received_at >= ${w.from}) mins,
      percentile_cont(0.5) within group (order by extract(epoch from replied_at - received_at) / 60)
        filter (where received_at < ${w.from}) prev_mins,
      count(*) filter (where reply is null and received_at > now() - interval '7 days')::int open
    from messages where replied_at is not null or reply is null`
  const sov = Number(own.inter) + Number(rival.inter)
  const prevSov = Number(own.prev_inter) + Number(rival.prev_inter)
  const growth = Number(total) - Number(startf)
  const prevGrowth = Number(startf) - Number(prevf)
  const k = (key, label, value, previous, format, extra = {}) => ({ key, label, value, previous, delta: previous == null || value == null ? null : pct(value, previous), format, ...extra })
  return {
    followers: k('followers', 'Audience', Number(total), Number(startf) || null, 'number', { spark: fol.map((x) => x.value), change: growth }),
    growth: k('growth', 'Net new followers', growth, prevGrowth, 'signed'),
    interactions: k('interactions', 'Engagement', Number(own.inter), Number(own.prev_inter), 'number'),
    engagementRate: k('engagementRate', 'Engagement rate', own.er == null ? null : own.er * 100, own.prev_er == null ? null : own.prev_er * 100, 'percent'),
    reach: k('reach', 'Reach', n(own.reach), n(own.prev_reach), 'number'),
    posts: k('posts', 'Posts published', own.posts, own.prev_posts, 'number'),
    shareOfVoice: k('shareOfVoice', 'Share of voice', sov ? (Number(own.inter) / sov) * 100 : null, prevSov ? (Number(own.prev_inter) / prevSov) * 100 : null, 'percent'),
    leads: k('leads', 'New leads', leads.new, leads.prev_new, 'number'),
    revenue: k('revenue', 'Revenue won', leads.won, leads.prev_won, 'currency', { count: leads.won_count }),
    pipeline: k('pipeline', 'Open pipeline', leads.pipeline, null, 'currency'),
    responseTime: k('responseTime', 'Median reply time', resp.mins == null ? null : Math.round(resp.mins), resp.prev_mins == null ? null : Math.round(resp.prev_mins), 'minutes', { open: resp.open, inverse: true }),
  }
}

export async function summary(tx, org, d = 30) {
  const w = window(d)
  const k = await kpis(tx, org, w)
  const formats = await tx`select format, count(*)::int posts, percentile_cont(0.5) within group (order by interactions) median
    from media where account_kind = 'channel' and published_at >= ${w.from} group by format`
  const competitors = await benchmarks(tx, w)
  return { days: d, kpis: Object.fromEntries(Object.entries(k).map(([key, x]) => [key, { value: x.value, previous: x.previous, deltaPct: x.delta }])), formats, competitors }
}

async function benchmarks(tx, w) {
  return tx`
    with acc as (
      select 'channel' kind, id, platform, handle, followers from channels
      union all select 'competitor', id, platform, handle, followers from competitors)
    select acc.kind, acc.id, acc.platform, acc.handle, acc.followers,
      count(m.id) filter (where m.published_at >= ${w.from})::int posts,
      round((count(m.id) filter (where m.published_at >= ${w.from}) * 7.0 / ${w.days})::numeric, 1)::float per_week,
      round(avg(m.interactions) filter (where m.published_at >= ${w.from}))::int avg_interactions,
      (avg(m.interactions::float / nullif(acc.followers, 0)) filter (where m.published_at >= ${w.from})) * 100 er,
      (select followers from audience_daily a where a.account_id = acc.id and a.day <= ${w.from} and followers is not null order by day desc limit 1) start_followers
    from acc left join media m on m.account_id = acc.id
    group by acc.kind, acc.id, acc.platform, acc.handle, acc.followers
    order by acc.kind, acc.followers desc nulls last`
}

export async function insights(tx, org, w, k) {
  const out = []
  const n = (x) => new Intl.NumberFormat(org.locale, { maximumFractionDigits: 0 }).format(x)
  const add = (severity, title, detail, drill) => out.push({ severity, title, detail, drill })
  if (k.interactions.delta != null && Math.abs(k.interactions.delta) >= 15)
    add(k.interactions.delta > 0 ? 'positive' : 'warning', `Engagement ${k.interactions.delta > 0 ? 'up' : 'down'} ${Math.abs(k.interactions.delta)}%`,
      `${n(k.interactions.value)} interactions versus ${n(k.interactions.previous)} in the previous ${w.days} days.`, { metric: 'interactions' })
  if (k.shareOfVoice.value != null && k.shareOfVoice.value < 20)
    add('warning', `Share of voice is ${k.shareOfVoice.value.toFixed(1)}%`, 'Competitors earn most of the visible engagement on your platforms. See the planner for a cadence that closes the gap.', { page: 'planner' })
  const fm = await tx`select format, count(*)::int n, percentile_cont(0.5) within group (order by interactions) med
    from media where account_kind = 'channel' and published_at > now() - interval '90 days' and interactions is not null group by format having count(*) >= 3 order by med desc`
  if (fm.length >= 2 && fm[1].med > 0 && fm[0].med / fm[1].med >= 1.3)
    add('opportunity', `${formatName(fm[0].format)} posts earn ${(fm[0].med / fm[1].med).toFixed(1)}× more`,
      `Median ${n(fm[0].med)} interactions (${fm[0].n} posts) versus ${n(fm[1].med)} for ${formatName(fm[1].format).toLowerCase()} (${fm[1].n} posts) over 90 days.`, { metric: 'interactions' })
  const plans = await cadence(tx, org)
  for (const p of plans)
    if (p.benchmark != null && p.current < p.benchmark * 0.6)
      add('opportunity', `Post more on ${p.label}`, `Leaders post ${p.benchmark}/week; you post ${p.current}. Step up to ${p.next}/week.`, { page: 'planner' })
  const [stale] = await tx`select count(*)::int n from messages where reply is null and kind = 'dm' and received_at between now() - interval '7 days' and now() - interval '12 hours'`
  if (stale.n) add('critical', `${stale.n} customer message${stale.n > 1 ? 's' : ''} waiting over 12 hours`, 'Slow replies cost sales. Answer them from the inbox.', { page: 'inbox' })
  const [stuck] = await tx`select count(*)::int n from leads where stage = 'new' and created_at < now() - interval '3 days'`
  if (stuck.n) add('warning', `${stuck.n} lead${stuck.n > 1 ? 's' : ''} not qualified after 3 days`, 'Review and move them through the pipeline.', { page: 'leads' })
  const [review] = await tx`select count(*)::int n from posts where status in ('failed','needs_review')`
  if (review.n) add('critical', `${review.n} post${review.n > 1 ? 's need' : ' needs'} attention`, 'Publishing failed or could not be confirmed. Check the platform before retrying.', { page: 'posts', filter: 'attention' })
  const [pending] = await tx`select count(*)::int n from posts where status = 'pending_approval'`
  if (pending.n) add('info', `${pending.n} post${pending.n > 1 ? 's' : ''} awaiting approval`, 'Approve or send back drafts so the calendar stays on schedule.', { page: 'posts', filter: 'pending_approval' })
  const errs = await tx`select label, n from (select platform label, count(*)::int n from channels where status = 'error' group by platform) x`
  for (const e of errs) add('critical', `${e.label} connection needs attention`, 'Reconnect the channel in Channels to resume publishing and sync.', { page: 'channels' })
  const [top] = await tx`
    with b as (select account_id, format, percentile_cont(0.5) within group (order by interactions) med from media
      where account_kind = 'channel' and published_at > now() - interval '90 days' group by account_id, format having count(*) >= 3)
    select m.id, m.caption, m.interactions, b.med from media m join b using (account_id, format)
    where m.account_kind = 'channel' and m.published_at >= ${w.from} and b.med > 0 order by m.interactions / b.med desc limit 1`
  if (top && top.interactions / top.med >= 2)
    add('positive', `Breakout post: ${(top.interactions / top.med).toFixed(1)}× your usual`, `“${top.caption.slice(0, 90)}${top.caption.length > 90 ? '…' : ''}” Study it and repeat what worked.`, { post: top.id })
  const order = { critical: 0, warning: 1, opportunity: 2, positive: 3, info: 4 }
  return out.sort((a, b) => order[a.severity] - order[b.severity])
}

export async function postAnalysis(tx, org, id) {
  const [m] = await tx`
    select m.*, coalesce(c.handle, k.handle) handle, coalesce(c.followers, k.followers) followers
    from media m left join channels c on c.id = m.account_id left join competitors k on k.id = m.account_id where m.id = ${id}`
  if (!m) throw notFound('Post')
  const [bench] = await tx`select percentile_cont(0.5) within group (order by interactions) med, count(*)::int n,
      percentile_cont(0.9) within group (order by interactions) p90
    from media where account_id = ${m.account_id} and format = ${m.format} and id <> ${m.id}
      and published_at between ${m.published_at}::timestamptz - interval '90 days' and ${m.published_at}`
  const [rank] = await tx`select (count(*) filter (where interactions < ${m.interactions ?? 0}))::float / nullif(count(*), 0) p
    from media where account_id = ${m.account_id} and interactions is not null`
  const [rivals] = await tx`select percentile_cont(0.5) within group (order by interactions) med, count(*)::int n
    from media where account_kind = 'competitor' and platform = ${m.platform} and format = ${m.format} and published_at > ${m.published_at}::timestamptz - interval '90 days'`
  const history = await tx`select observed_at, likes, comments, shares, saves, reach, views,
    coalesce(likes,0)+coalesce(comments,0)+coalesce(shares,0)+coalesce(saves,0) interactions from media_metrics where media_id = ${m.id} order by observed_at`
  const [post] = await tx`select p.id, p.campaign_id, c.name campaign from posts p left join campaigns c on c.id = p.campaign_id where p.id = ${m.post_id}`
  const cap = m.caption || ''
  return {
    id: m.id,
    kind: m.account_kind,
    platform: m.platform,
    handle: m.handle,
    permalink: m.permalink,
    caption: cap,
    format: m.format,
    publishedAt: m.published_at,
    ageHours: Math.round((Date.now() - m.published_at) / 3600_000),
    metrics: { likes: m.likes, comments: m.comments, shares: m.shares, saves: m.saves, reach: m.reach, views: m.views, interactions: m.interactions },
    rates: {
      engagementRate: m.followers && m.interactions != null ? +((m.interactions / m.followers) * 100).toFixed(2) : null,
      reachRate: m.followers && m.reach ? +((m.reach / m.followers) * 100).toFixed(1) : null,
      saveRate: m.reach && m.saves != null ? +((m.saves / m.reach) * 100).toFixed(2) : null,
      shareRate: m.reach && m.shares != null ? +((m.shares / m.reach) * 100).toFixed(2) : null,
    },
    benchmark: {
      formatMedian: n(bench.med),
      formatP90: n(bench.p90),
      sample: bench.n,
      multiple: bench.med ? +(m.interactions / bench.med).toFixed(2) : null,
      percentile: rank.p == null ? null : Math.round(rank.p * 100),
      competitorMedian: n(rivals.med),
      competitorSample: rivals.n,
    },
    features: {
      length: cap.length,
      hashtags: (cap.match(/#[\p{L}\p{N}_]+/gu) || []).length,
      mentions: (cap.match(/@[\w.]+/g) || []).length,
      question: /\?/.test(cap),
      emoji: /\p{Extended_Pictographic}/u.test(cap),
      link: /https?:\/\//.test(cap),
      firstLine: cap.split('\n')[0].slice(0, 140),
      weekday: new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: org.timezone }).format(m.published_at),
      hour: Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: org.timezone }).format(m.published_at)),
    },
    history,
    campaign: post?.campaign || null,
  }
}

export function routes(app) {
  app.route('GET', '/api/v1/analytics/dashboard', { perm: 'analytics.view' }, async (ctx) => {
    const d = rangeParam(ctx)
    const w = window(d)
    const tz = ctx.org.timezone
    return ctx.tx(async (tx) => {
      const labels = await days(tx, tz, w)
      const k = await kpis(tx, ctx.org, w)
      const daily = await tx`select to_char((published_at at time zone ${tz})::date, 'YYYY-MM-DD') as day,
          coalesce(sum(interactions), 0)::bigint value, count(*)::int posts, coalesce(sum(reach), 0)::bigint reach
        from media where account_kind = 'channel' and published_at >= ${w.from} group by 1`
      const rivalDaily = await tx`select to_char((published_at at time zone ${tz})::date, 'YYYY-MM-DD') as day, coalesce(sum(interactions), 0)::bigint value
        from media where account_kind = 'competitor' and published_at >= ${w.from} and platform in (select platform from channels) group by 1`
      const leadDaily = await tx`select to_char((created_at at time zone ${tz})::date, 'YYYY-MM-DD') as day, count(*)::int value from leads where created_at >= ${w.from} group by 1`
      const formats = await tx`select format, count(*)::int posts, round(percentile_cont(0.5) within group (order by interactions))::int median,
          round(avg(interactions))::int mean from media where account_kind = 'channel' and published_at >= ${w.from} and interactions is not null group by format order by median desc`
      const platforms = await tx`select platform, count(*)::int posts, coalesce(sum(interactions), 0)::bigint interactions
        from media where account_kind = 'channel' and published_at >= ${w.from} group by platform order by interactions desc`
      const heat = await tx`
        with b as (select account_id, percentile_cont(0.5) within group (order by interactions) med from media
          where published_at > now() - interval '90 days' and interactions is not null group by account_id)
        select extract(dow from m.published_at at time zone ${tz})::int dow, (extract(hour from m.published_at at time zone ${tz})::int / 3) * 3 as hour,
          count(*)::int n, round(percentile_cont(0.5) within group (order by m.interactions / b.med)::numeric, 2)::float score
        from media m join b using (account_id) where b.med > 0 and m.published_at > now() - interval '90 days' group by 1, 2`
      const funnel = await tx`select
          (select count(*)::int from messages where kind = 'dm' and received_at >= ${w.from}) conversations,
          count(*)::int leads,
          count(*) filter (where stage in ('qualified','proposal','won'))::int qualified,
          count(*) filter (where stage in ('proposal','won'))::int proposal,
          count(*) filter (where stage = 'won')::int won
        from leads where created_at >= ${w.from}`
      const top = await tx`
        with b as (select account_id, format, percentile_cont(0.5) within group (order by interactions) med from media
          where account_kind = 'channel' and published_at > now() - interval '120 days' group by account_id, format)
        select m.id, m.platform, m.format, m.caption, m.permalink, m.published_at, m.interactions, m.reach, m.likes, m.comments,
          case when b.med > 0 then round((m.interactions / b.med)::numeric, 2)::float end multiple
        from media m left join b using (account_id, format) where m.account_kind = 'channel' and m.published_at >= ${w.from}
        order by m.interactions desc nulls last limit 6`
      const campaigns = await tx`select c.id, c.name, c.budget::float, c.status,
          count(distinct p.id)::int posts, coalesce(sum(m.interactions), 0)::bigint interactions,
          (select count(*)::int from leads l where l.campaign_id = c.id) leads,
          (select coalesce(sum(value), 0)::float from leads l where l.campaign_id = c.id and l.stage = 'won') revenue
        from campaigns c left join posts p on p.campaign_id = c.id left join media m on m.post_id = p.id
        group by c.id order by c.created_at desc limit 8`
      const upcoming = await tx`select p.id, p.caption, p.scheduled_at, p.status, ch.platform, ch.handle from posts p join channels ch on ch.id = p.channel_id
        where p.status in ('scheduled','pending_approval') and p.scheduled_at >= now() order by p.scheduled_at limit 6`
      return {
        range: d,
        currency: ctx.org.currency,
        timezone: tz,
        kpis: k,
        series: {
          labels,
          interactions: fill(labels, daily),
          competitorInteractions: fill(labels, rivalDaily),
          posts: fill(labels, daily, 'posts'),
          reach: fill(labels, daily, 'reach'),
          followers: await followersSeries(tx, tz, w),
          leads: fill(labels, leadDaily),
        },
        formats,
        platforms,
        heatmap: heat,
        competitors: await benchmarks(tx, w),
        funnel: funnel[0],
        topPosts: top,
        campaigns: campaigns.map((c) => ({ ...c, roi: c.budget > 0 ? +(((c.revenue - c.budget) / c.budget) * 100).toFixed(1) : null })),
        upcoming,
        insights: await insights(tx, ctx.org, w, k),
      }
    })
  })

  // Drill-down for any KPI: daily series plus a breakdown table.
  app.route('GET', '/api/v1/analytics/metric/:key', { perm: 'analytics.view' }, async (ctx) => {
    const d = rangeParam(ctx)
    const w = window(d)
    const tz = ctx.org.timezone
    const key = ctx.params.key
    return ctx.tx(async (tx) => {
      const labels = await days(tx, tz, w)
      const own = (expr) => tx`select to_char((published_at at time zone ${tz})::date, 'YYYY-MM-DD') as day, ${expr} value
        from media m left join channels c on c.id = m.account_id where m.account_kind = 'channel' and m.published_at >= ${w.from} group by 1`
      const byPlatform = (expr) => tx`select m.platform label, ${expr} value from media m left join channels c on c.id = m.account_id
        where m.account_kind = 'channel' and m.published_at >= ${w.from} group by 1 order by 2 desc nulls last`
      const posts = () => tx`select m.id, m.platform, m.format, m.caption, m.published_at, m.interactions, m.reach, m.likes, m.comments, m.shares, m.saves,
          round((m.interactions::float / nullif(c.followers, 0) * 100)::numeric, 2)::float er
        from media m left join channels c on c.id = m.account_id where m.account_kind = 'channel' and m.published_at >= ${w.from}
        order by m.interactions desc nulls last limit 50`
      const sum = (col) => tx`coalesce(sum(${tx(col)}), 0)::bigint`
      switch (key) {
        case 'followers':
        case 'growth':
          return {
            key,
            title: 'Audience',
            series: await followersSeries(tx, tz, w),
            breakdown: await tx`select c.platform, c.handle label, c.followers value,
              c.followers - (select followers from audience_daily a where a.account_id = c.id and a.day <= ${w.from} and followers is not null order by day desc limit 1) change
              from channels c order by c.followers desc nulls last`,
            compare: await followersSeries(tx, tz, w, 'competitor'),
          }
        case 'interactions':
          return { key, title: 'Engagement', series: fill(labels, await own(sum('interactions'))), breakdown: await byPlatform(sum('interactions')), posts: await posts() }
        case 'reach':
          return { key, title: 'Reach', series: fill(labels, await own(sum('reach'))), breakdown: await byPlatform(sum('reach')), posts: await posts() }
        case 'posts':
          return { key, title: 'Posts published', series: fill(labels, await own(tx`count(*)::int`)), breakdown: await byPlatform(tx`count(*)::int`), posts: await posts() }
        case 'engagementRate':
          return {
            key,
            title: 'Engagement rate',
            series: fill(labels, await own(tx`round((avg(m.interactions::float / nullif(c.followers, 0)) * 100)::numeric, 3)::float`)),
            breakdown: await byPlatform(tx`round((avg(m.interactions::float / nullif(c.followers, 0)) * 100)::numeric, 3)::float`),
            posts: await posts(),
          }
        case 'shareOfVoice':
          return {
            key,
            title: 'Share of voice',
            series: fill(labels, await own(sum('interactions'))),
            breakdown: await tx`select coalesce(c.handle, k.handle) label, m.account_kind kind, m.platform, coalesce(sum(m.interactions), 0)::bigint value
              from media m left join channels c on c.id = m.account_id left join competitors k on k.id = m.account_id
              where m.published_at >= ${w.from} and m.platform in (select platform from channels) group by 1, 2, 3 order by 4 desc`,
          }
        case 'leads':
        case 'revenue':
        case 'pipeline':
          return {
            key,
            title: key === 'leads' ? 'Leads' : key === 'revenue' ? 'Revenue won' : 'Pipeline',
            series: fill(
              labels,
              key === 'leads'
                ? await tx`select to_char((created_at at time zone ${tz})::date, 'YYYY-MM-DD') as day, count(*)::int value from leads where created_at >= ${w.from} group by 1`
                : await tx`select to_char((updated_at at time zone ${tz})::date, 'YYYY-MM-DD') as day, sum(value)::float value from leads where stage = 'won' and updated_at >= ${w.from} group by 1`,
            ),
            breakdown: await tx`select l.stage label, count(*)::int count, coalesce(sum(l.value), 0)::float value from leads l group by 1
              order by array_position(array['new','qualified','proposal','won','lost'], l.stage)`,
            byCampaign: await tx`select coalesce(c.name, 'Unattributed') label, count(*)::int count, coalesce(sum(l.value) filter (where l.stage = 'won'), 0)::float value
              from leads l left join campaigns c on c.id = l.campaign_id group by 1 order by 3 desc`,
          }
        case 'responseTime':
          return {
            key,
            title: 'Reply time',
            series: fill(labels, await tx`select to_char((received_at at time zone ${tz})::date, 'YYYY-MM-DD') as day,
              round(percentile_cont(0.5) within group (order by extract(epoch from replied_at - received_at) / 60)::numeric)::int value
              from messages where replied_at is not null and received_at >= ${w.from} group by 1`),
            breakdown: await tx`select kind label, count(*) filter (where reply is null)::int count, count(*)::int value from messages where received_at >= ${w.from} group by 1`,
          }
        default:
          throw notFound('Metric')
      }
    })
  })

  app.route('GET', '/api/v1/analytics/posts', { perm: 'analytics.view' }, async (ctx) => {
    const d = rangeParam(ctx)
    const w = window(d)
    const kind = ctx.query.get('kind') === 'competitor' ? 'competitor' : 'channel'
    const sort = { interactions: 'interactions', er: 'er', recent: 'published_at', multiple: 'multiple' }[ctx.query.get('sort')] || 'interactions'
    return ctx.tx((tx) => tx`
      with b as (select account_id, format, percentile_cont(0.5) within group (order by interactions) med from media
        where published_at > now() - interval '120 days' group by account_id, format)
      select * from (select m.id, m.platform, m.format, m.caption, m.permalink, m.published_at, m.likes, m.comments, m.shares, m.saves, m.reach, m.views, m.interactions,
        coalesce(c.handle, k.handle) handle,
        round((m.interactions::float / nullif(coalesce(c.followers, k.followers), 0) * 100)::numeric, 2)::float er,
        case when b.med > 0 then round((m.interactions / b.med)::numeric, 2)::float end multiple
      from media m left join b using (account_id, format) left join channels c on c.id = m.account_id left join competitors k on k.id = m.account_id
      where m.account_kind = ${kind} and m.published_at >= ${w.from}) x
      order by ${tx(sort)} desc nulls last limit 200`)
  })

  app.route('GET', '/api/v1/analytics/posts/:id', { perm: 'analytics.view' }, (ctx) =>
    ctx.tx((tx) => postAnalysis(tx, ctx.org, v.uuid(ctx.params.id, 'post'))),
  )
}
