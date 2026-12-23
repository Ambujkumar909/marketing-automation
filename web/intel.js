// Intelligence: competitor moves, the category view, content gaps and grounded questions.
// Everything shown here is computed by the server from stored posts; only "Draft a counter-post"
// and "Ask" call the model, and only when pressed.
import { h, icon, get, post, put, del, fmt, btn, mod, table, empty, drawer, state, can, toast, fail, busy, field, input, textarea, tip, onSubmit, copy } from './ui.js'
import { rotate, project, layout, churn, nearest } from './orbit.js'
import { suggestModule, trendsModule, playbookModule } from './learn.js'
import { winnersModule, adsModule } from './winners.js'

const KIND = {
  breakout: ['trend', 'Breakout post', 'good'],
  offer: ['megaphone', 'Offer', 'warn'],
  cadence: ['clock', 'Posting more often', 'info'],
}

export async function intel(view, { signal, nav }) {
  const [alerts, map, gaps, cats, cal, trends, playbook, learning, winners, ads, labels, competitors] = await Promise.all([
    get('/intel/alerts', { signal }),
    get('/intel/map?days=30', { signal }),
    get('/intel/gaps', { signal }),
    get('/intel/categories', { signal }),
    get('/calendar', { signal }),
    get('/intel/trends', { signal }),
    get('/intel/playbook', { signal }),
    get('/intel/learning', { signal }),
    get('/intel/winners', { signal }),
    get('/intel/ads', { signal }),
    get('/intel/labels', { signal }),
    get('/competitors', { signal }),
  ])
  const reload = () => nav('/intel?keep=1')
  view.classList.add('intel')
  view.append(
    h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Intelligence'), h('p', { class: 'sub' }, 'What tracked competitors are doing, worked out from every post Relay has analysed.'))),
    h('div', { class: 'sheet grid2' }, suggestModule(), askModule()),
    h('div', { class: 'sheet' }, movesModule(alerts, reload)),
    h('div', { class: 'sheet' }, winnersModule(winners, labels, reload)),
    h('div', { class: 'sheet' }, adsModule(ads, winners.clipReader, competitors, reload)),
    h('div', { class: 'sheet' }, trendsModule(trends)),
    h('div', { class: 'sheet' }, mapModule(map, signal)),
    h('div', { class: 'sheet grid2 trio' }, gapsModule(gaps), themesModule(cats, reload), hookModule(), calendarModule(cal, reload)),
    h('div', { class: 'sheet' }, playbookModule(playbook, learning, reload)),
  )
}

// ---------- Hook lab ----------
const HOOK_NAME = { question: 'Question', offer: 'Offer', number: 'Number', none: 'Plain statement', 'bold-claim': 'Bold claim', 'visual-surprise': 'Visual surprise', trend: 'Trend' }
function hookModule() {
  const q = textarea({ rows: 3, maxlength: 5000, placeholder: 'Paste a draft caption. Only its first line counts as the hook.', 'aria-label': 'Draft caption' })
  const out = h('div', { class: 'stack', 'aria-live': 'polite' })
  const run = async (b) => {
    if (!q.value.trim()) return
    const r = await busy(b, () => post('/intel/hooks', { caption: q.value }))
    if (!r) return
    const mine = r.typeStats.find((t) => t.hookType === r.hookType)
    out.replaceChildren(
      h('p', { class: 'small' }, h('span', { class: 'strong' }, HOOK_NAME[r.hookType] || r.hookType), ' hook', mine ? `: past posts with this kind of hook got ${mine.median}× their account\u2019s usual engagement (${mine.n} posts).` : '.'),
      r.prediction
        ? h('p', { class: 'small' }, h('span', { class: 'strong' }, `Predicted ${r.prediction.lift}× usual engagement`), ` from the ${r.prediction.basedOn} most similar openings. Checked against ${r.quality.n} of your past posts.`)
        : h('p', { class: 'small muted' }, r.quality
            ? 'No forecast yet: Relay needs more of your measured posts to predict reliably. The examples below are for reference only.'
            : 'No forecast is available right now, so only hook types are compared.'),
      r.neighbours.length && h('ul', { class: 'cites small' }, r.neighbours.map((n) => h('li', null, `\u201c${n.hook || ''}\u201d `, h('span', { class: 'tiny faint' }, `@${n.handle || '?'}, ${n.ratio == null ? '—' : n.ratio.toFixed(1) + '×'}`)))),
      r.typeStats.length > 1 && table(
        [
          { label: 'Hook', cell: (t) => HOOK_NAME[t.hookType] || t.hookType },
          { label: 'Typical engagement', r: true, cell: (t) => t.median + '×' },
          { label: 'Posts', r: true, cell: (t) => fmt.n(t.n) },
        ],
        r.typeStats,
      ),
    )
  }
  return mod('Hook lab', { body: h('div', { class: 'stack' }, q, h('div', { class: 'row' }, btn('Check the hook', { kind: 'primary', onclick: (e) => run(e.currentTarget).catch(fail) })), out) })
}

