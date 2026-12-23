// Posts (week flowchart, list, approvals, composer) and campaigns.
import {
  h, icon, get, post, put, del, fmt, btn, mod, table, empty, drawer, state, can, statusMark, toast, fail, busy, field, input, textarea,
  select, group, onSubmit, formError, confirmBox, partsIn, zoned, dayKey, toLocalInput, fromLocalInput, zone, menu, statusLabel, statusIcon,
} from './ui.js'

let platformsCache
const platforms = async () => (platformsCache ||= get('/platforms').then((l) => Object.fromEntries(l.map((p) => [p.id, p]))))
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
// Most urgent first: a day in the phone picker has room for only three marks.
const STATUSES = ['failed', 'needs_review', 'pending_approval', 'publishing', 'scheduled', 'draft', 'published']
const SHORT = { instagram: 'IG', facebook: 'FB', threads: 'TH', mastodon: 'MA', bluesky: 'BS', linkedin: 'IN', x: 'X' }
const thumbUrl = (a) => (a.has_thumb ? `/api/v1/assets/${a.id}/thumb` : a.kind === 'image' ? `/api/v1/assets/${a.id}/file` : null)

// ---------- Posts page ----------
export async function posts(view, ctx) {
  const { q, signal, nav } = ctx
  const statusQ = q.get('status')
  const mode = q.get('view') || (statusQ ? 'list' : 'week')
  const [channels, plats] = await Promise.all([get('/channels', { signal }), platforms()])
  const go = (params) => {
    const u = new URLSearchParams(params)
    nav('/posts' + (u.toString() ? '?' + u : ''))
  }
  const seg = h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': 'View' },
    [['week', 'Week'], ['list', 'List'], ...(can('content.approve') ? [['approvals', 'Approvals']] : [])].map(([m, l]) => h('button', { type: 'button', 'aria-pressed': String(m === mode), onclick: () => go({ view: m }) }, l)),
  )
  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, 'Posts'), h('p', { class: 'sub' }, `Times shown in ${zone()}`)),
      h('div', { class: 'actions' }, can('content.create') && channels.length > 0 && btn('New post', { kind: 'primary', ic: 'plus', onclick: () => composer({ channels, plats, onDone: () => go({ view: mode, keep: 1 }) }) })),
    ),
  )
  if (!channels.length) {
    view.append(h('div', { class: 'sheet' }, h('div', { class: 'mod' }, empty('Connect a channel first', 'Posts are planned per channel. Connect Instagram, LinkedIn, X, Threads, Facebook, Mastodon or Bluesky.', can('channels.manage') && h('a', { class: 'btn primary', href: '/channels' }, icon('plug'), 'Connect a channel')))))
    return
  }
  view.append(h('div', { class: 'rangebar' }, seg))
  const reload = () => go({ ...Object.fromEntries(q), keep: 1, post: '', new: '' })
  const openPost = (id) => postDrawer(id, { channels, plats, onDone: () => (reload(), ctx.refreshCounts?.()) })

  if (mode === 'week') await weekBoard(view, { q, signal, channels, openPost, go })
  else if (mode === 'approvals') await approvals(view, { signal, openPost, refresh: () => (reload(), ctx.refreshCounts?.()) })
  else await listView(view, { q, signal, openPost, go, statusQ })

  if (q.get('post')) openPost(q.get('post'))
  if (q.get('new') && can('content.create')) composer({ channels, plats, onDone: reload })
}

