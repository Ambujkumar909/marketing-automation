// Shared UI toolkit: DOM builder, icons, API client, formatting, overlays.
// Everything renders through textContent/attributes: API data is never parsed as HTML.

export const state = { session: null, theme: localStorage.getItem('relay.theme') || 'system' }
export const can = (p) => !!state.session?.permissions?.includes(p)

// ---------- DOM ----------
const SVG = 'http://www.w3.org/2000/svg'
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag)
  if (attrs)
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue
      if (k === 'class') el.className = v
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
      else if (k === 'dataset') Object.assign(el.dataset, v)
      else if (k === 'value' && 'value' in el) el.value = v
      else if (k === 'checked' || k === 'selected' || k === 'disabled') el[k] = !!v
      else el.setAttribute(k, v === true ? '' : v)
    }
  add(el, kids)
  return el
}
function add(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue
    if (Array.isArray(k)) add(el, k)
    else el.append(k instanceof Node ? k : document.createTextNode(String(k)))
  }
}
export const frag = (...kids) => {
  const f = document.createDocumentFragment()
  add(f, kids)
  return f
}
export function svg(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v)
  for (const k of kids.flat()) if (k != null) el.append(k instanceof Node ? k : document.createTextNode(String(k)))
  return el
}
export const $ = (sel, root = document) => root.querySelector(sel)