// ---------- Festival calendar ----------
const FIRST_DATES = 6
let allDates = false // stays open across the reloads that saving causes
function calendarModule(cal, reload) {
  const edit = can('campaigns.manage')
  const s = cal.settings
  const toggle = (f) =>
    h('input', {
      type: 'checkbox',
      checked: f.enabled,
      disabled: !edit,
      'aria-label': 'Post for ' + f.name,
      onchange: (e) => {
        const box = e.currentTarget // gone from the event by the time the request returns
        const on = box.checked
        put('/calendar/festivals/' + f.key, { enabled: on }).then(() => toast(on ? `Relay will draft a ${f.name} post.` : `No ${f.name} post.`), (err) => ((box.checked = !on), fail(err)))
      },
    })
  const settings = onSubmit(
    h('form', { class: 'row wrap ends' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'enabled', checked: s.enabled, disabled: !edit }), h('span', null, 'Draft posts for these dates')),
      field('Days ahead', input({ name: 'leadDays', type: 'number', min: 1, max: 30, value: s.leadDays, disabled: !edit })),
      field('Posting hour', input({ name: 'postHour', type: 'number', min: 0, max: 23, value: s.postHour, disabled: !edit })),
      edit && btn('Save', { sm: true, type: 'submit' })),
    async (v) => {
      await put('/calendar/settings', { enabled: v.enabled === 'on', leadDays: Number(v.leadDays), postHour: Number(v.postHour) })
      toast('Saved.')
      reload()
    },
  )
  const addEvent = onSubmit(
    h('form', { class: 'row wrap' }, input({ name: 'title', required: true, maxlength: 120, placeholder: 'Your own date, like a launch', 'aria-label': 'Title' }), input({ name: 'day', type: 'date', required: true, 'aria-label': 'Date' }), input({ name: 'note', maxlength: 500, placeholder: 'Note for the draft (optional)', 'aria-label': 'Note' }), btn('Add', { sm: true, type: 'submit' })),
    async (v) => {
      await post('/calendar/events', v)
      allDates = true // the new date may sit below the first six
      toast('Added. Relay drafts a post for it ahead of the day.')
      reload()
    },
  )
  const rows = [...cal.festivals.map((f) => ({ ...f, kind: 'festival' })), ...cal.events.map((e) => ({ ...e, name: e.title, kind: 'event' }))].sort((x, y) => x.day.localeCompare(y.day))
  const cols = [
    { label: '', cell: (r) => (r.kind === 'festival' ? toggle(r) : edit && btn('', { sm: true, kind: 'ghost', ic: 'trash', title: 'Remove ' + r.name, onclick: (e) => busy(e.currentTarget, () => del('/calendar/events/' + r.id)).then(reload, fail) })) },
    { label: 'Date', cell: (r) => fmt.date(r.day + 'T12:00:00Z', { day: 'numeric', month: 'short', year: 'numeric' }) },
    { label: 'Occasion', cell: (r) => h('span', null, r.name, r.moon_dependent ? h('span', { class: 'tiny faint' }, ' (may move a day)') : null) },
    { label: 'Draft', cell: (r) => (r.post_id ? h('a', { href: '/posts?keep=1' }, 'Made') : h('span', { class: 'tiny faint' }, '—')) },
  ]
  const draw = (list) => table(cols, list, { empty: h('p', { class: 'small muted' }, 'No dates ahead.') })
  let tbl = draw(allDates ? rows : rows.slice(0, FIRST_DATES))
  const more =
    !allDates &&
    rows.length > FIRST_DATES &&
    h(
      'div',
      { class: 'row center' },
      btn(`Show all ${rows.length} dates`, {
        sm: true,
        onclick: () => {
          allDates = true
          const full = draw(rows)
          tbl.replaceWith(full)
          tbl = full
          more.remove()
          const next = full.querySelectorAll('tbody tr')[FIRST_DATES]
          const target = next.querySelector('input, button, a') || next
          if (target === next) next.tabIndex = -1
          target.focus()
        },
      }),
    )
  return mod('Festival calendar', {
    meta: 'Dates from the Government of India holiday list',
    body: h(
      'div',
      { class: 'stack' },
      settings,
      tbl,
      more,
      edit && addEvent,
    ),
  })
}

