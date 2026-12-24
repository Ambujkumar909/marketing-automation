// Intelligence, self-learning part: "Suggest a post" (a creative brief from the playbook, with its
// reasons and the posts behind them), "Trending now" (the last 14 days against the 14 before), and the
// playbook with its track record and settings. Every number that rests on posts opens them.
import { h, icon, get, post, put, fmt, btn, mod, table, empty, drawer, state, can, toast, fail, busy, field, input, onSubmit, svg, copy } from './ui.js'
import { openStudio, productSelect } from './studio.js'

const FORMAT_NAME = { static: 'Photo', carousel: 'Carousel', reel: 'Reel', ugc: 'Customer video', recipe: 'Recipe', meme: 'Meme', 'before-after': 'Before and after', unboxing: 'Unboxing', 'talking-head': 'Talking to camera', 'product-close-up': 'Product close-up' }
const HOOK_NAME = { question: 'Question', offer: 'Offer', number: 'Number', none: 'Plain statement', 'bold-claim': 'Bold claim', 'visual-surprise': 'Visual surprise', trend: 'Trend' }
const SLOT_NAME = (s) => (s ? s.replace('-', ' ') : '—')
const DIR = { new: ['New', 'good'], rising: ['Rising', 'good'], steady: ['Steady', 'info'], falling: ['Falling', 'bad'], 'too few posts': ['Too few posts', 'info'] }
const x = (v) => (v == null ? '—' : v.toFixed(1) + '×')
const nameOf = (dim, v, labels = {}) => (dim === 'theme' ? labels[v] || v : dim === 'format' ? FORMAT_NAME[v] || v : dim === 'hook' ? HOOK_NAME[v] || v : SLOT_NAME(v))

// ---------- Evidence ----------
export async function openEvidence(ids, title) {
  if (!ids?.length) return
  const dr = drawer(title, { wide: true, over: true })
  dr.body.append(h('p', { class: 'small muted' }, 'Loading the posts behind this number…'))
  const rows = await get('/intel/evidence?ids=' + ids.slice(0, 20).join(','))
  dr.body.replaceChildren(
    h('p', { class: 'small muted' }, `${rows.length} post${rows.length === 1 ? '' : 's'}, strongest first.`),
    h('ul', { class: 'cites' }, rows.map((r) =>
      h('li', null,
        h('div', { class: 'row wrap' }, h('span', { class: 'small strong' }, '@' + (r.handle || '?')), h('span', { class: 'tiny faint' }, `${r.account_kind === 'channel' ? 'You' : 'Competitor'} · ${fmt.date(r.published_at)} · ${fmt.n(r.interactions)} interactions`)),
        r.hook && h('p', { class: 'small' }, `\u201c${r.hook}\u201d`),
        r.summary && h('p', { class: 'small muted' }, r.summary),
        r.permalink && h('a', { class: 'btn sm ghost', href: r.permalink, target: '_blank', rel: 'noopener noreferrer' }, icon('external'), 'Open post'),
      ))),
  )
}
// A number that opens its posts. With no posts, plain text.
const ev = (text, ids, title) => (ids?.length ? h('button', { type: 'button', class: 'linkish', title: 'Show the posts', onclick: () => openEvidence(ids, title).catch(fail) }, text) : h('span', null, text))