// ---------- Icons (Lucide, ISC licence) ----------
const P = {
  dashboard: ['r:3,3,7,9,1', 'r:14,3,7,5,1', 'r:14,12,7,9,1', 'r:3,16,7,5,1'],
  calendar: ['M8 2v4', 'M16 2v4', 'r:3,4,18,18,2', 'M3 10h18'],
  megaphone: ['m3 11 18-5v12L3 14v-3z', 'M11.6 16.8a3 3 0 1 1-5.8-1.6'],
  compass: ['c:12,12,10', 'm16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36 6.36-2.12z'],
  chart: ['M3 3v18h18', 'M18 17V9', 'M13 17V5', 'M8 17v-3'],
  eye: ['M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z', 'c:12,12,3'],
  report: ['M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z', 'M14 2v6h6', 'M16 13H8', 'M16 17H8', 'M10 9H8'],
  inbox: ['M22 12h-6l-2 3h-4l-2-3H2', 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z'],
  kanban: ['M6 5v11', 'M12 5v6', 'M18 5v14'],
  image: ['r:3,3,18,18,2', 'c:9,9,2', 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'],
  plug: ['M12 22v-5', 'M9 8V2', 'M15 8V2', 'M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z'],
  users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'c:9,7,4', 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
  shield: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10', 'm9 12 2 2 4-4'],
  sliders: ['M21 4h-7', 'M10 4H3', 'M21 12h-9', 'M8 12H3', 'M21 20h-5', 'M12 20H3', 'M14 2v4', 'M8 10v4', 'M16 18v4'],
  refresh: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
  plus: ['M5 12h14', 'M12 5v14'],
  right: ['m9 18 6-6-6-6'],
  left: ['m15 18-6-6 6-6'],
  down: ['m6 9 6 6 6-6'],
  up: ['M7 17 17 7', 'M7 7h10v10'],
  dn: ['m7 7 10 10', 'M17 7v10H7'],
  flat: ['M5 12h14'],
  check: ['M20 6 9 17l-5-5'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  alert: ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z', 'M12 9v4', 'M12 17h.01'],
  stop: ['c:12,12,10', 'M12 8v4', 'M12 16h.01'],
  info: ['c:12,12,10', 'M12 16v-4', 'M12 8h.01'],
  trend: ['M22 7 13.5 15.5 8.5 10.5 2 17', 'M16 7h6v6'],
  wand: ['M15 4V2', 'M15 16v-2', 'M8 9h2', 'M20 9h2', 'M17.8 11.8 19 13', 'M15 9h.01', 'M17.8 6.2 19 5', 'm3 21 9-9', 'M12.2 6.2 11 5'],
  logout: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 17 5-5-5-5', 'M21 12H9'],
  sun: ['c:12,12,4', 'M12 2v2', 'M12 20v2', 'm4.93 4.93 1.41 1.41', 'm17.66 17.66 1.41 1.41', 'M2 12h2', 'M20 12h2', 'm6.34 17.66-1.41 1.41', 'm19.07 4.93-1.41 1.41'],
  moon: ['M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z'],
  more: ['c:12,12,1', 'c:19,12,1', 'c:5,12,1'],
  trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'],
  pencil: ['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z'],
  send: ['m22 2-7 20-4-9-9-4Z', 'M22 2 11 13'],
  clock: ['c:12,12,10', 'M12 6v6l4 2'],
  lock: ['r:3,11,18,11,2', 'M7 11V7a5 5 0 0 1 10 0v4'],
  link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
  upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm17 8-5-5-5 5', 'M12 3v12'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
  external: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
  pause: ['r:6,4,4,16,1', 'r:14,4,4,16,1'],
  play: ['m6 3 14 9-14 9V3z'],
  copy: ['r:8,8,14,14,2', 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'],
  grid: ['r:3,3,7,7,1', 'r:14,3,7,7,1', 'r:14,14,7,7,1', 'r:3,14,7,7,1'],
  msg: ['M7.9 20A9 9 0 1 0 4 16.1L2 22Z'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
  table: ['M12 3v18', 'r:3,3,18,18,2', 'M3 9h18', 'M3 15h18'],
  building: ['M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z', 'M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2', 'M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2', 'M10 6h4', 'M10 10h4', 'M10 14h4', 'M10 18h4'],
  key: ['m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4', 'm21 2-9.6 9.6', 'c:7.5,15.5,5.5'],
  heart: ['M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z'],
  hourglass: ['M5 22h14', 'M5 2h14', 'M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22', 'M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2'],
}
export function icon(name, cls = '') {
  const s = svg('svg', { viewBox: '0 0 24 24', class: 'i ' + cls, 'aria-hidden': 'true', focusable: 'false' })
  for (const d of P[name] || P.info) {
    if (d.startsWith('c:')) {
      const [cx, cy, r] = d.slice(2).split(',')
      s.append(svg('circle', { cx, cy, r }))
    } else if (d.startsWith('r:')) {
      const [x, y, width, height, rx] = d.slice(2).split(',')
      s.append(svg('rect', { x, y, width, height, rx }))
    } else s.append(svg('path', { d }))
  }
  return s
}

// Subtle 3D lean towards the pointer. Fine pointers only and never under reduced motion (checked on
// every move, so a changed setting applies at once). Listeners live on the node, so they die with it.
export function tilt(el, { max = 2.5, signal } = {}) {
  const fine = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)')
  let frame = 0
  const reset = () => {
    cancelAnimationFrame(frame)
    el.style.removeProperty('--rx')
    el.style.removeProperty('--ry')
  }
  el.classList.add('tilt')
  el.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || !fine.matches) return reset()
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      const r = el.getBoundingClientRect()
      el.style.setProperty('--rx', (((r.top - e.clientY) / r.height + 0.5) * 2 * max).toFixed(2) + 'deg')
      el.style.setProperty('--ry', (((e.clientX - r.left) / r.width - 0.5) * 2 * max).toFixed(2) + 'deg')
    })
  }, { signal })
  el.addEventListener('pointerleave', reset, { signal })
  signal?.addEventListener('abort', reset, { once: true })
  return el
}