// ---------- Competitor moves ----------
function movesModule(alerts, reload) {
  const draft = async (a, b) => {
    const out = await busy(b, () => post(`/intel/alerts/${a.id}/draft`))
    if (!out) return
    const dr = drawer('Counter-post draft', { wide: true })
    const box = textarea({ rows: 8, value: out.caption, 'aria-label': 'Caption draft' })
    dr.body.append(
      h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'An original post in your voice that answers this move. Edit it, then copy it into a new post. Nothing is scheduled.'),
        field('Caption', box),
        out.angle && h('p', { class: 'small' }, h('span', { class: 'strong' }, 'Angle: '), out.angle),
        out.review && h('p', { class: 'small ' + (out.review.pass ? 'muted' : 'bad') }, out.review.pass ? 'Passed the brand and facts review.' : 'Review flagged: ' + out.review.reason),
        out.plan?.brief?.visual && h('p', { class: 'small' }, h('span', { class: 'strong' }, 'Visual brief: '), [out.plan.brief.visual.scene, out.plan.brief.visual.productShot, out.plan.brief.visual.onScreenText && 'On-screen: ' + out.plan.brief.visual.onScreenText].filter(Boolean).join('. ')),
        out.plan?.why?.length > 0 && h('ul', { class: 'small' }, out.plan.why.map((w) => h('li', null, w))),
        out.problems?.length > 0 && h('p', { class: 'small bad' }, 'Plan check: ' + out.problems.join(' ')),
        h('div', { class: 'row' }, btn('Copy caption', { kind: 'primary', ic: 'copy', onclick: () => copy(box.value, 'Caption copied.') }), h('a', { class: 'btn', href: '/posts?new=1' }, 'New post'))),
    )
  }
  const dismiss = async (a, b) => {
    await busy(b, () => post(`/intel/alerts/${a.id}/dismiss`))
    toast('Dismissed.')
    reload()
  }
  const item = (a) => {
    const [ic, label, tone] = KIND[a.kind] || ['info', a.kind, 'info']
    return h(
      'li',
      { class: 'move' },
      h('div', { class: 'row wrap' }, h('span', { class: 'st ' + tone }, icon(ic), label), h('span', { class: 'small strong' }, '@' + a.handle), h('span', { class: 'tiny faint' }, fmt.ago(a.created_at))),
      h('p', { class: 'small' }, a.explanation),
      h(
        'div',
        { class: 'row wrap' },
        a.permalink && h('a', { class: 'btn sm ghost', href: a.permalink, target: '_blank', rel: 'noopener noreferrer' }, icon('external'), 'Open post'),
        can('ai.use') && state.session.ai && a.kind !== 'cadence' && btn('Draft a counter-post', { sm: true, ic: 'wand', onclick: (e) => draft(a, e.currentTarget).catch(fail) }),
        can('competitors.manage') && btn('Dismiss', { sm: true, kind: 'ghost', onclick: (e) => dismiss(a, e.currentTarget).catch(fail) }),
      ),
    )
  }
  return mod('Competitor moves', {
    meta: alerts.length ? `${alerts.length} open` : null,
    body: alerts.length
      ? h('div', null, can('ai.use') && !state.session.ai && h('p', { class: 'small muted' }, 'AI features are turned off, so counter-posts cannot be drafted.'), h('ul', { class: 'moves' }, alerts.map(item)))
      : empty('No moves right now', 'Relay checks every hour for a post far above its account\u2019s usual engagement, a new offer, or a jump in posting rate.'),
  })
}