// ---------- Suggest a post ----------
/** The day, the product and the button. Opens the picture as it is being made, or the brief when a person makes it. */
export function suggestForm({ onDone } = {}) {
  const tomorrow = new Date(Date.now() + 86400_000).toISOString().slice(0, 10)
  const day = input({ type: 'date', value: tomorrow, min: new Date().toISOString().slice(0, 10), 'aria-label': 'Date to post' })
  const product = productSelect([])
  const productField = field('Product', product)
  productField.hidden = true
  get('/products').then((list) => {
    const active = list.filter((p) => p.active)
    if (active.length < 2) return
    product.append(...[...productSelect(active).querySelectorAll('option')].slice(1))
    productField.hidden = false
  }).catch(() => {})
  const run = async (b) => {
    const r = await busy(b, () => post('/intel/next-post', { day: day.value, productId: product.value || null }))
    if (!r) return
    if (r.post.creativeId) await openStudio(r.post.creativeId, { onDone, extra: h('details', null, h('summary', { class: 'small strong' }, 'Why this post'), h('div', { class: 'stack' }, planParts(r))) })
    else showSuggestion(r)
  }
  const off = !(can('content.create') && can('ai.use')) ? 'Your role cannot create posts.' : !state.session.ai && 'AI features are turned off. Contact your administrator to turn them on.'
  return h('div', { class: 'stack' },
    h('p', { class: 'small' }, 'Relay picks a theme, hook and time from what is working for your competitors and for you lately, writes the caption, and makes the picture or carousel from your own product photos. Then it waits in Approvals.'),
    !off && h('p', { class: 'small muted' }, 'Without product photos you get a brief for the picture instead. ', h('a', { href: '/create' }, 'See what is set up')),
    off
      ? h('p', { class: 'small muted' }, off)
      : h('div', { class: 'row wrap ends' }, field('Day', day), productField, btn('Suggest a post', { kind: 'primary', ic: 'wand', onclick: (e) => run(e.currentTarget).catch(fail) })),
  )
}
export const suggestModule = () => mod('Suggest a post', { body: suggestForm() })

const line = (label, value) => value && h('p', { class: 'small' }, h('span', { class: 'strong' }, label + ': '), value)
/** What was planned and why, without the brief. */
function planParts(r) {
  const p = r.plan
  return [
      h('div', { class: 'row wrap' },
        h('span', { class: 'st info' }, p.themeLabel || p.theme || 'Any theme'),
        h('span', { class: 'st info' }, (p.medium || 'photo').replace(/^./, (c) => c.toUpperCase())),
        p.format && p.format !== p.medium && !(p.format === 'static' && p.medium === 'photo') && h('span', { class: 'st info' }, FORMAT_NAME[p.format] || p.format),
        p.hook && h('span', { class: 'st info' }, HOOK_NAME[p.hook] + ' hook'),
        p.time && h('span', { class: 'st info' }, icon('clock'), p.time),
      ),
      p.predicted != null
        ? h('p', { class: 'small' }, h('span', { class: 'strong' }, `Expected about ${x(p.predicted)} your usual engagement`), p.range ? ` (likely ${x(p.range[0])} to ${x(p.range[1])}).` : '.')
        : h('p', { class: 'small muted' }, 'No forecast yet: too few analysed posts. This draft is a test that teaches the playbook.'),
      h('div', null, h('h3', null, 'Why this'), h('ul', { class: 'small' }, (p.why || []).map((w) => h('li', null, w)))),
      p.evidence?.length > 0 && h('div', null, h('h3', null, 'Posts it learned from'), h('ul', { class: 'cites small' }, p.evidence.map((e) =>
        h('li', null, h('span', { class: 'strong' }, `${e.ref} @${e.handle || '?'}`), e.ratio != null ? ` ${x(e.ratio)} usual` : '', e.hook ? ` \u201c${e.hook}\u201d` : '', ' ', ev('Open', [e.id], 'Example post'))))),
      p.ads?.length > 0 && h('p', { class: 'small' }, h('span', { class: 'strong' }, 'Ads it looked at: '), p.ads.map((a) => `${a.advertiser}, ran ${a.days} days`).join('; '), '. Structure only; their results are not public.'),
      r.problems?.length > 0 && h('p', { class: 'small bad' }, 'Plan check: ' + r.problems.join(' ')),
      r.review && r.review.pass === false && h('p', { class: 'small bad' }, 'Review flagged: ' + r.review.reason),
  ]
}

