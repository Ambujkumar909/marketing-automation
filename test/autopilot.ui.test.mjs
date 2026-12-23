// The Autopilot page against the real server through a stand-in page: each state draws, the switch asks first,
// and the lines and settings reach the server as chosen.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { world } from './autopilot-world.mjs'
import { page } from './dom.mjs'

const INTERNAL = /claude|haiku|undefined|null|NaN|\[object|pack_front|carousel-4|renderer|breaker|policy|hash/i
let w, a, doc, ui, page_, admin, app, went = [], base
const db = (...x) => w.db(...x)
const wait = async (ok, what) => {
  for (let i = 0; i < 300; i++) {
    if (await ok()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  assert.fail('never happened: ' + what)
}
const find = (root, tag, text) => root.querySelectorAll(tag).find((e) => e.textContent.trim().startsWith(text))
const open = async (fn = page_.autopilot, query = '') => {
  went = []
  const view = ui.h('div', null)
  doc.body.append(view)
  await fn(view, { q: new URLSearchParams(query), signal: new AbortController().signal, nav: (p) => went.push(p) })
  if (fn !== admin.audit) assert.doesNotMatch(view.textContent, INTERNAL) // the log names the exact policy and design on purpose
  return view
}
const answer = async (yes) => {
  await wait(() => doc.querySelectorAll('dialog').length, 'the question')
  const d = doc.querySelectorAll('dialog').at(-1)
  const text = d.textContent
  assert.match(text, /I have looked at the photos and lines/)
  if (yes) assert.ok(find(d, 'button', yes))
  d.returnValue = yes ? 'ok' : ''
  d.close()
  return text
}

before(async () => {
  w = await world()
  a = await w.workspace('snack', '1')
  doc = page()
  base = globalThis.fetch
  const local = (url, o = {}) => base(String(url).startsWith('/') ? `http://127.0.0.1:${w.env.port}${url}` : url, String(url).startsWith('/') ? { ...o, headers: { ...o.headers, cookie: a.c.cookie, origin: 'http://127.0.0.1:' + w.env.port } } : o)
  globalThis.fetch = local
  ui = await import('../web/ui.js')
  page_ = await import('../web/autopilot.js')
  admin = await import('../web/admin.js')
  ui.state.session = await ui.get('/session')
  ui.state.session.ai = true
})
after(() => w.close())

describe('Autopilot page', () => {
  test('off: says what it needs, lists every line, plans nothing', async () => {
    const v = await open()
    assert.match(v.textContent, /Off\. Everything it needs is here/)
    assert.match(v.textContent, /@snack is connected/)
    assert.match(v.textContent, /3 of 3 products have an approved photo/)
    assert.match(v.textContent, /Nothing planned yet/)
    assert.match(v.textContent, /Louder than your group chat/)
    assert.equal(find(v, 'button', 'Stop now'), undefined)
    v.remove()
  })
  test('turning it on asks first, and no means no', async () => {
    const v = await open()
    const f = v.querySelector('form')
    f.elements.perDay.value = '2'
    f.elements.mix.value = '70'
    const sent = f.fire('submit')
    assert.match(await answer(null), /up to 2 posts a day on @snack with nobody looking first/)
    await sent
    assert.equal((await db`select 1 from autopilot`).length, 0)
    const again = f.fire('submit')
    await answer('Turn on')
    await again
    await wait(async () => (await db`select 1 from autopilot`).length, 'signed')
    const [s] = await db`select per_day, carousel_share, times from autopilot`
    assert.deepEqual([s.per_day, s.carousel_share, [...s.times]], [2, 70, []])
    assert.ok(went.at(-1).startsWith('/autopilot'))
    v.remove()
  })
  test('on: shows what is planned, and settings start from what is in force', async () => {
    await w.round()
    const v = await open()
    assert.match(v.textContent, /On since .*turned on by owner/)
    assert.ok(v.querySelectorAll('tr').length > 2)
    assert.match(v.textContent, /Ready/)
    const f = v.querySelector('form')
    assert.equal(f.elements.perDay.value, '2')
    assert.equal(f.elements.mix.value, '70')
    v.remove()
  })
  test('fixed times and one product', async () => {
    const v = await open()
    const f = v.querySelector('form')
    f.elements.when.value = 'fixed'
    f.elements.when.fire('change')
    const boxes = f.querySelectorAll('input[type=checkbox]').filter((x) => x.name !== 'replies')
    assert.equal(boxes.length, 3)
    boxes[1].checked = false
    boxes[2].checked = false
    const sent = f.fire('submit')
    await answer('Save')
    await sent
    await wait(async () => (await db`select times from autopilot`)[0].times.length === 2, 'saved')
    const [s] = await db`select times, signed from autopilot`
    assert.deepEqual([[...s.times], s.signed.products.length], [[9, 18], 1])
    v.remove()
  })
  test('a line without its tick is saved as never used', async () => {
    const v = await open()
    const label = v.querySelectorAll('label').find((l) => l.textContent.includes('Louder than your group chat'))
    label.querySelector('input').checked = false
    await find(v, 'button', 'Save lines').click()
    await wait(async () => (await db`select off_lines from autopilot`)[0].off_lines.length === 1, 'struck')
    v.remove()
    const u = await open()
    assert.equal(u.querySelectorAll('label').find((l) => l.textContent.includes('Louder than your group chat')).querySelector('input').checked, false)
    u.remove()
  })
  test('each kind of trouble is said in words', async () => {
    const say = async (re) => { const v = await open(); assert.match(v.textContent, re); v.remove() }
    await db`update autopilot set idle = 'The workspace is paused.'`
    await say(/On, but waiting\. The workspace is paused/)
    await db`update automation_policies set breaker_tripped_at = now(), breaker_reason = 'Instagram blocked posting from this account for a while.' where action = 'autopilot'`
    await db`update autopilot set trip_kind = 'blocked', resume_at = now() + interval '2 days'`
    await say(/blocked posting.*starts again by itself/)
    await db`update autopilot set trip_kind = 'complaints', resume_at = null`
    await say(/look at your last posts and Instagram first/)
    await db`update automation_policies set breaker_tripped_at = null where action = 'autopilot'`
    await db`update autopilot set idle = null`
    await db`update channels set status = 'error', last_error = 'Instagram access token has expired.'`
    await say(/needs reconnecting.*Needed/s)
    await db`update channels set status = 'active', last_error = null`
  })
  test('Settings, Automation and the audit log read its entries', async () => {
    await w.round()
    const v = await open(admin.settings, 'tab=automation')
    assert.match(v.textContent, /Autopilot posts/)
    v.remove()
    const l = await open(admin.audit)
    assert.match(l.textContent, /Autopilot turned on or changed/)
    l.remove()
  })
  test('stop', async () => {
    const v = await open()
    await find(v, 'button', 'Stop now').click()
    await wait(async () => (await db`select mode from automation_policies where action = 'autopilot'`)[0].mode === 'off', 'off')
    assert.equal((await db`select count(*)::int n from posts`)[0].n, 0)
    v.remove()
  })
  test('someone who may only look sees no switch', async () => {
    const all = ui.state.session.permissions
    ui.state.session.permissions = ['content.view']
    const v = await open()
    assert.equal(find(v, 'button', 'Turn on'), undefined)
    assert.equal(find(v, 'button', 'Save lines'), undefined)
    assert.ok(v.querySelectorAll('select').every((x) => x.disabled))
    v.remove()
    ui.state.session.permissions = all
  })
})