// ---------- Category view ----------
function mapModule({ themes, posts }, signal) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  const canvas = h('canvas', { class: 'orbit', role: 'img', 'aria-label': `${posts.length} analysed posts from the last 30 days, grouped around ${themes.length} themes. The table below lists the same numbers.` })
  const counts = new Map(themes.map((t) => [t.id, { comp: 0, own: 0, ratios: [] }]))
  let unsorted = 0
  for (const p of posts) {
    const c = counts.get(p.category_id)
    if (!c) {
      unsorted++
      continue
    }
    c[p.account_kind === 'channel' ? 'own' : 'comp']++
    if (p.ratio != null) c.ratios.push(p.ratio)
  }
  const med = (xs) => (xs.length ? xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null)
  const rows = themes.map((t) => ({ ...t, ...counts.get(t.id), median: med(counts.get(t.id).ratios) })).sort((a, b) => b.comp + b.own - (a.comp + a.own))
  const tableView = table(
    [
      { label: 'Theme', cell: (r) => h('span', { class: 'strong' }, r.label) },
      { label: 'Competitor posts', r: true, cell: (r) => fmt.n(r.comp) },
      { label: 'Your posts', r: true, cell: (r) => fmt.n(r.own) },
      { label: 'Typical engagement', r: true, hide: true, cell: (r) => (r.median == null ? '—' : r.median.toFixed(1) + '× usual') },
    ],
    rows,
    { empty: empty('No themes yet', null) },
  )
  if (!posts.length)
    return mod('Category view', { body: empty('Nothing analysed yet', 'Posts appear here once competitors are synced and Relay has analysed them.') })

  const placed = layout(posts, themes)
  const style = getComputedStyle(document.documentElement)
  const col = (name) => style.getPropertyValue(name).trim()
  const colours = { competitor: col('--accent'), channel: col('--good'), label: col('--ink-2'), rule: col('--rule'), unsorted: col('--ink-3') }
  let ay = 0.6,
    ax = -0.25,
    start = performance.now(),
    drag = null,
    frame = 0,
    shown = []
  const ctx = canvas.getContext('2d')
  const size = () => {
    const w = canvas.clientWidth || 600
    const hgt = canvas.clientHeight || 420
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (canvas.width !== Math.round(w * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(hgt * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    return { w, h: hgt, radius: Math.min(w, hgt) * 0.36 }
  }
  const draw = (now) => {
    const view = size()
    ctx.clearRect(0, 0, view.w, view.h)
    ctx.strokeStyle = colours.rule
    ctx.beginPath()
    ctx.arc(view.w / 2, view.h / 2, view.radius, 0, 2 * Math.PI)
    ctx.stroke()
    const t = reduce ? 1 : (now - start) / 2400
    const pts = placed.map((p, i) => {
      const local = reduce ? 1 : Math.max(0, Math.min(1, (t - p.delay) / 0.5))
      const at = rotate(churn(p.target, local), ay, ax)
      return { ...project(at, view), post: posts[i] }
    })
    pts.sort((a, b) => a.depth - b.depth)
    for (const p of pts) {
      const r = Math.max(1.5, Math.min(5, 1.5 + (p.post.ratio ?? 1))) * p.k
      ctx.globalAlpha = 0.35 + 0.55 * ((p.depth + 1) / 2)
      ctx.fillStyle = p.post.category_id ? colours[p.post.account_kind] || colours.competitor : colours.unsorted
      ctx.beginPath()
      ctx.arc(p.x, p.y, r, 0, 2 * Math.PI)
      ctx.fill()
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = colours.label
    ctx.font = '12px system-ui, sans-serif'
    ctx.textAlign = 'center'
    for (const th of themes) {
      const q = project(rotate(th.anchor, ay, ax), view)
      ctx.globalAlpha = 0.45 + 0.55 * ((q.depth + 1) / 2)
      ctx.fillText(th.label, q.x, q.y - 10 * q.k)
    }
    ctx.globalAlpha = 1
    shown = pts
    if (!reduce && !drag) ay += 0.002
    if (!signal.aborted) frame = requestAnimationFrame(draw)
  }
  canvas.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, ay, ax }
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointerup', () => (drag = null))
  canvas.addEventListener('pointercancel', () => (drag = null))
  canvas.addEventListener('pointerleave', () => tip(null))
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      ay = drag.ay + (e.clientX - drag.x) * 0.01
      ax = Math.max(-1.2, Math.min(1.2, drag.ax + (e.clientY - drag.y) * 0.01))
      return
    }
    const r = canvas.getBoundingClientRect()
    const p = nearest(shown, e.clientX - r.left, e.clientY - r.top)
    if (!p) return tip(null)
    const theme = themes.find((t) => t.id === p.post.category_id)
    tip(
      h('div', null, h('div', { class: 'th' }, '@' + (p.post.handle || '?') + ' · ' + (theme ? theme.label : 'Not sorted yet')), h('div', null, p.post.summary || ''), p.post.ratio != null && h('div', { class: 'tiny' }, p.post.ratio.toFixed(1) + '× the account\u2019s usual engagement')),
      e.clientX,
      e.clientY,
    )
  })
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame)
    tip(null)
  })
  requestAnimationFrame((now) => {
    start = now
    draw(now)
  })
  const legend = h(
    'div',
    { class: 'row wrap orbit-legend' },
    h('span', { class: 'small' }, h('i', { class: 'dot comp', 'aria-hidden': 'true' }), 'Competitor post'),
    h('span', { class: 'small' }, h('i', { class: 'dot own', 'aria-hidden': 'true' }), 'Your post'),
    h('span', { class: 'small' }, h('i', { class: 'dot none', 'aria-hidden': 'true' }), `Not sorted yet (${unsorted})`),
    h('span', { class: 'tiny faint' }, 'Drag to turn. Bigger dots did better for their account.'),
  )
  return mod('Category view', { meta: `${posts.length} posts, 30 days`, body: h('div', { class: 'stack' }, canvas, legend, tableView) })
}

