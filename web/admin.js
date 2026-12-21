// Media library, channels, team, audit log and settings.
import {
  h,
  icon,
  api,
  get,
  post,
  put,
  del,
  fmt,
  btn,
  mod,
  table,
  empty,
  drawer,
  state,
  can,
  statusMark,
  toast,
  fail,
  busy,
  field,
  input,
  textarea,
  select,
  onSubmit,
  confirmBox,
  avatar,
  downscale,
  applyTheme,
  group,
} from './ui.js'
import { signOut } from './app.js'

const ROLES = [
  ['owner', 'Owner', 'Everything, including deleting the workspace'],
  ['admin', 'Admin', 'Team, channels, automation and settings'],
  ['manager', 'Manager', 'Approve and schedule, campaigns, competitors'],
  ['creator', 'Creator', 'Draft posts and submit them for approval'],
  ['analyst', 'Analyst', 'Analytics and AI briefs, read-only content'],
  ['viewer', 'Viewer', 'Read-only access to content and analytics'],
]
const roleLabel = (r) => ROLES.find((x) => x[0] === r)?.[1] || r

// ---------- Media ----------
export async function media(view, { signal, nav }) {
  const list = await get('/assets', { signal })
  const reload = () => nav('/media?keep=1')
  const creator = can('content.create')
  const fileIn = h('input', {
    type: 'file',
    accept: 'image/jpeg,image/png,image/webp,video/mp4',
    multiple: true,
    hidden: true,
  })
  const progress = h('p', {
    class: 'small muted',
    role: 'status',
    'aria-live': 'polite',
  })
  const upload = async (files) => {
    let done = 0
    for (const f of files) {
      progress.textContent = `Uploading ${done + 1} of ${files.length}: ${f.name}`
      try {
        if (f.size > 15_000_000 && !f.type.startsWith('image/')) throw new Error(`${f.name} is larger than 15 MB.`)
        const { full, thumb } = await downscale(f)
        const title = f.name.replace(/\.[^.]+$/, '').slice(0, 150) || 'Upload'
        const a = await api('POST', '/api/v1/assets/upload?title=' + encodeURIComponent(title), full, { raw: true, headers: { 'content-type': full.type || f.type } })
        if (thumb)
          await api('PUT', `/api/v1/assets/${a.id}/thumb`, thumb, {
            raw: true,
            headers: { 'content-type': 'image/webp' },
          }).catch(() => {})
        done++
      } catch (e) {
        toast(e.message, { bad: true })
      }
    }
    progress.textContent = ''
    if (done) {
      toast(`${done} file${done === 1 ? '' : 's'} uploaded.`)
      reload()
    }
  }
  fileIn.onchange = () => fileIn.files.length && upload([...fileIn.files])
  const drop = h(
    'div',
    { class: 'drop' },
    icon('upload', 'lg'),
    h('strong', null, 'Drop images or MP4 videos here'),
    h('span', { class: 'small' }, 'JPEG, PNG or WebP are resized to 2048 px before upload. Up to 15 MB each.'),
    btn('Choose files', { onclick: () => fileIn.click() }),
    progress,
    fileIn,
  )
  if (creator) {
    drop.addEventListener('dragover', (e) => (e.preventDefault(), drop.classList.add('over')))
    drop.addEventListener('dragleave', () => drop.classList.remove('over'))
    drop.addEventListener('drop', (e) => {
      e.preventDefault()
      drop.classList.remove('over')
      upload([...e.dataTransfer.files])
    })
  }
  const byUrl = () => {
    const dr = drawer('Add media by link')
    dr.body.append(
      onSubmit(
        h(
          'form',
          { class: 'stack' },
          h('p', { class: 'small muted' }, 'Use a public HTTPS link to an image or MP4 hosted elsewhere, such as your CDN.'),
          field('Title', input({ name: 'title', required: true, maxlength: 150 })),
          field(
            'Type',
            select({ name: 'kind', value: 'image' }, [
              ['image', 'Image'],
              ['video', 'Video'],
            ]),
          ),
          field(
            'Link',
            input({
              name: 'url',
              type: 'url',
              required: true,
              placeholder: 'https://',
            }),
          ),
          btn('Add to library', { kind: 'primary', type: 'submit' }),
        ),
        async (v) => {
          await post('/assets', v)
          toast('Added to library.')
          dr.close()
          reload()
        },
      ),
    )
  }
  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, 'Media'), h('p', { class: 'sub' }, `${list.length} item${list.length === 1 ? '' : 's'} in the library`)),
      h(
        'div',
        { class: 'actions' },
        creator && btn('Add by link', { ic: 'link', onclick: byUrl }),
        creator &&
          btn('Upload', {
            kind: 'primary',
            ic: 'upload',
            onclick: () => fileIn.click(),
          }),
      ),
    ),
    creator ? h('div', { class: 'stack' }, drop) : '',
  )
  // Items imported without a thumbnail get one made here, once, so the grid never loads full-size files again.
  const backfill = []
  if (list.length)
    view.append(
      h(
        'div',
        { class: 'sheet', style: null },
        h(
          'div',
          { class: 'mgrid' },
          list.map((a) => {
            const stored = a.kind === 'image' && !a.url
            const src = a.has_thumb ? `/api/v1/assets/${a.id}/thumb` : stored && !creator ? `/api/v1/assets/${a.id}/file` : null
            const ph = h('div', { class: 'ph' }, src ? h('img', { src, alt: '', loading: 'lazy', decoding: 'async' }) : icon(a.kind === 'video' ? 'play' : 'image', 'lg'))
            if (!a.has_thumb && stored && creator) backfill.push([a, ph])
            return h(
              'div',
              { class: 'mcard' },
              ph,
              h(
                'div',
                { class: 'mt' },
                h('span', { class: 'clip small strong' }, a.title),
                h('span', { class: 'spacer' }),
                h('span', { class: 'tiny faint nowrap' }, a.size ? fmt.compact(a.size / 1024) + ' KB' : 'Link'),
              ),
              h('button', {
                class: 'pick',
                type: 'button',
                'aria-label': 'Open ' + a.title,
                onclick: () => assetDrawer(a, reload),
              }),
            )
          }),
        ),
      ),
    )
  if (backfill.length)
    queueMicrotask(async () => {
      for (const [a, ph] of backfill) {
        if (signal.aborted) break
        try {
          const blob = await fetch(`/api/v1/assets/${a.id}/file`, {
            signal,
          }).then((r) => (r.ok ? r.blob() : Promise.reject(r)))
          const { thumb } = await downscale(blob)
          if (!thumb) continue
          ph.replaceChildren(h('img', { src: URL.createObjectURL(thumb), alt: '' }))
          await api('PUT', `/api/v1/assets/${a.id}/thumb`, thumb, {
            raw: true,
            headers: { 'content-type': 'image/webp' },
          })
        } catch {}
      }
    })
  if (!list.length) view.append(h('div', { class: 'sheet' }, h('div', { class: 'mod' }, empty('No media yet', 'Upload product photos and videos once, then reuse them across posts and campaigns.'))))
}

