// Inbox (messages, comments, auto-reply rules) and the leads pipeline.
import { h, icon, get, post, put, del, fmt, btn, mod, table, empty, drawer, state, can, toast, fail, busy, field, input, textarea, select, onSubmit, confirmBox } from './ui.js'

// ---------- Inbox ----------
export async function inbox(view, { q, signal, nav, refreshCounts, onPop }) {
  const tab = q.get('tab') === 'rules' ? 'rules' : 'messages'
  const filter = q.get('filter') === 'all' ? 'all' : 'open'
  const tabs = h('div', { class: 'seg', role: 'group', 'aria-label': 'Inbox sections' }, [['messages', 'Messages'], ['rules', 'Auto-replies']].map(([t, l]) => h('button', { type: 'button', 'aria-pressed': String(t === tab), onclick: () => nav('/inbox?tab=' + t) }, l)))
  view.append(h('div', { class: 'pagehead' }, h('div', { class: 'headtext' }, h('h1', null, 'Inbox'), h('p', { class: 'sub' }, 'Messages and comments from your channels. Buying intent becomes a lead.')), h('div', { class: 'actions' }, tabs)))
  if (tab === 'rules') return rules(view, { signal, nav })

  const list = await get('/messages' + (filter === 'open' ? '?filter=open' : ''), { signal })
  const filt = h('div', { class: 'seg', role: 'group', 'aria-label': 'Filter' }, [['open', 'Unanswered'], ['all', 'All']].map(([f, l]) => h('button', { type: 'button', 'aria-pressed': String(f === filter), onclick: () => nav('/inbox' + (f === 'all' ? '?filter=all' : '')) }, l)))
  view.append(h('div', { class: 'rangebar' }, filt, h('span', { class: 'small muted' }, `${list.length} ${list.length === 1 ? 'message' : 'messages'}`)))
  if (!list.length) {
    const none =
      filter === 'open'
        ? empty('Nothing waiting for a reply', 'New messages arrive as channels sync, about every 30 minutes.', btn('Show all messages', { onclick: () => nav('/inbox?filter=all') }))
        : empty('No messages yet', 'Messages arrive as channels sync, about every 30 minutes.')
    return view.append(h('div', { class: 'sheet' }, h('div', { class: 'mod' }, none)))
  }

  const reading = h('div', { class: 'conv' }, empty('Choose a message', 'Pick a conversation in the list to read and reply.'))
  const split = h('div', { class: 'split' })
  const items = new Map()
  const here = location.pathname + location.search
  const wide = () => matchMedia('(min-width: 720px)').matches
  let current
  let listY = 0
  const channel = (m) => (m.platform ? `${fmt.platform(m.platform)} @${m.handle}` : 'Removed channel')
  const said = (who, at, text, mine) => h('div', { class: mine ? 'said me' : 'said' }, h('p', { class: 'said-by' }, `${who} · ${fmt.dateTime(at)}`), h('div', { class: 'bubble' }, text))
  const note = (ic, text, kind = '') => h('div', { class: 'banner ' + kind }, icon(ic, 'sm'), h('span', null, text))

  const showList = () => {
    split.classList.remove('reading')
    window.scrollTo(0, listY)
    items.get(current)?.focus({ preventScroll: true })
  }
  const back = () => (history.state?.thread ? history.back() : showList())

  const composer = (m, reply) => {
    if (m.reply) return null
    if (m.reply_attempted) return note('alert', 'A reply was attempted but not confirmed. Check the platform before replying again.', 'warn')
    if (!can('inbox.reply')) return note('lock', `Your role can read messages but not reply. Ask an owner or admin of ${state.session.org.name} for access.`)
    if (m.kind === 'dm' && Date.now() - new Date(m.received_at) > 7 * 86400_000) return note('clock', 'This network only allows replies to messages from the last 7 days. Reply in the app instead.')
    return onSubmit(
      h(
        'form',
        { class: 'stack' },
        field('Reply', reply),
        h(
          'div',
          { class: 'row wrap' },
          state.session.ai &&
            btn('Draft with AI', {
              ic: 'wand',
              onclick: async (e) => {
                try {
                  const r = await busy(e.currentTarget, () => post('/ai/reply', { messageId: m.id }))
                  reply.value = r.reply
                  reply.focus()
                } catch (err) {
                  fail(err)
                }
              },
            }),
          h('span', { class: 'spacer' }),
          btn('Send reply', { kind: 'primary', ic: 'send', type: 'submit' }),
        ),
      ),
      async (v) => {
        await post(`/messages/${m.id}/reply`, v)
        toast('Reply sent.')
        refreshCounts?.()
        const url = '/inbox?keep=1' + (filter === 'all' ? '&filter=all' : '')
        // On a phone the thread has its own history entry: take it over, so Back does not reopen a sent thread.
        if (!history.state?.thread) return nav(url)
        history.replaceState(null, '')
        nav(url, { replace: true })
      },
    )
  }

  const open = (m) => {
    current = m.id
    items.forEach((el, id) => el.setAttribute('aria-current', String(id === m.id)))
    if (!wide()) {
      if (!split.classList.contains('reading')) listY = window.scrollY
      history[history.state?.thread ? 'replaceState' : 'pushState']({ thread: m.id }, '')
    }
    split.classList.add('reading')
    const reply = textarea({ name: 'text', rows: 3, maxlength: 1000, required: true, placeholder: 'Write a reply' })
    const head = h('h2', { tabindex: '-1' }, m.sender_name || 'Unknown sender')
    const form = composer(m, reply)
    reading.replaceChildren(
      h(
        'div',
        { class: 'conv-head' },
        h('button', { class: 'btn ghost sm show-sm', type: 'button', onclick: back }, icon('left', 'sm'), 'Back to messages'),
        head,
        h('p', { class: 'small muted' }, `${m.kind === 'dm' ? 'Direct message' : 'Comment'} · ${channel(m)}`),
      ),
      h('div', { class: 'thread' }, said(m.sender_name || 'Unknown sender', m.received_at, m.body), m.reply && said(m.replied_by_name || 'Automatic reply', m.replied_at, m.reply, true)),
      ...(form ? [h('div', { class: 'composer' }, form)] : []),
    )
    if (!wide()) {
      window.scrollTo(0, 0)
      head.focus({ preventScroll: true })
    } else if (reply.isConnected) reply.focus({ preventScroll: true })
  }

  const listEl = h(
    'div',
    null,
    list.map((m) => {
      const unread = !m.reply
      const late = unread && !m.reply_attempted && Date.now() - new Date(m.received_at) > 12 * 3600_000
      const el = h(
        'button',
        { class: unread ? 'msg unread' : 'msg', type: 'button', onclick: () => open(m) },
        h(
          'span',
          { class: 'who-line' },
          icon(m.kind === 'dm' ? 'msg' : 'heart', 'sm'),
          h('span', { class: 'clip' }, m.sender_name || 'Unknown'),
          unread && h('span', { class: 'nd', 'aria-hidden': 'true' }),
          unread && h('span', { class: 'sr' }, 'Unanswered'),
          h('span', { class: 'spacer' }),
          h('span', { class: 'tiny muted nowrap' }, fmt.ago(m.received_at)),
        ),
        h('span', { class: 'small snippet clip' }, m.body),
        h(
          'span',
          { class: 'tiny muted who-line meta-line' },
          h('span', null, `${m.platform ? fmt.platform(m.platform) : 'Removed channel'} · ${m.kind === 'dm' ? 'Message' : 'Comment'}${m.reply ? ' · Replied' : ''}`),
          h('span', { class: 'spacer' }),
          late && h('span', { class: 'st warn' }, icon('clock', 'sm'), 'Waiting over 12 h'),
          unread && m.reply_attempted && h('span', { class: 'st warn' }, icon('alert', 'sm'), 'Unconfirmed'),
        ),
      )
      items.set(m.id, el)
      return el
    }),
  )
  split.append(listEl, reading)
  view.append(h('div', { class: 'sheet' }, h('div', { class: 'mod' }, split)))

  // Phone: the browser Back and Forward buttons move between the list and a thread without reloading either.
  onPop((e) => {
    if (location.pathname + location.search !== here) return false
    const m = list.find((x) => x.id === e.state?.thread)
    if (m) open(m)
    else if (split.classList.contains('reading') && !wide()) showList()
    else return false
    return true
  })
  const saved = list.find((x) => x.id === history.state?.thread)
  if (saved) open(saved)
  else if (wide()) open(list[0])
}

