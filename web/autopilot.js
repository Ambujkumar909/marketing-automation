// The Autopilot page: one switch, what it still needs, what it is about to post, and every line it may use.
import { h, icon, can, get, post, put, fmt, btn, field, group, select, onSubmit, toast, fail, empty, mod, table, confirmBox, busy, statusMark } from './ui.js'

const hour = (n) => String(n).padStart(2, '0') + ':00'
const MIX = [[0, 'Single pictures only'], [20, 'Mostly single pictures'], [40, 'A bit of both'], [70, 'Mostly carousels'], [100, 'Carousels only']]
const PLACE = { making: ['info', 'Being made'], scheduled: ['info', 'Ready'], published: ['good', 'Published'], dropped: ['', 'Left out'], taken: ['', 'Taken over by a person'] }

export async function autopilot(view, { signal, nav }) {
  const d = await get('/autopilot', { signal })
  const edit = can('automation.manage')
  const reload = () => nav('/autopilot?keep=1')
  const blocked = d.need.filter((n) => n.must && !n.ok)
  const stop = d.on && can('content.approve') && btn('Stop now', { kind: 'danger', ic: 'stop', onclick: (e) => busy(e.currentTarget, async () => {
    const r = await post('/autopilot/stop')
    toast(r.cleared ? `Stopped. ${r.cleared} planned post${r.cleared === 1 ? ' was' : 's were'} removed.` : 'Stopped.')
    reload()
  }).catch(fail) })
  view.append(
    h('div', { class: 'pagehead' },
      h('div', null, h('h1', null, 'Autopilot'), h('p', { class: 'sub' }, 'Relay plans, makes, checks and publishes posts by itself, and answers simple comments. Nobody has to look.')),
      stop && h('div', { class: 'actions' }, stop)),
    status(d, blocked),
    h('div', { class: 'sheet' }, needs(d)),
    h('div', { class: 'sheet' }, settings(d, { edit, blocked, reload })),
    h('div', { class: 'sheet' }, places(d)),
    h('div', { class: 'sheet' }, photos(d)),
    h('div', { class: 'sheet' }, lines(d, { edit, reload })),
  )
}

function status(d, blocked) {
  const bar = (kind, ic, ...text) => h('div', { class: 'banner ' + kind, role: 'status' }, icon(ic, 'sm'), h('span', null, ...text))
  if (!d.on) return blocked.length ? bar('warn', 'alert', `Off. ${blocked.length} thing${blocked.length === 1 ? '' : 's'} to do before it can start.`) : bar('info', 'info', 'Off. Everything it needs is here, so you can turn it on.')
  if (d.stop) return bar('warn', 'stop', d.stop.reason, ' ', d.stop.resumes ? `It starts again by itself ${fmt.dateTime(d.stop.resumes)}.` : 'Please look at your last posts and Instagram first, then turn it on again below.')
  if (d.idle) return bar('warn', 'alert', `On, but waiting. ${d.idle}`)
  if (d.changed) return bar('warn', 'alert', 'On. Your names, photos, logo or products changed since you turned it on. It keeps to what you approved then, until you save the settings below again.')
  return bar('good', 'check', `On since ${fmt.dateTime(d.signedAt)}${d.signedBy ? `, turned on by ${d.signedBy}` : ''}.`)
}

function needs(d) {
  const left = d.need.filter((n) => !n.ok).length
  return mod('What it needs', {
    flush: true, meta: left ? `${left} left` : 'All done',
    body: h('div', { class: 'list' }, d.need.map((n) => {
      const text = h('div', { class: 'grow' }, h('div', { class: n.ok ? 'muted' : 'strong' }, n.text, n.until && ` It ends ${fmt.date(n.until, { day: 'numeric', month: 'short', year: 'numeric' })}.`))
      const mark = n.ok ? h('span', { class: 'st good' }, 'Done') : h('span', { class: 'st ' + (n.must ? 'bad' : 'warn') }, n.must ? 'Needed' : 'Better with it')
      return n.href && !n.ok ? h('a', { class: 'li click', href: n.href }, icon('right'), text, mark) : h('div', { class: 'li' }, icon(n.ok ? 'check' : 'alert'), text, mark)
    })),
  })
}