async function weekBoard(view, { q, signal, channels, openPost, go }) {
  const now = new Date()
  const p = partsIn(now)
  const offset = Number(q.get('week') || 0)
  const mondayShift = (p.dow + 6) % 7
  const days = Array.from({ length: 7 }, (_, i) => zoned(p.y, p.m, p.d - mondayShift + i + offset * 7))
  const end = zoned(p.y, p.m, p.d - mondayShift + 7 + offset * 7)
  // the pending count covers every week, so the phone banner cannot miss a post outside this one
  const [list, counts] = await Promise.all([get(`/posts?from=${days[0].toISOString()}&to=${end.toISOString()}`, { signal }), get('/counts', { signal }).catch(() => ({}))])
  const todayKey = dayKey(now)
  const byCell = new Map()
  for (const x of list) {
    const k = x.channel_id + '|' + dayKey(x.scheduled_at || x.published_at || x.created_at)
    byCell.has(k) ? byCell.get(k).push(x) : byCell.set(k, [x])
  }
  for (const arr of byCell.values()) arr.sort((a, b) => new Date(a.scheduled_at || a.created_at) - new Date(b.scheduled_at || b.created_at))
  const label = `${fmt.date(days[0], { day: 'numeric', month: 'short' })} – ${fmt.date(days[6], { day: 'numeric', month: 'short', year: 'numeric' })}`
  const flow = h('div', { class: 'flow' })
  flow.append(h('div', { class: 'fh' }, h('span', { class: 'chn' }, 'Channel')))
  days.forEach((d) => flow.append(h('div', { class: 'fh' + (dayKey(d) === todayKey ? ' today' : '') }, fmt.date(d, { weekday: 'short' }), h('small', null, fmt.date(d, { day: 'numeric', month: 'short' })))))
  const cellsByDay = days.map(() => [])
  for (const c of channels) {
    flow.append(h('div', { class: 'ch', title: `${c.label} · @${c.handle}` }, h('span', { class: 'avatar', 'aria-hidden': 'true' }, SHORT[c.platform] || c.label.slice(0, 2)), h('div', { class: 'chn' }, h('div', { class: 'clip' }, '@' + c.handle), h('div', { class: 'tiny faint' }, c.label))))
    days.forEach((d, i) => {
      const key = dayKey(d)
      const items = byCell.get(c.id + '|' + key) || []
      const cell = h(
        'div',
        { class: 'cell' + (key < todayKey ? ' past' : key === todayKey ? ' today' : ''), dataset: { ch: `${c.label} · @${c.handle}` } },
        items.map((x) =>
          h(
            'button',
            { class: 'flight ' + x.status, type: 'button', onclick: () => openPost(x.id), 'aria-label': `${x.status.replace('_', ' ')} post at ${fmt.time(x.scheduled_at || x.published_at)}: ${x.caption?.slice(0, 80) || 'no caption'}` },
            h('span', { class: 'ft' }, icon(statusIcon(x.status)), fmt.time(x.scheduled_at || x.published_at || x.created_at), h('span', { class: 'fw' }, statusLabel(x.status))),
            h('span', { class: 'fc' }, x.caption?.split('\n')[0] || 'No caption'),
          ),
        ),
      )
      cellsByDay[i].push(cell)
      flow.append(cell)
    })
  }
  // Phone: one day at a time; default to today when in view.
  let active = Math.max(0, days.findIndex((d) => dayKey(d) === todayKey))
  const pick = h('div', { class: 'daypick', role: 'group', 'aria-label': 'Day' })
  const setDay = (i) => {
    active = i
    cellsByDay.forEach((cells, j) => cells.forEach((c) => c.classList.toggle('on', j === i)))
    pick.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)))
  }
  days.forEach((d, i) => {
    const found = channels.flatMap((c) => byCell.get(c.id + '|' + dayKey(d)) || []).map((x) => x.status)
    const kinds = STATUSES.filter((s) => found.includes(s))
    const said = kinds.length ? kinds.map((s) => `${statusLabel(s)}: ${found.filter((x) => x === s).length}`).join(', ') : 'no posts'
    pick.append(h('button', { type: 'button', onclick: () => setDay(i) }, fmt.date(d, { weekday: 'narrow' }), h('b', null, fmt.date(d, { day: 'numeric' })), h('span', { class: 'dots' }, kinds.slice(0, 3).map((s) => icon(statusIcon(s), s))), h('span', { class: 'sr' }, said)))
  })
  setDay(active)
  const legend = h(
    'div',
    { class: 'flow-key tiny muted hide-sm' },
    ['scheduled', 'pending_approval', 'draft', 'publishing', 'published', 'failed', 'needs_review'].map((s) => h('span', { class: 'row' }, h('span', { class: 'flight ' + s, 'aria-hidden': 'true' }, icon(statusIcon(s))), statusLabel(s))),
  )
  const waiting = list.filter((x) => x.status === 'pending_approval').length
  if (counts.approvals)
    view.append(
      h('div', { class: 'banner warn show-sm' }, icon('hourglass', 'sm'), h('span', null, `${counts.approvals} post${counts.approvals === 1 ? ' is' : 's are'} awaiting approval.`), h('a', { class: 'btn', href: can('content.approve') ? '/posts?view=approvals' : '/posts?status=pending_approval' }, can('content.approve') ? 'Open Approvals' : 'See them')),
    )
  view.append(
    h(
      'div',
      { class: 'sheet' },
      h(
        'section',
        { class: 'mod' },
        h(
          'header',
          { class: 'mh' },
          btn('', { kind: 'ghost', sm: true, ic: 'left', title: 'Previous week', onclick: () => go({ view: 'week', week: offset - 1 }) }),
          h('h2', { class: 'nowrap' }, label),
          btn('', { kind: 'ghost', sm: true, ic: 'right', title: 'Next week', onclick: () => go({ view: 'week', week: offset + 1 }) }),
          offset !== 0 && btn('This week', { sm: true, onclick: () => go({ view: 'week' }) }),
          h('span', { class: 'meta hide-sm' }, `${list.length} post${list.length === 1 ? '' : 's'}${waiting ? ` · ${waiting} awaiting approval` : ''}`),
        ),
        pick,
        h('div', { class: 'flow-wrap' }, flow),
        legend,
      ),
    ),
  )
}

