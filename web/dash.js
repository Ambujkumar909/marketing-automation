// Overview: the executive dashboard. One request, every number opens its evidence.
import { h, icon, get, post, fmt, btn, mod, table, delta, empty, drawer, state, can, statusMark, toast, fail, busy, partsIn, tilt } from './ui.js'
import { lineChart, columnChart, rankBars, heatGrid, sparkDots } from './charts.js'
import { combine, weeks } from './spark.js'

const RANGES = [7, 30, 90, 180, 365]
const SEV = { critical: ['critical', 'stop', 'Critical'], warning: ['warning', 'alert', 'Warning'], opportunity: ['info', 'trend', 'Opportunity'], positive: ['positive', 'check', 'Going well'], info: ['info', 'info', 'Note'] }
const HEADLINE = [['followers', 'users', 's1', 'last'], ['interactions', 'heart', 's3', 'sum'], ['reach', 'eye', 's2', 'sum']]
const MORE = ['growth', 'engagementRate', 'posts', 'shareOfVoice', 'leads', 'revenue', 'pipeline', 'responseTime']
const numbers = (points) => points.map((x) => (x.value == null ? null : Number(x.value)))
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

function greeting(name) {
  const hour = partsIn(new Date()).h
  const part = hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : 'evening'
  const first = name?.trim().split(/\s+/)[0]
  return `Good ${part}${first ? ', ' + first : ''}`
}
// The most pressing thing from the insights already loaded, else what the numbers compare.
function subline(insights, period, unconnected) {
  const count = (match) => parseInt(insights.find((i) => match(i.drill || {}))?.title, 10)
  const approvals = count((x) => x.filter === 'pending_approval')
  if (approvals) return `${plural(approvals, 'post is', 'posts are')} waiting for approval.`
  const waiting = count((x) => x.page === 'inbox')
  if (waiting) return `${plural(waiting, 'message has', 'messages have')} been waiting over 12 hours.`
  if (unconnected) return `${state.session.org.name}: no data yet.`
  return `${state.session.org.name}: last ${period} against the ${period} before.`
}

const range = () => {
  const r = Number(new URLSearchParams(location.search).get('range') || localStorage.getItem('relay.range') || 30)
  return RANGES.includes(r) ? r : 30
}

