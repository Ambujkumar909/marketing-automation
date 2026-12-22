// Screenshots every screen at 375/768/1440 via headless Chrome over the DevTools protocol (no dependencies).
// Also reports horizontal overflow and console errors per screen, the checks a picture alone hides.
// Usage: node docs/ui/eval/shoot.mjs <label> [--dark] [--only=/overview,/posts]
// Output: docs/ui/eval/shots/<label>/<route>-<width>.png and report.json (shots/ is not committed).
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.env.UI_BASE || 'http://127.0.0.1:4290'
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const label = process.argv[2] || 'shots'
const dark = process.argv.includes('--dark')
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',')
const WIDTHS = [375, 768, 1440]
const APP = ['/overview', '/posts', '/campaigns', '/planner', '/analytics', '/competitors', '/intel', '/reports', '/inbox', '/leads', '/media', '/channels', '/team', '/audit', '/settings', '/nope']
const AUTH = ['/signin', '/signup', '/forgot']
const out = new URL(`./shots/${label}${dark ? '-dark' : ''}/`, import.meta.url)
mkdirSync(out, { recursive: true })

const signin = await fetch(BASE + '/api/v1/auth/signin', {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: BASE },
  body: JSON.stringify({ email: 'demo@relay.test', password: 'Saffron-Lotus-Kettle-41' }),
})
if (!signin.ok) throw Error('signin failed ' + signin.status + ' ' + (await signin.text()))
const cookies = signin.headers.getSetCookie().map((c) => c.split(';')[0].split('='))

const profile = mkdtempSync(join(tmpdir(), 'relay-shoot-'))
const port = 9333
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' })
let target
for (let i = 0; i < 50 && !target; i++) {
  await new Promise((r) => setTimeout(r, 200))
  target = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null)
}
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
const pending = new Map()
const events = []
ws.addEventListener('message', ({ data }) => {
  const m = JSON.parse(data)
  if (m.id) pending.get(m.id)?.(m), pending.delete(m.id)
  else events.push(m)
})
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++seq
    pending.set(id, (m) => (m.error ? rej(Error(method + ': ' + m.error.message)) : res(m.result)))
    ws.send(JSON.stringify({ id, method, params }))
  })
const evalJs = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value

await send('Page.enable')
await send('Runtime.enable')
await send('Log.enable')
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] })

const report = []
async function shoot(route, width, authed) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: width < 768 ? 812 : 900, deviceScaleFactor: 1, mobile: width < 768 })
  await send('Network.clearBrowserCookies').catch(() => {})
  if (authed) for (const [name, value] of cookies) await send('Network.setCookie', { name, value, url: BASE })
  events.length = 0
  await send('Page.navigate', { url: BASE + route })
  // Wait for the app to render: the boot mark gone and the network quiet.
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 150))
    if (await evalJs(`document.readyState === 'complete' && !document.querySelector('.boot') && !document.querySelector('[aria-busy="true"]')`)) break
  }
  await new Promise((r) => setTimeout(r, 700))
  const m = await evalJs(`({ sw: document.documentElement.scrollWidth, iw: innerWidth, h: Math.min(document.documentElement.scrollHeight, 6000),
    wide: [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1 && getComputedStyle(e).position !== 'fixed' && !e.closest('[class*=scroll], .tablewrap, .table-wrap, .x-scroll, table') }).slice(0, 5).map(e => e.tagName.toLowerCase() + '.' + [...e.classList].join('.')) })`)
  const errors = events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error')).map((e) => e.params.exceptionDetails?.exception?.description || e.params.entry?.text)
  // Grow the viewport to the page so fixed bars (mobile tab bar) land at the bottom, as on a phone.
  await send('Emulation.setDeviceMetricsOverride', { width, height: Math.max(m.h, width < 768 ? 812 : 900), deviceScaleFactor: 1, mobile: width < 768 })
  await new Promise((r) => setTimeout(r, 250))
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  const name = (route.slice(1) || 'root') + '-' + width + '.png'
  writeFileSync(new URL(name, out), Buffer.from(shot.data, 'base64'))
  report.push({ route, width, overflowX: m.sw > m.iw, wide: m.wide, errors })
  process.stdout.write(`${route} ${width}${m.sw > m.iw ? ' OVERFLOW ' + m.wide.join(' ') : ''}${errors.length ? ' ERRORS ' + errors.length : ''}\n`)
}

try {
  for (const r of APP.filter((r) => !only || only.includes(r))) for (const w of WIDTHS) await shoot(r, w, true)
  for (const r of AUTH.filter((r) => !only || only.includes(r))) for (const w of WIDTHS) await shoot(r, w, false)
} finally {
  writeFileSync(new URL('report.json', out), JSON.stringify(report, null, 2))
  ws.close()
  chrome.kill()
  await new Promise((r) => setTimeout(r, 500))
  try { rmSync(profile, { recursive: true, force: true }) } catch {}
}
const bad = report.filter((r) => r.overflowX || r.errors.length)
console.log(`${report.length} screenshots, ${bad.length} with overflow or console errors -> ${out.pathname}`)