const FILTERS = [
  ['', 'All'],
  ['draft', 'Drafts'],
  ['pending_approval', 'Awaiting approval'],
  ['scheduled', 'Scheduled'],
  ['published', 'Published'],
  ['attention', 'Needs attention'],
]
async function listView(view, { signal, openPost, go, statusQ }) {
  const status = FILTERS.some(([s]) => s === statusQ) ? statusQ || '' : ''
  const list = await get('/posts' + (status ? '?status=' + status : ''), { signal })
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Status' }, FILTERS.map(([s, l]) => h('button', { type: 'button', 'aria-pressed': String(s === status), onclick: () => go({ view: 'list', status: s }) }, l)))
  view.append(
    h('div', { class: 'rangebar' }, seg),
    h(
      'div',
      { class: 'sheet' },
      mod(null, {
        flush: true,
        body: h(
          'div',
          null,
          table(
            [
              { label: 'Post', cls: 'cap', cell: (p) => h('div', null, h('div', { class: 'clip' }, p.caption?.split('\n')[0] || 'No caption'), h('div', { class: 'tiny faint clip' }, `${fmt.platform(p.platform)} · @${p.handle}${p.created_by_name ? ' · ' + p.created_by_name : ''}`)) },
              { label: 'When', cell: (p) => h('div', { class: 'nowrap' }, h('div', { class: 'strong' }, fmt.date(p.scheduled_at || p.published_at || p.created_at, { day: 'numeric', month: 'short' })), h('div', { class: 'tiny faint' }, p.scheduled_at || p.published_at ? fmt.time(p.scheduled_at || p.published_at) : 'No time')) },
              { label: 'Status', cell: (p) => statusMark(p.status) },
            ],
            list,
            { onRow: (p) => openPost(p.id), empty: h('div', { class: 'mb' }, empty(status ? 'No posts with this status' : 'No posts yet', status === 'attention' ? 'Failed and unconfirmed posts appear here so nothing silently goes missing.' : 'Create a post or generate a campaign sequence.')) },
          ),
        ),
      }),
    ),
  )
}

async function approvals(view, { signal, openPost, refresh }) {
  const list = await get('/posts?status=pending_approval', { signal })
  view.append(
    h(
      'div',
      { class: 'sheet' },
      mod('Awaiting approval', {
        flush: true,
        meta: list.length ? String(list.length) : null,
        body: list.length
          ? h(
              'div',
              { class: 'list appr' },
              list.map((p) =>
                h(
                  'div',
                  { class: 'li' },
                  h(
                    'button',
                    { type: 'button', class: 'grow plain', onclick: () => openPost(p.id) },
                    h('div', { class: 'row' }, h('span', { class: 'strong' }, fmt.dateTime(p.scheduled_at)), h('span', { class: 'faint tiny' }, `${fmt.platform(p.platform)} · @${p.handle} · by ${p.created_by_name || 'unknown'}`)),
                    h('div', { class: 'small muted clamp2' }, p.caption || 'No caption'),
                  ),
                  btn('Reject', { sm: true, onclick: () => reject(p.id, refresh) }),
                  btn('Approve', { sm: true, kind: 'primary', ic: 'check', onclick: (e) => busy(e.currentTarget, () => post(`/posts/${p.id}/approve`)).then(() => (toast('Approved and scheduled.'), refresh())).catch(fail) }),
                ),
              ),
            )
          : h('div', { class: 'mb' }, empty('Nothing to approve', 'Posts submitted by creators wait here until a manager approves them.')),
      }),
    ),
  )
}

async function reject(id, done) {
  const note = await confirmBox({ title: 'Send back to the author', ok: 'Send back', note: { label: 'What should change?', required: true, placeholder: 'For example: add the price and shorten the first line.' } })
  if (!note) return
  try {
    await post(`/posts/${id}/reject`, { note })
    toast('Sent back with your note.')
    done()
  } catch (e) {
    fail(e)
  }
}