function assetDrawer(a, done) {
  const dr = drawer(a.title, { wide: true })
  const src = a.url || `/api/v1/assets/${a.id}/file`
  dr.body.append(
    h(
      'div',
      { class: 'stack loose' },
      a.kind === 'video'
        ? h('video', {
            src,
            controls: true,
            preload: 'metadata',
            class: 'preview',
          })
        : h('img', { src, alt: a.title, class: 'preview' }),
      h(
        'div',
        { class: 'facts' },
        h('div', null, h('span', null, 'Type'), h('b', null, a.mime || a.kind)),
        h('div', null, h('span', null, 'Size'), h('b', null, a.size ? fmt.n(a.size / 1024) + ' KB' : 'External')),
        h(
          'div',
          null,
          h('span', null, 'Added'),
          h(
            'b',
            null,
            fmt.date(a.created_at, {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            }),
          ),
        ),
      ),
      a.sha256 && h('p', { class: 'tiny faint' }, 'SHA-256 ', h('span', { class: 'code' }, a.sha256)),
    ),
  )
  if (can('content.create')) {
    dr.foot.hidden = false
    dr.foot.append(
      btn('Delete', {
        kind: 'danger',
        ic: 'trash',
        onclick: async (e) =>
          (await confirmBox({
            title: `Delete ${a.title}?`,
            text: 'Posts already published keep their media on the network. Scheduled posts using it will need new media.',
            ok: 'Delete',
            danger: true,
          })) &&
          busy(e.currentTarget, () => del('/assets/' + a.id))
            .then(() => (toast('Deleted.'), dr.close(), done()))
            .catch(fail),
      }),
    )
  }
}

// ---------- Channels ----------
export async function channels(view, { signal, nav }) {
  const [list, plats] = await Promise.all([get('/channels', { signal }), get('/platforms', { signal })])
  const reload = () => nav('/channels?keep=1')
  const manage = can('channels.manage')
  const connect = (platform) => {
    const p = plats.find((x) => x.id === platform)
    const dr = drawer('Connect ' + p.label)
    const form = h(
      'form',
      { class: 'stack' },
      h('p', { class: 'small muted' }, 'Credentials are encrypted with AES-256-GCM before they are stored and are never shown again. Relay checks them with ' + p.label + ' before saving.'),
      p.fields.map((f) =>
        field(
          f.label + (f.optional ? ' (optional)' : ''),
          input({
            name: f.key,
            type: f.secret ? 'password' : 'text',
            required: !f.optional,
            autocomplete: 'off',
            spellcheck: 'false',
            placeholder: f.placeholder || '',
          }),
        ),
      ),
      h(
        'div',
        { class: 'tiny faint' },
        `Posts up to ${fmt.n(p.limit)} characters${p.needsMedia ? ' · needs an image or video' : ''}${p.inbox ? ' · messages and comments' : ''}${p.competitors ? ' · competitor tracking' : ''}`,
      ),
      btn('Check and connect', { kind: 'primary', type: 'submit', ic: 'plug' }),
    )
    dr.body.append(
      onSubmit(form, async (v) => {
        const credentials = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== ''))
        await post('/channels', { platform, credentials })
        toast(`${p.label} connected. First sync is running.`)
        dr.close()
        reload()
      }),
    )
  }
  const picker = () => {
    const dr = drawer('Connect a channel')
    dr.body.append(
      h(
        'div',
        { class: 'sheet' },
        h(
          'div',
          { class: 'mod list' },
          plats.map((p) =>
            h(
              'button',
              {
                class: 'li click plain',
                type: 'button',
                onclick: () => (dr.close(true), connect(p.id)),
              },
              h(
                'div',
                { class: 'grow' },
                h('div', { class: 'strong' }, p.label),
                h('div', { class: 'tiny faint' }, [`${fmt.n(p.limit)} characters`, p.needsMedia && 'media required', p.inbox && 'inbox', p.competitors && 'competitors'].filter(Boolean).join(' · ')),
              ),
              icon('right', 'sm'),
            ),
          ),
        ),
      ),
    )
  }
  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, 'Channels'), h('p', { class: 'sub' }, 'Accounts Relay publishes to, measures and reads messages from.')),
      h(
        'div',
        { class: 'actions' },
        manage &&
          btn('Connect channel', {
            kind: 'primary',
            ic: 'plus',
            onclick: picker,
          }),
      ),
    ),
    h(
      'div',
      { class: 'sheet' },
      mod(null, {
        flush: true,
        body: table(
          [
            {
              label: 'Channel',
              cell: (c) => h('div', null, h('div', { class: 'strong' }, '@' + c.handle), h('div', { class: 'tiny faint' }, c.label)),
            },
            {
              label: 'Status',
              cell: (c) => h('span', { title: c.lastError || '' }, statusMark(c.status)),
            },
            {
              label: 'Followers',
              r: true,
              cell: (c) => fmt.compact(c.followers),
            },
            {
              label: 'Token',
              hide: true,
              cell: (c) => tokenCell(c),
            },
            {
              label: 'Last sync',
              hide: true,
              cell: (c) => h('span', { class: 'small muted' }, fmt.ago(c.lastSyncedAt)),
            },
            manage && {
              label: '',
              r: true,
              cell: (c) =>
                h(
                  'div',
                  { class: 'row', style: null },
                  btn('Test', {
                    sm: true,
                    onclick: (e) => (
                      e.stopPropagation(),
                      busy(e.currentTarget, () => post(`/channels/${c.id}/test`))
                        .then(
                          (r) => (
                            r.status === 'active'
                              ? toast('Connection works.')
                              : toast(r.lastError || 'Connection failed.', {
                                  bad: true,
                                }),
                            reload()
                          ),
                        )
                        .catch(fail)
                    ),
                  }),
                  btn('', {
                    sm: true,
                    kind: 'ghost',
                    ic: 'trash',
                    title: 'Disconnect',
                    onclick: async (e) => (
                      e.stopPropagation(),
                      (await confirmBox({
                        title: `Disconnect @${c.handle}?`,
                        text: 'Scheduled posts for this channel are removed. Measured history stays in analytics.',
                        ok: 'Disconnect',
                        danger: true,
                      })) &&
                        del('/channels/' + c.id)
                          .then(() => (toast('Disconnected.'), reload()))
                          .catch(fail)
                    ),
                  }),
                ),
            },
          ].filter(Boolean),
          list,
          {
            empty: h(
              'div',
              { class: 'mb' },
              empty(
                'No channels connected',
                'Connect the accounts you publish from. Instagram also unlocks competitor tracking on Instagram.',
                manage &&
                  btn('Connect channel', {
                    kind: 'primary',
                    ic: 'plus',
                    onclick: picker,
                  }),
              ),
            ),
          },
        ),
      }),
    ),
  )
  const bad = list.filter((c) => c.status !== 'active')
  if (bad.length)
    view.insertBefore(
      h('div', { class: 'banner warn' }, icon('alert', 'sm'), `${bad.length} channel${bad.length === 1 ? ' needs' : 's need'} attention: ${bad.map((c) => c.lastError || '@' + c.handle).join(' · ')}`),
      view.children[1],
    )
}