function settings(d, { edit, blocked, reload }) {
  const s = d.settings
  const mix = MIX.reduce((a, b) => (Math.abs(b[0] - s.carouselShare) < Math.abs(a[0] - s.carouselShare) ? b : a))[0]
  const perDay = select({ name: 'perDay', value: String(s.perDay), disabled: !edit }, [1, 2, 3, 4].map((n) => [String(n), n === 1 ? '1 post a day' : `${n} posts a day`]))
  const when = select({ name: 'when', value: s.times.length ? 'fixed' : 'best', disabled: !edit }, [['best', 'When your posts do best'], ['fixed', 'At times I choose']])
  const start = s.times.length ? s.times : [9, 18, 13, 21]
  const clocks = [0, 1, 2, 3].map((i) => select({ 'aria-label': `Time of post ${i + 1}`, value: String(start[i] ?? [9, 18, 13, 21][i]), disabled: !edit }, Array.from({ length: 24 }, (_, n) => [String(n), hour(n)])))
  const times = group('Times', h('div', { class: 'row wrap' }, clocks), 'times')
  const show = () => {
    times.hidden = when.value !== 'fixed'
    clocks.forEach((c, i) => (c.hidden = i >= Number(perDay.value)))
  }
  perDay.addEventListener('change', show)
  when.addEventListener('change', show)
  show()
  const products = d.products.map((p) => h('input', { type: 'checkbox', value: p.id, checked: p.on, disabled: !edit }))
  const replies = h('input', { type: 'checkbox', name: 'replies', checked: s.replies, disabled: !edit })
  return mod('Settings', {
    body: onSubmit(
      h('form', { class: 'stack' },
        h('div', { class: 'grid2' }, field('How many', perDay, { hint: 'Never more than this on one day.' }), field('Kind of post', select({ name: 'mix', value: String(mix), disabled: !edit }, MIX.map(([v, l]) => [String(v), l])))),
        field('Time of day', when, { hint: 'In your workspace time zone.' }),
        times,
        group('Products', products.length ? h('div', { class: 'row wrap' }, d.products.map((p, i) => h('label', { class: 'row' }, products[i], p.name))) : h('p', { class: 'small muted' }, 'No product has an approved photo yet.'), 'products'),
        h('label', { class: 'row' }, replies, 'Answer simple comments with my replies'),
        h('p', { class: 'small muted' }, d.closing ? `Every post ends with: ${d.closing}` : 'Posts have no closing line. You can add a call to action under Settings, Brand voice.'),
        edit && h('div', { class: 'row' }, btn(d.on ? 'Save and keep it on' : 'Turn on autopilot', { kind: 'primary', type: 'submit', disabled: !d.on && blocked.length > 0 }))),
      async (v) => {
        const n = Number(v.perDay)
        const body = { confirm: true, perDay: n, carouselShare: Number(v.mix), times: v.when === 'fixed' ? clocks.slice(0, n).map((c) => Number(c.value)) : [], replies: Boolean(replies.checked), products: products.filter((x) => x.checked).map((x) => x.value) }
        const ok = await confirmBox({
          title: d.on ? 'Save these settings?' : 'Turn on autopilot?',
          text: `Relay will publish up to ${n} post${n === 1 ? '' : 's'} a day on @${d.account} with nobody looking first${body.replies ? ', and answer simple comments with your replies' : ''}. It uses only the photos and lines on this page. You can stop it here at any time.${d.on ? ' Posts already planned are made again.' : ''}`,
          ok: d.on ? 'Save' : 'Turn on',
          check: 'I have looked at the photos and lines on this page and approve them.',
        })
        if (!ok) return
        await put('/autopilot', body)
        toast(d.on ? 'Saved.' : 'Autopilot is on.')
        reload()
      }),
  })
}