// ---------- Post drawer ----------
export async function postDrawer(id, { channels, plats, onDone } = {}) {
  const dr = drawer('Post')
  dr.body.append(h('div', { class: 'stack' }, h('div', { class: 'sk' }), h('div', { class: 'sk' })))
  let p
  try {
    p = await get('/posts/' + id)
    channels ||= await get('/channels')
    plats ||= await platforms()
  } catch (e) {
    return dr.body.replaceChildren(empty('This post could not load', e.message))
  }
  dr.heading.textContent = `${fmt.platform(p.platform)} post`
  const run = (fn, msg) => async (e) => {
    try {
      await busy(e.currentTarget, fn)
      toast(msg)
      dr.close()
      onDone?.()
    } catch (err) {
      fail(err)
    }
  }
  const facts = h(
    'div',
    { class: 'facts' },
    h('div', null, h('span', null, 'Status'), h('b', null, statusMark(p.status))),
    h('div', null, h('span', null, 'Channel'), h('b', { class: 'clip' }, '@' + p.handle)),
    h('div', null, h('span', null, p.published_at ? 'Published' : 'Scheduled'), h('b', null, p.published_at || p.scheduled_at ? fmt.dateTime(p.published_at || p.scheduled_at) : '—')),
    h('div', null, h('span', null, 'Author'), h('b', { class: 'clip' }, p.created_by_name || '—')),
  )
  dr.body.replaceChildren(
    h(
      'div',
      { class: 'stack loose' },
      facts,
      p.review_note && h('div', { class: 'banner warn' }, icon('msg', 'sm'), h('span', null, 'Reviewer note: ', p.review_note)),
      p.error && h('div', { class: 'form-error' }, icon('stop', 'sm'), h('span', null, p.error)),
      p.status === 'needs_review' && h('div', { class: 'banner warn' }, icon('alert', 'sm'), h('span', null, 'The network did not confirm this post. Check the channel before retrying, so it is not published twice.')),
      h('div', { class: 'stack tight' }, h('span', { class: 'label' }, 'Caption'), h('div', { class: 'quote' }, p.caption || 'No caption')),
      p.asset_id && h('div', { class: 'stack tight' }, h('span', { class: 'label' }, 'Media'), h('div', { class: 'row' }, p.asset_kind === 'image' ? h('img', { src: `/api/v1/assets/${p.asset_id}/thumb`, alt: '', width: 96, height: 96, loading: 'lazy', onerror: (e) => (e.target.src = `/api/v1/assets/${p.asset_id}/file`) }) : icon('image', 'lg'), h('span', null, p.asset_title || 'Media'))),
      p.permalink && h('a', { href: p.permalink, target: '_blank', rel: 'noopener noreferrer', class: 'btn' }, icon('external'), 'View on ' + fmt.platform(p.platform)),
    ),
  )
  const approver = can('content.approve')
  const author = can('content.create')
  const acts = []
  const editable = ['draft', 'pending_approval', 'failed'].includes(p.status) || (p.status === 'scheduled' && approver)
  if (editable && author) acts.push(btn('Edit', { ic: 'pencil', onclick: () => (dr.close(true), composer({ channels, plats, post: p, onDone })) }))
  if (['draft', 'failed'].includes(p.status) && author) acts.push(btn('Delete', { kind: 'danger', ic: 'trash', onclick: async ({ currentTarget }) => (await confirmBox({ title: 'Delete this post?', text: 'This cannot be undone.', ok: 'Delete', danger: true })) && run(() => del('/posts/' + p.id), 'Post deleted.')({ currentTarget }) }))
  if (p.status === 'draft' && !approver && author) acts.push(btn('Submit for approval', { kind: 'primary', ic: 'send', onclick: run(() => post(`/posts/${p.id}/submit`), 'Submitted for approval.') }))
  if (['draft', 'pending_approval'].includes(p.status) && approver) {
    if (p.status === 'pending_approval') acts.push(btn('Reject', { onclick: () => reject(p.id, () => (dr.close(), onDone?.())) }))
    acts.push(btn('Approve and schedule', { kind: 'primary', ic: 'check', onclick: run(() => post(`/posts/${p.id}/approve`), 'Approved and scheduled.') }))
  }
  if (p.status === 'scheduled' && approver) acts.push(btn('Move to drafts', { ic: 'pause', onclick: run(() => post(`/posts/${p.id}/unschedule`), 'Moved back to drafts.') }))
  if (p.status === 'failed' && approver) acts.push(btn('Retry now', { kind: 'primary', ic: 'refresh', onclick: run(() => post(`/posts/${p.id}/retry`), 'Queued for publishing.') }))
  if (p.status === 'needs_review' && approver) {
    acts.push(
      btn('It was published', {
        onclick: async () => {
          const link = await confirmBox({ title: 'Mark as published', text: 'Paste the post link so analytics can match it. Leave empty if you do not have it.', ok: 'Mark published', note: { label: 'Post link (optional)', placeholder: 'https://' } })
          if (link === false) return
          try {
            await post(`/posts/${p.id}/mark-published`, link ? { permalink: link } : {})
            toast('Marked as published.')
            dr.close()
            onDone?.()
          } catch (e) {
            fail(e)
          }
        },
      }),
      btn('Retry', {
        kind: 'primary',
        ic: 'refresh',
        onclick: async () => {
          const ok = await confirmBox({ title: 'Retry this post?', check: `I checked @${p.handle} and this post is not there.`, ok: 'Retry' })
          if (!ok) return
          try {
            await post(`/posts/${p.id}/retry`, { confirmNotPublished: true })
            toast('Queued for publishing.')
            dr.close()
            onDone?.()
          } catch (e) {
            fail(e)
          }
        },
      }),
    )
  }
  if (acts.length) {
    dr.foot.hidden = false
    dr.foot.append(...acts)
  }
}