async function rules(view, { signal, nav }) {
  const list = await get('/rules', { signal })
  const manage = can('automation.manage')
  const add = () => {
    const dr = drawer('New auto-reply')
    dr.body.append(
      onSubmit(
        h(
          'form',
          { class: 'stack' },
          h('p', { class: 'small muted' }, 'When an incoming comment or message contains the keyword, Relay sends this reply once. Use it for prices, availability and store links.'),
          field('Keyword or phrase', input({ name: 'keyword', required: true, maxlength: 80, placeholder: 'price' })),
          field('Reply', textarea({ name: 'reply', required: true, maxlength: 1000, rows: 4 })),
          btn('Create rule', { kind: 'primary', type: 'submit' }),
        ),
        async (v) => {
          await post('/rules', v)
          toast('Auto-reply created.')
          dr.close()
          nav('/inbox?tab=rules&keep=1')
        },
      ),
    )
  }
  view.append(
    h(
      'div',
      { class: 'sheet' },
      mod('Auto-replies', {
        flush: true,
        tools: manage && btn('New rule', { sm: true, kind: 'primary', ic: 'plus', onclick: add }),
        body: table(
          [
            { label: 'Keyword', cell: (r) => h('span', { class: 'tag' }, r.keyword) },
            { label: 'Reply', cls: 'cap', cell: (r) => h('span', { class: 'clamp2' }, r.reply) },
            {
              label: 'On',
              cell: (r) => {
                const sw = h('input', { type: 'checkbox', class: 'switch', checked: r.enabled, disabled: !manage, 'aria-label': `Rule ${r.keyword} enabled` })
                sw.onchange = () => put('/rules/' + r.id, { enabled: sw.checked }).then(() => toast(sw.checked ? 'Rule on.' : 'Rule off.')).catch((e) => ((sw.checked = !sw.checked), fail(e)))
                return sw
              },
            },
            manage && { label: '', r: true, cell: (r) => btn('', { kind: 'ghost', sm: true, ic: 'trash', title: 'Delete rule', onclick: async () => (await confirmBox({ title: `Delete the “${r.keyword}” rule?`, ok: 'Delete', danger: true })) && del('/rules/' + r.id).then(() => nav('/inbox?tab=rules&keep=1')).catch(fail) }) },
          ].filter(Boolean),
          list,
          { empty: h('div', { class: 'mb' }, empty('No auto-replies', 'Answer common questions instantly, even at night.', manage && btn('New rule', { kind: 'primary', ic: 'plus', onclick: add }))) },
        ),
      }),
    ),
  )
}