// ---------- API ----------
export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message)
    Object.assign(this, { status, code, fields })
  }
}
let onUnauthorized = () => {}
export const setUnauthorized = (fn) => (onUnauthorized = fn)
const inflight = new Map()
export async function api(method, path, body, { signal, raw, headers } = {}) {
  const key = method === 'GET' ? path : null
  if (key && inflight.has(key)) return inflight.get(key)
  const p = (async () => {
    let res
    const send = () =>
      fetch(path, {
        method,
        signal,
        credentials: 'same-origin',
        headers: raw ? headers : body !== undefined ? { 'content-type': 'application/json' } : undefined,
        body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined,
      })
    try {
      // Reading twice is harmless, so ride out a dropped connection or a restarting server. Changes are never resent.
      for (const wait of key ? [400, 1200] : []) {
        res = await send().catch((e) => {
          if (e.name === 'AbortError') throw e
        })
        if (res && ![502, 503, 504].includes(res.status)) break
        res = null
        await new Promise((r) => setTimeout(r, wait))
      }
      res ||= await send()
    } catch (e) {
      if (e.name === 'AbortError') throw e
      throw new ApiError(0, 'network', navigator.onLine ? 'Relay could not be reached. Check your connection and try again.' : 'You are offline. Reconnect and try again.')
    }
    if (res.status === 204) return null
    const data = await res.json().catch(() => null)
    if (!res.ok) {
      const e = data?.error
      if (res.status === 401 && e?.code !== 'invalid_credentials' && e?.code !== 'invalid_code') onUnauthorized()
      throw new ApiError(res.status, e?.code || 'error', e?.message || 'Something went wrong. Try again.', e?.fields)
    }
    return data
  })()
  if (key) {
    inflight.set(key, p)
    p.finally(() => inflight.delete(key)).catch(() => {})
  }
  return p
}
export const get = (p, o) => api('GET', '/api/v1' + p, undefined, o)
export const post = (p, b = {}) => api('POST', '/api/v1' + p, b)
export const put = (p, b = {}) => api('PUT', '/api/v1' + p, b)
export const del = (p, b) => api('DELETE', '/api/v1' + p, b)

