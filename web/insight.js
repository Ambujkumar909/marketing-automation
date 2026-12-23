// Planner, post analytics, post analysis, competitors and AI briefs.
import {
  h, icon, skeleton, get, post, del, fmt, btn, mod, table, empty, drawer, state, can, statusMark, toast, fail, busy, field, input, select,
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
      h('div', { class: 'headtext' }, h('h1', null, 'Planner'), h('p', { class: 'sub' }, 'How often and when to post, set from what the stronger competitors do and what your own posts prove.')),
      h('div', { class: 'actions' }, can('campaigns.manage') && h('a', { class: 'btn primary', href: '/campaigns?new=1' }, icon('wand'), 'Plan a campaign')),
    ),
  )
  if (!plans.length) {
    view.append(h('div', { class: 'sheet' }, h('div', { class: 'mod' }, empty('No evidence yet', 'The planner needs posts from your channels or tracked competitors. Connect a channel or add competitors, then sync.', h('div', { class: 'row wrap' }, h('a', { class: 'btn primary', href: '/channels' }, 'Connect a channel'), h('a', { class: 'btn', href: '/competitors' }, 'Add competitors'))))))
    return
  }
  const at = (hour) => String(hour).padStart(2, '0') + ':00'
  const why = (s) => (s.score == null ? 'Default time until more posts are measured.' : `${s.score}× the account median across ${s.n} posts.`)
  for (const p of plans) {
    // Monday first, like the week above it
    const slotWhy = [...p.slots].sort((x, y) => ((x.dow + 6) % 7) - ((y.dow + 6) % 7) || x.hour - y.hour)
    const week = h(
      'div',
      { class: 'week', 'aria-label': 'Recommended weekly slots' },
      [1, 2, 3, 4, 5, 6, 0].map((d) =>
        h(
          'div',
          { class: 'd' },
          h('span', { class: 'wd' }, DAYS[d]),
          p.slots.filter((s) => s.dow === d).map((s) => h('span', { class: 'slot' + (s.score == null ? ' guess' : ''), title: why(s) }, h('span', null, at(s.hour)), h('span', null, '–' + at(s.hour + 3)))),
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
            h('div', { class: 'mod' }, h('div', { class: 'mb stack' }, h('h3', null, 'Weekly slots'), week, h('ul', { class: 'slot-why small' }, slotWhy.map((s) => h('li', null, h('span', { class: 'strong' }, `${DAYS[s.dow]} ${at(s.hour)}–${at(s.hour + 3)}`), h('span', { class: 'muted' }, why(s))))), h('p', { class: 'tiny faint' }, 'Solid: measured windows ranked by performance against each account’s usual result. Dashed: default evening times until enough posts are measured.'))),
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
  view.append(
    h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Post analytics'), h('p', { class: 'sub' }, 'Each post against its own account’s typical result for the same format.'))),
    h('div', { class: 'rangebar an-bar' }, seg, rangeSel, sortSel),
  )
  const card = (opts) => h('div', { class: 'sheet' }, mod(null, { flush: true, ...opts }))
  if (!list.length) return view.append(card({ body: h('div', { class: 'mb' }, await noPosts({ kind, range, set, signal })) }))

  // The API returns at most 200 rows in the chosen order; totals over a cut-off list would mislead.
  const capped = list.length >= 200
  if (!capped) {
    const values = list.map((p) => p.interactions).filter((v) => v != null).sort((x, y) => x - y)
    const mid = values.length >> 1
    const median = values.length ? Math.round(values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2) : null
    const scored = list.filter((p) => p.multiple != null)
    const fact = (label, value) => h('div', null, h('span', null, label), h('b', null, value))
    view.append(
      h(
        'div',
        { class: 'facts fill an-sum', role: 'group', 'aria-label': 'Summary of this period' },
        fact('Posts in this period', fmt.n(list.length)),
        fact('Median engagement', num(median)),
        fact('At 1.2× typical or more', scored.length ? `${scored.filter((p) => p.multiple >= 1.2).length} of ${scored.length}` : na()),
      ),
    )
  }

  const cols = [
    { label: 'Post', cls: 'cap', cell: (p) => h('div', null, h('div', { class: 'clip strong' }, p.caption?.split('\n')[0] || 'Untitled post'), h('div', { class: 'tiny faint clip' }, `${kind === 'competitor' ? '@' + p.handle + ' · ' : ''}${fmt.platform(p.platform)} · ${fmt.format(p.format)} · ${fmt.date(p.published_at)}`)) },
    { label: 'Engagement', r: true, cell: (p) => num(p.interactions) },
    { label: 'Rate', r: true, cell: (p) => num(p.er, (v) => fmt.pct(v, 2)) },
    { label: 'Reach', r: true, cell: (p) => num(p.reach) },
    { label: 'Saves', r: true, cell: (p) => num(p.saves) },
    { label: 'vs typical', r: true, cell: (p) => vsTypical(p.multiple) },
  ]
  const draw = (rows) => table(cols, rows, { onRow: (p) => postDrawer(p.id) })
  const FIRST = 20
  let tbl = draw(list.slice(0, FIRST))
  const more =
    list.length > FIRST &&
    h(
      'div',
      { class: 'an-more' },
      btn(`Show all ${list.length} posts`, {
        onclick: () => {
          const full = draw(list)
          tbl.replaceWith(full)
          tbl = full
          more.remove()
          full.querySelectorAll('tbody tr')[FIRST].focus()
        },
      }),
    )
  view.append(
    card({
      cls: 'pairs an-list',
      body: [
        h('p', { class: 'small muted an-note' }, 'vs typical: engagement against the median of the same account’s posts of that format over the last 120 days. 1.00× is typical.', capped && ' Only the first 200 posts in this order are listed, so no period totals are shown.'),
        tbl,
        more,
      ],
    }),
  )
}

const na = () => h('span', { class: 'muted' }, 'Not available')
const num = (v, format = fmt.compact) => (v == null ? na() : format(v))
// Arrow and screen-reader words carry the meaning as well as the colour.
function vsTypical(m) {
  if (m == null) return na()
  const dir = m >= 1.2 ? ['up', 'up', 'above typical'] : m <= 0.8 ? ['down', 'dn', 'below typical'] : null
  return dir ? h('span', { class: 'delta ' + dir[0] }, icon(dir[1]), m + '×', h('span', { class: 'sr' }, ' ' + dir[2])) : h('span', null, m + '×')
}

async function noPosts({ kind, range, set, signal }) {
  if (kind === 'competitor') {
    const rivals = await get('/competitors', { signal }).catch(() => null)
    if (rivals && !rivals.length) return empty('No competitors tracked yet', 'Track competitors to compare their posts with yours.', h('a', { class: 'btn primary', href: '/competitors' }, 'Go to Competitors'))
  }
  if (range < 365) return empty('No posts in this period', kind === 'competitor' ? 'No tracked competitor posts fall in these dates.' : 'Nothing was published in these dates.', btn('Show last 12 months', { onclick: () => set('range', 365) }))
  return empty('No posts yet', 'Posts appear after accounts sync.', h('a', { class: 'btn', href: kind === 'competitor' ? '/competitors' : '/channels' }, kind === 'competitor' ? 'Go to Competitors' : 'Go to Channels'))
}

// Deep analysis of one measured post.
export async function postDrawer(id) {
  const dr = drawer('Post analysis', { wide: true })
  dr.body.append(h('div', { class: 'stack' }, h('div', { class: 'sk' }), h('div', { class: 'sk' }), h('div', { class: 'sk' })))
  let a
  try {
    a = await get('/analytics/posts/' + id)
  } catch (e) {
    return dr.body.replaceChildren(empty('This post could not load', e.message, btn('Try again', { kind: 'primary', ic: 'refresh', onclick: () => postDrawer(id) })))
  }
  dr.heading.textContent = `${a.kind === 'competitor' ? '@' + a.handle : 'Your post'} · ${fmt.platform(a.platform)}`
  const b = a.benchmark
  const m = a.metrics
  const multiple = m.interactions == null ? null : b.multiple
  const usual = `the account’s typical ${fmt.format(a.format).toLowerCase()} post`
  // Same cut-offs as the list; "Breakout" stays for the clearly exceptional.
  const verdict =
    multiple == null
      ? 'Not enough data on this account’s posts of this format to benchmark yet.'
      : multiple >= 1.5
        ? `Breakout: ${multiple}× ${usual}.`
        : multiple >= 1.2
          ? `Above typical: ${multiple}× ${usual}.`
          : multiple <= 0.8
            ? `Below typical: ${multiple}× ${usual}.`
            : `In line with ${usual} (${multiple}×).`
  const bar = h('i')
  bar.style.width = (b.percentile ?? 0) + '%'
  const f = a.features
  const aiOut = h('div')
  const body = h(
    'div',
    { class: 'stack loose' },
    h('div', { class: 'banner' + (multiple != null && multiple <= 0.8 ? ' warn' : '') }, icon(multiple >= 1.2 ? 'trend' : 'info', 'sm'), h('span', null, verdict)),
    h(
      'div',
      { class: 'facts fill' },
      // engagement, reach, saves and rate always show; other counts only where the network reports them
      ['interactions', 'likes', 'comments', 'shares', 'saves', 'reach', 'views'].filter((k) => m[k] != null || ['interactions', 'saves', 'reach'].includes(k)).map((k) => h('div', null, h('span', null, k === 'interactions' ? 'Engagement' : k[0].toUpperCase() + k.slice(1)), h('b', null, num(m[k])))),
      h('div', null, h('span', null, 'Engagement rate'), h('b', null, num(a.rates.engagementRate, (v) => fmt.pct(v, 2)))),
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
          b.percentile != null && m.interactions != null && h('div', { class: 'stack tight' }, h('div', { class: 'row' }, h('span', { class: 'strong' }, `Better than ${b.percentile}% of this account’s posts`)), h('div', { class: 'meter', role: 'meter', 'aria-valuenow': b.percentile, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': 'Percentile' }, bar)),
          table(
            [{ label: 'Benchmark', cell: (r) => r[0] }, { label: 'Engagement', r: true, cell: (r) => num(r[1]) }, { label: 'Sample', r: true, cell: (r) => (r[2] == null ? 'This one' : `${fmt.n(r[2])} ${r[2] === 1 ? 'post' : 'posts'}`) }],
            [
              ['This post', m.interactions, null],
              [`Account median, ${fmt.format(a.format).toLowerCase()}`, b.formatMedian, b.sample],
              ['Account top 10%', b.formatP90, b.sample],
              [`Competitor median on ${fmt.platform(a.platform)}`, b.competitorMedian, b.competitorSample],
            ],
          ),
          b.sample < 5 && h('p', { class: 'tiny faint' }, 'Small sample: treat the comparison as directional.'),
          h('p', { class: 'tiny faint' }, 'Account figures here use the 90 days before this post, so they can differ from the list.'),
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
            [{ label: 'Measured', cell: (r) => fmt.dateTime(r.observed_at) }, { label: 'Hours after posting', r: true, hide: true, cell: (r) => fmt.n((new Date(r.observed_at) - new Date(a.publishedAt)) / 3600_000) }, { label: 'Engagement', r: true, cell: (r) => fmt.n(r.interactions) }, { label: 'Reach', r: true, cell: (r) => num(r.reach) }],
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
            { label: 'Account', cls: 'cap', cell: (c) => h('div', null, h('div', { class: 'strong anywhere' }, '@' + c.handle), h('div', { class: 'tiny faint' }, fmt.platform(c.platform))) },
            { label: 'Followers', r: true, cell: (c) => fmt.compact(c.followers) },
            { label: 'Posts, 28 days', r: true, cell: (c) => fmt.n(c.recent) },
            { label: 'Measured', r: true, hide: true, cell: (c) => fmt.n(c.posts) },
            { label: 'Last sync', hide: true, cls: 'cap', cell: syncState },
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

// The worker stamps last_synced_at on a failed attempt too, so a failure says "tried", not "synced".
function syncState(c) {
  if (c.last_error) return h('div', null, h('span', { class: 'st bad' }, icon('stop'), 'Sync failed'), h('div', { class: 'small muted anywhere' }, c.last_error), c.last_synced_at && h('div', { class: 'tiny faint' }, 'Tried ' + fmt.ago(c.last_synced_at)))
  return h('span', { class: 'small muted' }, c.last_synced_at ? fmt.ago(c.last_synced_at) : 'Not synced yet')
}

async function rivalDrawer(c, done) {
  const dr = drawer('@' + c.handle, { wide: true })
  dr.body.append(skeleton(4))
  let failed
  const list = await get(`/competitors/${c.id}/posts`).catch((e) => ((failed = e), []))
  dr.body.replaceChildren(
    h(
      'div',
      { class: 'stack loose' },
      c.last_error && h('div', { class: 'form-error' }, icon('stop', 'sm'), c.last_error),
      h('div', { class: 'facts fill' }, h('div', null, h('span', null, 'Followers'), h('b', null, fmt.compact(c.followers))), h('div', null, h('span', null, 'Posts, 28 days'), h('b', null, fmt.n(c.recent))), h('div', null, h('span', null, c.last_error ? 'Last try' : 'Last sync'), h('b', null, c.last_synced_at ? fmt.ago(c.last_synced_at) : 'Not yet'))),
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
            { onRow: (p) => postDrawer(p.id), empty: h('div', { class: 'mb' }, failed ? empty('Posts could not load', failed.message, btn('Try again', { sm: true, ic: 'refresh', onclick: () => rivalDrawer(c, done) })) : empty('No posts measured yet', 'They appear after the next sync.')) },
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
        onclick: async ({ currentTarget }) => {
          if (!(await confirmBox({ title: `Stop tracking @${c.handle}?`, text: 'Their measured posts are removed from benchmarks.', ok: 'Stop tracking', danger: true }))) return
          try {
            await busy(currentTarget, () => del('/competitors/' + c.id))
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
  if (!state.session.ai) view.append(h('div', { class: 'banner warn' }, icon('info', 'sm'), h('span', null, 'AI features are turned off. Contact your administrator to turn them on.')))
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
          { onRow: (r) => r.status !== 'running' && reportDrawer(r.id), empty: h('div', { class: 'mb' }, empty('No briefs yet', !state.session.ai ? 'Briefs are listed here once AI features are on.' : can('automation.manage') ? `Turn on the weekly brief in settings${canRun ? ', or write one now' : ''}.` : 'Weekly and on-demand briefs are listed here.')) },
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
  dr.body.append(skeleton(6))
  let r
  try {
    r = await get('/reports/' + id)
  } catch (e) {
    return dr.body.replaceChildren(empty('Brief could not load', e.message, btn('Try again', { sm: true, ic: 'refresh', onclick: () => reportDrawer(id) })))
  }
  const d = r.data
  if (d.status === 'failed') return dr.body.replaceChildren(h('div', { class: 'form-error' }, icon('stop', 'sm'), d.error || 'The brief could not be generated.'))
  const impact = { high: ['bad', 'High impact'], medium: ['warn', 'Medium impact'], low: ['', 'Low impact'] }
  dr.body.replaceChildren(
    h(
      'article',
      { class: 'stack loose' },
      h('div', { class: 'stack tight' }, h('p', { class: 'tiny faint' }, fmt.dateTime(r.created_at)), h('h2', { class: 'brief-title' }, d.headline), h('p', { class: 'muted' }, d.summary)),
      d.findings?.length &&
        h(
          'div',
          { class: 'sheet' },
          mod('Findings', {
            body: h(
              'div',
              { class: 'tiles' },
              d.findings.map((f) => h('div', { class: 'tile stack tight' }, h('div', null, h('span', { class: 'st ' + (impact[f.impact]?.[0] || '') }, impact[f.impact]?.[1] || f.impact)), h('h3', null, f.title), h('p', { class: 'small' }, f.detail), f.evidence && h('p', { class: 'tiny muted' }, h('b', null, 'Evidence: '), f.evidence))),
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
