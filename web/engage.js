// Inbox (messages, comments, auto-reply rules) and the leads pipeline.
import { h, icon, get, post, put, del, fmt, btn, mod, table, empty, drawer, state, can, toast, fail, busy, field, input, textarea, select, onSubmit, confirmBox } from './ui.js'

// ---------- Inbox ----------
export async function inbox(view, { q, signal, nav, refreshCounts }) {
  const tab = q.get('tab') === 'rules' ? 'rules' : 'messages'
  const filter = q.get('filter') === 'all' ? 'all' : 'open'
  const tabs = h('div', { class: 'seg', role: 'tablist' }, [['messages', 'Messages'], ['rules', 'Auto-replies']].map(([t, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(t === tab), onclick: () => nav('/inbox?tab=' + t) }, l)))
  view.append(h('div', { class: 'pagehead' }, h('div', null, h('h1', null, 'Inbox'), h('p', { class: 'sub' }, 'Direct messages and comments from every connected channel. Buying intent becomes a lead automatically.')), h('div', { class: 'actions' }, tabs)))
  if (tab === 'rules') return rules(view, { signal, nav })

  const list = await get('/messages' + (filter === 'open' ? '?filter=open' : ''), { signal })
  const reading = h('div', { class: 'mb' })
  const split = h('div', { class: 'split' })
  const items = new Map()
  const open = (m) => {
    items.forEach((el, id) => el.setAttribute('aria-current', String(id === m.id)))
    split.classList.add('reading')
    const reply = textarea({ name: 'text', rows: 4, maxlength: 1000, required: true, placeholder: `Reply to ${m.sender_name || 'this person'}` })
    const stale = m.kind === 'dm' && Date.now() - new Date(m.received_at) > 7 * 86400_000
    const form = onSubmit(
      h(
        'form',
        { class: 'stack' },
        h('div', { class: 'field', dataset: { field: 'text' } }, reply, Object.assign(h('span', { class: 'err', role: 'alert' }), { hidden: true })),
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
        nav('/inbox?keep=1' + (filter === 'all' ? '&filter=all' : ''))
      },
    )
    reading.replaceChildren(
      h(
        'div',
        { class: 'stack loose' },
        h('div', { class: 'row' }, h('button', { class: 'btn ghost sm show-sm', type: 'button', onclick: () => split.classList.remove('reading') }, icon('left', 'sm'), 'All messages'), h('span', { class: 'spacer' })),
        h('div', { class: 'stack tight' }, h('h2', null, m.sender_name || 'Unknown sender'), h('p', { class: 'small muted' }, `${m.kind === 'dm' ? 'Direct message' : 'Comment'} · ${fmt.platform(m.platform)} @${m.handle} · ${fmt.dateTime(m.received_at)}`)),
        h('div', { class: 'bubble' }, m.body),
        m.reply && h('div', { class: 'stack tight' }, h('div', { class: 'bubble me' }, m.reply), h('p', { class: 'tiny faint', style: null }, `Replied ${fmt.ago(m.replied_at)}${m.replied_by_name ? ' by ' + m.replied_by_name : ' automatically'}`)),
        !m.reply && m.reply_attempted && h('div', { class: 'banner warn' }, icon('alert', 'sm'), 'A reply was attempted but not confirmed. Check the platform before replying again.'),
        !m.reply && !m.reply_attempted && can('inbox.reply') && (stale ? h('p', { class: 'small muted' }, 'This network only allows replies to messages from the last 7 days. Reply in the app instead.') : form),
      ),
    )
    reply.focus?.({ preventScroll: true })
  }
  const listEl = h(
    'div',
    null,
    list.length
      ? list.map((m) => {
          const el = h(
            'button',
            { class: 'msg', type: 'button', onclick: () => open(m) },
            h('span', { class: 'who-line' }, m.kind === 'dm' ? icon('msg', 'sm') : icon('heart', 'sm'), h('span', { class: 'clip' }, m.sender_name || 'Unknown'), h('span', { class: 'spacer' }), h('span', { class: 'tiny faint nowrap' }, fmt.ago(m.received_at))),
            h('span', { class: 'small muted clamp2' }, m.body),
            h('span', { class: 'tiny faint' }, `${fmt.platform(m.platform)}${m.reply ? ' · replied' : ''}`),
          )
          items.set(m.id, el)
          return el
        })
      : h('div', { class: 'mb' }, empty(filter === 'open' ? 'Inbox zero' : 'No messages yet', filter === 'open' ? 'Every message from the last week has a reply.' : 'Messages arrive as channels sync, about every 30 minutes.')),
  )
  const filt = h('div', { class: 'seg', role: 'group', 'aria-label': 'Filter' }, [['open', 'Unanswered'], ['all', 'All']].map(([f, l]) => h('button', { type: 'button', 'aria-pressed': String(f === filter), onclick: () => nav('/inbox' + (f === 'all' ? '?filter=all' : '')) }, l)))
  split.append(h('div', null, h('div', { class: 'mh' }, filt, h('span', { class: 'meta' }, String(list.length))), listEl), reading)
  reading.append(empty('Choose a message', 'Pick a conversation on the left to read and reply.'))
  view.append(h('div', { class: 'sheet' }, h('div', { class: 'mod' }, split)))
  if (list.length && matchMedia('(min-width: 720px)').matches) open(list[0])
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
  const reload = () => nav('/leads?keep=1')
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
  for (const [stage, label] of STAGES) {
    const items = list.filter((l) => l.stage === stage)
    const lane = h(
      'section',
      { class: 'lane', 'aria-label': label, dataset: { stage } },
      h('header', { class: 'mh' }, h('h2', null, label), h('span', { class: 'meta' }, `${items.length} · ${fmt.moneyCompact(items.reduce((s, l) => s + l.value, 0))}`)),
      h(
        'div',
        { class: 'cards' },
        items.map((l) =>
          h(
            'button',
            { class: 'lcard', type: 'button', draggable: manage ? 'true' : null, dataset: { id: l.id }, onclick: () => leadForm(l, campaigns, reload) },
            h('span', { class: 'row' }, h('span', { class: 'strong clip' }, l.contact), h('span', { class: 'spacer' }), l.value ? h('span', { class: 'strong num' }, fmt.moneyCompact(l.value)) : null),
            h('span', { class: 'tiny faint clip' }, [l.platform && fmt.platform(l.platform), l.campaign, fmt.ago(l.updated_at)].filter(Boolean).join(' · ')),
            l.notes && h('span', { class: 'small muted clamp2' }, l.notes),
          ),
        ),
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
          reload()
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
      ? h('div', { class: 'sheet' }, board)
      : h('div', { class: 'sheet' }, h('div', { class: 'mod' }, empty('No leads yet', 'Messages that ask about price, orders or availability become leads automatically. You can also add them by hand.', manage && btn('Add lead', { kind: 'primary', ic: 'plus', onclick: () => leadForm(null, campaigns, reload) })))),
  )
}

function leadForm(l, campaigns, done) {
  const dr = drawer(l ? l.contact : 'New lead')
  const manage = can('leads.manage')
  const form = onSubmit(
    h(
      'form',
      { class: 'stack' },
      !l && field('Contact', input({ name: 'contact', required: true, maxlength: 120, placeholder: 'Name or handle' })),
      l && field('Stage', select({ name: 'stage', value: l.stage, disabled: !manage }, STAGES)),
      field(`Value (${state.session.org.currency})`, input({ name: 'value', type: 'number', min: 0, step: '0.01', value: l?.value ?? '', disabled: !manage })),
      field('Campaign', select({ name: 'campaignId', value: l?.campaign_id || '', disabled: !manage }, [['', 'Unattributed'], ...campaigns.map((c) => [c.id, c.name])])),
      field('Notes', textarea({ name: 'notes', rows: 5, maxlength: 2000, value: l?.notes || '', disabled: !manage })),
      manage && btn(l ? 'Save lead' : 'Add lead', { kind: 'primary', type: 'submit' }),
    ),
    async (v) => {
      const body = { ...v, value: v.value === '' ? 0 : Number(v.value), campaignId: v.campaignId || null }
      if (l) await put('/leads/' + l.id, body)
      else await post('/leads', body)
      toast(l ? 'Lead saved.' : 'Lead added.')
      dr.close()
      done()
    },
  )
  dr.body.append(h('div', { class: 'stack loose' }, l && h('p', { class: 'small muted' }, `${l.platform ? 'From ' + fmt.platform(l.platform) + ' · ' : ''}created ${fmt.ago(l.created_at)}`), form))
  if (l && manage) {
    dr.foot.hidden = false
    dr.foot.append(btn('Delete lead', { kind: 'danger', ic: 'trash', onclick: async (e) => (await confirmBox({ title: `Delete ${l.contact}?`, ok: 'Delete', danger: true })) && busy(e.currentTarget, () => del('/leads/' + l.id)).then(() => (toast('Lead deleted.'), dr.close(), done())).catch(fail) }))
  }
}