// ---------- Leads pipeline ----------
const STAGES = [
  ['new', 'New'],
  ['qualified', 'Qualified'],
  ['proposal', 'Proposal'],
  ['won', 'Won'],
  ['lost', 'Lost'],
]
export async function leads(view, { signal, nav }) {
  const [list, campaigns] = await Promise.all([get('/leads', { signal }), get('/campaigns', { signal }).catch(() => [])])
  const manage = can('leads.manage')
  // After a save the page is rebuilt; put focus back on the card that was edited or moved.
  const reload = async (id) => {
    await nav('/leads?keep=1')
    if (id) document.querySelector(`.lcard[data-id="${id}"]`)?.focus()
  }
  const open = list.filter((l) => !['won', 'lost'].includes(l.stage))
  const won = list.filter((l) => l.stage === 'won')
  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, 'Leads'), h('p', { class: 'sub' }, `${open.length} open · ${fmt.money(open.reduce((s, l) => s + l.value, 0))} in pipeline · ${fmt.money(won.reduce((s, l) => s + l.value, 0))} won`)),
      h('div', { class: 'actions' }, manage && btn('Add lead', { kind: 'primary', ic: 'plus', onclick: () => leadForm(null, campaigns, reload) })),
    ),
  )
  const board = h('div', { class: 'board' })
  for (const [i, [stage, label]] of STAGES.entries()) {
    const items = list.filter((l) => l.stage === stage)
    const lane = h(
      'section',
      { class: 'lane', 'aria-label': label, dataset: { stage } },
      h('header', { class: 'mh' }, h('h2', null, label, h('span', { class: 'show-sm' }, ` · ${i + 1} of ${STAGES.length}`)), h('span', { class: 'meta' }, `${items.length} · ${fmt.moneyCompact(items.reduce((s, l) => s + l.value, 0))}`)),
      h(
        'div',
        { class: 'cards' },
        items.map((l) =>
          h(
            'button',
            { class: 'lcard', type: 'button', draggable: manage ? 'true' : null, dataset: { id: l.id }, onclick: () => leadForm(l, campaigns, reload) },
            h('span', { class: 'row' }, h('span', { class: 'strong clamp2' }, l.contact), h('span', { class: 'spacer' }), l.value ? h('span', { class: 'strong num' }, fmt.moneyCompact(l.value)) : null),
            (l.platform || l.campaign) && h('span', { class: 'tiny faint clamp2' }, [l.platform && fmt.platform(l.platform), l.campaign].filter(Boolean).join(' · ')),
            l.notes && h('span', { class: 'small muted clamp2' }, l.notes),
            h('span', { class: 'tiny faint' }, fmt.ago(l.updated_at)),
          ),
        ),
        !items.length && h('p', { class: 'tiny faint none' }, 'No leads'),
      ),
    )
    if (manage) {
      lane.addEventListener('dragover', (e) => (e.preventDefault(), lane.classList.add('over')))
      lane.addEventListener('dragleave', () => lane.classList.remove('over'))
      lane.addEventListener('drop', async (e) => {
        e.preventDefault()
        lane.classList.remove('over')
        const l = list.find((x) => x.id === e.dataTransfer.getData('text/plain'))
        if (!l || l.stage === stage) return
        try {
          await put('/leads/' + l.id, { stage, value: l.value, notes: l.notes, campaignId: l.campaign_id })
          toast(`Moved to ${label}.`)
          reload(l.id)
        } catch (err) {
          fail(err)
        }
      })
    }
    board.append(lane)
  }
  board.addEventListener('dragstart', (e) => {
    const c = e.target.closest('.lcard')
    if (!c) return
    e.dataTransfer.setData('text/plain', c.dataset.id)
    c.classList.add('dragging')
  })
  board.addEventListener('dragend', (e) => e.target.closest?.('.lcard')?.classList.remove('dragging'))
  view.append(
    list.length
      ? board
      : h('div', { class: 'sheet' }, h('div', { class: 'mod' }, empty('No leads yet', 'Messages that ask about price, orders or availability become leads automatically.' + (manage ? ' You can also add them by hand.' : ''), manage && btn('Add lead', { kind: 'primary', ic: 'plus', onclick: () => leadForm(null, campaigns, reload) })))),
  )
  // Fade the right edge while more lanes are off screen. The observer also fires once the board is on the page.
  const cue = () => board.classList.toggle('peek', board.scrollWidth - board.clientWidth - board.scrollLeft > 1)
  board.addEventListener('scroll', cue, { passive: true })
  new ResizeObserver(cue).observe(board)
}