export async function overview(view, { signal, nav }) {
  const d = range()
  const data = await get('/analytics/dashboard?range=' + d, { signal })
  const k = data.kpis
  const empty0 = !data.platforms.length && !data.competitors.length

  const seg = h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': 'Date range' },
    RANGES.map((r) =>
      h('button', { type: 'button', 'aria-pressed': String(r === d), onclick: () => (localStorage.setItem('relay.range', r), nav('/overview?range=' + r)) }, r === 365 ? '12 months' : r + ' days'),
    ),
  )
  const brief =
    state.session.ai && can('ai.use')
      ? btn('Write executive brief', {
          ic: 'wand',
          onclick: (e) =>
            busy(e.currentTarget, async () => {
              await post('/reports')
              toast('Brief started. It appears in AI briefs within a minute.')
              nav('/reports')
            }).catch(fail),
        })
      : null

  const period = d === 365 ? '12 months' : d + ' days'
  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, greeting(state.session.user.name)), h('p', { class: 'sub' }, subline(data.insights, period, empty0))),
      h('div', { class: 'actions' }, brief, can('content.create') && h('a', { class: empty0 ? 'btn' : 'btn primary', href: '/posts?new=1' }, icon('plus'), 'New post')),
    ),
  )

  if (empty0) {
    view.append(
      h(
        'div',
        { class: 'sheet' },
        h(
          'div',
          { class: 'mod' },
          empty(
            'Connect a channel to start measuring',
            'Relay reads your posts, audience and messages from each connected network, then benchmarks you against the competitors you track.',
            h('div', { class: 'row wrap' }, can('channels.manage') && h('a', { class: 'btn primary', href: '/channels' }, icon('plug'), 'Connect a channel'), can('competitors.manage') && h('a', { class: 'btn', href: '/competitors' }, 'Track competitors')),
          ),
        ),
      ),
    )
    return
  }

  view.append(h('div', { class: 'rangebar' }, seg))

  // Headline numbers as bezel tiles; the rest sit compact in one card further down.
  const tileAttrs = (key, x) => ({ type: 'button', onclick: () => metricDrawer(key, d), 'aria-label': `${x.label}: ${x.value == null ? 'Not available' : fmt.kpi(x)}. Open details` })
  const value = (x) => h('span', { class: 'kv num' + (x.value == null ? ' na' : '') }, x.value == null ? 'Not available' : fmt.kpi(x))
  const change = (key, x) => {
    const sub =
      key === 'responseTime' && x.open
        ? h('span', null, `${x.open} waiting`)
        : key === 'revenue' && x.count
          ? h('span', null, plural(x.count, 'deal', 'deals'))
          : key === 'pipeline'
            ? h('span', null, 'open leads')
            : delta(x)
    return h('span', { class: 'kd' }, sub, x.delta != null && key !== 'pipeline' && h('span', { class: 'faint' }, 'vs prior'))
  }
  view.append(
    h(
      'div',
      { class: 'kpis' },
      HEADLINE.filter(([key]) => k[key]).map(([key, ic, hue, how]) => {
        const x = k[key]
        const tile = h(
          'button',
          { class: 'kpi bezel', ...tileAttrs(key, x) },
          h('span', { class: 'kl' }, icon(ic, 'sm'), x.label, icon('right', 'sm go')),
          h('span', { class: 'kp' }, h('span', null, value(x), change(key, x)), sparkDots(numbers(data.series[key]), hue, how)),
        )
        return tilt(tile, { max: 2.5, signal })
      }),
    ),
  )
  const more = h(
    'div',
    { class: 'more' },
    MORE.filter((key) => k[key]).map((key) => h('button', { class: 'kpi', ...tileAttrs(key, k[key]) }, h('span', { class: 'kl' }, k[key].label, icon('right', 'sm go')), value(k[key]), change(key, k[key]))),
  )

  // Trend + insights
  const S = data.series
  const rivalsMeasured = S.competitorInteractions.some((x) => Number(x.value))
  // [series, "what each point counts", how days combine into a week]
  const modes = {
    interactions: () => [[{ name: 'You', values: numbers(S.interactions), cls: 's1', area: true }, ...(rivalsMeasured ? [{ name: 'Competitors', values: numbers(S.competitorInteractions), cls: 's2' }] : [])], (u) => `Interactions per ${u} on the posts published that ${u}.`, 'sum'],
    reach: () => [[{ name: 'Reach', values: numbers(S.reach), cls: 's1', area: true }], (u) => `Accounts reached by posts published each ${u}, where the network reports it.`, 'sum'],
    followers: () => [[{ name: 'Audience', values: numbers(S.followers), cls: 's1', area: true }], (u) => `Followers across connected channels, ${u === 'week' ? 'at the end of each week' : 'from daily snapshots'}.`, 'last'],
    leads: () => [[{ name: 'New leads', values: numbers(S.leads), cls: 's1', area: true }], (u) => `New leads per ${u}, captured from messages or added by the team.`, 'sum'],
  }
  // Long ranges are unreadable day by day, so plot weeks; the table keeps every day.
  const full = d > 14 ? weeks(S.labels.length) : []
  const dayName = (day) => fmt.date(day + 'T12:00:00Z', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const chartBox = h('div', { class: 'chartfill' })
  const note = h('p', { class: 'tiny faint' })
  const modeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Trend metric' })
  const drawTrend = (m) => {
    modeSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === m)))
    const [series, words, how] = modes[m]()
    // a new workspace with data in only one week would plot as a single dot, so it stays daily
    const spans = full.filter(([a, b]) => series.some((x) => combine(x.values.slice(a, b), how))).length >= 2 ? full : null
    note.textContent = words(spans ? 'week' : 'day') + (spans ? ' Full weeks only; the table has every day.' : '')
    chartBox.replaceChildren(
      lineChart({
        labels: spans ? spans.map(([, end]) => S.labels[end - 1]) : S.labels,
        series: spans ? series.map((x) => ({ ...x, values: spans.map(([a, b]) => combine(x.values.slice(a, b), how)) })) : series,
        heads: spans?.map(([a, b]) => `${dayName(S.labels[a])} to ${dayName(S.labels[b - 1])}`),
        daily: spans && { labels: S.labels, series },
        label: spans ? 'Trend over time, by week' : 'Trend over time',
        format: fmt.compact,
        fill: true,
      }),
    )
  }
  for (const [m, l] of [['interactions', 'Engagement'], ['reach', 'Reach'], ['followers', 'Audience'], ['leads', 'Leads']])
    modeSeg.append(h('button', { type: 'button', dataset: { m }, onclick: () => drawTrend(m) }, l))
  drawTrend('interactions')

  const insights = data.insights.length
    ? h(
        'div',
        { class: 'tiles' },
        data.insights.map((i) => {
          const [cls, ic, word] = SEV[i.severity] || SEV.info
          const go = i.drill?.metric ? () => metricDrawer(i.drill.metric, d) : i.drill?.page ? () => nav('/' + i.drill.page + (i.drill.filter ? '?status=' + i.drill.filter : '')) : null
          return h(
            'div',
            { class: 'insight tile' },
            h('span', { class: 'sev ' + cls }, icon(ic)),
            // floated, so the text below the button gets the tile's full width
            h('div', null, go && btn('', { kind: 'ghost', sm: true, ic: 'right', title: 'Open', onclick: go, attrs: { 'aria-label': 'Open: ' + i.title } }), h('span', { class: 'sevword ' + cls }, word), h('h3', null, i.title), h('p', null, i.detail)),
                      )
        }),
      )
    : empty('Nothing needs attention', 'Relay checks cadence, format performance, approvals, failed posts, open messages and competitors every time this page loads.')

  view.append(
    h(
      'div',
      { class: 'sheet cols-12 ov trendrow' },
      mod('Trend', { cls: 'span-8 fill-card', tools: modeSeg, body: [chartBox, note] }),
      mod('What needs attention', { cls: 'span-4', meta: data.insights.length ? String(data.insights.length) : null, body: insights }),
    ),
    h('div', { class: 'sheet' }, mod('More measures', { flush: true, body: more })),
  )

  // Timing + competition
  const bench = data.competitors
  const own = bench.filter((b) => b.kind === 'channel')
  const rivals = bench.filter((b) => b.kind === 'competitor')
  view.append(
    h(
      'div',
      { class: 'sheet cols-12 ov' },
      mod('When posts perform', {
        cls: 'span-5' + (data.heatmap.length ? ' fill-card' : ''),
        meta: 'last 90 days, you and competitors',
        tools: can('analytics.view') && h('a', { class: 'btn sm ghost', href: '/planner' }, 'Plan', icon('right', 'sm')),
        body: data.heatmap.length ? heatGrid(data.heatmap) : empty('Not enough posts yet', 'Timing patterns appear once posts are measured.'),
      }),
      mod('Competitive position', {
        cls: 'span-7 pairs',
        flush: true,
        tools: h('a', { class: 'btn sm ghost', href: '/competitors' }, 'Manage', icon('right', 'sm')),
        body: table(
          [
            { label: 'Account', cell: (r) => h('div', { class: 'row' }, r.kind === 'channel' ? h('span', { class: 'tag' }, 'You') : null, h('span', { class: 'clip strong' }, '@' + r.handle), h('span', { class: 'faint tiny' }, fmt.platform(r.platform))) },
            { label: 'Followers', r: true, cell: (r) => fmt.compact(r.followers) },
            { label: 'Posts / week', r: true, cell: (r) => (r.per_week == null ? '—' : r.per_week) },
            { label: 'Avg engagement', r: true, hide: true, cell: (r) => fmt.compact(r.avg_interactions) },
            { label: 'Eng. rate', r: true, cell: (r) => (r.er == null ? '—' : fmt.pct(r.er, 2)) },
          ],
          [...own, ...rivals],
          { empty: h('div', { class: 'mb' }, empty('No competitors tracked', 'Add competitors to compare cadence, engagement and share of voice.', can('competitors.manage') && h('a', { class: 'btn primary', href: '/competitors' }, 'Add competitors'))) },
        ),
      }),
    ),
  )

  // Formats, funnel, upcoming
  const f = data.funnel
  const stages = [['Conversations', f.conversations], ['Leads', f.leads], ['Qualified', f.qualified], ['Proposal', f.proposal], ['Won', f.won]]
  const fmax = Math.max(1, ...stages.map((s) => s[1]))
  view.append(
    h(
      'div',
      { class: 'sheet cols-12 ov' },
      mod('Format performance', {
        // one or two rows stretched to a neighbour's height would be mostly blank
        cls: 'span-4' + (data.formats.length > 2 ? ' fill-card' : ''),
        flush: true,
        meta: 'median engagement per post',
        body: data.formats.length ? rankBars(data.formats.map((x) => ({ label: `${fmt.format(x.format)} · ${x.posts} post${x.posts === 1 ? '' : 's'}`, value: x.median })), { label: 'Format', value: 'Median' }) : h('div', { class: 'mb' }, empty('No posts in range', null)),
      }),
      mod('Lead funnel', {
        cls: 'span-4 fill-card',
        tools: can('inbox.view') && h('a', { class: 'btn sm ghost', href: '/leads' }, 'Pipeline', icon('right', 'sm')),
        body: h(
          'div',
          { class: 'funnel', role: 'list' },
          stages.map(([l, v], i) => {
            const b = h('div', { class: 'b' })
            b.style.width = Math.max(1, (v / fmax) * 100) + '%'
            const conv = i > 0 && stages[i - 1][1] ? Math.round((v / stages[i - 1][1]) * 100) + '%' : ''
            return h('div', { class: 'fs', role: 'listitem' }, h('span', { class: 'strong' }, l), h('div', { class: 'track' }, b), h('span', { class: 'r num' }, h('b', null, fmt.n(v)), conv && h('span', { class: 'faint tiny' }, ' ' + conv)))
          }),
        ),
      }),
      mod('Coming up', {
        cls: 'span-4',
        meta: data.upcoming.length > 3 ? 'next 3' : null,
        tools: h('a', { class: 'btn sm ghost', href: '/posts' }, 'Calendar', icon('right', 'sm')),
        body: data.upcoming.length
          ? h(
              'div',
              { class: 'tiles' },
              data.upcoming.slice(0, 3).map((p) =>
                h(
                  'a',
                  { class: 'li click tile up', href: '/posts?post=' + p.id },
                  h('div', { class: 'up-top' }, h('span', { class: 'strong nowrap num' }, fmt.dateTime(p.scheduled_at)), statusMark(p.status)),
                  h('div', { class: 'small muted clip' }, `${fmt.platform(p.platform)} · ${p.caption || 'No caption'}`),
                ),
              ),
            )
          : empty('Nothing scheduled', 'Approved posts appear here in publishing order.', can('content.create') && h('a', { class: 'btn primary', href: '/posts?new=1' }, icon('plus'), 'New post')),
      }),
    ),
  )

  // Top posts + campaigns
  view.append(
    h(
      'div',
      { class: 'sheet cols-12 ov' },
      mod('Top posts', {
        cls: 'span-7 pairs',
        flush: true,
        tools: h('a', { class: 'btn sm ghost', href: '/analytics' }, 'All posts', icon('right', 'sm')),
        body: table(
          [
            { label: 'Post', cls: 'cap', cell: (p) => h('div', null, h('div', { class: 'clip strong' }, p.caption?.split('\n')[0] || 'Untitled post'), h('div', { class: 'tiny faint' }, `${fmt.platform(p.platform)} · ${fmt.format(p.format)} · ${fmt.date(p.published_at)}`)) },
            { label: 'Engagement', r: true, cell: (p) => fmt.compact(p.interactions) },
            { label: 'Reach', r: true, hide: true, cell: (p) => fmt.compact(p.reach) },
            { label: 'vs typical', r: true, cell: (p) => (p.multiple == null ? '—' : h('span', { class: p.multiple >= 1.5 ? 'delta up' : p.multiple < 0.7 ? 'delta down' : '' }, p.multiple + '×')) },
          ],
          data.topPosts,
          { onRow: async (p) => (await import('./insight.js')).postDrawer(p.id) },
        ),
      }),
      mod('Campaign return', {
        cls: 'span-5',
        flush: true,
        tools: h('a', { class: 'btn sm ghost', href: '/campaigns' }, 'Campaigns', icon('right', 'sm')),
        body: table(
          [
            { label: 'Campaign', cell: (c) => h('span', { class: 'strong clip' }, c.name) },
            { label: 'Leads', r: true, cell: (c) => fmt.n(c.leads) },
            { label: 'Revenue', r: true, cell: (c) => fmt.moneyCompact(c.revenue) },
            { label: 'ROI', r: true, cell: (c) => (c.roi == null ? h('span', { class: 'faint', title: 'Add a budget to compute return' }, '—') : h('span', { class: c.roi >= 0 ? 'delta up' : 'delta down' }, fmt.pct(c.roi, 0))) },
          ],
          data.campaigns,
          { onRow: () => nav('/campaigns'), empty: h('div', { class: 'mb' }, empty('No campaigns yet', 'Campaigns group posts, tag links for attribution and roll leads and revenue into return.', can('campaigns.manage') && h('a', { class: 'btn primary', href: '/campaigns?new=1' }, icon('plus'), 'New campaign'))) },
        ),
      }),
    ),
  )
}