/** The brief, for a post whose photo or reel a person makes. */
export function showSuggestion(r) {
  const p = r.plan
  const b = p.brief || {}
  const dr = drawer('Suggested post' + (p.day ? ' for ' + fmt.date(p.day + 'T12:00:00Z', { weekday: 'long', day: 'numeric', month: 'short' }) : ''), { wide: true })
  dr.body.append(
    h('div', { class: 'stack' },
      line('Hook line', b.hookLine),
      b.visual && h('div', { class: 'stack' }, h('h3', null, 'Visual brief'), line('Scene', b.visual.scene), line('Product shot', b.visual.productShot), line('On-screen text', b.visual.onScreenText), line('Mood', b.visual.mood)),
      b.beats?.length > 0 && h('div', null, h('h3', null, p.medium === 'reel' ? 'Shot list' : p.medium === 'carousel' ? 'Slides' : 'Frames'), h('ol', { class: 'small' }, b.beats.map((t) => h('li', null, t)))),
      h('div', null, h('h3', null, 'Caption'), h('p', { class: 'small pre' }, r.caption)),
      line('Call to action', b.cta),
      planParts(r),
      h('p', { class: 'small muted' }, `Saved as a ${r.post.status === 'draft' ? 'draft' : 'post waiting for approval'} for ${fmt.dateTime(r.post.scheduled_at)}. Add the photo or reel from the brief in Posts.`),
      h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '/posts?keep=1' }, 'Open in Posts'), btn('Copy caption', { ic: 'copy', onclick: () => copy(r.caption, 'Caption copied.') })),
    ),
  )
}

// ---------- Trending now ----------
function weekBars(weeks, title) {
  const max = Math.max(0.01, ...weeks.map((w) => w.share || 0))
  const W = 8
  return svg('svg', { viewBox: `0 0 ${weeks.length * W} 20`, width: weeks.length * W, height: 20, role: 'img', 'aria-label': `${title}: share by week, ${weeks.map((w) => fmt.pct((w.share || 0) * 100, 0)).join(', ')}` },
    weeks.map((w, i) => {
      const r = svg('rect', { x: i * W + 1, y: 20 - ((w.share || 0) / max) * 18, width: W - 2, height: Math.max(1, ((w.share || 0) / max) * 18), class: w.ids?.length ? 'wk click' : 'wk' }, svg('title', null, `Week of ${w.week}: ${w.n} posts`))
      if (w.ids?.length) r.addEventListener('click', () => openEvidence(w.ids, `${title}, week of ${fmt.date(w.week + 'T12:00:00Z')}`).catch(fail))
      return r
    }))
}