function leadForm(l, campaigns, done) {
  const dr = drawer(l ? l.contact : 'New lead')
  const manage = can('leads.manage')
  const form = onSubmit(
    h(
      'form',
      { class: 'stack', id: 'lead-form' },
      !l && field('Contact', input({ name: 'contact', required: true, maxlength: 120, placeholder: 'Name or handle' })),
      l && field('Stage', select({ name: 'stage', value: l.stage, disabled: !manage }, STAGES)),
      field(`Value (${state.session.org.currency})`, input({ name: 'value', type: 'number', min: 0, step: '0.01', value: l?.value ?? '', disabled: !manage })),
      field('Campaign', select({ name: 'campaignId', value: l?.campaign_id || '', disabled: !manage }, [['', 'Unattributed'], ...campaigns.map((c) => [c.id, c.name])])),
      field('Notes', textarea({ name: 'notes', rows: 5, maxlength: 2000, value: l?.notes || '', disabled: !manage })),
    ),
    async (v) => {
      const body = { ...v, value: v.value === '' ? 0 : Number(v.value), campaignId: v.campaignId || null }
      if (l) await put('/leads/' + l.id, body)
      else await post('/leads', body)
      toast(l ? 'Lead saved.' : 'Lead added.')
      dr.close()
      done(l?.id)
    },
  )
  dr.body.append(h('div', { class: 'stack loose' }, l && h('p', { class: 'small muted' }, `${l.platform ? 'From ' + fmt.platform(l.platform) + ' · ' : ''}created ${fmt.ago(l.created_at)}`), form))
  if (!manage) return
  dr.foot.hidden = false
  if (l) {
    dr.foot.append(btn('Delete lead', { kind: 'danger', ic: 'trash', onclick: async ({ currentTarget }) => (await confirmBox({ title: `Delete ${l.contact}?`, ok: 'Delete', danger: true })) && busy(currentTarget, () => del('/leads/' + l.id)).then(() => (toast('Lead deleted.'), dr.close(), done())).catch(fail) }))
  }
  dr.foot.append(btn(l ? 'Save lead' : 'Add lead', { kind: 'primary', type: 'submit', attrs: { form: 'lead-form' } }))
}