// ---------- Composer ----------
export async function composer({ channels, plats, post: existing, campaignId, onDone }) {
  plats ||= await platforms()
  const dr = drawer(existing ? 'Edit post' : 'New post', { wide: true })
  const approver = can('content.approve')
  const active = channels.filter((c) => c.status === 'active' || c.id === existing?.channel_id)
  const chosen = new Set(existing ? [existing.channel_id] : active.length === 1 ? [active[0].id] : [])
  let assetId = existing?.asset_id || null
  let campaigns = []
  try {
    campaigns = await get('/campaigns')
  } catch {}

  // An unsaved new post outlives a crash, a closed tab or an expired sign-in. Cleared once saved or signed out.
  const draftKey = 'relay.draft.' + state.session.org.id + '.' + state.session.user.id
  const keep = (text) => {
    if (existing) return
    try {
      text ? localStorage.setItem(draftKey, text) : localStorage.removeItem(draftKey)
    } catch {}
  }
  const cap = textarea({ name: 'caption', 'aria-label': 'Caption', rows: 7, maxlength: 5000, value: existing ? existing.caption || '' : localStorage.getItem(draftKey) || '', placeholder: 'Write the post. The first line is what people see in the feed.' })
  const counter = h('div', { class: 'counter' })
  const limitFor = () => Math.min(...[...chosen].map((id) => plats[channels.find((c) => c.id === id)?.platform]?.limit || 5000), 5000)
  const count = () => {
    const lim = limitFor()
    const n = [...cap.value].length
    counter.textContent = `${n} / ${lim}`
    counter.classList.toggle('over', n > lim)
    keep(cap.value)
  }
  cap.addEventListener('input', count)

  const chips = h(
    'div',
    { class: 'chips', role: 'group', 'aria-label': 'Channels' },
    active.map((c) => {
      const cb = h('input', { type: 'checkbox', value: c.id, checked: chosen.has(c.id), disabled: !!existing })
      cb.onchange = () => (cb.checked ? chosen.add(c.id) : chosen.delete(c.id), count(), mediaHint())
      return h('label', { class: 'chip' }, cb, c.label, h('span', { class: 'faint' }, '@' + c.handle))
    }),
  )
  const hint = h('p', { class: 'tiny faint' })
  const mediaHint = () => {
    const need = [...chosen].map((id) => channels.find((c) => c.id === id)).filter((c) => plats[c?.platform]?.needsMedia)
    hint.textContent = need.length && !assetId ? `${need.map((c) => c.label).join(', ')} need${need.length === 1 ? 's' : ''} an image or video.` : ''
  }

  const mediaBox = h('div', { class: 'row wrap' })
  const drawMedia = (a) => {
    mediaBox.replaceChildren(
      a
        ? h('div', { class: 'row' }, a.kind === 'image' || a.asset_kind === 'image' ? h('img', { src: `/api/v1/assets/${a.id}/thumb`, alt: '', width: 64, height: 64, onerror: (e) => (e.target.src = `/api/v1/assets/${a.id}/file`) }) : icon('image', 'lg'), h('span', { class: 'strong clip' }, a.title || a.asset_title || 'Media'), btn('Remove', { sm: true, kind: 'ghost', onclick: () => ((assetId = null), drawMedia(null), mediaHint()) }))
        : '',
      btn(a ? 'Change media' : 'Add media', { sm: true, ic: 'image', onclick: () => pickAsset((x) => ((assetId = x.id), drawMedia(x), mediaHint())) }),
    )
  }
  drawMedia(existing?.asset_id ? { id: existing.asset_id, title: existing.asset_title, kind: existing.asset_kind } : null)

  const when = input({ type: 'datetime-local', name: 'when', 'aria-label': 'Publish at', value: toLocalInput(existing?.scheduled_at) })
  const suggest = btn('Best slot', {
    sm: true,
    ic: 'compass',
    title: 'Use the next recommended slot from the planner',
    onclick: async (e) => {
      try {
        await busy(e.currentTarget, async () => {
          const plans = await get('/planner')
          const ch = channels.find((c) => chosen.has(c.id))
          const plan = plans.find((p) => p.platform === ch?.platform) || plans[0]
          if (!plan?.slots?.length) return toast('The planner needs measured posts first.', { bad: true })
          when.value = toLocalInput(nextSlot(plan.slots))
        })
      } catch (err) {
        fail(err)
      }
    },
  })
  const campSel = select({ name: 'campaignId', value: existing?.campaign_id || campaignId || '' }, [['', 'No campaign'], ...campaigns.map((c) => [c.id, c.name])])
  campSel.disabled = !!existing

  // AI writer
  const aiBox = h('div', { class: 'stack tight' })
  if (state.session.ai && can('ai.use')) {
    const goal = input({ 'aria-label': 'Goal for the AI draft', placeholder: 'Goal, for example: launch peri-peri flavour, drive orders', maxlength: 300 })
    const out = h('div')
    aiBox.append(
      h('span', { class: 'label' }, 'Write with AI'),
      h(
        'div',
        { class: 'row' },
        goal,
        btn('Draft', {
          ic: 'wand',
          onclick: async (e) => {
            const ch = channels.find((c) => chosen.has(c.id))
            if (!ch) return toast('Choose a channel first.', { bad: true })
            if (!goal.value.trim()) return goal.focus()
            try {
              await busy(e.currentTarget, async () => {
                const r = await post('/ai/caption', { goal: goal.value.trim(), platform: ch.platform, ...(assetId ? { assetId } : {}) })
                cap.value = r.caption
                count()
                out.replaceChildren(
                  h(
                    'div',
                    { class: 'banner' + (r.review?.pass ? '' : ' warn') },
                    icon(r.review?.pass ? 'check' : 'alert', 'sm'),
                    h('div', { class: 'stack tight' }, h('span', null, r.review?.pass ? 'Passed the brand review.' : 'Review flagged: ' + (r.review?.reason || 'check before approving')), r.angle && h('span', { class: 'small muted' }, 'Angle: ' + r.angle), r.hypothesis && h('span', { class: 'small muted' }, 'Hypothesis: ' + r.hypothesis)),
                  ),
                )
              })
            } catch (err) {
              fail(err)
            }
          },
        }),
      ),
      out,
    )
  }

  const form = h(
    'form',
    { class: 'stack loose' },
    group('Channels', chips, 'channelIds'),
    aiBox.childNodes.length ? aiBox : null,
    h('div', { class: 'field', dataset: { field: 'caption' } }, h('div', { class: 'row' }, h('span', { class: 'label' }, 'Caption'), h('span', { class: 'spacer' }), counter), cap, Object.assign(h('span', { class: 'err', role: 'alert' }), { hidden: true })),
    h('div', { class: 'field', dataset: { field: 'assetId' } }, h('span', { class: 'label' }, 'Media'), mediaBox, hint),
    h('div', { class: 'grid2' }, h('div', { class: 'field', dataset: { field: 'scheduledAt' } }, h('div', { class: 'row' }, h('span', { class: 'label' }, `Publish at (${zone()})`), h('span', { class: 'spacer' }), suggest), when, Object.assign(h('span', { class: 'err', role: 'alert' }), { hidden: true })), field('Campaign', campSel)),
  )
  dr.body.append(form)
  count()
  mediaHint()

  const submit = (action) => async (e) => {
    formError(form, null)
    const scheduledAt = fromLocalInput(when.value)
    try {
      await busy(e.currentTarget, async () => {
        if (existing) {
          await put('/posts/' + existing.id, { version: existing.version, caption: cap.value, assetId, scheduledAt: scheduledAt?.toISOString() || null })
          if (action === 'submit' && existing.status === 'draft') await post(`/posts/${existing.id}/submit`)
          if (action === 'schedule' && ['draft', 'pending_approval'].includes(existing.status)) await post(`/posts/${existing.id}/approve`)
        } else {
          await post('/posts', { action, channelIds: [...chosen], caption: cap.value, assetId, scheduledAt: scheduledAt?.toISOString() || null, campaignId: campSel.value || null })
        }
      })
      keep('')
      toast({ draft: 'Draft saved.', submit: 'Submitted for approval.', schedule: 'Scheduled.', publish_now: 'Publishing now.' }[action])
      dr.close()
      onDone?.()
    } catch (err) {
      if (err.status === 409) err.message = 'Someone else changed this post. Close and reopen it to see the latest version.'
      formError(form, err)
      dr.body.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }
  dr.foot.hidden = false
  dr.foot.append(btn(existing ? 'Save' : 'Save draft', { onclick: submit('draft') }))
  if (approver) {
    if (!existing) dr.foot.append(btn('Publish now', { onclick: async ({ currentTarget }) => (await confirmBox({ title: 'Publish immediately?', text: 'The post goes live on the selected channels within a minute.', ok: 'Publish now' })) && submit('publish_now')({ currentTarget }) }))
    dr.foot.append(btn(existing?.status === 'scheduled' ? 'Save and keep scheduled' : 'Schedule', { kind: 'primary', ic: 'clock', onclick: submit(existing?.status === 'scheduled' ? 'draft' : 'schedule') }))
  } else dr.foot.append(btn('Submit for approval', { kind: 'primary', ic: 'send', onclick: submit('submit') }))
}

// Next occurrence of any planner slot in the workspace zone.
function nextSlot(slots) {
  const now = Date.now() + 15 * 60_000
  const p = partsIn(new Date())
  let best
  for (let add = 0; add < 8; add++)
    for (const s of slots) {
      const dd = zoned(p.y, p.m, p.d + add)
      const dow = partsIn(dd).dow
      if (dow !== s.dow) continue
      const t = zoned(p.y, p.m, p.d + add, s.hour + 1, 0)
      if (t > now && (!best || t < best)) best = t
    }
  return best
}

async function pickAsset(onPick) {
  const dr = drawer('Choose media', { wide: true, over: true })
  let list
  try {
    list = await get('/assets')
  } catch (e) {
    return dr.body.append(empty('Media could not load', e.message))
  }
  if (!list.length) return dr.body.append(empty('Your library is empty', 'Upload images or videos in Media first.', h('a', { class: 'btn primary', href: '/media', onclick: () => dr.close() }, 'Open media')))
  dr.body.append(
    h(
      'div',
      { class: 'sheet' },
      h(
        'div',
        { class: 'mgrid' },
        list.map((a) => {
          const url = thumbUrl(a)
          return h('div', { class: 'mcard' }, h('div', { class: 'ph' }, url ? h('img', { src: url, alt: '', loading: 'lazy' }) : icon('image', 'lg')), h('div', { class: 'mt' }, h('span', { class: 'clip small strong' }, a.title)), h('button', { class: 'pick', type: 'button', 'aria-label': 'Use ' + a.title, onclick: () => (dr.close(), onPick(a)) }))
        }),
      ),
    ),
  )
}

// ---------- Campaigns ----------
export async function campaigns(view, { q, signal, nav }) {
  const list = await get('/campaigns', { signal })
  const reload = () => nav('/campaigns?keep=1')
  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, 'Campaigns'), h('p', { class: 'sub' }, 'Group posts around an offer, tag links for attribution, and see return on budget.')),
      h('div', { class: 'actions' }, can('campaigns.manage') && btn('New campaign', { kind: 'primary', ic: 'plus', onclick: () => campaignForm(null, reload) })),
    ),
  )
  view.append(
    h(
      'div',
      { class: 'sheet' },
      mod(null, {
        cls: 'camp',
        flush: true,
        body: table(
          [
            { label: 'Campaign', cls: 'cap', cell: (c) => h('div', { class: 'anywhere' }, h('div', { class: 'strong' }, c.name), h('div', { class: 'tiny faint clip' }, c.offer || c.goal || '')) },
            { label: 'Status', hide: true, cell: (c) => statusMark(c.status) },
            { label: 'Posts', r: true, cell: (c) => h('span', { title: `${c.drafts} drafts, ${c.scheduled} scheduled, ${c.published} published` }, `${c.published}/${c.posts}`) },
            { label: 'Engagement', r: true, hide: true, cell: (c) => fmt.compact(c.interactions) },
            { label: 'Leads', r: true, cell: (c) => fmt.n(c.leads) },
            { label: 'Revenue', r: true, cell: (c) => fmt.moneyCompact(c.revenue) },
            { label: 'ROI', r: true, hide: true, cell: (c) => (c.budget > 0 ? h('span', { class: c.revenue >= c.budget ? 'delta up' : 'delta down' }, fmt.pct(((c.revenue - c.budget) / c.budget) * 100, 0)) : '—') },
          ],
          list,
          {
            onRow: (c) => campaignDrawer(c, reload),
            empty: h('div', { class: 'mb' }, empty('No campaigns yet', 'A campaign turns one offer into a sequence of posts at the planner’s best times, with tracked links.', can('campaigns.manage') && btn('New campaign', { kind: 'primary', ic: 'plus', onclick: () => campaignForm(null, reload) }))),
          },
        ),
      }),
    ),
  )
  if (q.get('new') && can('campaigns.manage')) campaignForm(null, reload)
}

