// Relay client: boot, router, app shell and authentication screens.
import {
  h, icon, state, can, api, get, post, put, fmt, btn, field, input, onSubmit, toast, fail, menu, drawer, closeDrawer, empty,
  applyTheme, avatar, setUnauthorized, ApiError, confirmBox, busy, skeleton, svg, tilt,
} from './ui.js'

applyTheme()
const root = document.getElementById('app')

const PAGES = {
  '/overview': ['Overview', 'dashboard', () => import('./dash.js'), 'overview', 'analytics.view'],
  '/posts': ['Posts', 'calendar', () => import('./posts.js'), 'posts', 'content.view'],
  '/create': ['Creator', 'pencil', () => import('./create.js'), 'create', 'content.view'],
  '/autopilot': ['Autopilot', 'play', () => import('./autopilot.js'), 'autopilot', 'content.view'],
  '/campaigns': ['Campaigns', 'megaphone', () => import('./posts.js'), 'campaigns', 'content.view'],
  '/planner': ['Planner', 'compass', () => import('./insight.js'), 'planner', 'analytics.view'],
  '/analytics': ['Post analytics', 'chart', () => import('./insight.js'), 'analytics', 'analytics.view'],
  '/competitors': ['Competitors', 'eye', () => import('./insight.js'), 'competitors', 'content.view'],
  '/intel': ['Intelligence', 'grid', () => import('./intel.js'), 'intel', 'analytics.view'],
  '/reports': ['AI briefs', 'report', () => import('./insight.js'), 'reports', 'analytics.view'],
  '/inbox': ['Inbox', 'inbox', () => import('./engage.js'), 'inbox', 'inbox.view'],
  '/leads': ['Leads', 'kanban', () => import('./engage.js'), 'leads', 'inbox.view'],
  '/media': ['Media', 'image', () => import('./admin.js'), 'media', 'content.view'],
  '/channels': ['Channels', 'plug', () => import('./admin.js'), 'channels', 'content.view'],
  '/team': ['Team', 'users', () => import('./admin.js'), 'team', 'content.view'],
  '/audit': ['Audit log', 'shield', () => import('./admin.js'), 'audit', 'audit.view'],
  '/settings': ['Settings', 'sliders', () => import('./admin.js'), 'settings', null],
}
const GROUPS = [
  [null, ['/overview']],
  ['Publish', ['/posts', '/create', '/autopilot', '/campaigns', '/planner']],
  ['Measure', ['/analytics', '/competitors', '/intel', '/reports']],
  ['Engage', ['/inbox', '/leads']],
  ['Workspace', ['/media', '/channels', '/team', '/audit', '/settings']],
]
// The browser's own region seeds a new workspace's time zone, number format and currency.
const CURRENCY = { IN: 'INR', US: 'USD', GB: 'GBP', AE: 'AED', SA: 'SAR', JP: 'JPY', CN: 'CNY', SG: 'SGD', AU: 'AUD', NZ: 'NZD', CA: 'CAD', BR: 'BRL', MX: 'MXN', ID: 'IDR', MY: 'MYR', TH: 'THB', PH: 'PHP', ZA: 'ZAR', NG: 'NGN', KR: 'KRW', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', TR: 'TRY', BD: 'BDT', PK: 'PKR', LK: 'LKR', NP: 'NPR' }
const EURO = /^(AT|BE|CY|DE|EE|ES|FI|FR|GR|HR|IE|IT|LT|LU|LV|MT|NL|PT|SI|SK)$/
function regional() {
  let timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (timezone === 'Asia/Calcutta') timezone = 'Asia/Kolkata'
  const locale = navigator.language || 'en-US'
  let region = new Intl.Locale(locale).maximize().region
  if (timezone === 'Asia/Kolkata' || timezone === 'Asia/Calcutta') region = 'IN'
  return { timezone, locale, currency: CURRENCY[region] || (EURO.test(region) ? 'EUR' : 'USD') }
}
const AUTH = ['/signin', '/signup', '/forgot', '/reset', '/verify', '/invite', '/mfa', '/welcome']
const TAB = ['/overview', '/posts', '/inbox', '/analytics']

export function nav(path, { replace } = {}) {
  // Same URL: a pushed in-page view (the phone inbox thread) is left by going back, not reopened by a re-render.
  if (location.pathname + location.search === path) return history.state ? history.back() : route()
  history[replace ? 'replaceState' : 'pushState'](null, '', path)
  return route()
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/"]')
  if (!a || a.target || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return
  e.preventDefault()
  nav(a.getAttribute('href'))
})
// A page can claim Back/Forward for its own history entries (the phone inbox does) by returning true.
let pagePop
addEventListener('popstate', (e) => pagePop?.(e) || route())
setUnauthorized(() => {
  if (!AUTH.includes(location.pathname)) {
    state.session = null
    nav('/signin?next=' + encodeURIComponent(location.pathname + location.search), { replace: true })
  }
})

async function loadSession() {
  state.session = await get('/session')
  if (!state.session?.user) state.session = null
}

const home = () => (can('analytics.view') ? '/overview' : '/posts')

// A whole-page message: missing page, no access, or a failed load. The title is the page's h1.
function statePage(title, ...rest) {
  const box = empty(title, ...rest)
  box.querySelector('.empty-t').replaceWith(h('h1', null, title))
  return h('div', { class: 'sheet state' }, h('div', { class: 'mod' }, box))
}

let pageCtl
let shell
let shown
// After a lost connection, try again by itself: when the browser is back online, or every 5 seconds.
let recovery
function recover(fn) {
  clearTimeout(recovery)
  const again = () => {
    clearTimeout(recovery)
    removeEventListener('online', again)
    if (document.querySelector('.drawer, dialog[open]')) recover(fn) // never pull a form away
    else fn()
  }
  recovery = setTimeout(again, 5000)
  addEventListener('online', again, { once: true })
}

async function route() {
  clearTimeout(recovery)
  closeDrawer()
  pageCtl?.abort()
  pageCtl = new AbortController()
  pagePop = null
  const path = location.pathname.replace(/\/+$/, '') || '/'
  const q = new URLSearchParams(location.search)
  const s = state.session
  if (AUTH.includes(path)) {
    if (s && !s.mfaPending && !['/verify', '/invite', '/reset'].includes(path) && s.org) return nav(q.get('next') || home(), { replace: true })
    return authScreen(path, q)
  }
  if (!s) return nav('/signin' + (path !== '/' ? '?next=' + encodeURIComponent(path + location.search) : ''), { replace: true })
  if (s.mfaPending) return nav('/mfa', { replace: true })
  // the workspace in use was deleted or left: move to another one before offering a new one
  if (!s.org) return s.orgs?.length ? switchOrg(s.orgs[0].id) : nav('/welcome', { replace: true })
  if (path === '/') return nav(home(), { replace: true })
  const page = PAGES[path]
  shell ||= buildShell()
  if (!root.contains(shell.el)) root.replaceChildren(shell.el)
  shell.mark(path)
  const view = shell.view
  if (!page) {
    document.title = 'Not found · Relay'
    return view.replaceChildren(statePage('This page does not exist', 'Check the address, or go back to your workspace.', h('a', { class: 'btn primary', href: home() }, 'Go to ' + PAGES[home()][0]), '404'))
  }
  const [title, , load, fn, perm] = page
  document.title = `${title} · ${s.org.name} · Relay`
  if (perm && !can(perm)) return view.replaceChildren(statePage('Your role cannot open this page', `Ask an owner or admin of ${s.org.name} for access.`, h('a', { class: 'btn', href: home() }, 'Go to ' + PAGES[home()][0])))
  const old = view.firstChild
  if (old) old.classList?.add('loading-frame')
  // First paint of a page: a skeleton only if data takes long enough to notice, so fast loads never flash.
  const slow = old ? 0 : setTimeout(() => view.firstChild || view.replaceChildren(h('div', { class: 'sheet', 'aria-busy': 'true' }, h('div', { class: 'mod' }, h('div', { class: 'mb' }, skeleton(6))))), 120)
  try {
    const mod = await load().catch(() => {
      throw new ApiError(0, 'page_code', navigator.onLine ? 'Relay could not be reached. Check your connection and try again.' : 'You are offline. The page opens when you are back online.')
    })
    if (pageCtl.signal.aborted) return
    const page = h('div')
    await mod[fn](page, { q, signal: pageCtl.signal, nav, refreshCounts: shell.counts, onPop: (fn) => (pagePop = fn) }).finally(() => clearTimeout(slow))
    if (pageCtl.signal.aborted) return
    if (path !== shown) page.classList.add('enter') // a new page rises in; filters and retries do not
    shown = path
    view.replaceChildren(page)
    if (!q.has('keep')) window.scrollTo({ top: 0 })
  } catch (e) {
    if (e.name === 'AbortError' || pageCtl.signal.aborted) return
    // Browsers may remember a failed code download, so that case needs a fresh start once Relay answers.
    const reload = () => get('/session').then(() => location.reload(), () => recover(reload))
    if (e.status === 0) recover(e.code === 'page_code' ? reload : route)
    view.replaceChildren(statePage(`${title} could not load`, e.message, btn('Try again', { kind: 'primary', ic: 'refresh', onclick: () => (e.code === 'page_code' ? reload() : route()) })))
  }
}

// ---------- Shell ----------
function buildShell() {
  const s = state.session
  const links = new Map()
  const badges = {}
  const navEl = h('nav', { class: 'nav', 'aria-label': 'Main' })
  for (const [label, paths] of GROUPS) {
    const visible = paths.filter((p) => !PAGES[p][4] || can(PAGES[p][4]))
    if (!visible.length) continue
    if (label) navEl.append(h('p', { class: 'group' }, label))
    for (const p of visible) {
      const count = h('span', { class: 'count', hidden: true })
      const dot = h('span', { class: 'dot-count', hidden: true })
      const a = h('a', { href: p, title: PAGES[p][0] }, icon(PAGES[p][1]), h('span', null, PAGES[p][0]), count, dot)
      links.set(p, [a])
      badges[p] = [[count, dot]]
      navEl.append(a)
    }
  }
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Main' })
  for (const p of TAB.filter((p) => !PAGES[p][4] || can(PAGES[p][4]))) {
    const dot = h('span', { class: 'dot-count', hidden: true })
    dot.append(h('span', { class: 'sr' }, ' needs attention'))
    const a = h('a', { href: p }, icon(PAGES[p][1]), PAGES[p][0].replace('Post analytics', 'Analytics'), dot)
    links.get(p).push(a)
    badges[p].push([null, dot])
    tabbar.append(a)
  }
  const moreBtn = h('button', { type: 'button', onclick: () => moreSheet() }, icon('grid'), 'More')
  tabbar.append(moreBtn)

  const orgBtn = h('button', { class: 'orgpick', type: 'button', 'aria-haspopup': 'menu', onclick: (e) => orgMenu(e.currentTarget) }, icon('building', 'sm'), h('span', { class: 'clip' }, s.org.name), icon('down', 'sm'))
  const syncBtn = btn('', { kind: 'ghost', ic: 'refresh', title: 'Sync channels and competitors now', onclick: (e) => sync(e.currentTarget) })
  const themeBtn = btn('', { kind: 'ghost', ic: document.documentElement.dataset.theme === 'dark' || (state.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'sun' : 'moon', title: 'Switch light or dark', onclick: () => {
    const dark = document.documentElement.dataset.theme === 'dark' || (state.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
    applyTheme(dark ? 'light' : 'dark')
    themeBtn.replaceChildren(icon(dark ? 'moon' : 'sun'))
  } })
  const crumb = h('span', { class: 'crumb clip' })
  const userBtn = h('button', { class: 'btn ghost icon show-sm', type: 'button', 'aria-label': 'Account', onclick: (e) => userMenu(e.currentTarget) }, avatar(s.user.name))
  const top = h('header', { class: 'top' }, orgBtn, icon('right', 'sm crumb-sep'), crumb, h('span', { class: 'spacer' }), syncBtn, themeBtn, userBtn)
  const view = h('main', { class: 'content', id: 'main', tabindex: -1 })
  const banner = h('div')
  if (s.mail && !s.user.verified)
    banner.append(h('div', { class: 'content' }, h('div', { class: 'banner warn' }, icon('alert', 'sm'), h('span', null, `Confirm ${s.user.email} to invite teammates and secure account recovery.`), btn('Resend email', { sm: true, onclick: (e) => busy(e.currentTarget, () => post('/auth/verify/resend').then(() => toast('Confirmation email sent.'))).catch(fail) }))))
  if (s.org.paused)
    banner.append(h('div', { class: 'content' }, h('div', { class: 'banner warn' }, icon('pause', 'sm'), h('span', null, 'Publishing and auto-replies are paused for this workspace.'), can('automation.manage') && h('a', { class: 'btn sm', href: '/settings' }, 'Resume in settings'))))
  const account = `Account menu: ${s.user.name}, ${s.user.email}`
  const who = h(
    'button',
    { class: 'who', type: 'button', 'aria-haspopup': 'menu', 'aria-label': account, title: account, onclick: (e) => userMenu(e.currentTarget) },
    avatar(s.user.name),
    h('span', { class: 'who-text' }, h('span', { class: 'who-name clip' }, s.user.name), h('span', { class: 'who-mail clip' }, s.user.email)),
    icon('down', 'sm'),
  )
  const rail = h('aside', { class: 'rail' }, h('div', { class: 'brand' }, h('span', { class: 'mark', 'aria-hidden': 'true' }), h('span', null, 'Relay')), who, navEl)
  // One request feeds both: the warning banner on every page and the channel card under the nav.
  get('/channels')
    .then((list) => {
      const msg = channelAlert(list, Date.now())
      if (msg)
        banner.append(h('div', { class: 'content' }, h('div', { class: 'banner warn', role: 'status' }, icon('alert', 'sm'), h('span', null, msg), h('a', { class: 'btn sm', href: '/channels' }, can('channels.manage') ? 'Reconnect in Channels' : 'Open Channels'))))
      const perm = PAGES['/channels'][4]
      if (list.length && (!perm || can(perm))) rail.append(channelCard(list, Date.now()))
    })
    .catch(() => {})
  const el = h('div', { class: 'shell' }, h('a', { class: 'sr skip', href: '#main' }, 'Skip to content'), rail, h('div', { class: 'main' }, top, banner, view), tabbar)

  async function counts() {
    try {
      const c = await get('/counts')
      const set = (p, n) =>
        badges[p]?.forEach(([count, dot]) => {
          if (count) {
            count.textContent = n > 99 ? '99+' : n
            count.hidden = !n
          }
          dot.hidden = !n
        })
      set('/posts', c.approvals + c.attention)
      set('/inbox', c.inbox)
      const total = c.approvals + c.attention + c.inbox
      document.title = document.title.replace(/^\(\d+\) /, '')
      if (total) document.title = `(${total}) ${document.title}`
    } catch {}
  }
  counts()
  setInterval(() => document.visibilityState === 'visible' && counts(), 60_000)
  return {
    el,
    view,
    counts,
    mark(path) {
      crumb.textContent = PAGES[path]?.[0] || 'Not found'
      for (const [p, as] of links) as.forEach((a) => (p === path ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')))
      const inTabs = TAB.includes(path)
      moreBtn.toggleAttribute('aria-current', !inTabs)
      if (!inTabs) moreBtn.setAttribute('aria-current', 'page')
    },
  }
}

const expiring = (c, now) => c.tokenExpiresAt && new Date(c.tokenExpiresAt) - now < 7 * 86400_000

function channelCard(list, now) {
  const ok = list.filter((c) => c.status === 'active' && !expiring(c, now)).length
  const warn = list.some((c) => c.status === 'error' || (c.status === 'active' && expiring(c, now)))
  const fill = h('i')
  fill.style.width = (ok / list.length) * 100 + '%'
  return h(
    'a',
    { class: 'chcard' + (warn ? ' warn' : ''), href: '/channels' },
    h('b', null, 'Channels'),
    h('span', null, `${ok} of ${list.length} healthy`),
    h('span', { class: 'chbar', 'aria-hidden': 'true' }, fill),
  )
}

// One sentence about channels that need attention: broken ones first, then tokens expiring within 7 days.
export function channelAlert(list, now) {
  const broken = list.filter((c) => c.status === 'error')
  const soon = list.filter((c) => c.status === 'active' && expiring(c, now))
  const parts = []
  if (broken.length) parts.push(broken.length === 1 ? `${broken[0].label} @${broken[0].handle} needs reconnecting: ${broken[0].lastError || 'its access is no longer valid.'}` : `${broken.length} channels need reconnecting.`)
  for (const c of soon) {
    const days = Math.ceil((new Date(c.tokenExpiresAt) - now) / 86400_000)
    parts.push(days <= 0 ? `${c.label} @${c.handle} access has expired.` : `${c.label} @${c.handle} access expires ${days === 1 ? 'within a day' : `in ${days} days`} (${fmt.dateTime(c.tokenExpiresAt)}).`)
  }
  return parts.join(' ')
}

const roleName = (r) => ({ owner: 'Owner', admin: 'Admin', manager: 'Manager', creator: 'Creator', analyst: 'Analyst', viewer: 'Viewer' })[r] || r

function moreSheet() {
  const d = drawer('All pages')
  for (const [label, paths] of GROUPS) {
    const visible = paths.filter((p) => !PAGES[p][4] || can(PAGES[p][4]))
    if (!visible.length) continue
    d.body.append(
      h('div', { class: 'sheet' }, h('div', { class: 'mod' }, label && h('header', { class: 'mh' }, h('h2', null, label)), h('div', { class: 'list' }, visible.map((p) => h('a', { class: 'li click', href: p, onclick: () => d.close() }, icon(PAGES[p][1]), h('span', { class: 'grow strong' }, PAGES[p][0]), icon('right', 'sm')))))),
    )
  }
}

function orgMenu(anchor) {
  const s = state.session
  menu(anchor, [
    { label: 'Workspaces' },
    ...s.orgs.map((o) => ({ label: o.name, on: o.id === s.org.id, ic: 'building', onclick: () => o.id !== s.org.id && switchOrg(o.id) })),
    '-',
    { label: 'New workspace', ic: 'plus', onclick: newOrg },
  ])
}
async function switchOrg(id) {
  try {
    state.session = await put('/session/org', { orgId: id })
    shell = null
    nav(home())
  } catch (e) {
    fail(e)
    if (!state.session?.org) nav('/welcome', { replace: true })
  }
}
function newOrg() {
  const d = drawer('New workspace')
  const f = onSubmit(
    h('form', { class: 'stack' }, h('p', { class: 'muted' }, 'A workspace holds one brand: its channels, content, competitors and team.'), field('Workspace name', input({ name: 'name', required: true, maxlength: 120, autocomplete: 'organization' })), btn('Create workspace', { kind: 'primary', type: 'submit' })),
    async (v) => {
      state.session = await post('/orgs', { ...v, ...regional() })
      shell = null
      d.close()
      nav('/channels')
    },
  )
  d.body.append(f)
}
function userMenu(anchor) {
  const s = state.session
  menu(anchor, [
    { label: s.user.email },
    { label: 'Account and security', ic: 'lock', href: '/settings?tab=account' },
    { label: 'Light theme', ic: 'sun', on: state.theme === 'light', onclick: () => applyTheme('light') },
    { label: 'Dark theme', ic: 'moon', on: state.theme === 'dark', onclick: () => applyTheme('dark') },
    { label: 'Match system', ic: 'sliders', on: state.theme === 'system', onclick: () => applyTheme('system') },
    '-',
    { label: 'Sign out', ic: 'logout', onclick: signOut },
  ])
}
export async function signOut() {
  try {
    await post('/auth/signout')
  } catch {}
  for (const k of Object.keys(localStorage)) if (k.startsWith('relay.draft.')) localStorage.removeItem(k)
  state.session = null
  shell = null
  nav('/signin', { replace: true })
}
async function sync(b) {
  try {
    const { failed } = await busy(b, () => post('/sync'))
    const { channels, competitors } = failed
    if (channels.length) toast(`${channels.length === 1 ? channels[0] : channels.length + ' channels'} could not be updated. Open Channels for details.`, { bad: true })
    else if (competitors) toast(`${competitors === 1 ? '1 competitor' : competitors + ' competitors'} could not be updated. Open Competitors for details.`, { bad: true })
    else toast('Channels and competitors are up to date.')
    shell = null // its reconnect warning may have changed
    route()
    document.querySelector(`.top [aria-label="${b.getAttribute('aria-label')}"]`)?.focus()
  } catch (e) {
    fail(e)
  }
}

// ---------- Authentication ----------
// The Relay loop as a flowchart: draft, approval, schedule, then measured and turned into a lead.
// Decorative only, so no numbers or names that could read as real customer data.
function authFlow() {
  const node = (cls, hue, ic, title, foot, extra) =>
    h('div', { class: 'fnode ' + cls },
      h('div', { class: 'fh' }, h('span', { class: 'nchip ' + hue }, icon(ic)), h('span', { class: 'ft' }, title), extra),
      h('div', { class: 'ff' }, h('span', null, foot), icon('right')),
    )
  const port = (cx, cy, r = 2.5, cls = 'port') => svg('circle', { class: cls, cx, cy, r })
  return h('div', { class: 'aflow', 'aria-hidden': 'true' },
    svg('svg', { class: 'wires', viewBox: '0 0 408 384', preserveAspectRatio: 'none', focusable: 'false' },
      svg('path', { d: 'M204 72V104M204 176V208M204 280V296M204 296H102Q94 296 94 304V312M204 296H306Q314 296 314 304V312' }),
      port(204, 296, 3.5, 'junction'), port(204, 72), port(204, 176), port(94, 312), port(314, 312),
    ),
    node('n-draft', 'blue', 'pencil', 'Draft post', 'Caption and media'),
    node('n-approval', 'amber', 'clock', [h('span', { class: 'wide' }, 'Awaiting '), h('span', { class: 'fw' }, 'approval')], 'Manager reviews'),
    node('n-sched', 'violet', 'calendar', 'Scheduled', 'Picked time slot'),
    node('n-bench', 'blue', 'eye', 'Measured', 'vs. competitors'),
    node('n-lead', 'green', 'inbox', 'Lead captured', 'From a message', h('i', { class: 'live' })),
  )
}
function authArt() {
  return h(
    'div',
    { class: 'auth-art' },
    h('div', { class: 'brand' }, h('span', { class: 'mark', 'aria-hidden': 'true' }), 'Relay'),
    h('p', { class: 'art-title' }, h('span', null, 'Every post ', h('em', null, 'approved'), '. '), h('span', null, 'Every number ', h('em', null, 'explained'), '.')),
    h('p', { class: 'art-sub' }, 'Plan, publish and measure across seven networks, and see how you compare with competitors.'),
    tilt(authFlow(), { max: 2.5, signal: pageCtl.signal }),
    h('p', { class: 'art-foot' }, 'Two-factor sign-in, role-based access and a complete audit log.'),
  )
}
const focusFirst = () => root.querySelector('.auth-form input')?.focus()
// The document title and the heading block are set here, so no auth screen can miss either.
function authLayout({ title, heading = title, sub }, ...kids) {
  document.title = `${title} · Relay`
  const h1 = h('h1', null, heading)
  const p = sub && h('p', { class: 'muted' }, sub)
  root.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'auth-card' }, authArt(), h('main', { class: 'auth-form' }, h('div', { class: 'stack tight' }, h1, p), ...kids))))
  focusFirst()
  return { h1, sub: p }
}
const errorBox = (message) => h('div', { class: 'form-error', role: 'alert' }, icon('stop', 'sm'), h('span', null, message))
const backToSignin = (label = 'Back to sign in') => h('p', { class: 'auth-alt' }, h('a', { href: '/signin' }, label))
const pw = (name = 'password', ac = 'new-password') => {
  const i = input({ name, type: 'password', required: true, minlength: 12, maxlength: 256, autocomplete: ac })
  if (ac !== 'new-password') return i
  const word = h('span', { id: 'pw-strength', 'aria-live': 'polite' }, 'Password strength')
  const meter = h('div', { class: 'pw-meter', dataset: { s: '0' } }, h('i'), h('i'), h('i'), h('i'), word)
  i.addEventListener('input', () => {
    const v = i.value
    let s = 0
    if (v.length >= 12) s++
    if (v.length >= 16) s++
    if (/[a-z]/i.test(v) && /\d|[^\w]/.test(v)) s++
    if (new Set(v).size >= 10) s++
    s = v ? (v.length < 12 ? 1 : Math.max(1, s)) : 0
    meter.dataset.s = String(s)
    word.textContent = 'Password strength' + (v ? ': ' + (v.length < 12 ? 'too short' : ['', 'weak', 'fair', 'good', 'strong'][s]) : '')
  })
  i.meter = meter
  return i
}
// A password field with its meter and hint; a real <label> so the input keeps its name.
// A new password always states the rule, and the input is described by meter, rule and error.
const pwField = (label, p) => {
  p.id = 'pw'
  const hint = p.meter && h('span', { class: 'hint', id: 'pw-hint' }, 'At least 12 characters. A short phrase works well.')
  const err = h('span', { class: 'err', role: 'alert', id: 'pw-err' })
  err.hidden = true
  p.setAttribute('aria-describedby', p.meter ? 'pw-strength pw-hint pw-err' : 'pw-err')
  return h('div', { class: 'field', dataset: { field: 'password' } }, h('label', { for: p.id }, label), p, p.meter, hint, err)
}
const after = async () => {
  await loadSession()
  shell = null
  const q = new URLSearchParams(location.search)
  const next = q.get('next')
  nav(state.session?.mfaPending ? '/mfa' + (next ? '?next=' + encodeURIComponent(next) : '') : next && next.startsWith('/') && !next.startsWith('//') ? next : home(), { replace: true })
}

function authScreen(path, q) {
  const token = q.get('token') || ''
  if (path === '/signin') {
    authLayout(
      { title: 'Sign in', sub: 'Use your work email to open your workspace.' },
      onSubmit(
        h('form', { novalidate: false }, field('Work email', input({ name: 'email', type: 'email', required: true, autocomplete: 'username', maxlength: 254 })), field('Password', pw('password', 'current-password')), h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('a', { href: '/forgot', class: 'small hit' }, 'Forgot password?')), btn('Sign in', { kind: 'primary', type: 'submit' })),
        async (v) => {
          const r = await post('/auth/signin', v)
          if (r.mfaRequired) {
            await loadSession()
            return nav('/mfa' + (q.get('next') ? '?next=' + encodeURIComponent(q.get('next')) : ''), { replace: true })
          }
          await after()
        },
      ),
      h('p', { class: 'auth-alt' }, 'New to Relay? ', h('a', { href: '/signup' }, 'Create a workspace')),
    )
  } else if (path === '/signup') {
    const p = pw()
    authLayout(
      { title: 'Create account', heading: 'Create your workspace' },
      onSubmit(
        h('form', null, field('Your name', input({ name: 'name', required: true, maxlength: 120, autocomplete: 'name' })), field('Work email', input({ name: 'email', type: 'email', required: true, autocomplete: 'email', maxlength: 254 })), pwField('Password', p), field('Brand or company', input({ name: 'orgName', required: true, maxlength: 120, autocomplete: 'organization' }), { name: 'orgName' }), btn('Create workspace', { kind: 'primary', type: 'submit' })),
        async (v) => {
          await post('/auth/signup', { ...v, ...regional() })
          await after()
        },
      ),
      h('p', { class: 'auth-alt' }, 'Already have an account? ', h('a', { href: '/signin' }, 'Sign in')),
    )
  } else if (path === '/forgot') {
    // The live region exists before the result lands in it, so the swap is announced.
    const sent = h('div', { role: 'status' })
    const form = onSubmit(h('form', null, field('Email', input({ name: 'email', type: 'email', required: true, autocomplete: 'username' })), btn('Send reset link', { kind: 'primary', type: 'submit' })), async (v) => {
      await post('/auth/forgot', v)
      head.sub.remove()
      form.remove()
      // Focus goes to the heading, so the message below is announced once, by its live region.
      head.h1.tabIndex = -1
      head.h1.focus()
      sent.append(h('div', { class: 'banner good' }, icon('check', 'sm'), h('span', null, 'If that address has an account, a reset link is on its way. Check your inbox.')))
    })
    const head = authLayout({ title: 'Reset your password', sub: 'Enter your account email. If it exists, we send a reset link valid for 30 minutes.' }, form, sent, backToSignin())
  } else if (path === '/reset') {
    const p = pw()
    authLayout(
      { title: 'Choose a new password' },
      onSubmit(h('form', null, pwField('New password', p), btn('Save password', { kind: 'primary', type: 'submit' })), async (v) => {
        await post('/auth/reset', { token, password: v.password })
        toast('Password updated. Sign in with your new password.')
        nav('/signin', { replace: true })
      }),
      h('div', { class: 'stack tight' }, h('p', { class: 'auth-alt' }, 'Link expired? ', h('a', { href: '/forgot' }, 'Request a new one')), backToSignin()),
    )
  } else if (path === '/verify') {
    const body = h('div', { class: 'stack' })
    const { h1, sub } = authLayout({ title: 'Confirm email', sub: 'Confirming your email…' }, body)
    sub.setAttribute('role', 'status')
    sub.classList.add('loading-line')
    sub.prepend(icon('refresh', 'sm spin'))
    post('/auth/verify', { token })
      .then(async () => {
        if (sub.isConnected) {
          h1.textContent = 'Email confirmed'
          document.title = 'Email confirmed · Relay'
          sub.className = 'banner good'
          sub.replaceChildren(icon('check', 'sm'), h('span', null, 'Your address is verified. Continue to your workspace.'))
          body.append(h('a', { class: 'btn primary', href: '/' }, 'Continue'))
        }
        await loadSession().catch(() => {})
        shell = null
      })
      .catch((e) => {
        sub.textContent = ''
        body.append(errorBox(e.message), h('p', { class: 'auth-alt' }, 'If the link has expired, sign in and choose Resend email.'), backToSignin())
      })
  } else if (path === '/invite') {
    const body = h('div', { class: 'stack' })
    const { sub } = authLayout({ title: 'Join workspace', sub: 'Checking your invitation…' }, body)
    sub.setAttribute('role', 'status')
    post('/invites/preview', { token })
      .then((inv) => {
        if (!sub.isConnected) return
        const p = inv.existing ? pw('password', 'current-password') : pw()
        sub.replaceChildren('You are invited to ', h('b', null, inv.org), ' as ', h('b', null, roleName(inv.role)), ' with ', h('b', null, inv.email), '.')
        body.append(
          onSubmit(
            h('form', null, !inv.existing && field('Your name', input({ name: 'name', required: true, maxlength: 120, autocomplete: 'name' })), pwField(inv.existing ? 'Your Relay password' : 'Create a password', p), btn('Accept and join', { kind: 'primary', type: 'submit' })),
            async (v) => {
              const r = await post('/invites/accept', { token, ...v })
              if (r?.mfaRequired) {
                await loadSession()
                return nav('/mfa', { replace: true })
              }
              await after()
            },
          ),
        )
        focusFirst()
      })
      .catch((e) => {
        sub.textContent = ''
        // only a refused token (400) is fixed by a new invitation, not a lost connection
        body.append(errorBox(e.message), ...(e.status === 400 ? [h('p', { class: 'auth-alt' }, 'Ask your teammate to send a new invitation.')] : []), backToSignin('Go to sign in'))
      })
  } else if (path === '/mfa') {
    if (!state.session?.mfaPending) return nav('/signin', { replace: true })
    let recovery = false
    const code = input({ name: 'code', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, pattern: '[0-9]{6}' })
    const lab = h('span', null, 'Six-digit code from your authenticator app')
    const toggle = h('button', { type: 'button', class: 'linkish alt' }, 'Use a recovery code instead')
    toggle.onclick = () => {
      recovery = !recovery
      lab.textContent = recovery ? 'Recovery code' : 'Six-digit code from your authenticator app'
      code.inputMode = recovery ? 'text' : 'numeric'
      code.maxLength = recovery ? 32 : 6
      code.pattern = recovery ? '.+' : '[0-9]{6}'
      code.autocomplete = recovery ? 'off' : 'one-time-code'
      toggle.textContent = recovery ? 'Use authenticator code' : 'Use a recovery code instead'
      code.value = ''
      code.focus()
    }
    authLayout(
      { title: 'Two-step verification' },
      onSubmit(h('form', null, h('label', { class: 'field', dataset: { field: 'code' } }, lab, code, Object.assign(h('span', { class: 'err', role: 'alert' }), { hidden: true })), btn('Verify', { kind: 'primary', type: 'submit' }), toggle), async (v) => {
        await post('/auth/mfa', { code: v.code })
        await after()
      }),
      h('p', { class: 'auth-alt' }, h('a', { href: '#', onclick: (e) => (e.preventDefault(), signOut()) }, 'Sign in as someone else')),
    )
  } else if (path === '/welcome') {
    if (!state.session) return nav('/signin', { replace: true })
    authLayout(
      { title: 'Create a workspace', sub: 'You are not a member of any workspace yet. Create one, or ask a teammate to invite you.' },
      onSubmit(h('form', null, field('Brand or company', input({ name: 'name', required: true, maxlength: 120 })), btn('Create workspace', { kind: 'primary', type: 'submit' })), async (v) => {
        state.session = await post('/orgs', { ...v, ...regional() })
        shell = null
        nav('/channels', { replace: true })
      }),
      h('p', { class: 'auth-alt' }, h('a', { href: '#', onclick: (e) => (e.preventDefault(), signOut()) }, 'Sign out')),
    )
  }
}

// Session refresh when returning to the tab after a long absence.
let hiddenAt = 0
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hiddenAt = Date.now()
  else if (state.session && Date.now() - hiddenAt > 30 * 60_000) loadSession().then(() => !state.session && route()).catch(() => {})
})

// Boot
async function start() {
  try {
    await loadSession()
  } catch (e) {
    root.replaceChildren(h('div', { class: 'boot' }, h('div', { class: 'empty' }, h('h3', null, 'Relay is not reachable'), h('p', null, e.message), btn('Retry', { kind: 'primary', ic: 'refresh', onclick: () => location.reload() }))))
    return recover(start)
  }
  route()
}
start()