// Token expiry as the platform reported it: a warning inside the last 7 days.
function tokenCell(c) {
  if (!c.tokenExpiresAt) return h('span', { class: 'small muted', title: c.tokenCheckedAt ? 'The platform did not report an expiry date.' : '' }, c.tokenCheckedAt ? 'No expiry' : '—')
  const left = new Date(c.tokenExpiresAt) - Date.now()
  const text = (left <= 0 ? 'Expired ' : 'Expires ') + fmt.date(c.tokenExpiresAt)
  return left < 7 * 86400_000 ? h('span', { class: 'st bad' }, icon('alert'), text) : h('span', { class: 'small muted' }, text)
}

// ---------- Team ----------
export async function team(view, { signal, nav }) {
  const manage = can('members.manage')
  const [members, invites] = await Promise.all([get('/members', { signal }), manage ? get('/invites', { signal }) : []])
  const reload = () => nav('/team?keep=1')
  const me = state.session.user.id
  const invite = () => {
    let created = false
    const dr = drawer('Invite a teammate', {
      onClose: () => created && reload(),
    })
    const out = h('div')
    dr.body.append(
      onSubmit(
        h(
          'form',
          { class: 'stack' },
          field(
            'Email',
            input({
              name: 'email',
              type: 'email',
              required: true,
              autocomplete: 'off',
            }),
          ),
          group(
            'Role',
            h(
              'div',
              { class: 'stack tight' },
              ROLES.slice(1).map(([r, l, d], i) =>
                h(
                  'label',
                  { class: 'check' },
                  h('input', {
                    type: 'radio',
                    name: 'role',
                    value: r,
                    checked: r === 'creator',
                  }),
                  h('span', null, h('b', null, l), h('span', { class: 'small muted' }, ' · ' + d)),
                ),
              ),
            ),
            'role',
          ),
          btn('Send invitation', {
            kind: 'primary',
            type: 'submit',
            ic: 'send',
          }),
          out,
        ),
        async (v, form) => {
          const r = await post('/invites', v)
          if (r.link) {
            const code = h('div', { class: 'code' }, r.link)
            out.replaceChildren(
              h(
                'div',
                { class: 'stack tight' },
                h('p', { class: 'small' }, (r.mailFailed ? 'The invitation email could not be sent.' : 'Email is not configured on this server.') + ' Send this one-time link to ' + v.email + ' yourself. It expires in 7 days.'),
                code,
                btn('Copy link', {
                  sm: true,
                  ic: 'copy',
                  onclick: () => navigator.clipboard.writeText(r.link).then(() => toast('Link copied.')),
                }),
              ),
            )
          } else {
            toast('Invitation sent to ' + v.email + '.')
            dr.close()
          }
          created = true
          form.reset()
        },
      ),
    )
  }
  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, 'Team'), h('p', { class: 'sub' }, `${members.length} member${members.length === 1 ? '' : 's'} in ${state.session.org.name}`)),
      h('div', { class: 'actions' }, manage && btn('Invite', { kind: 'primary', ic: 'plus', onclick: invite })),
    ),
    h(
      'div',
      { class: 'sheet' },
      mod('Members', {
        flush: true,
        body: table(
          [
            {
              label: 'Person',
              cell: (m) =>
                h(
                  'div',
                  { class: 'row' },
                  avatar(m.name),
                  h('div', { class: 'clip' }, h('div', { class: 'strong clip' }, m.name + (m.id === me ? ' (you)' : '')), h('div', { class: 'tiny faint clip' }, m.email)),
                ),
            },
            {
              label: 'Role',
              cell: (m) => {
                if (!manage || m.id === me) return h('span', { class: 'tag' }, roleLabel(m.role))
                const s = select(
                  { 'aria-label': 'Role for ' + m.name, value: m.role },
                  ROLES.map(([r, l]) => [r, l]),
                )
                s.style.width = 'auto'
                s.onchange = () =>
                  put('/members/' + m.id, { role: s.value })
                    .then(() => toast(`${m.name} is now ${roleLabel(s.value)}.`))
                    .catch((e) => ((s.value = m.role), fail(e)))
                return s
              },
            },
            {
              label: '2FA',
              hide: true,
              cell: (m) => (m.mfa ? statusMark('active', 'On') : h('span', { class: 'small faint' }, 'Off')),
            },
            {
              label: 'Last sign-in',
              hide: true,
              cell: (m) => h('span', { class: 'small muted' }, fmt.ago(m.last_login_at)),
            },
            {
              label: '',
              r: true,
              cell: (m) =>
                m.id === me
                  ? btn('Leave', {
                      sm: true,
                      kind: 'ghost',
                      onclick: async () =>
                        (await confirmBox({
                          title: `Leave ${state.session.org.name}?`,
                          text: 'You lose access until someone invites you again.',
                          ok: 'Leave workspace',
                          danger: true,
                        })) &&
                        del('/members/' + m.id)
                          .then(() => location.assign('/'))
                          .catch(fail),
                    })
                  : manage &&
                    btn('', {
                      sm: true,
                      kind: 'ghost',
                      ic: 'trash',
                      title: 'Remove ' + m.name,
                      onclick: async () =>
                        (await confirmBox({
                          title: `Remove ${m.name}?`,
                          text: 'Their sessions for this workspace end immediately.',
                          ok: 'Remove',
                          danger: true,
                        })) &&
                        del('/members/' + m.id)
                          .then(() => (toast('Removed.'), reload()))
                          .catch(fail),
                    }),
            },
          ],
          members,
        ),
      }),
    ),
  )
  if (manage && invites.length)
    view.append(
      h(
        'div',
        { class: 'sheet' },
        mod('Pending invitations', {
          flush: true,
          body: table(
            [
              {
                label: 'Email',
                cell: (i) => h('span', { class: 'strong' }, i.email),
              },
              { label: 'Role', cell: (i) => roleLabel(i.role) },
              {
                label: 'Expires',
                hide: true,
                cell: (i) => fmt.date(i.expires_at),
              },
              {
                label: '',
                r: true,
                cell: (i) =>
                  btn('Revoke', {
                    sm: true,
                    kind: 'ghost',
                    onclick: () =>
                      del('/invites/' + i.id)
                        .then(() => (toast('Invitation revoked.'), reload()))
                        .catch(fail),
                  }),
              },
            ],
            invites,
          ),
        }),
      ),
    )
  view.append(
    h(
      'div',
      { class: 'sheet' },
      mod('What each role can do', {
        flush: true,
        body: table(
          [
            {
              label: 'Role',
              cell: (r) => h('span', { class: 'strong' }, r[1]),
            },
            {
              label: 'Access',
              cell: (r) => h('span', { class: 'small muted' }, r[2]),
            },
          ],
          ROLES,
        ),
      }),
    ),
  )
}