// ---------- Gaps ----------
function gapsModule(g) {
  const rows = g.themes
  const body = !g.competitorAnalysed
    ? empty('No competitor posts analysed yet', 'Gaps show once tracked competitors’ posts are analysed.', h('a', { class: 'btn sm', href: '/competitors' }, 'Go to Competitors'))
    : h(
        'div',
        { class: 'stack' },
        !g.ownAnalysed && h('p', { class: 'small muted' }, 'None of your own posts are analysed yet, so every theme counts as uncovered.'),
        table(
          [
            { label: 'Theme', cell: (r) => h('span', { class: 'strong' }, r.label) },
            { label: 'Lift', r: true, cell: (r) => (r.lift == null ? h('span', { class: 'tiny faint', title: `${r.competitorPosts} posts from ${r.accounts} accounts; needs 5 from 2` }, 'too few') : r.lift.toFixed(1) + '×') },
            { label: 'Your share', r: true, cell: (r) => fmt.pct(r.ownShare * 100, 0) },
            { label: 'Gap', r: true, cell: (r) => (r.gap == null ? '—' : h('span', { class: r.gap >= 1.5 ? 'strong' : null }, r.gap.toFixed(1))) },
          ],
          rows,
        ),
      )
  return mod('Content gaps', { meta: 'Last 90 days', body })
}

