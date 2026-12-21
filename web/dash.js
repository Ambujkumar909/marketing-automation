// Overview: the executive dashboard. One request, every number opens its evidence.
import { h, icon, get, post, fmt, btn, mod, table, delta, empty, drawer, state, can, statusMark, toast, fail, busy } from './ui.js'
import { lineChart, columnChart, rankBars, heatGrid } from './charts.js'

const RANGES = [7, 30, 90, 180, 365]
const SEV = { critical: ['critical', 'stop', 'Critical'], warning: ['warning', 'alert', 'Warning'], opportunity: ['info', 'trend', 'Opportunity'], positive: ['positive', 'check', 'Going well'], info: ['info', 'info', 'Note'] }
const KPI_ORDER = ['followers', 'growth', 'interactions', 'engagementRate', 'reach', 'posts', 'shareOfVoice', 'leads', 'revenue', 'pipeline', 'responseTime']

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

  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, 'Overview'), h('p', { class: 'sub' }, `${state.session.org.name} · last ${d === 365 ? '12 months' : d + ' days'} against the ${d === 365 ? '12 months' : d + ' days'} before`)),
      h('div', { class: 'actions' }, seg, brief),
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

  // KPI ledger
  const ledger = h(
    'div',
    { class: 'ledger' },
    KPI_ORDER.filter((key) => k[key]).map((key) => {
      const x = k[key]
      const sub =
        key === 'responseTime' && x.open
          ? h('span', null, `${x.open} waiting`)
          : key === 'revenue' && x.count
            ? h('span', null, `${x.count} deal${x.count === 1 ? '' : 's'}`)
            : key === 'pipeline'
              ? h('span', null, 'open leads')
              : delta(x)
      return h(
        'button',
        { class: 'kpi', type: 'button', onclick: () => metricDrawer(key, d), 'aria-label': `${x.label}: ${fmt.kpi(x)}. Open details` },
        h('span', { class: 'kl' }, x.label, icon('right')),
        h('span', { class: 'kv num' }, fmt.kpi(x)),
        h('span', { class: 'kd' }, sub, x.delta != null && key !== 'pipeline' && h('span', { class: 'faint' }, 'vs prior')),
      )
    }),
  )
  view.append(h('div', { class: 'sheet' }, h('div', { class: 'mod' }, ledger)))

  // Trend + insights
  const S = data.series
  const modes = {
    interactions: () => ({ series: [{ name: 'You', values: S.interactions.map((x) => x.value), cls: 's1', area: !S.competitorInteractions.some((x) => x.value) }, ...(S.competitorInteractions.some((x) => x.value) ? [{ name: 'Competitors', values: S.competitorInteractions.map((x) => x.value), cls: 's2' }] : [])], note: 'Interactions per day on the posts published that day.' }),
    reach: () => ({ series: [{ name: 'Reach', values: S.reach.map((x) => x.value), cls: 's1', area: true }], note: 'Accounts reached by posts published each day, where the network reports it.' }),
    followers: () => ({ series: [{ name: 'Audience', values: S.followers.map((x) => x.value), cls: 's1', area: true }], note: 'Followers across connected channels, from daily snapshots.' }),
    leads: () => ({ series: [{ name: 'New leads', values: S.leads.map((x) => x.value), cls: 's1', area: true }], note: 'Leads captured from messages and added by the team.' }),
  }
  const labels = S.labels
  const chartBox = h('div')
  const note = h('p', { class: 'tiny faint' })
  const modeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Trend metric' })
  const drawTrend = (m) => {
    modeSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === m)))
    const { series, note: n } = modes[m]()
    note.textContent = n
    chartBox.replaceChildren(lineChart({ labels, series, label: 'Trend over time', format: fmt.compact }))
  }
  for (const [m, l] of [['interactions', 'Engagement'], ['reach', 'Reach'], ['followers', 'Audience'], ['leads', 'Leads']])
    modeSeg.append(h('button', { type: 'button', dataset: { m }, onclick: () => drawTrend(m) }, l))
  drawTrend('interactions')

  const insights = data.insights.length
    ? h(
        'div',
        null,
        data.insights.map((i) => {
          const [cls, ic, word] = SEV[i.severity] || SEV.info
          const go = i.drill?.metric ? () => metricDrawer(i.drill.metric, d) : i.drill?.page ? () => nav('/' + i.drill.page + (i.drill.filter ? '?status=' + i.drill.filter : '')) : null
          return h(
            'div',
            { class: 'insight' },
            h('span', { class: 'sev ' + cls, title: word }, icon(ic), h('span', { class: 'sr' }, word)),
            h('div', null, h('h3', null, i.title), h('p', null, i.detail)),
            go && btn('', { kind: 'ghost', sm: true, ic: 'right', title: 'Open', onclick: go }),
          )
        }),
      )
    : h('div', { class: 'mb' }, empty('Nothing needs attention', 'Relay checks cadence, format performance, approvals, failed posts, open messages and competitors every time this page loads.'))

  view.append(
    h(
      'div',
      { class: 'sheet cols-12' },
      mod('Trend', { cls: 'span-8', tools: modeSeg, body: h('div', { class: 'stack tight' }, chartBox, note) }),
      mod('What needs attention', { cls: 'span-4', flush: true, meta: data.insights.length ? String(data.insights.length) : null, body: insights }),
    ),
  )

  // Timing + competition
  const bench = data.competitors
  const own = bench.filter((b) => b.kind === 'channel')
  const rivals = bench.filter((b) => b.kind === 'competitor')
  view.append(
    h(
      'div',
      { class: 'sheet cols-12' },
      mod('When posts perform', {
        cls: 'span-5',
        meta: 'last 90 days, you and competitors',
        tools: can('analytics.view') && h('a', { class: 'btn sm ghost', href: '/planner' }, 'Plan', icon('right', 'sm')),
        body: data.heatmap.length ? heatGrid(data.heatmap) : empty('Not enough posts yet', 'Timing patterns appear once posts are measured.'),
      }),
      mod('Competitive position', {
        cls: 'span-7',
        flush: true,
        tools: h('a', { class: 'btn sm ghost', href: '/competitors' }, 'Manage', icon('right', 'sm')),
        body: table(
          [
            { label: 'Account', cell: (r) => h('div', { class: 'row' }, r.kind === 'channel' ? h('span', { class: 'tag' }, 'You') : null, h('span', { class: 'clip strong' }, '@' + r.handle), h('span', { class: 'faint tiny hide-sm' }, fmt.platform(r.platform))) },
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
      { class: 'sheet cols-12' },
      mod('Format performance', {
        cls: 'span-4',
        flush: true,
        meta: 'median engagement per post',
        body: data.formats.length ? rankBars(data.formats.map((x) => ({ label: `${fmt.format(x.format)} · ${x.posts} post${x.posts === 1 ? '' : 's'}`, value: x.median })), { label: 'Format', value: 'Median' }) : h('div', { class: 'mb' }, empty('No posts in range', null)),
      }),
      mod('Lead funnel', {
        cls: 'span-4',
        tools: can('inbox.view') && h('a', { class: 'btn sm ghost', href: '/leads' }, 'Pipeline', icon('right', 'sm')),
        body: h(
          'div',
          { class: 'funnel', role: 'list' },
          stages.map(([l, v], i) => {
            const b = h('div', { class: 'b' })
            b.style.width = Math.max(1, (v / fmax) * 100) + '%'
            const conv = i > 0 && stages[i - 1][1] ? Math.round((v / stages[i - 1][1]) * 100) + '%' : ''
            return h('div', { class: 'fs', role: 'listitem' }, h('span', { class: 'strong' }, l), b, h('span', { class: 'r num' }, h('b', null, fmt.n(v)), conv && h('span', { class: 'faint tiny' }, ' ' + conv)))
          }),
        ),
      }),
      mod('Coming up', {
        cls: 'span-4',
        flush: true,
        tools: h('a', { class: 'btn sm ghost', href: '/posts' }, 'Calendar', icon('right', 'sm')),
        body: data.upcoming.length
          ? h('div', { class: 'list' }, data.upcoming.map((p) => h('a', { class: 'li click', href: '/posts?post=' + p.id, style: null }, h('div', { class: 'grow' }, h('div', { class: 'row' }, h('span', { class: 'strong' }, fmt.dateTime(p.scheduled_at)), h('span', { class: 'faint tiny' }, fmt.platform(p.platform))), h('div', { class: 'small muted clip' }, p.caption || 'No caption')), statusMark(p.status))))
          : h('div', { class: 'mb' }, empty('Nothing scheduled', 'Approved posts appear here in publishing order.', can('content.create') && h('a', { class: 'btn primary', href: '/posts?new=1' }, icon('plus'), 'New post'))),
      }),
    ),
  )

  // Top posts + campaigns
  view.append(
    h(
      'div',
      { class: 'sheet cols-12' },
      mod('Top posts', {
        cls: 'span-7',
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
  const fmtFor = { engagementRate: (v) => fmt.pct(v, 2), revenue: fmt.moneyCompact, pipeline: fmt.moneyCompact, responseTime: fmt.minutes }[key] || fmt.compact
  const labels = m.series.map((x) => x.day)
  const parts = []
  if (m.compare?.some((x) => x.value)) {
    parts.push(mod('Over time', { body: lineChart({ labels, series: [{ name: 'You', values: m.series.map((x) => x.value), cls: 's1' }, { name: 'Competitors', values: m.compare.map((x) => x.value), cls: 's2' }], format: fmtFor, label: m.title + ' over time' }) }))
  } else if (key === 'posts' || key === 'leads') {
    parts.push(mod('Per day', { body: columnChart({ labels, values: m.series.map((x) => x.value || 0), format: fmtFor, name: m.title, label: m.title + ' per day' }) }))
  } else {
    parts.push(mod('Over time', { body: lineChart({ labels, series: [{ name: m.title, values: m.series.map((x) => x.value), cls: 's1', area: true }], format: fmtFor, label: m.title + ' over time' }) }))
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