// ---------- Audit log ----------
export async function audit(view, { q, signal, nav }) {
  const action = q.get('action') || ''
  const first = await get('/audit?limit=50' + (action ? '&action=' + encodeURIComponent(action) : ''), { signal })
  let next = first.next
  const rows = h('tbody')
  const row = (r) =>
    h(
      'tr',
      null,
      h('td', { class: 'nowrap' }, h('div', { class: 'small strong' }, fmt.dateTime(r.created_at)), h('div', { class: 'tiny faint' }, '#' + r.id)),
      h('td', null, h('span', { class: 'tag' }, r.action)),
      h('td', { class: 'clip' }, r.actor_email || 'system'),
      h(
        'td',
        { class: 'hide-sm small muted clip' },
        [r.target_type, ...Object.entries(r.meta || {}).map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`)].filter(Boolean).join(' · ').slice(0, 160),
      ),
      h('td', { class: 'hide-sm small faint nowrap' }, r.ip || ''),
    )
  first.items.forEach((r) => rows.append(row(r)))
  const more = btn('Load older', {
    onclick: async (e) => {
      try {
        const r = await busy(e.currentTarget, () => get(`/audit?limit=100&before=${next}` + (action ? '&action=' + encodeURIComponent(action) : '')))
        r.items.forEach((x) => rows.append(row(x)))
        next = r.next
        more.hidden = !next
      } catch (err) {
        fail(err)
      }
    },
  })
  more.hidden = !next
  const filter = select(
    {
      'aria-label': 'Filter by action',
      value: action,
      onchange: (e) => nav('/audit' + (e.target.value ? '?action=' + e.target.value : '')),
    },
    [
      ['', 'All events'],
      ['auth.', 'Sign-ins and security'],
      ['member.', 'Team'],
      ['post.', 'Posts'],
      ['campaign.', 'Campaigns'],
      ['channel.', 'Channels'],
      ['org.', 'Workspace'],
      ['competitor.', 'Competitors'],
      ['asset.', 'Media'],
      ['lead.', 'Leads'],
      ['rule.', 'Auto-replies'],
    ],
  )
  filter.style.width = 'auto'
  const verify = btn('Verify integrity', {
    ic: 'shield',
    onclick: async (e) => {
      try {
        const r = await busy(e.currentTarget, () => get('/audit/verify'))
        r.ok ? toast(`Chain intact: ${fmt.n(r.checked)} events verified.`) : toast(`Chain broken at event #${r.brokenAt}. Contact your administrator.`, { bad: true })
      } catch (err) {
        fail(err)
      }
    },
  })
  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, 'Audit log'), h('p', { class: 'sub' }, 'Append-only and hash-chained: every event is linked to the one before, so edits or deletions are detectable.')),
      h(
        'div',
        { class: 'actions' },
        filter,
        verify,
        h(
          'a',
          {
            class: 'btn',
            href: '/api/v1/audit/export',
            download: 'relay-audit.csv',
          },
          icon('download'),
          'Export CSV',
        ),
      ),
    ),
    h(
      'div',
      { class: 'sheet' },
      h(
        'div',
        { class: 'mod' },
        first.items.length
          ? h(
              'div',
              { class: 'tbl-wrap' },
              h(
                'table',
                { class: 'tbl' },
                h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Event'), h('th', null, 'Actor'), h('th', { class: 'hide-sm' }, 'Detail'), h('th', { class: 'hide-sm' }, 'IP'))),
                rows,
              ),
            )
          : h('div', { class: 'mb' }, empty('No events', 'Nothing matches this filter yet.')),
        h('div', { class: 'mb row' }, more),
      ),
    ),
  )
}