function campaignForm(c, done) {
  const dr = drawer(c ? 'Edit campaign' : 'New campaign')
  const dateVal = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '')
  const form = onSubmit(
    h(
      'form',
      { class: 'stack' },
      field('Name', input({ name: 'name', required: true, maxlength: 150, value: c?.name || '' })),
      field('Offer', input({ name: 'offer', maxlength: 300, value: c?.offer || '', placeholder: 'What you are promoting' })),
      field('Goal', input({ name: 'goal', maxlength: 300, value: c?.goal || '', placeholder: 'For example: 200 orders in March' })),
      field('Landing page', input({ name: 'link', type: 'url', maxlength: 2000, value: c?.link || '', placeholder: 'https://' }), { hint: 'Generated posts get UTM tags so leads and revenue attribute back here.' }),
      h('div', { class: 'grid2' }, field(`Budget (${state.session.org.currency})`, input({ name: 'budget', type: 'number', min: 0, step: '0.01', value: c?.budget ?? '' })), c ? field('Status', select({ name: 'status', value: c.status }, [['active', 'Active'], ['paused', 'Paused'], ['completed', 'Completed']])) : h('span')),
      h('div', { class: 'grid2' }, field('Starts', input({ name: 'startsAt', type: 'date', value: dateVal(c?.starts_at) })), field('Ends', input({ name: 'endsAt', type: 'date', value: dateVal(c?.ends_at) }))),
      btn(c ? 'Save campaign' : 'Create campaign', { kind: 'primary', type: 'submit' }),
    ),
    async (v) => {
      const body = { ...v, budget: v.budget === '' ? null : Number(v.budget), link: v.link || null, startsAt: v.startsAt || null, endsAt: v.endsAt || null }
      if (c) await put('/campaigns/' + c.id, body)
      else await post('/campaigns', body)
      toast(c ? 'Campaign saved.' : 'Campaign created.')
      dr.close()
      done()
    },
  )
  dr.body.append(form)
}

