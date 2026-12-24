// The Creator page, the picture drawer, the composer and approvals against the real server through a
// stand-in page: every state draws, every button calls the right thing, and nothing internal shows.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { boot, signup } from './helpers.mjs'
import { page } from './dom.mjs'
import { JPEG, PNG } from './creator-mocks.mjs'

process.env.RENDERER_URL = 'http://127.0.0.1:9'
process.env.TEST_AI_KEY = 'test-key'
const INTERNAL = /claude|haiku|undefined|null|NaN|\[object|pack_front|carousel-4|renderer|birefnet/i
let env, c, org, doc, ui, C, S, P, A, channel, product, went = [], real
const ins = (table, row) => env.superDb`insert into ${env.superDb(table)} ${env.superDb(row)} returning *`.then((r) => r[0])
const json = (x) => env.superDb.json(x)
const wait = async (ok, what) => {
  for (let i = 0; i < 300; i++) {
    if (await ok()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  assert.fail('never happened: ' + what)
}
const find = (root, tag, text) => root.querySelectorAll(tag).find((e) => e.textContent.trim().startsWith(text))
const drawerNow = () => doc.querySelectorAll('.drawer').at(-1)
const settle = () => new Promise((r) => setTimeout(r, 330))
const shut = async () => (ui.closeDrawer(true), settle())
const open = async (fn, query = '') => {
  went = []
  const view = ui.h('div', null)
  doc.body.append(view)
  await fn(view, { q: new URLSearchParams(query), signal: new AbortController().signal, nav: (p) => went.push(p) })
  return view
}
const asset = async (title, more = {}, detail) => {
  const a = await ins('assets', { org_id: org, title, kind: 'image', mime: 'image/jpeg', bytes: JPEG, size: JPEG.length, ...more })
  if (detail) await ins('asset_details', { asset_id: a.id, org_id: org, status: 'ready', ...detail })
  return a
}
const FUTURE = () => new Date(Date.now() + 3 * 86400_000)
const newPost = (more = {}) => ins('posts', { org_id: org, channel_id: channel.id, caption: 'Crunch time', status: 'draft', scheduled_at: FUTURE(), ...more })
const picture = async (post, more = {}) =>
  ins('creatives', { org_id: org, post_id: post.id, product_id: product.id, medium: 'photo', status: 'ready', step: 'done', template: 'pack-hero', concepts: json([{ template: 'pack-hero', version: 1, slots: { hook: 'Crunch, sorted' }, files: {} }, { template: 'pack-hero', version: 1, slots: { hook: 'Next idea' }, files: {} }]), chosen: 0, ...more })

before(async () => {
  env = await boot()
  c = env.client()
  org = (await signup(c, 'owner@creatorui.test', 'UI')).org.id
  channel = await ins('channels', { org_id: org, platform: 'instagram', handle: 'snack.test', credentials: (await import('../src/security.mjs')).encrypt({ id: '1', token: 'x', version: 'v24.0' }) })
  product = await ins('products', { org_id: org, name: 'Roasted Makhana', flavour: 'Peri-Peri', colour: '#b3261e' })
  doc = page()
  real = globalThis.fetch
  globalThis.fetch = (url, o = {}) => (String(url).startsWith('/') ? real(`http://127.0.0.1:${env.port}${url}`, { ...o, headers: { ...o.headers, cookie: c.cookie, origin: 'http://127.0.0.1:' + env.port } }) : real(url, o))
  ui = await import('../web/ui.js')
  ;[S, C, P, A] = await Promise.all(['studio', 'create', 'posts', 'admin'].map((m) => import(`../web/${m}.js`)))
  ui.state.session = await ui.get('/session')
  ui.state.session.ai = true
})
after(async () => {
  globalThis.fetch = real
  await env.close()
})

describe('Creator page', () => {
  test('each section draws for an empty workspace, and leads through setting up', async () => {
    for (const [tab, t] of [['pictures', 'Get ready'], ['products', 'Peri-Peri'], ['photos', 'No photos yet'], ['claims', 'No claims yet'], ['look', 'Company line'], ['results', 'Four-slide carousel']]) {
      const v = await open(C.create, 'tab=' + tab)
      assert.ok(v.textContent.includes(t), `${tab}: ${t}`)
      assert.doesNotMatch(v.textContent, INTERNAL, tab)
      v.remove()
    }
  })
  test('a product is added, changed and deleted', async () => {
    let v = await open(C.create, 'tab=products')
    await find(v, 'button', 'Add a product').click()
    let f = drawerNow().querySelector('form')
    f.elements.name.value = 'Roasted Makhana'
    f.elements.flavour.value = 'Mint'
    f.elements.colour.value = '#0a7a55'
    f.elements.mood.value = 'light'
    await f.fire('submit')
    const mint = (await ui.get('/products')).find((p) => p.flavour === 'Mint')
    assert.equal(mint.mood, 'light')
    assert.ok(went.at(-1).includes('tab=products'))
    v.remove()
    await settle()
    v = await open(C.create, 'tab=products')
    assert.ok(v.textContent.includes('Mint'))
    v.remove()
    await ui.del('/products/' + mint.id)
  })
  test('a claim needs proof, and one a food may never make is refused in the form', async () => {
    const v = await open(C.create, 'tab=claims')
    await find(v, 'button', 'Add a claim').click()
    const f = drawerNow().querySelector('form')
    f.elements.claim.value = 'Cures diabetes'
    f.elements.proof.value = 'Lab report 12'
    f.elements.expiresOn.value = ''
    await f.fire('submit')
    assert.match(f.textContent, /may not claim/)
    f.elements.claim.value = 'Source of protein'
    await f.fire('submit')
    assert.equal((await ui.get('/claims')).length, 1)
    v.remove()
    await settle()
    const again = await open(C.create, 'tab=claims')
    assert.match(again.textContent, /Source of protein.*Every product.*Lab report 12.*No end date/s)
    again.remove()
  })
  test('a cutout is approved by a person, who first confirms odd spelling on the pack', async () => {
    const a = await asset('poster', {}, { shot: 'pack_front', product_id: product.id, pack_words: 'MOOMBA PERI-PARI ROASTED MAKHANA' })
    await ins('cutouts', { asset_id: a.id, org_id: org, status: 'waiting', png: PNG })
    const v = await open(C.create, 'tab=photos')
    assert.match(v.textContent, /Check cutout/)
    await v.querySelectorAll('button.pick')[0].click()
    const d = drawerNow()
    assert.match(d.textContent, /reads “PARI”/)
    const run = find(d, 'button', 'Approve cutout').click()
    await wait(() => doc.querySelectorAll('dialog').length, 'the spelling question')
    const box = doc.querySelectorAll('dialog').at(-1)
    box.close('ok')
    await run
    assert.equal((await env.superDb`select status from cutouts where asset_id = ${a.id}`)[0].status, 'approved')
    v.remove()
    await settle()
  })
  test('someone who only looks gets no buttons that change things', async () => {
    const was = ui.state.session.permissions
    ui.state.session.permissions = ['content.view']
    try {
      for (const tab of ['pictures', 'products', 'photos', 'claims', 'look']) {
        const v = await open(C.create, 'tab=' + tab)
        for (const t of ['Add', 'Save', 'Remove', 'Suggest', 'Upload']) assert.ok(!find(v, 'button', t), `${tab}: ${t}`)
        v.remove()
      }
    } finally {
      ui.state.session.permissions = was
    }
  })
  test('the look and the limits are saved', async () => {
    const v = await open(C.create, 'tab=look')
    const [look, how] = v.querySelectorAll('form')
    look.elements.companyLine.value = 'By Test Foods'
    look.elements.language.value = 'hinglish'
    look.elements.logoAssetId.value = ''
    await look.fire('submit')
    how.elements.model.value = 'sonnet'
    how.elements.dailyLimit.value = '20'
    await how.fire('submit')
    assert.deepEqual([(await ui.get('/brand/look')).language, (await ui.get('/creative/setup')).settings.dailyLimit], ['hinglish', 20])
    v.remove()
  })
})

describe('picture drawer', () => {
  test('it follows the work, then shows the picture without being asked', async () => {
    const p = await newPost()
    const k = await picture(p, { status: 'queued', step: 'words', concepts: json([]), template: null })
    let done = 0
    await S.openStudio(k.id, { onDone: () => done++ })
    const d = drawerNow()
    assert.match(d.textContent, /Being made.*Writing the words.*Drawing and checking/s)
    assert.ok(!find(d, 'button', 'Approve'), 'nothing to approve yet')
    const a = await asset('made', { origin: 'render' })
    await env.superDb`update posts set asset_id = ${a.id}, status = 'pending_approval' where id = ${p.id}`
    await env.superDb`update creatives set status = 'ready', step = 'done', template = 'pack-hero', concepts = ${json([{ template: 'pack-hero', version: 1, slots: { hook: 'Crunch, sorted' }, files: {} }])} where id = ${k.id}`
    await wait(() => d.querySelectorAll('.slides img').length === 1, 'the picture shows')
    assert.doesNotMatch(d.textContent, INTERNAL)
    await find(d, 'button', 'Approve and schedule').click()
    assert.equal((await ui.get('/posts/' + p.id)).status, 'scheduled')
    assert.equal(done, 1, 'the page behind is refreshed once')
    await settle()
  })
  test('a carousel shows every slide; open questions show before approving; try another and new words work', async () => {
    const p = await newPost({ status: 'pending_approval' })
    const ids = []
    for (let i = 0; i < 4; i++) ids.push((await asset('s' + i, { origin: 'render' })).id)
    await env.superDb`update posts set asset_id = ${ids[0]} where id = ${p.id}`
    for (const [position, asset_id] of ids.entries()) await ins('post_assets', { post_id: p.id, org_id: org, position, asset_id })
    const slots = { hook: 'Four o’clock', line: 'Slow roasted', line2: 'For your desk', cta: 'Order today' }
    const k = await picture(p, { medium: 'carousel', status: 'held', template: 'carousel-4', concepts: json([{ template: 'carousel-4', version: 1, slots, files: {} }, { template: 'carousel-4', version: 1, slots: { ...slots, hook: 'Next' }, files: {} }]), problems: ['The words sit on a busy part of the photo.'] })
    await S.openStudio(k.id)
    const d = drawerNow()
    assert.equal(d.querySelectorAll('.slides img').length, 4)
    assert.match(d.textContent, /Check this before you approve.*busy part/s)
    for (const t of ['Slide 1', 'Slide 2', 'Slide 3', 'Slide 4, call to action']) assert.ok(d.textContent.includes(t), t)
    const f = d.querySelector('form')
    f.elements.hook.value = 'Cures diabetes'
    await f.fire('submit')
    assert.match(f.textContent, /cannot go on the picture/)
    await find(d, 'button', 'Try another').click()
    const [row] = await env.superDb`select status, chosen from creatives where id = ${k.id}`
    assert.deepEqual({ ...row }, { status: 'queued', chosen: 1 })
    assert.match(d.textContent, /Being made/)
    await shut()
  })
  test('a failed picture says why and offers another go; an approved post offers no changes', async () => {
    const p = await newPost()
    const k = await picture(p, { status: 'failed', concepts: json([]), template: null, error: 'Add an approved picture of the pack first.' })
    await S.openStudio(k.id)
    assert.match(drawerNow().textContent, /Add an approved picture of the pack first/)
    assert.ok(find(drawerNow(), 'button', 'Try again'))
    await shut()
    const q = await newPost({ status: 'scheduled', asset_id: (await asset('x', { origin: 'render' })).id })
    const j = await picture(q)
    await S.openStudio(j.id)
    assert.match(drawerNow().textContent, /This post is approved/)
    assert.ok(!drawerNow().querySelectorAll('footer button').length)
    await shut()
  })
})

describe('posts', () => {
  test('approvals show the picture and what the last look found', async () => {
    const v = await open(P.posts, 'view=approvals')
    assert.ok(v.querySelectorAll('.appr .pthumb').length)
    v.remove()
    const l = await open(P.posts, 'view=list')
    assert.ok(l.textContent.includes('Could not be made'))
    assert.ok(l.querySelectorAll('.pthumb b').some((b) => b.textContent === '4'))
    l.remove()
  })
  test('the composer sends files in the chosen order and keeps them when only the caption changes', async () => {
    const one = await asset('One')
    const two = await asset('Two')
    const [ch, plats] = [await ui.get('/channels'), Object.fromEntries((await ui.get('/platforms')).map((p) => [p.id, p]))]
    await P.composer({ channels: ch, plats })
    let d = drawerNow()
    await find(d, 'button', 'Add media').click()
    await wait(() => drawerNow() !== d && drawerNow().querySelectorAll('.pick').length > 1, 'the library')
    const lib = drawerNow()
    const use = (t) => lib.querySelectorAll('.pick').find((b) => b.getAttribute('aria-label') === 'Use ' + t)
    await use('Two').click()
    await use('One').click()
    await find(lib, 'button', 'Add 2 files').click()
    await settle()
    assert.deepEqual(d.querySelectorAll('.files .grow').map((x) => x.textContent), ['Two', 'One'])
    await d.querySelectorAll('.files button').find((b) => b.getAttribute('title') === 'Move Two later').click()
    d.querySelector('textarea').value = 'In order'
    await find(d, 'button', 'Save draft').click()
    const saved = (await ui.get('/posts')).find((p) => p.caption === 'In order')
    assert.deepEqual(saved.asset_ids, [one.id, two.id])
    await settle()
    await P.composer({ channels: ch, plats, post: saved })
    d = drawerNow()
    d.querySelector('textarea').value = 'In order, again'
    await find(d, 'button', 'Save').click()
    assert.deepEqual((await ui.get('/posts/' + saved.id)).asset_ids, [one.id, two.id])
    await settle()
  })
  test('music is offered only for a single video, and the post drawer offers a picture', async () => {
    const vid = await asset('Clip', { kind: 'video', mime: 'video/mp4' })
    const p = await newPost({ asset_id: vid.id, audio: json({ id: '42', title: 'Desi beat', volume: 100, videoVolume: 100 }), ai_label: true })
    const ch = await ui.get('/channels')
    const plats = Object.fromEntries((await ui.get('/platforms')).map((x) => [x.id, x]))
    await P.composer({ channels: ch, plats, post: await ui.get('/posts/' + p.id) })
    assert.match(drawerNow().textContent, /Desi beat/)
    await find(drawerNow(), 'button', 'Remove music').click()
    await find(drawerNow(), 'button', 'Save').click()
    const now = await ui.get('/posts/' + p.id)
    assert.deepEqual([now.audio, now.ai_label], [null, true])
    await settle()
    await P.postDrawer(p.id)
    assert.match(drawerNow().textContent, /Labelled as made with AI/)
    await find(drawerNow(), 'button', 'Make the picture').click()
    assert.match(drawerNow().textContent, /Carousel of four slides/)
    await shut()
  })
})

test('Media keeps a description for people who cannot see the picture', async () => {
  const v = await open(A.media)
  await v.querySelectorAll('.pick').find((b) => b.getAttribute('aria-label') === 'Open One').click()
  const f = drawerNow().querySelector('form')
  f.elements.alt.value = 'A bowl of makhana'
  await f.fire('submit')
  assert.ok((await ui.get('/assets')).some((a) => a.alt_text === 'A bowl of makhana'))
  v.remove()
  await shut()
})

test('no script sets inline styles or raw HTML, and every class the new screens use exists', () => {
  const css = readFileSync(new URL('../web/styles.css', import.meta.url), 'utf8')
  for (const f of ['studio', 'create']) {
    const src = readFileSync(new URL(`../web/${f}.js`, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /innerHTML|style:|\.style\b/, f)
    for (const [, list] of src.matchAll(/class: '([^']+)'/g)) for (const k of list.trim().split(/\s+/)) assert.ok(css.includes('.' + k), `${f}: .${k}`)
  }
})