// ---------- Settings ----------
export async function settings(view, { q, signal, nav }) {
  const tabsList = [
    can('content.view') && ['workspace', 'Workspace'],
    can('content.view') && ['brand', 'Brand voice'],
    ['account', 'Account and security'],
    can('inbox.view') && ['automation', 'Automation'],
    can('analytics.view') && ['usage', 'AI usage'],
  ].filter(Boolean)
  const tab = tabsList.some(([t]) => t === q.get('tab')) ? q.get('tab') : tabsList[0][0]
  view.append(
    h(
      'div',
      { class: 'pagehead' },
      h('div', null, h('h1', null, 'Settings')),
      h(
        'div',
        { class: 'actions' },
        h(
          'div',
          { class: 'seg', role: 'tablist' },
          tabsList.map(([t, l]) =>
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                'aria-selected': String(t === tab),
                onclick: () => nav('/settings?tab=' + t),
              },
              l,
            ),
          ),
        ),
      ),
    ),
  )
  if (tab === 'workspace') await workspaceTab(view, signal, nav)
  else if (tab === 'brand') await brandTab(view, signal)
  else if (tab === 'account') await accountTab(view, signal, nav)
  else if (tab === 'automation') await automationTab(view, signal, nav)
  else await usageTab(view, signal)
}

async function workspaceTab(view, signal, nav) {
  const o = await get('/org', { signal })
  const canEdit = can('org.manage')
  // ICU still lists a few legacy names first; show the names people use today.
  const MODERN = {
    'Asia/Calcutta': 'Asia/Kolkata',
    'Asia/Katmandu': 'Asia/Kathmandu',
    'Europe/Kiev': 'Europe/Kyiv',
    'Asia/Saigon': 'Asia/Ho_Chi_Minh',
    'Asia/Rangoon': 'Asia/Yangon',
    'America/Godthab': 'America/Nuuk',
  }
  const zones = [...new Set([o.timezone, 'UTC', ...(Intl.supportedValuesOf?.('timeZone') || []).map((z) => MODERN[z] || z)])].sort()
  const currencies = [...new Set([o.currency, ...(Intl.supportedValuesOf?.('currency') || [])])].sort()
  const form = onSubmit(
    h(
      'form',
      { class: 'stack' },
      field(
        'Workspace name',
        input({
          name: 'name',
          required: true,
          maxlength: 120,
          value: o.name,
          disabled: !canEdit,
        }),
      ),
      h(
        'div',
        { class: 'grid2' },
        field(
          'Time zone',
          select(
            { name: 'timezone', value: o.timezone, disabled: !canEdit },
            zones.map((z) => [z, z.replace(/_/g, ' ')]),
          ),
        ),
        field(
          'Currency',
          select(
            { name: 'currency', value: o.currency, disabled: !canEdit },
            currencies.map((c) => [c, c]),
          ),
        ),
      ),
      field(
        'Number and date format',
        select(
          { name: 'locale', value: o.locale, disabled: !canEdit },
          [...new Set([o.locale, 'en-IN', 'en-US', 'en-GB', 'hi-IN', 'de-DE', 'fr-FR', 'es-ES', 'pt-BR', 'ja-JP', 'ar-AE', 'id-ID'])].map((l) => [
            l,
            `${l} · ${new Intl.NumberFormat(l, { style: 'currency', currency: o.currency }).format(123456.78)}`,
          ]),
        ),
      ),
      canEdit && btn('Save workspace', { kind: 'primary', type: 'submit' }),
    ),
    async (v) => {
      await put('/org', v)
      toast('Workspace saved.')
      setTimeout(() => location.reload(), 400)
    },
  )
  const auto = can('automation.manage')
  const sw = (name, on, label, hint) => {
    const s = h('input', {
      type: 'checkbox',
      class: 'switch',
      checked: on,
      disabled: !auto,
      'aria-label': label,
    })
    s.onchange = () =>
      put('/org/automation', {
        [name]: name === 'paused' ? !s.checked : s.checked,
      })
        .then(() => (toast('Saved.'), name === 'paused' && setTimeout(() => location.reload(), 400)))
        .catch((e) => ((s.checked = !s.checked), fail(e)))
    return h('div', { class: 'li' }, h('div', { class: 'grow' }, h('div', { class: 'strong' }, label), h('div', { class: 'small muted' }, hint)), s)
  }
  view.append(
    h(
      'div',
      { class: 'sheet cols-12' },
      mod('Workspace', { cls: 'span-7', body: form }),
      mod('Automation', {
        cls: 'span-5',
        flush: true,
        body: h(
          'div',
          { class: 'list' },
          sw('paused', !o.paused, 'Publishing and auto-replies', 'Turn off to stop all scheduled publishing and automatic replies immediately.'),
          sw('weeklyReport', o.weeklyReport, 'Weekly AI brief', 'Every Monday, written from the last 30 days.'),
        ),
      }),
    ),
  )
  if (canEdit)
    view.append(
      h(
        'div',
        { class: 'sheet' },
        mod('Email', {
          body: h(
            'div',
            { class: 'row wrap' },
            h(
              'p',
              { class: 'muted grow' },
              state.session.mail
                ? 'Invitations, password resets and token expiry warnings go out by email. Send yourself a test to check the mail settings.'
                : 'Email is not configured, so invitation and reset links show here in the app instead. Set SMTP_URL and MAIL_FROM in .env.relay to send them.',
            ),
            state.session.mail &&
              btn('Send test email', {
                ic: 'send',
                onclick: (e) => busy(e.currentTarget, () => post('/mail/test')).then((r) => toast('Test email sent to ' + r.to + '.')).catch(fail),
              }),
          ),
        }),
      ),
    )
  if (can('org.delete'))
    view.append(
      h(
        'div',
        { class: 'sheet' },
        mod('Delete workspace', {
          body: h(
            'div',
            { class: 'row wrap' },
            h('p', { class: 'muted grow' }, 'Permanently deletes channels, content, analytics, leads and the audit log for this workspace.'),
            btn('Delete workspace', {
              kind: 'danger',
              ic: 'trash',
              onclick: async () => {
                if (
                  !(await confirmBox({
                    title: `Delete ${o.name}?`,
                    text: 'This cannot be undone.',
                    typed: o.name,
                    ok: 'Delete permanently',
                    danger: true,
                  }))
                )
                  return
                try {
                  await del('/org', { confirm: o.name })
                  location.assign('/')
                } catch (e) {
                  fail(e)
                }
              },
            }),
          ),
        }),
      ),
    )
}