// ---------- Themes ----------
function themesModule(cats, reload) {
  const set = async (c, status, b) => {
    await busy(b, () => put(`/intel/categories/${c.id}`, { status }))
    toast(status === 'active' ? `${c.label} is now a theme.` : status === 'retired' ? `${c.label} retired.` : 'Updated.')
    reload()
  }
  const label = { active: ['good', 'In use'], candidate: ['info', 'Proposed'], retired: ['warn', 'Retired'] }
  return mod('Themes', {
    meta: 'New ones are proposed weekly',
    body: table(
      [
        { label: 'Theme', cell: (c) => h('div', null, h('div', { class: 'strong' }, c.label), c.definition && h('div', { class: 'tiny faint' }, c.definition)) },
        { label: 'Posts', r: true, cell: (c) => fmt.n(c.posts) },
        { label: 'Status', cell: (c) => h('span', { class: 'st ' + label[c.status][0] }, label[c.status][1]) },
        {
          label: '',
          r: true,
          cell: (c) =>
            can('competitors.manage') &&
            (c.status === 'candidate'
              ? btn('Approve', { sm: true, onclick: (e) => set(c, 'active', e.currentTarget).catch(fail) })
              : c.status === 'active'
                ? btn('Retire', { sm: true, kind: 'ghost', onclick: (e) => set(c, 'retired', e.currentTarget).catch(fail) })
                : btn('Restore', { sm: true, kind: 'ghost', onclick: (e) => set(c, 'active', e.currentTarget).catch(fail) })),
        },
      ],
      cats,
      { empty: empty('No themes yet', 'Relay proposes themes weekly once posts are analysed.') },
    ),
  })
}

// ---------- Ask ----------
function askModule() {
  const q = textarea({ rows: 2, maxlength: 500, placeholder: 'Which festival posts did best for competitors this month?', 'aria-label': 'Question' })
  const out = h('div', { class: 'stack', 'aria-live': 'polite' })
  const run = async (b) => {
    const question = q.value.trim()
    if (!question) return
    const r = await busy(b, () => post('/intel/ask', { question }))
    if (!r) return
    const byRef = new Map(r.records.map((x) => [x.ref, x]))
    out.replaceChildren(
      h('p', null, r.answer),
      r.citations.length &&
        h(
          'ul',
          { class: 'cites small' },
          r.citations.map((c) => {
            const rec = byRef.get(c.ref)
            return h('li', null, h('span', { class: 'tiny faint' }, c.ref + ' '), c.permalink ? h('a', { href: c.permalink, target: '_blank', rel: 'noopener noreferrer' }, rec?.summary || 'Open post') : rec?.summary || '')
          }),
        ),
    )
  }
  const off = !can('ai.use') ? 'Your role cannot use AI features.' : !state.session.ai && 'AI features are turned off. Contact your administrator to turn them on.'
  return mod('Ask about competitors', {
    meta: off ? null : 'Answers cite the posts they rest on',
    body: off ? h('p', { class: 'small muted' }, off) : h('div', { class: 'stack' }, q, h('div', { class: 'row' }, btn('Ask', { kind: 'primary', onclick: (e) => run(e.currentTarget).catch(fail) })), out),
  })
}
