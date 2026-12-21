// Planner, post analytics, post analysis, competitors and AI briefs.
import {
  h, icon, get, post, del, fmt, btn, mod, table, empty, drawer, state, can, statusMark, toast, fail, busy, field, input, select,
  onSubmit, confirmBox,
} from './ui.js'
import { rankBars } from './charts.js'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// ---------- Planner ----------
export async function planner(view, { signal, nav }) {
  const plans = await get('/planner', { signal })
  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, 'Planner'), h('p', { class: 'sub' }, 'How often and when to post, set from what the stronger competitors do and what your own posts prove.')),
      h('div', { class: 'actions' }, can('campaigns.manage') && h('a', { class: 'btn primary', href: '/campaigns?new=1' }, icon('wand'), 'Plan a campaign')),
    ),
  )
  if (!plans.length) {
    view.append(h('div', { class: 'sheet' }, h('div', { class: 'mod' }, empty('No evidence yet', 'The planner needs posts from your channels or tracked competitors. Connect a channel or add competitors, then sync.', h('div', { class: 'row wrap' }, h('a', { class: 'btn primary', href: '/channels' }, 'Connect a channel'), h('a', { class: 'btn', href: '/competitors' }, 'Add competitors'))))))
    return
  }
  for (const p of plans) {
    const week = h(
      'div',
      { class: 'week', 'aria-label': 'Recommended weekly slots' },
      [1, 2, 3, 4, 5, 6, 0].map((d) =>
        h(
          'div',
          { class: 'd' },
          h('span', null, DAYS[d]),
          p.slots.filter((s) => s.dow === d).map((s) => h('span', { class: 'slot' + (s.score == null ? ' guess' : ''), title: s.score == null ? 'Default time until more posts are measured' : `${s.score}× account median across ${s.n} posts` }, `${String(s.hour).padStart(2, '0')}–${String(s.hour + 3).padStart(2, '0')}`)),
        ),
      ),
    )
    const cad = h(
      'div',
      { class: 'cad' },
      h('div', null, h('span', null, 'You now'), h('b', { class: 'num' }, p.current), h('span', null, 'posts / week')),
      h('div', null, h('span', null, 'Stronger competitors'), h('b', { class: 'num' }, p.benchmark ?? '—'), h('span', null, p.benchmark == null ? 'none tracked' : 'posts / week')),
      h('div', null, h('span', null, p.next < p.target ? 'Next two weeks' : 'Recommended'), h('b', { class: 'num' }, p.next), h('span', null, p.next < p.target ? `ramping to ${p.target}` : 'posts / week')),
    )
    view.append(
      h(
        'div',
        { class: 'sheet' },
        h(
          'section',
          { class: 'mod' },
          h('header', { class: 'mh' }, h('h2', null, p.label), h('span', { class: 'meta' }, `${p.evidence.ownPosts} of your posts · ${p.evidence.competitorPosts} competitor posts measured`)),
          cad,
          h(
            'div',
            { class: 'plan-row' },
            h('div', { class: 'mod' }, h('div', { class: 'mb stack' }, h('h3', null, 'Weekly slots'), week, h('p', { class: 'tiny faint' }, 'Solid: measured windows ranked by performance relative to each account’s median. Dashed: default evening times until enough posts are measured.'))),
            h(
              'div',
              { class: 'mod' },
              h(
                'div',
                { class: 'mb stack' },
                h('h3', null, 'Why'),
                h('ul', { class: 'reasons' }, p.reasons.map((r) => h('li', null, r))),
                p.formats.length > 0 && h('h3', null, 'Format lift'),
                p.formats.length > 0 && rankBars(p.formats.map((f) => ({ label: `${fmt.format(f.format)} · ${f.n} posts`, value: f.lift })), { label: 'Format', value: '× account median', format: (v) => v + '×' }),
              ),
            ),
          ),
        ),
      ),
    )
  }
}