// ---------- Automation ----------
const AUTOMATIONS = {
  comment_reply: ['Replies to simple comments', 'Answers price, where-to-buy, stock, delivery and thank-you comments with your templates. Complaints, health questions and anything unclear are left for a person.', 'comment'],
  calendar_publish: ['Publishing from the calendar', 'Approves posts made by campaigns or the calendar once they pass the checks: no health or nutrition wording outside your approved facts, no competitor names, no copying, links only to your own sites. Posts a person wrote still need a manager.', null],
  dm_intent: ['Private replies to buyers', 'Sends one private message, from your template, to someone who asks about price, buying, stock or delivery in a comment. Off until you turn it on.', 'dm'],
}
const INTENT_LABEL = { price: 'Price', where_to_buy: 'Where to buy', availability: 'In stock or sold near me', shipping: 'Delivery', thanks: 'Praise or thanks' }
const MODE_LABEL = { off: 'Off', review: 'Review (a person decides)', auto: 'Automatic' }

async function automationTab(view, signal, nav) {
  const d = await get('/automation', { signal })
  const edit = can('automation.manage')
  const reload = () => nav('/settings?tab=automation&keep=1')
  const hours = [['', 'None'], ...Array.from({ length: 24 }, (_, i) => [String(i), String(i).padStart(2, '0') + ':00'])]
  const policyMod = (p) => {
    const [title, text, kind] = AUTOMATIONS[p.action]
    const mode = select({ name: 'mode', value: p.mode, disabled: !edit }, Object.entries(MODE_LABEL))
    const cap = input({ name: 'dailyCap', type: 'number', min: 1, max: 500, value: p.daily_cap, disabled: !edit })
    const qs = select({ name: 'quietStart', value: p.quiet_start == null ? '' : String(p.quiet_start), disabled: !edit }, hours)
    const qe = select({ name: 'quietEnd', value: p.quiet_end == null ? '' : String(p.quiet_end), disabled: !edit }, hours)
    const status = p.breaker_tripped_at
      ? h('p', { class: 'st bad' }, icon('stop'), 'Stopped by the safety switch ', fmt.ago(p.breaker_tripped_at), ': ', p.breaker_reason || '', ' Save again to turn it back on.')
      : p.mode === 'auto'
        ? h('p', { class: 'small muted' }, `Approved by ${p.signed_by_name || 'an owner'} ${fmt.ago(p.signed_at)}.`)
        : null
    const form = onSubmit(
      h('form', { class: 'stack' }, h('p', { class: 'small muted' }, text), status,
        h('div', { class: 'grid2' }, field('Mode', mode), field('Daily limit', cap)),
        h('div', { class: 'grid2' }, field('Quiet hours from', qs), field('Quiet hours until', qe, { hint: 'Your workspace time zone. Nothing goes out in this window.' })),
        edit && btn('Save', { kind: 'primary', type: 'submit' })),
      async (v) => {
        const body = { mode: v.mode, dailyCap: Number(v.dailyCap), quietStart: v.quietStart === '' ? null : Number(v.quietStart), quietEnd: v.quietEnd === '' ? null : Number(v.quietEnd) }
        if (v.mode === 'auto') {
          const ok = await confirmBox({
            title: `Turn on ${title.toLowerCase()}?`,
            text: 'Relay will act on its own under these settings, up to the daily limit, and log every act in the audit log. The workspace pause stops it at once.',
            ok: 'Turn on',
            check: 'I approve these settings as the workspace\u2019s policy.',
          })
          if (!ok) return
          body.confirm = true
        }
        await put('/automation/policies/' + p.action, body)
        toast(v.mode === 'auto' ? `${title} is now automatic.` : 'Saved.')
        reload()
      },
    )
    const templates =
      kind &&
      h(
        'div',
        { class: 'stack' },
        h('h3', { class: 'small strong' }, kind === 'comment' ? 'Reply templates' : 'Private message templates'),
        h('p', { class: 'tiny faint' }, 'Only these words are ever sent. A topic without a template is never answered automatically. Where-to-buy and in-stock questions can look alike, so keep those two answers close.'),
        d.intents
          .filter((i) => kind === 'comment' || i !== 'thanks')
          .map((intent) => {
            const t = d.templates.find((x) => x.kind === kind && x.intent === intent)
            const box = textarea({ rows: 2, maxlength: 1000, value: t?.body || '', disabled: !edit, 'aria-label': INTENT_LABEL[intent] })
            return field(
              INTENT_LABEL[intent],
              h('div', { class: 'row top' }, box, edit && btn('Save', { sm: true, onclick: (e) => busy(e.currentTarget, async () => {
                if (!box.value.trim()) {
                  if (t) await api('DELETE', `/api/v1/automation/templates/${kind}/${intent}`)
                } else await put(`/automation/templates/${kind}/${intent}`, { body: box.value })
                toast('Template saved.')
              }).catch(fail) })),
            )
          }),
      )
    return h('div', { class: 'sheet' }, mod(title, { meta: MODE_LABEL[p.mode], body: h('div', { class: 'stack' }, form, templates) }))
  }
  const OUT = { done: ['good', 'Done'], held: ['warn', 'Held'], skipped: ['info', 'Waiting'], error: ['bad', 'Failed'] }
  view.append(
    h('div', { class: 'sheet' }, mod('Last 24 hours', { body: h('p', null, `${d.today.replies} comment replies, ${d.today.dms} private replies and ${d.today.posts} posts approved automatically. ${d.today.held} held for a person.`) })),
    ...d.policies.map(policyMod),
    h('div', { class: 'sheet' }, mod('Recent automatic decisions', {
      flush: true,
      body: table(
        [
          { label: 'When', cell: (r) => h('span', { class: 'small' }, fmt.ago(r.created_at)) },
          { label: 'What', cell: (r) => AUTOMATIONS[r.action][0] },
          { label: 'Result', cell: (r) => h('span', { class: 'st ' + OUT[r.outcome][0] }, OUT[r.outcome][1]) },
          { label: 'Detail', hide: true, cell: (r) => h('span', { class: 'small muted' }, r.reason) },
        ],
        d.runs,
        { empty: empty('Nothing yet', 'Automatic replies, approvals and anything held for a person show here.') },
      ),
    })),
  )
}