export function trendsModule(t) {
  const dims = [['theme', 'themes', 'Themes'], ['format', 'formats', 'Formats'], ['hook', 'hooks', 'Hooks']]
  let dim = 'theme'
  let side = 'competitor'
  const body = h('div', { class: 'stack' })
  const seg = (items, current, set) => h('div', { class: 'seg', role: 'group' }, items.map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(k === current), onclick: () => (set(k), draw()) }, l)))
  const draw = () => {
    const key = dims.find((d) => d[0] === dim)[1]
    const rows = t[key].filter((r) => r.side === side)
    const nm = (v) => nameOf(dim, v, t.labels)
    const c = t.counts[side]
    body.replaceChildren(
      h('div', { class: 'row wrap' },
        seg([['competitor', 'Competitors'], ['own', 'You']], side, (s) => (side = s)),
        seg(dims.map(([k, , l]) => [k, l]), dim, (d) => (dim = d)),
        h('span', { class: 'tiny faint' }, `${c.now} posts in the last ${t.days} days, ${c.before} in the ${t.days} before`)),
      table(
        [
          { label: { theme: 'Theme', format: 'Format', hook: 'Hook' }[dim], cell: (r) => h('span', { class: 'strong' }, nm(r.value)) },
          { label: 'Trend', cell: (r) => h('span', { class: 'st ' + DIR[r.direction][1] }, DIR[r.direction][0]) },
          { label: `Posts, last ${t.days} days`, r: true, cell: (r) => ev(`${r.now.n} (${fmt.pct((r.now.share ?? 0) * 100, 0)})`, r.now.ids, `${nm(r.value)}: last ${t.days} days`) },
          { label: 'Change in share', r: true, hide: true, cell: (r) => (r.change == null ? '—' : (r.change > 0 ? '+' : '') + Math.round(r.change * 100) + ' pts') },
          { label: 'Engagement now', r: true, cell: (r) => (r.now.lift == null ? h('span', { class: 'tiny faint', title: `${r.now.rated} settled posts; needs 3` }, 'too few') : ev(x(r.now.lift), r.now.ids, `${nm(r.value)}: last ${t.days} days`)) },
          { label: 'Before', r: true, hide: true, cell: (r) => ev(`${r.before.n}${r.before.lift == null ? '' : ', ' + x(r.before.lift)}`, r.before.ids, `${nm(r.value)}: the ${t.days} days before`) },
          { label: 'By week', hide: true, cell: (r) => weekBars(r.weeks, nm(r.value)) },
        ],
        rows,
        { empty: empty('Nothing analysed in this period yet', side === 'own' ? 'Your own posts are analysed as they are published.' : 'Trends appear once competitors\u2019 posts are analysed. Add or check competitors on the Competitors page.', side !== 'own' && h('a', { class: 'btn sm', href: '/competitors' }, 'Go to Competitors')) },
      ),
      h('p', { class: 'tiny faint' }, `Engagement is each post against its own account\u2019s usual (1.0× is usual), counted once a post is 3 days old. A trend needs 3 posts in both periods.`),
    )
  }
  draw()
  const best = (s) => t.best[s] ? (t.times.find((x) => x.side === s && x.slot === t.best[s])) : null
  const offer = (s) => t.offers.find((o) => o.side === s)
  const k = offer('competitor')
  return mod('Trending now', {
    meta: `Last ${t.days} days against the ${t.days} before`,
    body: h('div', { class: 'stack' },
      body,
      h('div', { class: 'grid2' },
        h('div', { class: 'stack' }, h('div', null, h('h3', null, 'Best time to post'),
          ['competitor', 'own'].map((s) => {
            const b = best(s)
            return h('p', { class: 'small' }, h('span', { class: 'strong' }, s === 'own' ? 'You: ' : 'Competitors: '), b ? ev(`${SLOT_NAME(b.slot)}, ${x(b.lift)} usual over ${b.n} posts`, b.ids, `Best time: ${SLOT_NAME(b.slot)}`) : 'not enough posts yet')
          })),
          h('div', null, h('h3', null, 'Offers'),
          h('p', { class: 'small' }, 'Competitors ran ', ev(`${k.now.n} offer${k.now.n === 1 ? '' : 's'}`, k.now.ids, 'Competitor offers, last ' + t.days + ' days'), ` in the last ${t.days} days${k.now.kinds.length ? ' (' + k.now.kinds.join(', ') + ')' : ''}, against ${k.before.n} before.`))),
        h('div', null, h('h3', null, 'Posting rate'),
          table(
            [
              { label: 'Account', cell: (r) => (r.side === 'own' ? 'You' : '@' + r.handle) },
              { label: 'Posts a week now', r: true, cell: (r) => ev(String(r.now), r.ids, `@${r.handle}: last ${t.days} days`) },
              { label: 'Before', r: true, cell: (r) => String(r.before) },
            ],
            t.cadence,
            { empty: h('p', { class: 'small muted' }, 'No posting history yet.') },
          )),
      ),
    ),
  })
}

// ---------- Playbook ----------
// The server names time ranges by their formula; say what they mean.
const rangeName = (n) => n.replace(/^last/, 'Last').replace(/^no decay, (\d+)-day window/, 'Last $1 days, weighted equally').replace(/^(\d+)-day half-life, (\d+)-day window/, 'Last $2 days, favouring the latest $1').replace(/^(\d+)-day half-life/, 'Favouring the latest $1 days')