// ---------- Formatting ----------
const loc = () => state.session?.org?.locale || navigator.language || 'en-US'
const tz = () => state.session?.org?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
const cur = () => state.session?.org?.currency || 'USD'
const nf = new Map()
function F(key, opts) {
  const k = loc() + key
  if (!nf.has(k)) nf.set(k, new Intl.NumberFormat(loc(), opts))
  return nf.get(k)
}
export const fmt = {
  n: (v) => (v == null ? '—' : F('n', { maximumFractionDigits: 0 }).format(v)),
  compact: (v) => (v == null ? '—' : Math.abs(v) < 10_000 ? fmt.n(v) : F('c', { notation: 'compact', maximumFractionDigits: 1 }).format(v)),
  pct: (v, d = 1) => (v == null ? '—' : F('p' + d, { maximumFractionDigits: d, minimumFractionDigits: v !== 0 && Math.abs(v) < 10 ? Math.min(d, 1) : 0 }).format(v) + '%'),
  money: (v) => (v == null ? '—' : F('m' + cur(), { style: 'currency', currency: cur(), maximumFractionDigits: v >= 1000 ? 0 : 2 }).format(v)),
  moneyCompact: (v) => (v == null ? '—' : F('mc' + cur(), { style: 'currency', currency: cur(), notation: 'compact', maximumFractionDigits: 1 }).format(v)),
  signed: (v) => (v == null ? '—' : (v > 0 ? '+' : '') + fmt.n(v)),
  minutes: (v) => (v == null ? '—' : v < 60 ? `${v} min` : v < 1440 ? `${Math.round(v / 6) / 10} h` : `${Math.round(v / 144) / 10} d`),
  date: (d, o = { day: 'numeric', month: 'short' }) => (d ? new Intl.DateTimeFormat(loc(), { timeZone: tz(), ...o }).format(new Date(d)) : '—'),
  dateTime: (d) => fmt.date(d, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }),
  time: (d) => fmt.date(d, { hour: 'numeric', minute: '2-digit' }),
  ago(d) {
    if (!d) return 'never'
    const s = (Date.now() - new Date(d)) / 1000
    const r = new Intl.RelativeTimeFormat(loc(), { numeric: 'auto' })
    if (Math.abs(s) < 60) return 'just now'
    for (const [u, n] of [['minute', 60], ['hour', 3600], ['day', 86400], ['week', 604800]])
      if (Math.abs(s) < n * (u === 'week' ? 5 : u === 'day' ? 7 : u === 'hour' ? 24 : 60)) return r.format(-Math.round(s / n), u)
    return fmt.date(d, { day: 'numeric', month: 'short', year: 'numeric' })
  },
  kpi(k) {
    if (!k) return '—'
    return { number: fmt.compact, signed: fmt.signed, percent: (v) => fmt.pct(v, 2), currency: fmt.moneyCompact, minutes: fmt.minutes }[k.format]?.(k.value) ?? fmt.n(k.value)
  },
  platform: (p) => ({ instagram: 'Instagram', facebook: 'Facebook', threads: 'Threads', mastodon: 'Mastodon', bluesky: 'Bluesky', linkedin: 'LinkedIn', x: 'X' })[p] || p,
  format: (f) => (f ? f.charAt(0) + f.slice(1).toLowerCase().replace(/_/g, ' ') : '—'),
}
export const zone = tz
// Date parts in the workspace time zone.
export function partsIn(d, zoneName = tz()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: zoneName, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' })
      .formatToParts(new Date(d))
      .map((x) => [x.type, x.value]),
  )
  return { y: +p.year, m: +p.month - 1, d: +p.day, h: +p.hour, min: +p.minute, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) }
}
// Wall-clock time in the workspace zone -> Date.
export function zoned(y, m, d, hh = 0, mm = 0, zoneName = tz()) {
  let t = Date.UTC(y, m, d, hh, mm)
  for (let i = 0; i < 2; i++) {
    const p = partsIn(t, zoneName)
    t += Date.UTC(y, m, d, hh, mm) - Date.UTC(p.y, p.m, p.d, p.h, p.min)
  }
  return new Date(t)
}
export const dayKey = (d) => {
  const p = partsIn(d)
  return `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}
// <input type=datetime-local> value in workspace zone and back.
export const toLocalInput = (d) => {
  if (!d) return ''
  const p = partsIn(d)
  const z = (n) => String(n).padStart(2, '0')
  return `${p.y}-${z(p.m + 1)}-${z(p.d)}T${z(p.h)}:${z(p.min)}`
}
export const fromLocalInput = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(s || '')
  return m ? zoned(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null
}

// ---------- Small components ----------
export const btn = (label, { kind = '', ic, onclick, type = 'button', title, sm, disabled, attrs } = {}) =>
  h('button', { class: ['btn', kind, sm && 'sm', !label && 'icon'].filter(Boolean).join(' '), type, onclick, title, 'aria-label': !label ? title : null, disabled, ...attrs }, ic && icon(ic), label)

// Take the button before any await: event.currentTarget is empty once the handler has yielded.
export async function busy(button, fn) {
  if (!button) return fn()
  // a second press while it runs never settles, so it cannot report a result of its own
  if (button.getAttribute('aria-busy') === 'true') return new Promise(() => {})
  button.setAttribute('aria-busy', 'true')
  button.style.width = button.offsetWidth + 'px' // hold the width while the spinner is in
  const old = button.querySelector('.i')
  const spin = icon('refresh', 'sm')
  if (old) old.replaceWith(spin)
  else button.prepend(spin)
  try {
    return await fn()
  } finally {
    button.removeAttribute('aria-busy')
    button.style.width = ''
    if (old) spin.replaceWith(old)
    else spin.remove()
  }
}

const STATUS = {
  draft: ['', 'pencil', 'Draft'],
  pending_approval: ['warn', 'hourglass', 'Awaiting approval'],
  scheduled: ['info', 'clock', 'Scheduled'],
  publishing: ['info', 'send', 'Publishing'],
  published: ['good', 'check', 'Published'],
  failed: ['bad', 'stop', 'Failed'],
  needs_review: ['bad', 'alert', 'Check platform'],
  active: ['good', 'check', 'Active'],
  error: ['bad', 'stop', 'Needs attention'],
  paused: ['warn', 'pause', 'Paused'],
  completed: ['', 'check', 'Completed'],
  running: ['info', 'refresh', 'Generating'],
  done: ['good', 'check', 'Ready'],
}
export const statusMark = (s, label) => {
  const [cls, ic, text] = STATUS[s] || ['', 'info', s]
  return h('span', { class: 'st ' + cls + (s === 'pending_approval' ? ' hatch' : '') }, icon(ic), label || text)
}
export const statusLabel = (s) => (STATUS[s] || [, , s])[2]
export const statusIcon = (s) => (STATUS[s] || [, 'info'])[1]

export function delta(k, { suffix = '' } = {}) {
  if (!k || k.delta == null || !isFinite(k.delta)) return h('span', { class: 'delta flat' }, 'No prior data')
  const good = k.inverse ? k.delta < 0 : k.delta > 0
  const dir = Math.abs(k.delta) < 0.5 ? 'flat' : good ? 'up' : 'down'
  return h('span', { class: 'delta ' + dir }, icon(k.delta > 0.5 ? 'up' : k.delta < -0.5 ? 'dn' : 'flat'), fmt.pct(Math.abs(k.delta), 1), suffix)
}

// Empty-state picture: three stacked cards with a glyph for the kind of page, and a badge.
const ART_KIND = { '/inbox': 'inbox', '/leads': 'inbox', '/media': 'media', '/create': 'media', '/analytics': 'reports', '/competitors': 'reports', '/intel': 'reports', '/reports': 'reports', '/planner': 'reports', '/audit': 'reports' }
const ART_BADGE = { posts: ['calendar', 'blue'], inbox: ['msg', 'violet'], media: ['image', 'amber'], reports: ['report', 'green'], 404: ['compass', 'blue'] }
function art(kind) {
  const r = (cls, x, y, width, height, rx) => svg('rect', { class: cls, x, y, width, height, rx })
  const c = (cls, cx, cy, rad) => svg('circle', { class: cls, cx, cy, r: rad })
  const p = (cls, d) => svg('path', { class: cls, d })
  const glyph = {
    posts: () => [r('a-tint', 50, 31, 60, 26, 6), r('a-bar', 50, 64, 44, 5, 2.5), r('a-bar', 50, 74, 30, 5, 2.5), c('a-accent', 52, 83, 3), c('a-accent', 61, 83, 3)],
    inbox: () => [r('a-tint', 50, 32, 46, 20, 8), p('a-tint', 'M56 52l-3 7 10-7z'), r('a-bar', 57, 38, 30, 3, 1.5), r('a-bar', 57, 44, 20, 3, 1.5), r('a-accent', 66, 62, 44, 18, 8)],
    media: () => [r('a-tint', 49, 30, 62, 50, 7), c('a-sun', 63, 44, 6), p('a-accent', 'M49 74l18-20 12 13 9-9 23 18q-1 4-6 4H55q-5 0-6-6z')],
    reports: () => [r('a-bar', 50, 80, 60, 1.5, 0), ...[[54, 18], [68, 28], [82, 22], [96, 40]].map(([x, ht], i) => r(i % 2 ? 'a-accent' : 'a-tint', x, 80 - ht, 9, ht, 3))],
    404: () => [svg('rect', { class: 'a-dash', x: 50, y: 31, width: 60, height: 50, rx: 8 }), svg('text', { class: 'a-num', x: 80, y: 62, 'text-anchor': 'middle' }, '404')],
  }[kind]()
  const [name, hue] = ART_BADGE[kind]
  const badge = icon(name)
  for (const [k, v] of [['x', 113], ['y', 18], ['width', 14], ['height', 14]]) badge.setAttribute(k, v)
  return svg('svg', { class: 'art', viewBox: '0 0 160 112', width: 160, height: 112, 'aria-hidden': 'true', focusable: 'false' },
    svg('ellipse', { class: 'a-floor', cx: 80, cy: 102, rx: 52, ry: 6 }),
    svg('g', { transform: 'rotate(-10 62 58)' }, r('a-back', 30, 24, 66, 64, 10)),
    svg('g', { transform: 'rotate(8 100 56)' }, r('a-mid', 68, 20, 64, 66, 10)),
    r('a-edge', 40, 25, 80, 70, 12), r('a-face', 40, 21, 80, 70, 12), ...glyph,
    c('a-edge', 120, 28, 12), c('a-badge ' + hue, 120, 25, 12), badge)
}
export function empty(title, text, action, kind = ART_KIND[location.pathname] || 'posts') {
  return h('div', { class: 'empty' }, art(kind), h('p', { class: 'empty-t' }, title), text && h('p', null, text), action)
}
export const skeleton = (rows = 4) =>
  h('div', { class: 'stack', 'aria-busy': 'true', 'aria-label': 'Loading' }, Array.from({ length: rows }, (_, i) => h('div', { class: 'sk', dataset: { w: i } })))

export const avatar = (name) =>
  h('span', { class: 'avatar', 'aria-hidden': 'true' }, (name || '?').split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase())

export function mod(title, { meta, tools, body, cls = '', flush, id } = {}) {
  return h(
    'section',
    { class: 'mod ' + cls, id, 'aria-label': typeof title === 'string' ? title : null },
    title != null && h('header', { class: 'mh' }, h('h2', null, title), meta && h('span', { class: 'meta' }, meta), tools && h('div', { class: 'tools' }, tools)),
    h('div', { class: 'mb' + (flush ? ' flush' : '') }, body),
  )
}

export function table(cols, rows, { onRow, empty: emptyNode } = {}) {
  if (!rows.length) return emptyNode || empty('Nothing here yet', null)
  return h(
    'div',
    { class: 'tbl-wrap' },
    h(
      'table',
      // On phones each row becomes a card of label/value lines. CSS display changes strip the native table
      // semantics there, so the roles are stated.
      { class: 'tbl cards', role: 'table' },
      h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, cols.map((c) => h('th', { class: c.r ? 'r' : null, scope: 'col', role: 'columnheader' }, c.label)))),
      h(
        'tbody',
        { role: 'rowgroup' },
        rows.map((r) =>
          h(
            'tr',
            {
              role: 'row',
              class: onRow ? 'click' : null,
              tabindex: onRow ? 0 : null,
              onclick: onRow ? () => onRow(r) : null,
              onkeydown: onRow ? (e) => e.key === 'Enter' && onRow(r) : null,
            },
            cols.map((c) => h('td', { class: [c.r && 'r num', c.cls].filter(Boolean).join(' '), role: 'cell', dataset: { label: c.label } }, h('div', { class: 'v' }, c.cell(r)))),
          ),
        ),
      ),
    ),
  )
}

// ---------- Forms ----------
export function field(label, input, { hint, name } = {}) {
  const id = 'f' + Math.random().toString(36).slice(2, 8)
  input.id ||= id
  if (name) input.name = name
  const err = h('span', { class: 'err', role: 'alert' })
  err.hidden = true
  return h('label', { class: 'field', for: input.id, dataset: { field: input.name || name || '' } }, h('span', null, label), input, hint && h('span', { class: 'hint' }, hint), err)
}
// A labelled group for controls that carry their own labels (chips, checkbox sets).
export function group(label, content, name) {
  const err = h('span', { class: 'err', role: 'alert' })
  err.hidden = true
  return h('div', { class: 'field', role: 'group', 'aria-label': label, dataset: { field: name || '' } }, h('span', null, label), content, err)
}
export const input = (attrs) => h('input', { class: 'input', ...attrs })
export const textarea = (attrs) => h('textarea', { class: 'input', ...attrs })
export const select = (attrs, options) =>
  h('select', { class: 'input', ...attrs }, options.map(([v, l]) => h('option', { value: v, selected: String(attrs?.value) === String(v) }, l)))

export function formError(form, e) {
  form.querySelectorAll('.field.invalid').forEach((f) => {
    f.classList.remove('invalid')
    f.querySelector('.err').hidden = true
  })
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'))
  form.querySelector(':scope > .form-error')?.remove()
  if (!e) return
  let placed = false
  if (e.fields)
    for (const [k] of Object.entries(e.fields)) {
      const f = form.querySelector(`.field[data-field="${CSS.escape(k)}"]`)
      if (f) {
        f.classList.add('invalid')
        const er = f.querySelector('.err')
        er.replaceChildren(icon('alert', 'sm'), e.message)
        er.hidden = false
        const control = f.querySelector('input,textarea,select')
        control?.setAttribute('aria-invalid', 'true')
        if (!placed) control?.focus()
        placed = true
      }
    }
  if (!placed) form.prepend(h('div', { class: 'form-error', role: 'alert' }, icon('stop', 'sm'), h('span', null, e.message)))
}
export const values = (form) => Object.fromEntries(new FormData(form))

// Submit handler with busy state, field errors and toasts for unexpected failures.
export function onSubmit(form, fn) {
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    const b = form.querySelector('button[type=submit]') || ev.submitter
    formError(form, null)
    try {
      await (b ? busy(b, () => fn(values(form), form)) : fn(values(form), form))
    } catch (e) {
      if (e.name === 'AbortError') return
      formError(form, e)
    }
  })
  return form
}

// ---------- Overlays ----------
let tipEl
export function tip(html, x, y) {
  tipEl ||= document.body.appendChild(h('div', { class: 'tip', role: 'tooltip' }))
  if (!html) return tipEl.classList.remove('on')
  tipEl.replaceChildren(html)
  const r = tipEl.getBoundingClientRect()
  const left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x + 14))
  const top = y - r.height - 12 < 8 ? y + 16 : y - r.height - 12
  tipEl.style.left = left + 'px'
  tipEl.style.top = top + 'px'
  tipEl.classList.add('on')
}

export function toast(message, { bad } = {}) {
  const box = document.querySelector('.toasts') || document.body.appendChild(h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }))
  const t = h('div', { class: 'toast' + (bad ? ' bad' : '') }, icon(bad ? 'stop' : 'check', 'sm'), h('span', null, message))
  box.append(t)
  setTimeout(() => {
    t.classList.add('off')
    setTimeout(() => t.remove(), 200)
  }, bad ? 6000 : 3200)
}
// Copying can be refused by the browser, so say so instead of failing silently.
export const copy = async (text, done) => {
  try {
    await navigator.clipboard.writeText(text)
    toast(done)
  } catch {
    toast('Could not copy. Select the text and copy it instead.', { bad: true })
  }
}
export const fail = (e) => e?.name !== 'AbortError' && toast(e?.message || 'Something went wrong.', { bad: true })

// Side drawer on desktop, bottom sheet on phones. Returns {el, body, foot, close}.
let openDrawer = null
// over: open on top of the current drawer and return to it, instead of replacing it.
export function drawer(title, { wide, onClose, over } = {}) {
  const under = over ? openDrawer : null
  if (!under) closeDrawer(true)
  const last = document.activeElement
  const scrim = h('div', { class: 'scrim' })
  const body = h('div', { class: 'body' })
  const foot = h('footer')
  foot.hidden = true
  const heading = h('h2', { id: 'dlg-t' }, title)
  const el = h(
    'div',
    { class: 'drawer' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dlg-t', tabindex: -1 },
    h('header', null, h('span', { class: 'grab', 'aria-hidden': 'true' }), heading, h('span', { class: 'spacer' }), btn('', { kind: 'ghost', ic: 'x', title: 'Close', onclick: () => api.close() })),
    body,
    foot,
  )
  const api = {
    el,
    body,
    foot,
    heading,
    close(instant) {
      if (openDrawer !== api) return
      openDrawer = under
      document.removeEventListener('keydown', key)
      el.classList.remove('on')
      scrim.classList.remove('on')
      if (!under) document.documentElement.style.overflow = ''
      const done = () => (el.remove(), scrim.remove())
      instant ? done() : setTimeout(done, 300)
      onClose?.()
      if (last?.isConnected) last.focus({ preventScroll: true })
    },
  }
  const key = (e) => {
    if (document.querySelector('dialog[open], .menu')) return // whatever is on top handles its own keys
    if (e.key === 'Escape') api.close()
    if (e.key === 'Tab') {
      const f = [...el.querySelectorAll('button,a[href],input,select,textarea,[tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent)
      if (!f.length) return
      if (e.shiftKey && document.activeElement === f[0]) (e.preventDefault(), f.at(-1).focus())
      else if (!e.shiftKey && document.activeElement === f.at(-1)) (e.preventDefault(), f[0].focus())
    }
  }
  scrim.onclick = () => api.close()
  document.addEventListener('keydown', key)
  document.body.append(scrim, el)
  document.documentElement.style.overflow = 'hidden'
  requestAnimationFrame(() => {
    scrim.classList.add('on')
    el.classList.add('on')
    el.focus({ preventScroll: true })
  })
  openDrawer = api
  return api
}
export function closeDrawer(instant) {
  while (openDrawer) openDrawer.close(instant)
}

// Promise-based confirm built on <dialog>. Optional typed confirmation and a note field.
export function confirmBox({ title, text, ok = 'Confirm', danger, typed, note, check } = {}) {
  return new Promise((resolve) => {
    const d = h('dialog', { class: 'dlg', 'aria-labelledby': 'confirm-t' })
    const typedIn = typed && input({ autocomplete: 'off', name: 'typed', required: true })
    const noteIn = note && textarea({ name: 'note', rows: 3, required: note.required, placeholder: note.placeholder || '' })
    const checkIn = check && h('input', { type: 'checkbox', name: 'check', required: true })
    const form = h(
      'form',
      { method: 'dialog' },
      h('h2', { id: 'confirm-t' }, title),
      text && h('p', { class: 'muted' }, text),
      typedIn && field(`Type “${typed}” to confirm`, typedIn),
      noteIn && field(note.label, noteIn),
      checkIn && h('label', { class: 'check' }, checkIn, h('span', null, check)),
      h('div', { class: 'row end' }, btn('Cancel', { onclick: () => d.close('') }), btn(ok, { kind: danger ? 'danger solid' : 'primary', type: 'submit' })),
    )
    form.onsubmit = (e) => {
      if (typedIn && typedIn.value !== typed) {
        e.preventDefault()
        formError(form, { message: 'The text does not match.', fields: { typed: 1 } })
        return
      }
      d.returnValue = 'ok'
    }
    d.append(form)
    d.addEventListener('close', () => {
      d.remove()
      resolve(d.returnValue === 'ok' ? (noteIn ? noteIn.value.trim() : true) : false)
    })
    document.body.append(d)
    d.showModal()
  })
}

// Anchored popover menu.
let closeMenu
export function menu(anchor, items) {
  closeMenu?.()
  const m = h(
    'div',
    { class: 'menu', role: 'menu' },
    items.map((it) =>
      it === '-'
        ? h('hr')
        : it.label && !it.onclick && !it.href
          ? h('div', { class: 'lab' }, it.label)
          : h(it.href ? 'a' : 'button', { role: 'menuitem', href: it.href, onclick: () => (close(), anchor.focus({ preventScroll: true }), it.onclick?.()), class: it.danger ? 'danger' : null }, it.ic && icon(it.ic), h('span', { class: 'clip' }, it.label), it.on && icon('check', 'sm')),
    ),
  )
  document.body.append(m)
  anchor.setAttribute('aria-expanded', 'true')
  const r = anchor.getBoundingClientRect()
  const mr = m.getBoundingClientRect()
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - mr.width - 8)) + 'px'
  m.style.top = (r.bottom + mr.height + 8 > window.innerHeight ? Math.max(8, r.top - mr.height - 6) : r.bottom + 6) + 'px'
  m.querySelector('button,a')?.focus()
  const off = (e) => {
    if (e.type === 'pointerdown') return m.contains(e.target) ? undefined : close()
    const items = [...m.querySelectorAll('button,a')]
    const to = { ArrowDown: items.indexOf(document.activeElement) + 1, ArrowUp: items.indexOf(document.activeElement) - 1, Home: 0, End: -1 }[e.key]
    if (to !== undefined) return e.preventDefault(), items.at(to % items.length).focus()
    const leaving = e.key === 'Tab' && document.activeElement === items[e.shiftKey ? 0 : items.length - 1]
    if (e.key !== 'Escape' && !leaving) return
    e.preventDefault()
    close()
    anchor.focus()
  }
  const close = (closeMenu = () => {
    m.remove()
    anchor.setAttribute('aria-expanded', 'false')
    document.removeEventListener('pointerdown', off, true)
    document.removeEventListener('keydown', off)
  })
  setTimeout(() => {
    if (!m.isConnected) return
    document.addEventListener('pointerdown', off, true)
    document.addEventListener('keydown', off)
  })
}

export function applyTheme(t = state.theme) {
  state.theme = t
  localStorage.setItem('relay.theme', t)
  if (t === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.dataset.theme = t
}

// Image downscale before upload: saves bandwidth and storage; JPEG keeps platforms happy.
export async function downscale(file, max = 2048, quality = 0.86) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return { full: file }
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const draw = (s, type, q) => {
    const c = new OffscreenCanvas(Math.round(bmp.width * s), Math.round(bmp.height * s))
    const g = c.getContext('2d')
    if (type === 'image/jpeg') {
      g.fillStyle = '#fff'
      g.fillRect(0, 0, c.width, c.height)
    }
    g.drawImage(bmp, 0, 0, c.width, c.height)
    return c.convertToBlob({ type, quality: q })
  }
  const full = scale < 1 || file.size > 3_000_000 ? await draw(scale, 'image/jpeg', quality) : file
  const thumb = await draw(Math.min(1, 480 / Math.max(bmp.width, bmp.height)), 'image/webp', 0.78)
  bmp.close()
  return { full, thumb }
}