async function campaignDrawer(c, done) {
  const dr = drawer(c.name, { wide: true })
  const [list, channels, assets] = await Promise.all([get('/posts?campaign=' + c.id), get('/channels'), get('/assets').catch(() => [])])
  const roi = c.budget > 0 ? ((c.revenue - c.budget) / c.budget) * 100 : null
  dr.body.append(
    h(
      'div',
      { class: 'stack loose' },
      h(
        'div',
        { class: 'facts' },
        h('div', null, h('span', null, 'Posts'), h('b', null, `${c.published}/${c.posts}`)),
        h('div', null, h('span', null, 'Engagement'), h('b', null, fmt.compact(c.interactions))),
        h('div', null, h('span', null, 'Leads'), h('b', null, fmt.n(c.leads))),
        h('div', null, h('span', null, 'Revenue'), h('b', null, fmt.moneyCompact(c.revenue))),
        h('div', null, h('span', null, 'Budget'), h('b', null, c.budget ? fmt.moneyCompact(c.budget) : '—')),
        h('div', null, h('span', null, 'Return'), h('b', null, roi == null ? '—' : fmt.pct(roi, 0))),
      ),
      c.link && h('p', { class: 'small' }, 'Landing page: ', h('a', { href: c.link, target: '_blank', rel: 'noopener noreferrer' }, c.link)),
    ),
  )
  if (can('campaigns.manage') && channels.some((x) => x.status === 'active')) {
    const chosen = new Set()
    const chosenAssets = new Set()
    const chips = h('div', { class: 'chips' }, channels.filter((x) => x.status === 'active').map((ch) => {
      const cb = h('input', { type: 'checkbox', value: ch.id })
      cb.onchange = () => (cb.checked ? chosen.add(ch.id) : chosen.delete(ch.id))
      return h('label', { class: 'chip' }, cb, ch.label, h('span', { class: 'faint' }, '@' + ch.handle))
    }))
    const assetChips = assets.length
      ? h('div', { class: 'chips' }, assets.slice(0, 40).map((a) => {
          const cb = h('input', { type: 'checkbox', value: a.id })
          cb.onchange = () => (cb.checked ? chosenAssets.add(a.id) : chosenAssets.delete(a.id))
          return h('label', { class: 'chip' }, cb, h('span', { class: 'clip' }, a.title))
        }))
      : h('p', { class: 'small faint' }, 'No media in the library. Image-only networks need media.')
    const form = h(
      'form',
      { class: 'stack' },
      h('p', { class: 'small muted' }, 'Creates drafts at the planner’s recommended times, rotating through the media you pick. Every link gets UTM tags for this campaign.'),
      group('Channels', chips, 'channelIds'),
      h('div', { class: 'grid2' }, field('Number of posts', input({ name: 'count', type: 'number', min: 1, max: 30, value: 6, required: true })), field('Writer', select({ name: 'writer', value: state.session.ai ? 'ai' : 'template' }, [...(state.session.ai ? [['ai', 'AI, reviewed against brand facts']] : []), ['template', 'Templates from campaign fields']]))),
      group('Media to rotate', assetChips, 'assetIds'),
      btn('Generate drafts', { kind: 'primary', ic: 'wand', type: 'submit' }),
    )
    onSubmit(form, async (v) => {
      const r = await post(`/campaigns/${c.id}/generate`, { count: Number(v.count), writer: v.writer, channelIds: [...chosen], assetIds: [...chosenAssets] })
      toast(`${r.ids.length} drafts created.`)
      dr.close()
      campaignDrawer({ ...c, posts: c.posts + r.ids.length }, done)
    })
    dr.body.append(h('div', { class: 'sheet' }, mod('Generate a sequence', { body: form })))
  }
  dr.body.append(
    h(
      'div',
      { class: 'sheet' },
      mod('Posts', {
        flush: true,
        meta: String(list.length),
        tools: can('content.approve') && list.some((p) => ['draft', 'pending_approval'].includes(p.status)) && btn('Approve all', {
          sm: true,
          kind: 'primary',
          ic: 'check',
          onclick: async (e) => {
            try {
              const r = await busy(e.currentTarget, () => post(`/campaigns/${c.id}/approve`))
              toast(`${r.approved} scheduled${r.problems?.length ? `, ${r.problems.length} need fixes` : ''}.`, { bad: !!r.problems?.length && !r.approved })
              dr.close()
              done()
            } catch (err) {
              fail(err)
            }
          },
        }),
        body: table(
          [
            { label: 'Post', cls: 'cap', cell: (p) => h('div', null, h('div', { class: 'clip' }, p.caption?.split('\n')[0] || 'No caption'), h('div', { class: 'tiny faint' }, fmt.platform(p.platform))) },
            { label: 'When', cell: (p) => h('span', { class: 'nowrap' }, p.scheduled_at ? fmt.dateTime(p.scheduled_at) : '—') },
            { label: 'Status', cell: (p) => statusMark(p.status) },
          ],
          list,
          { onRow: (p) => postDrawer(p.id, { channels, onDone: done }), empty: h('div', { class: 'mb' }, empty('No posts in this campaign', 'Generate a sequence above, or pick this campaign when composing a post.')) },
        ),
      }),
    ),
  )
  if (can('campaigns.manage')) {
    dr.foot.hidden = false
    dr.foot.append(
      btn('Delete', { kind: 'danger', ic: 'trash', onclick: async ({ currentTarget }) => {
        if (!(await confirmBox({ title: `Delete ${c.name}?`, text: 'Unpublished posts in this campaign are deleted too. Published posts and their results stay.', ok: 'Delete campaign', danger: true }))) return
        try {
          await busy(currentTarget, () => del('/campaigns/' + c.id))
          toast('Campaign deleted.')
          dr.close()
          done()
        } catch (err) {
          fail(err)
        }
      } }),
      btn('Edit details', { ic: 'pencil', onclick: () => (dr.close(true), campaignForm(c, done)) }),
    )
  }
}