// ---------- Post analytics explorer ----------
export async function analytics(view, { q, signal, nav }) {
  const kind = q.get('kind') === 'competitor' ? 'competitor' : 'channel'
  const sort = ['interactions', 'er', 'multiple', 'recent'].includes(q.get('sort')) ? q.get('sort') : 'interactions'
  const range = [30, 90, 180, 365].includes(Number(q.get('range'))) ? Number(q.get('range')) : 90
  const set = (k, v) => {
    const u = new URLSearchParams(q)
    u.set(k, v)
    nav('/analytics?' + u)
  }
  const list = await get(`/analytics/posts?range=${range}&kind=${kind}&sort=${sort}`, { signal })
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Accounts' }, [['channel', 'Your posts'], ['competitor', 'Competitors']].map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(k === kind), onclick: () => set('kind', k) }, l)))
  const sortSel = select({ 'aria-label': 'Sort', value: sort, onchange: (e) => set('sort', e.target.value) }, [['interactions', 'Most engagement'], ['er', 'Highest engagement rate'], ['multiple', 'Most above typical'], ['recent', 'Most recent']])
  const rangeSel = select({ 'aria-label': 'Period', value: range, onchange: (e) => set('range', e.target.value) }, [[30, 'Last 30 days'], [90, 'Last 90 days'], [180, 'Last 6 months'], [365, 'Last 12 months']])
  sortSel.style.width = 'auto'
  rangeSel.style.width = 'auto'
  view.append(
    h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Post analytics'), h('p', { class: 'sub' }, 'Each post against its own account’s typical result for the same format.')), h('div', { class: 'actions' }, seg, rangeSel, sortSel)),
    h(
      'div',
      { class: 'sheet' },
      mod(null, {
        flush: true,
        body: table(
          [
            { label: 'Post', cls: 'cap', cell: (p) => h('div', null, h('div', { class: 'clip strong' }, p.caption?.split('\n')[0] || 'Untitled post'), h('div', { class: 'tiny faint clip' }, `${kind === 'competitor' ? '@' + p.handle + ' · ' : ''}${fmt.platform(p.platform)} · ${fmt.format(p.format)} · ${fmt.date(p.published_at)}`)) },
            { label: 'Engagement', r: true, cell: (p) => fmt.compact(p.interactions) },
            { label: 'Rate', r: true, cell: (p) => (p.er == null ? '—' : fmt.pct(p.er, 2)) },
            { label: 'Reach', r: true, hide: true, cell: (p) => fmt.compact(p.reach) },
            { label: 'Saves', r: true, hide: true, cell: (p) => fmt.compact(p.saves) },
            { label: 'vs typical', r: true, cell: (p) => (p.multiple == null ? '—' : h('span', { class: p.multiple >= 1.5 ? 'delta up' : p.multiple < 0.7 ? 'delta down' : '' }, p.multiple + '×')) },
          ],
          list,
          { onRow: (p) => postDrawer(p.id), empty: h('div', { class: 'mb' }, empty('No posts in this period', kind === 'competitor' ? 'Add competitors and sync to see their posts.' : 'Posts appear after your channels sync.')) },
        ),
      }),
    ),
  )
}