// KPI drill-down: daily series plus the breakdown behind the number.
export async function metricDrawer(key, d = range()) {
  const dr = drawer('Loading…', { wide: true })
  dr.body.append(h('div', { class: 'stack' }, h('div', { class: 'sk' }), h('div', { class: 'sk' }), h('div', { class: 'sk' })))
  let m
  try {
    m = await get(`/analytics/metric/${key}?range=${d}`)
  } catch (e) {
    dr.heading.textContent = 'Could not load'
    return dr.body.replaceChildren(empty('This metric could not load', e.message))
  }
  dr.heading.textContent = m.title
  // share of voice has no daily share: the series is your own interactions, so the chart says so
  const sov = key === 'shareOfVoice'
  const fmtFor = { engagementRate: (v) => fmt.pct(v, 2), revenue: fmt.moneyCompact, pipeline: fmt.moneyCompact, responseTime: fmt.minutes }[key] || fmt.compact
  const labels = m.series.map((x) => x.day)
  const parts = []
  if (m.compare?.some((x) => x.value)) {
    parts.push(mod('Over time', { body: lineChart({ labels, series: [{ name: 'You', values: m.series.map((x) => x.value), cls: 's1' }, { name: 'Competitors', values: m.compare.map((x) => x.value), cls: 's2' }], format: fmtFor, label: m.title + ' over time' }) }))
  } else if (key === 'posts' || key === 'leads') {
    parts.push(mod('Per day', { body: columnChart({ labels, values: m.series.map((x) => x.value || 0), format: fmtFor, name: m.title, label: m.title + ' per day' }) }))
  } else {
    const title = sov ? 'Your interactions per day' : 'Over time'
    parts.push(mod(title, { body: lineChart({ labels, series: [{ name: sov ? 'Interactions' : m.title, values: m.series.map((x) => x.value), cls: 's1', area: true }], format: fmtFor, label: sov ? title : m.title + ' over time' }) }))
  }
  if (m.breakdown?.length) {
    if (key === 'followers' || key === 'growth')
      parts.push(mod('By channel', { flush: true, body: table([{ label: 'Channel', cell: (r) => h('span', null, h('b', null, '@' + r.label), ' ', h('span', { class: 'faint tiny' }, fmt.platform(r.platform))) }, { label: 'Followers', r: true, cell: (r) => fmt.n(r.value) }, { label: 'Change', r: true, cell: (r) => fmt.signed(r.change) }], m.breakdown) }))
    else if (key === 'shareOfVoice') {
      const total = m.breakdown.reduce((s, r) => s + Number(r.value), 0) || 1
      parts.push(mod('Share of interactions', { flush: true, meta: 'same networks as your channels', body: rankBars(m.breakdown.map((r) => ({ label: (r.kind === 'channel' ? 'You · @' : '@') + r.label, value: (Number(r.value) / total) * 100 })), { label: 'Account', value: 'Share', format: (v) => fmt.pct(v, 1) }) }))
    } else if (['leads', 'revenue', 'pipeline'].includes(key)) {
      parts.push(mod('By stage', { flush: true, body: table([{ label: 'Stage', cell: (r) => h('span', { class: 'strong' }, r.label[0].toUpperCase() + r.label.slice(1)) }, { label: 'Leads', r: true, cell: (r) => fmt.n(r.count) }, { label: 'Value', r: true, cell: (r) => fmt.money(r.value) }], m.breakdown) }))
      if (m.byCampaign?.length) parts.push(mod('Won revenue by campaign', { flush: true, body: rankBars(m.byCampaign.map((r) => ({ label: `${r.label} · ${r.count} lead${r.count === 1 ? '' : 's'}`, value: r.value })), { label: 'Campaign', value: 'Won', format: fmt.moneyCompact }) }))
    } else if (key === 'responseTime') {
      parts.push(mod('Messages', { flush: true, body: table([{ label: 'Type', cell: (r) => (r.label === 'dm' ? 'Direct messages' : 'Comments') }, { label: 'Received', r: true, cell: (r) => fmt.n(r.value) }, { label: 'Unanswered', r: true, cell: (r) => fmt.n(r.count) }], m.breakdown) }))
    } else parts.push(mod('By network', { flush: true, body: rankBars(m.breakdown.map((r) => ({ label: fmt.platform(r.label), value: r.value })), { label: 'Network', value: m.title, format: fmtFor }) }))
  }
  if (m.posts?.length)
    parts.push(
      mod('Posts behind this number', {
        flush: true,
        meta: `${m.posts.length} shown`,
        body: table(
          [
            { label: 'Post', cls: 'cap', cell: (p) => h('div', null, h('div', { class: 'clip strong' }, p.caption?.split('\n')[0] || 'Untitled post'), h('div', { class: 'tiny faint' }, `${fmt.platform(p.platform)} · ${fmt.date(p.published_at)}`)) },
            { label: 'Engagement', r: true, cell: (p) => fmt.compact(p.interactions) },
            { label: 'Reach', r: true, hide: true, cell: (p) => fmt.compact(p.reach) },
            { label: 'Rate', r: true, cell: (p) => (p.er == null ? '—' : fmt.pct(p.er, 2)) },
          ],
          m.posts,
          { onRow: async (p) => (await import('./insight.js')).postDrawer(p.id) },
        ),
      }),
    )
  dr.body.replaceChildren(h('div', { class: 'stack' }, h('p', { class: 'muted small' }, `Last ${d} days in ${state.session.org.timezone}.`), ...parts.map((p) => h('div', { class: 'sheet' }, p))))
}