export function playbookModule(pb, learning, reload) {
  const dims = [['theme', 'Theme'], ['format', 'Format'], ['hook', 'Hook'], ['slot', 'Time']]
  const top = (dim) => (pb.playbook[dim] || []).slice(0, 5)
  const c = pb.calibration
  const edit = can('automation.manage')
  const settings = onSubmit(
    h('form', { class: 'row wrap' },
      field('Recency (days)', input({ name: 'halfLife', type: 'number', min: 3, max: 90, value: learning.halfLife, disabled: !edit }), { hint: 'A post this old counts half' }),
      field('Look back (days)', input({ name: 'days', type: 'number', min: 14, max: 365, value: learning.days, disabled: !edit }), { hint: 'Older posts are ignored' }),
      field('Trend period (days)', input({ name: 'trendDays', type: 'number', min: 7, max: 30, value: learning.trendDays, disabled: !edit }), { hint: 'Compared with the same before' }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'auto', checked: learning.auto, disabled: !edit }), h('span', null, 'Choose automatically')),
      field('History for new competitors (posts)', input({ name: 'backfillCap', type: 'number', min: 0, max: 300, value: learning.backfillCap, disabled: !edit }), { hint: `Up to ${learning.backfillDays} days, about $${learning.perCompetitor.usd} per competitor. 0 turns it off` }),
      edit && btn('Save', { sm: true, type: 'submit' })),
    async (v) => {
      await put('/intel/learning', { halfLife: Number(v.halfLife), days: Number(v.days), auto: v.auto === 'on', trendDays: Number(v.trendDays), backfillCap: Number(v.backfillCap) })
      toast('Saved.')
      reload()
    },
  )
  return mod('Playbook', {
    meta: `${pb.competitor} competitor and ${pb.own} of your posts`,
    body: h('div', { class: 'stack' },
      h('p', { class: 'small muted' }, `What lifts engagement, learned from every analysed post. Competitors\u2019 results are the starting point; your own results count more as they come in.`),
      h('p', { class: 'small' }, h('span', { class: 'strong' }, 'Time range: '), rangeName(pb.settings.chosen?.name || `${pb.settings.halfLife}-day half-life`), pb.settings.chosen?.by === 'backtest' ? ', chosen automatically because it predicts your results best.' : learning.auto ? ', your setting. Relay switches when another range clearly predicts your results better.' : ', your setting.'),
      h('div', { class: 'grid2' }, dims.map(([dim, label]) =>
        h('div', null, h('h3', null, label), table(
          [
            { label, cell: (a) => nameOf(dim, a.value, pb.labels) },
            { label: 'Expected', r: true, cell: (a) => ev(x(a.lift), a.evidence, `${label}: ${nameOf(dim, a.value, pb.labels)}`) },
            { label: 'Yours', r: true, cell: (a) => (a.own ? `${a.own} · ${x(a.ownLift)}` : '—') },
            { label: 'Competitors', r: true, hide: true, cell: (a) => (a.competitor ? `${a.competitor} · ${x(a.competitorLift)}` : '—') },
          ],
          top(dim),
          { empty: h('p', { class: 'small muted' }, 'No analysed posts yet.') },
        )))),
      h('h3', null, 'How well it predicts'),
      c.n
        ? h('p', { class: 'small' }, `${c.n} suggested post${c.n === 1 ? '' : 's'} settled. Typical miss: off by ${x(c.typicalMiss)}${c.spearman == null ? '' : `; prediction score ${c.spearman.toFixed(2)}`}.`)
        : h('p', { class: 'small muted' }, 'No suggested post has settled yet. Each one is compared with its prediction 3 days after it is published.'),
      c.weeks?.length > 0 && table([{ label: 'Week', cell: (w) => fmt.date(w.week + 'T12:00:00Z') }, { label: 'Posts', r: true, cell: (w) => w.n }, { label: 'Typical miss', r: true, cell: (w) => x(w.typicalMiss) }], c.weeks),
      h('h3', null, 'Accuracy on past weeks'),
      table(
        [
          { label: 'Time range', cell: (b) => rangeName(b.name) },
          { label: 'Posts ranked', r: true, cell: (b) => b.n },
          { label: 'Prediction score', r: true, cell: (b) => (b.spearman == null ? h('span', { class: 'tiny faint' }, 'too few') : b.spearman.toFixed(2)) },
          { label: 'Top third vs bottom', r: true, cell: (b) => x(b.topVsBottom) },
        ],
        pb.backtest,
      ),
      h('p', { class: 'tiny faint' }, 'Each of the last 4 weeks is compared with what the playbook would have predicted beforehand. A score closer to 1 is better.'),
      settings,
    ),
  })
}