// Deep analysis of one measured post.
export async function postDrawer(id) {
  const dr = drawer('Post analysis', { wide: true })
  dr.body.append(h('div', { class: 'stack' }, h('div', { class: 'sk' }), h('div', { class: 'sk' }), h('div', { class: 'sk' })))
  let a
  try {
    a = await get('/analytics/posts/' + id)
  } catch (e) {
    return dr.body.replaceChildren(empty('This post could not load', e.message))
  }
  dr.heading.textContent = `${a.kind === 'competitor' ? '@' + a.handle : 'Your post'} · ${fmt.platform(a.platform)}`
  const b = a.benchmark
  const m = a.metrics
  const verdict =
    b.multiple == null
      ? 'Not enough posts of this format on the account to benchmark yet.'
      : b.multiple >= 1.5
        ? `Breakout: ${b.multiple}× the account’s typical ${fmt.format(a.format).toLowerCase()} post.`
        : b.multiple < 0.7
          ? `Underperformed: ${b.multiple}× the account’s typical ${fmt.format(a.format).toLowerCase()} post.`
          : `In line with the account’s typical ${fmt.format(a.format).toLowerCase()} post (${b.multiple}×).`
  const bar = h('i')
  bar.style.width = (b.percentile ?? 0) + '%'
  const f = a.features
  const aiOut = h('div')
  const body = h(
    'div',
    { class: 'stack loose' },
    h('div', { class: 'banner' + (b.multiple != null && b.multiple < 0.7 ? ' warn' : '') }, icon(b.multiple >= 1.5 ? 'trend' : 'info', 'sm'), h('span', null, verdict)),
    h(
      'div',
      { class: 'facts' },
      ['interactions', 'likes', 'comments', 'shares', 'saves', 'reach', 'views'].filter((k) => m[k] != null).map((k) => h('div', null, h('span', null, k[0].toUpperCase() + k.slice(1)), h('b', null, fmt.compact(m[k])))),
      a.rates.engagementRate != null && h('div', null, h('span', null, 'Engagement rate'), h('b', null, fmt.pct(a.rates.engagementRate, 2))),
      a.rates.saveRate != null && h('div', null, h('span', null, 'Save rate'), h('b', null, fmt.pct(a.rates.saveRate, 2))),
      a.rates.shareRate != null && h('div', null, h('span', null, 'Share rate'), h('b', null, fmt.pct(a.rates.shareRate, 2))),
    ),
    h(
      'div',
      { class: 'sheet' },
      mod('Benchmarks', {
        body: h(
          'div',
          { class: 'stack' },
          b.percentile != null && h('div', { class: 'stack tight' }, h('div', { class: 'row' }, h('span', { class: 'strong' }, `Better than ${b.percentile}% of this account’s posts`)), h('div', { class: 'meter', role: 'meter', 'aria-valuenow': b.percentile, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': 'Percentile' }, bar)),
          table(
            [{ label: 'Benchmark', cell: (r) => r[0] }, { label: 'Engagement', r: true, cell: (r) => fmt.compact(r[1]) }, { label: 'Sample', r: true, cell: (r) => (r[2] == null ? '—' : fmt.n(r[2]) + ' posts') }],
            [
              ['This post', m.interactions, null],
              [`Account median, ${fmt.format(a.format).toLowerCase()}`, b.formatMedian, b.sample],
              ['Account top 10%', b.formatP90, b.sample],
              [`Competitor median on ${fmt.platform(a.platform)}`, b.competitorMedian, b.competitorSample],
            ],
          ),
          b.sample < 5 && h('p', { class: 'tiny faint' }, 'Small sample: treat the comparison as directional.'),
        ),
      }),
    ),
    h(
      'div',
      { class: 'sheet' },
      mod('Caption', {
        meta: `${fmt.date(a.publishedAt, { day: 'numeric', month: 'short', year: 'numeric' })} · ${f.weekday} ${String(f.hour).padStart(2, '0')}:00${a.campaign ? ' · ' + a.campaign : ''}`,
        tools: a.permalink && h('a', { class: 'btn sm ghost', href: a.permalink, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 'sm'), 'Open'),
        body: h(
          'div',
          { class: 'stack' },
          h('div', { class: 'quote' }, a.caption || 'No caption'),
          h('div', { class: 'row wrap' }, h('span', { class: 'tag' }, `${f.length} characters`), h('span', { class: 'tag' }, `${f.hashtags} hashtag${f.hashtags === 1 ? '' : 's'}`), f.mentions > 0 && h('span', { class: 'tag' }, `${f.mentions} mention${f.mentions === 1 ? '' : 's'}`), f.question && h('span', { class: 'tag' }, 'Asks a question'), f.link && h('span', { class: 'tag' }, 'Has a link'), f.emoji && h('span', { class: 'tag' }, 'Uses emoji')),
        ),
      }),
    ),
    a.history.length > 1 &&
      h(
        'div',
        { class: 'sheet' },
        mod('How it grew', {
          flush: true,
          body: table(
            [{ label: 'Measured', cell: (r) => fmt.dateTime(r.observed_at) }, { label: 'Hours after posting', r: true, hide: true, cell: (r) => fmt.n((new Date(r.observed_at) - new Date(a.publishedAt)) / 3600_000) }, { label: 'Engagement', r: true, cell: (r) => fmt.n(r.interactions) }, { label: 'Reach', r: true, cell: (r) => fmt.compact(r.reach) }],
            a.history,
          ),
        }),
      ),
    aiOut,
  )
  dr.body.replaceChildren(body)
  if (state.session.ai && can('ai.use')) {
    dr.foot.hidden = false
    dr.foot.append(
      btn('Explain with AI', {
        kind: 'primary',
        ic: 'wand',
        onclick: async (e) => {
          try {
            const r = await busy(e.currentTarget, () => post(`/ai/posts/${id}/analysis`))
            const list = (title, items) => items?.length && h('div', { class: 'stack tight' }, h('h3', null, title), h('ul', { class: 'reasons' }, items.map((x) => h('li', null, x))))
            aiOut.replaceChildren(h('div', { class: 'sheet' }, mod('AI read', { body: h('div', { class: 'stack' }, h('p', { class: 'strong' }, r.verdict), list('Drivers', r.drivers), list('Repeat', r.repeat), list('Change next time', r.change), h('p', { class: 'tiny faint' }, 'Generated from the numbers above only. Check before acting.')) })))
            aiOut.scrollIntoView({ behavior: 'smooth', block: 'start' })
          } catch (err) {
            fail(err)
          }
        },
      }),
    )
  }
}

// ---------- Competitors ----------
export async function competitors(view, { signal, nav }) {
  const [list, plats, channels] = await Promise.all([get('/competitors', { signal }), get('/platforms', { signal }), get('/channels', { signal })])
  const reload = () => nav('/competitors?keep=1')
  const usable = plats.filter((p) => p.competitors)
  const addForm = () => {
    const dr = drawer('Track a competitor')
    const hasIg = channels.some((c) => c.platform === 'instagram' && c.status === 'active')
    const plat = select({ name: 'platform', value: hasIg ? 'instagram' : 'bluesky' }, usable.map((p) => [p.id, p.label]))
    const handle = input({ name: 'handle', required: true, maxlength: 120, autocomplete: 'off', placeholder: '@brand' })
    const hint = h('span')
    const upd = () => {
      hint.textContent = { instagram: hasIg ? 'Business or creator account handle.' : 'Connect your own Instagram professional account first: Instagram shares competitor data only through it.', bluesky: 'Full handle, like brand.bsky.social.', mastodon: 'Full handle, like brand@mastodon.social.' }[plat.value] || ''
      handle.placeholder = { instagram: 'brandname', bluesky: 'brand.bsky.social', mastodon: 'brand@mastodon.social' }[plat.value] || '@brand'
    }
    plat.onchange = upd
    upd()
    dr.body.append(
      onSubmit(h('form', { class: 'stack' }, field('Network', plat), h('div', { class: 'field', dataset: { field: 'handle' } }, h('span', null, 'Handle'), handle, h('span', { class: 'hint' }, hint), Object.assign(h('span', { class: 'err', role: 'alert' }), { hidden: true })), btn('Start tracking', { kind: 'primary', type: 'submit' })), async (v) => {
        await post('/competitors', v)
        toast('Tracking started. Their posts appear after the next sync.')
        dr.close()
        reload()
      }),
    )
  }
  view.append(
    h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Competitors'), h('p', { class: 'sub' }, 'Public accounts Relay measures every six hours to benchmark your cadence, formats and share of voice.')), h('div', { class: 'actions' }, can('competitors.manage') && btn('Add competitor', { kind: 'primary', ic: 'plus', onclick: addForm }))),
    h(
      'div',
      { class: 'sheet' },
      mod(null, {
        flush: true,
        body: table(
          [
            { label: 'Account', cell: (c) => h('div', null, h('div', { class: 'strong clip' }, '@' + c.handle), h('div', { class: 'tiny faint' }, fmt.platform(c.platform))) },
            { label: 'Followers', r: true, cell: (c) => fmt.compact(c.followers) },
            { label: 'Posts, 28 days', r: true, cell: (c) => fmt.n(c.recent) },
            { label: 'Measured', r: true, hide: true, cell: (c) => fmt.n(c.posts) },
            { label: 'Last sync', hide: true, cell: (c) => (c.last_error ? h('span', { class: 'st bad', title: c.last_error }, icon('stop'), 'Failed') : h('span', { class: 'small muted' }, fmt.ago(c.last_synced_at))) },
          ],
          list,
          {
            onRow: (c) => rivalDrawer(c, reload),
            empty: h('div', { class: 'mb' }, empty('No competitors yet', 'Track two to five direct competitors. Relay uses the better-performing half to set your posting cadence.', can('competitors.manage') && btn('Add competitor', { kind: 'primary', ic: 'plus', onclick: addForm }))),
          },
        ),
      }),
    ),
  )
}

async function rivalDrawer(c, done) {
  const dr = drawer('@' + c.handle, { wide: true })
  const list = await get(`/competitors/${c.id}/posts`).catch((e) => (fail(e), []))
  dr.body.append(
    h(
      'div',
      { class: 'stack loose' },
      c.last_error && h('div', { class: 'form-error' }, icon('stop', 'sm'), c.last_error),
      h('div', { class: 'facts' }, h('div', null, h('span', null, 'Followers'), h('b', null, fmt.compact(c.followers))), h('div', null, h('span', null, 'Posts, 28 days'), h('b', null, fmt.n(c.recent))), h('div', null, h('span', null, 'Last sync'), h('b', null, fmt.ago(c.last_synced_at)))),
      h(
        'div',
        { class: 'sheet' },
        mod('Recent posts', {
          flush: true,
          body: table(
            [
              { label: 'Post', cls: 'cap', cell: (p) => h('div', null, h('div', { class: 'clip' }, p.caption?.split('\n')[0] || 'Untitled post'), h('div', { class: 'tiny faint' }, `${fmt.format(p.format)} · ${fmt.date(p.published_at)}`)) },
              { label: 'Engagement', r: true, cell: (p) => fmt.compact(p.interactions) },
            ],
            list,
            { onRow: (p) => postDrawer(p.id), empty: h('div', { class: 'mb' }, empty('No posts measured yet', 'They appear after the next sync.')) },
          ),
        }),
      ),
    ),
  )
  if (can('competitors.manage')) {
    dr.foot.hidden = false
    dr.foot.append(
      btn('Stop tracking', {
        kind: 'danger',
        ic: 'trash',
        onclick: async (e) => {
          if (!(await confirmBox({ title: `Stop tracking @${c.handle}?`, text: 'Their measured posts are removed from benchmarks.', ok: 'Stop tracking', danger: true }))) return
          try {
            await busy(e.currentTarget, () => del('/competitors/' + c.id))
            toast('Stopped tracking.')
            dr.close()
            done()
          } catch (err) {
            fail(err)
          }
        },
      }),
    )
  }
}

// ---------- AI briefs ----------
export async function reports(view, { signal, nav }) {
  const list = await get('/reports', { signal })
  const canRun = state.session.ai && can('ai.use')
  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, 'AI briefs'), h('p', { class: 'sub' }, 'Executive briefs written from your measured data: findings with evidence, actions with owners, and experiments with decision rules.')),
      h('div', { class: 'actions' }, canRun && btn('Write a brief now', { kind: 'primary', ic: 'wand', onclick: (e) => busy(e.currentTarget, () => post('/reports')).then(() => nav('/reports?keep=1')).catch(fail) })),
    ),
  )
  if (!state.session.ai) view.append(h('div', { class: 'banner warn' }, icon('info', 'sm'), 'AI is not configured on this server. Add an Anthropic API key to enable briefs and caption writing.'))
  view.append(
    h(
      'div',
      { class: 'sheet' },
      mod(null, {
        flush: true,
        body: table(
          [
            { label: 'Brief', cell: (r) => h('div', null, h('div', { class: 'strong clamp2' }, r.headline || (r.status === 'running' ? 'Writing…' : r.status === 'failed' ? 'Could not be generated' : 'Brief')), h('div', { class: 'tiny faint' }, `${r.kind === 'weekly' ? 'Weekly' : 'On demand'} · ${fmt.dateTime(r.created_at)}`)) },
            { label: 'Status', cell: (r) => statusMark(r.status === 'failed' ? 'failed' : r.status) },
          ],
          list,
          { onRow: (r) => r.status !== 'running' && reportDrawer(r.id), empty: h('div', { class: 'mb' }, empty('No briefs yet', 'Turn on the weekly brief in settings, or write one now.')) },
        ),
      }),
    ),
  )
  if (list.some((r) => r.status === 'running')) {
    const t = setTimeout(() => !signal.aborted && nav('/reports?keep=1'), 5000)
    signal.addEventListener('abort', () => clearTimeout(t))
  }
}