async function brandTab(view, signal) {
  const b = await get('/brand', { signal })
  const edit = can('brand.manage')
  view.append(
    h(
      'div',
      { class: 'sheet' },
      mod('Brand voice', {
        meta: 'used by every AI caption, reply and brief',
        body: onSubmit(
          h(
            'form',
            { class: 'stack' },
            field(
              'Brand name',
              input({
                name: 'name',
                required: true,
                maxlength: 120,
                value: b.name || state.session.org.name,
                disabled: !edit,
              }),
            ),
            field(
              'Voice',
              textarea({
                name: 'voice',
                rows: 3,
                maxlength: 600,
                value: b.voice || '',
                disabled: !edit,
                placeholder: 'Warm, witty, never preachy. Short sentences.',
              }),
            ),
            field(
              'Audience',
              textarea({
                name: 'audience',
                rows: 3,
                maxlength: 600,
                value: b.audience || '',
                disabled: !edit,
                placeholder: 'Who you sell to and what they care about.',
              }),
            ),
            field(
              'Call to action',
              input({
                name: 'cta',
                maxlength: 200,
                value: b.cta || '',
                disabled: !edit,
                placeholder: 'Order on our website, link in bio.',
              }),
            ),
            field(
              'Approved facts',
              textarea({
                name: 'facts',
                rows: 7,
                maxlength: 3000,
                value: b.facts || '',
                disabled: !edit,
                placeholder: 'One fact per line: prices, ingredients, claims you can prove.',
              }),
              {
                hint: 'AI may only state facts listed here. Anything else is rejected by the review step.',
              },
            ),
            edit && btn('Save brand voice', { kind: 'primary', type: 'submit' }),
          ),
          async (v) => {
            await put('/brand', v)
            toast('Brand voice saved.')
          },
        ),
      }),
    ),
  )
}