function places(d) {
  const mark = (r) => (r.status === 'scheduled' && r.postStatus && r.postStatus !== 'scheduled' ? statusMark(r.postStatus) : h('span', { class: 'st ' + PLACE[r.status][0] }, PLACE[r.status][1]))
  return mod('Posts', {
    flush: true,
    body: table([
      { label: 'When', cls: 'nowrap', cell: (r) => h('span', { class: 'small strong' }, fmt.dateTime(r.scheduledAt)) },
      { label: 'Post', cell: (r) => (r.caption ? h('span', { class: 'small anywhere' }, r.caption.split('\n')[0]) : h('span', { class: 'small muted anywhere' }, r.reason || '')) },
      { label: 'State', cell: mark },
      { label: '', cell: (r) => (r.permalink ? h('a', { href: r.permalink, target: '_blank', rel: 'noreferrer' }, 'Open') : r.postId ? h('a', { href: '/posts?post=' + r.postId }, 'See it') : null) },
    ], d.posts, { empty: h('div', { class: 'mb' }, empty('Nothing planned yet', 'Once autopilot is on, posts for today and tomorrow show here.')) }),
  })
}

function photos(d) {
  const card = (id, name, sub) => h('div', { class: 'mcard' }, h('div', { class: 'ph' }, h('img', { src: `/api/v1/assets/${id}/thumb`, alt: name, loading: 'lazy', decoding: 'async' })), h('div', { class: 'mt col' }, h('span', { class: 'clip small' }, name), sub && h('span', { class: 'tiny faint' }, sub)))
  return mod('Every photo it may use', {
    meta: `${d.photos.length} photo${d.photos.length === 1 ? '' : 's'}${d.logo ? ' and your logo' : ''}`,
    body: d.photos.length
      ? h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'To leave one out, remove it under Creator, Photos. New ones are used after you save the settings again.'), h('div', { class: 'mgrid' }, d.logo && card(d.logo, 'Logo'), d.photos.map((p) => card(p.id, p.shows, p.product))))
      : h('p', { class: 'small muted' }, 'No approved photos yet.'),
  })
}

function lines(d, { edit, reload }) {
  const boxes = []
  const save = btn('Save lines', { onclick: (e) => busy(e.currentTarget, async () => {
    const off = [...new Set(boxes.filter((b) => !b.el.checked).map((b) => b.text))]
    await put('/autopilot/lines', { off })
    toast(off.length ? `Saved. ${off.length} line${off.length === 1 ? ' is' : 's are'} never used.` : 'Saved. Every line may be used.')
    reload()
  }).catch(fail) })
  const total = d.lines.reduce((n, g) => n + g.parts.reduce((m, p) => m + p.lines.length, 0), 0)
  return mod('Everything it may say', {
    meta: `${total} lines, in ${{ english: 'English', hinglish: 'Hinglish', hindi: 'Hindi' }[d.language] || d.language}`,
    body: h('div', { class: 'stack' },
      h('p', { class: 'small muted' }, 'Posts are put together from these lines and your product names, and nothing else. Take the tick off a line you do not like, and it is never used. {p} is the product, {b} your brand. The language is set under Creator, Look.'),
      d.lines.map((g) => h('details', null, h('summary', { class: 'strong' }, g.title),
        h('div', { class: 'stack' }, g.parts.map((p) => h('div', { class: 'stack' }, h('div', { class: 'tiny faint' }, p.name), p.lines.map((l) => {
          const el = h('input', { type: 'checkbox', checked: !l.off, disabled: !edit })
          boxes.push({ el, text: l.text })
          return h('label', { class: 'row small' }, el, h('span', { class: 'anywhere' }, l.text))
        })))))),
      edit && h('div', { class: 'row' }, save)),
  })
}