async function reportDrawer(id) {
  const dr = drawer('Executive brief', { wide: true })
  let r
  try {
    r = await get('/reports/' + id)
  } catch (e) {
    return dr.body.append(empty('Brief could not load', e.message))
  }
  const d = r.data
  if (d.status === 'failed') return dr.body.append(h('div', { class: 'form-error' }, icon('stop', 'sm'), d.error || 'The brief could not be generated.'))
  const impact = { high: ['bad', 'High impact'], medium: ['warn', 'Medium impact'], low: ['', 'Low impact'] }
  dr.body.append(
    h(
      'article',
      { class: 'stack loose' },
      h('div', { class: 'stack tight' }, h('p', { class: 'tiny faint' }, fmt.dateTime(r.created_at)), h('h1', null, d.headline), h('p', { class: 'muted' }, d.summary)),
      d.findings?.length &&
        h(
          'div',
          { class: 'sheet' },
          mod('Findings', {
            flush: true,
            body: h(
              'div',
              null,
              d.findings.map((f) => h('div', { class: 'insight' }, h('span', { class: 'st ' + (impact[f.impact]?.[0] || '') }, impact[f.impact]?.[1] || f.impact), h('div', null, h('h3', null, f.title), h('p', null, f.detail), f.evidence && h('p', { class: 'tiny' }, h('b', null, 'Evidence: '), f.evidence)), h('span'))),
            ),
          }),
        ),
      d.actions?.length && h('div', { class: 'sheet' }, mod('Actions', { flush: true, body: table([{ label: 'Action', cell: (a) => h('span', { class: 'strong' }, a.title) }, { label: 'Owner', cell: (a) => a.owner }, { label: 'KPI', hide: true, cell: (a) => a.kpi }, { label: 'When', cell: (a) => a.timeframe }], d.actions) })),
      d.experiments?.length &&
        h(
          'div',
          { class: 'sheet' },
          mod('Experiments', {
            body: h(
              'div',
              { class: 'stack loose' },
              d.experiments.map((x) => h('div', { class: 'stack tight' }, h('h3', null, x.title), h('p', { class: 'small' }, h('b', null, 'Hypothesis: '), x.hypothesis), h('p', { class: 'small' }, h('b', null, 'Measure: '), x.metric, ' · ', h('b', null, 'Decide: '), x.decisionRule), x.caption && h('div', { class: 'quote small' }, x.caption))),
            ),
          }),
        ),
      d.risks?.length && h('div', { class: 'sheet' }, mod('Risks', { body: h('ul', { class: 'reasons' }, d.risks.map((x) => h('li', null, x))) })),
      h('p', { class: 'tiny faint' }, 'Written by AI from Relay’s measured data. Numbers come from your workspace; interpretations are hypotheses to test.'),
    ),
  )
}