async function accountTab(view, signal, nav) {
  const s = state.session
  const sessions = await get('/auth/sessions', { signal })
  const profile = onSubmit(
    h(
      'form',
      { class: 'stack' },
      field(
        'Name',
        input({
          name: 'name',
          required: true,
          maxlength: 120,
          value: s.user.name,
          autocomplete: 'name',
        }),
      ),
      field('Email', input({ value: s.user.email, disabled: true })),
      btn('Save', { kind: 'primary', type: 'submit' }),
    ),
    async (v) => {
      await put('/me', v)
      s.user.name = v.name
      toast('Profile saved.')
    },
  )
  const pass = onSubmit(
    h(
      'form',
      { class: 'stack' },
      field(
        'Current password',
        input({
          name: 'current',
          type: 'password',
          required: true,
          autocomplete: 'current-password',
        }),
      ),
      field(
        'New password',
        input({
          name: 'password',
          type: 'password',
          required: true,
          minlength: 12,
          autocomplete: 'new-password',
        }),
        { hint: 'At least 12 characters. Other sessions are signed out.' },
      ),
      btn('Change password', { kind: 'primary', type: 'submit' }),
    ),
    async (v, form) => {
      await post('/auth/password', v)
      form.reset()
      toast('Password changed. Other sessions were signed out.')
    },
  )
  const twofa = h('div', { class: 'stack' })
  const draw2fa = () => {
    if (s.user.totp) {
      twofa.replaceChildren(
        h('div', { class: 'row' }, statusMark('active', 'Two-factor is on'), h('span', { class: 'small muted' }, 'Sign-in needs a code from your authenticator app.')),
        onSubmit(
          h(
            'form',
            { class: 'stack' },
            field(
              'Password to turn it off',
              input({
                name: 'password',
                type: 'password',
                required: true,
                autocomplete: 'current-password',
              }),
            ),
            btn('Turn off two-factor', { kind: 'danger', type: 'submit' }),
          ),
          async (v) => {
            await post('/auth/totp/disable', v)
            s.user.totp = false
            toast('Two-factor turned off.')
            draw2fa()
          },
        ),
      )
    } else {
      twofa.replaceChildren(
        h('p', { class: 'small muted' }, 'Protect this account with a six-digit code from an authenticator app such as 1Password, Google Authenticator or Authy.'),
        btn('Set up two-factor', {
          kind: 'primary',
          ic: 'key',
          onclick: async (e) => {
            try {
              const r = await busy(e.currentTarget, () => post('/auth/totp/setup'))
              twofa.replaceChildren(
                h('p', { class: 'small' }, 'In your authenticator app, add an account and enter this setup key:'),
                h('div', { class: 'code' }, r.secret),
                h('a', { class: 'small', href: r.uri }, 'Or open in an authenticator on this device'),
                onSubmit(
                  h(
                    'form',
                    { class: 'stack' },
                    field(
                      'Code from the app',
                      input({
                        name: 'code',
                        required: true,
                        inputmode: 'numeric',
                        maxlength: 6,
                        pattern: '[0-9]{6}',
                        autocomplete: 'one-time-code',
                      }),
                    ),
                    btn('Turn on', { kind: 'primary', type: 'submit' }),
                  ),
                  async (v) => {
                    const res = await post('/auth/totp/enable', v)
                    s.user.totp = true
                    twofa.replaceChildren(
                      statusMark('active', 'Two-factor is on'),
                      h('p', { class: 'small' }, h('b', null, 'Save these recovery codes now.'), ' Each works once if you lose your phone. They will not be shown again.'),
                      h(
                        'div',
                        { class: 'codes' },
                        res.recoveryCodes.map((c) => h('div', { class: 'code' }, c)),
                      ),
                      btn('Copy codes', {
                        sm: true,
                        ic: 'copy',
                        onclick: () => navigator.clipboard.writeText(res.recoveryCodes.join('\n')).then(() => toast('Codes copied.')),
                      }),
                      btn('I saved them', {
                        kind: 'primary',
                        onclick: draw2fa,
                      }),
                    )
                  },
                ),
              )
            } catch (err) {
              fail(err)
            }
          },
        }),
      )
    }
  }
  draw2fa()
  const device = (ua = '') => {
    const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
    const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ''
    return `${b}${os ? ' on ' + os : ''}`
  }
  const themeSeg = h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': 'Theme' },
    [
      ['system', 'System'],
      ['light', 'Light'],
      ['dark', 'Dark'],
    ].map(([t, l]) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(state.theme === t),
          onclick: (e) => (applyTheme(t), e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)))),
        },
        l,
      ),
    ),
  )
  view.append(
    h(
      'div',
      { class: 'sheet cols-12' },
      mod('Profile', {
        cls: 'span-6',
        body: h('div', { class: 'stack loose' }, profile, h('div', { class: 'stack tight' }, h('span', { class: 'label' }, 'Appearance'), themeSeg)),
      }),
      mod('Password', { cls: 'span-6', body: pass }),
    ),
    h(
      'div',
      { class: 'sheet cols-12' },
      mod('Two-factor authentication', { cls: 'span-6', body: twofa }),
      mod('Signed-in devices', {
        cls: 'span-6',
        flush: true,
        body: table(
          [
            {
              label: 'Device',
              cell: (x) =>
                h(
                  'div',
                  null,
                  h('div', { class: 'strong' }, device(x.userAgent), x.current ? h('span', { class: 'tag', style: null }, 'This device') : null),
                  h('div', { class: 'tiny faint' }, `${x.ip || 'unknown IP'} · active ${fmt.ago(x.lastSeenAt)}`),
                ),
            },
            {
              label: '',
              r: true,
              cell: (x) =>
                x.current
                  ? btn('Sign out', {
                      sm: true,
                      kind: 'ghost',
                      onclick: signOut,
                    })
                  : btn('Revoke', {
                      sm: true,
                      kind: 'ghost',
                      onclick: () =>
                        del('/auth/sessions/' + x.id)
                          .then(() => (toast('Session revoked.'), nav('/settings?tab=account&keep=1')))
                          .catch(fail),
                    }),
            },
          ],
          sessions,
        ),
      }),
    ),
  )
}

async function usageTab(view, signal) {
  const rows = await get('/ai/usage', { signal })
  view.append(
    h(
      'div',
      { class: 'sheet' },
      mod('AI usage, last 30 days', {
        flush: true,
        meta: 'small tasks run on Claude Haiku 5.5, analysis on Claude Sonnet 5.5',
        body: table(
          [
            {
              label: 'Task',
              cell: (r) => h('span', { class: 'strong' }, r.task.replace(/_/g, ' ')),
            },
            {
              label: 'Model',
              hide: true,
              cell: (r) => h('span', { class: 'small muted' }, r.model),
            },
            { label: 'Calls', r: true, cell: (r) => fmt.n(r.calls) },
            {
              label: 'Input tokens',
              r: true,
              hide: true,
              cell: (r) => fmt.compact(r.input),
            },
            {
              label: 'Output tokens',
              r: true,
              hide: true,
              cell: (r) => fmt.compact(r.output),
            },
            { label: 'Failed', r: true, cell: (r) => fmt.n(r.failed) },
          ],
          rows,
          {
            empty: h('div', { class: 'mb' }, empty('No AI calls yet', 'Caption drafts, replies, post explanations and briefs appear here.')),
          },
        ),
      }),
    ),
  )
}
