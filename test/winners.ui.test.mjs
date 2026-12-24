// The winners, ads and labelling screens run against the real server through a stand-in page: every state
// draws, every button calls the right thing, and nothing internal shows up in what a person reads.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { boot, signup } from './helpers.mjs'
import { page } from './dom.mjs'

const DAY = 86400_000
const NOW = Date.now()
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
let env, c, org, k, doc, ui, M, L, reloads = 0
const reload = () => reloads++
const ins = (table, row) => env.superDb`insert into ${env.superDb(table)} ${env.superDb(row)} returning *`.then((r) => r[0])
const json = (x) => env.superDb.json(x)
const wait = async (ok, what) => {
  for (let i = 0; i < 200; i++) {
    if (await ok()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  assert.fail('never happened: ' + what)
}
const find = (root, tag, text) => root.querySelectorAll(tag).find((e) => e.textContent.trim().startsWith(text))
const dialog = () => doc.querySelectorAll('.drawer').at(-1)
const record = (kind) => ({ kind, hook: { line: 'Listen to this', type: 'question', visual: 'Hand shakes pack' }, beats: [{ from: kind === 'video' ? 0 : 1, to: kind === 'video' ? 2 : 1, role: 'hook', shows: 'Hand shakes pack', text: 'Wait', said: 'Listen' }, { from: kind === 'video' ? 65 : 2, to: 70, role: 'cta', shows: 'Logo', text: '' }], product: { at: kind === 'video' ? 65 : 2, placement: 'centre' }, layout: 'close-up', textStyle: 'white caps', ending: 'logo', takeaway: 'Sound comes first.', confidence: 0.8 })

let n = 0
async function winner(over = {}, read) {
  const m = await ins('media', { org_id: org, account_kind: 'competitor', account_id: k.id, platform: 'instagram', external_id: 'u' + n++, caption: 'Caption ' + n, format: 'VIDEO', published_at: new Date(NOW - (5 + n) * DAY), likes: 300, comments: 9, observed_at: new Date(), permalink: 'https://www.instagram.com/p/x' })
  await ins('media_understanding', { media_id: m.id, org_id: org, summary: 'Pack on a table', fields: json({ hook: n % 2 ? 'Crunch time' : '' }), model: 'claude-haiku-5-5', prompt_version: 'v', confidence: 0.9, search_text: 's', purpose: 'brand_push', purpose_confidence: 0.9, purpose_model: 'claude-haiku-5-5', verdict: 'winner', ratio: 3.1, ...over })
  if (read) await ins('deep_reads', { org_id: org, media_id: m.id, ...read, ...(read.record ? { record: json(read.record) } : {}), ...(read.transcript ? { transcript: json(read.transcript) } : {}) })
  return m
}

before(async () => {
  env = await boot()
  c = env.client()
  org = (await signup(c, 'owner@ui.test', 'UI')).org.id
  k = await ins('competitors', { org_id: org, platform: 'instagram', handle: 'rival.one' })
  await winner({}, { status: 'done', certainty: 'full', source: 'link', record: record('video'), transcript: [{ at: 0.4, to: 1, text: 'Listen to <b>this</b>' }], speech: 'yes', duration: 70 })
  await winner({ ratio: 9 }, { status: 'done', certainty: 'partial', source: 'link', record: record('carousel'), note: 'Some slides could not be read.' })
  await winner({}, { status: 'needs_file', certainty: 'cover', source: 'cover', record: { ...record('video'), beats: [{ from: 0, to: 0, role: 'hook', shows: 'Pack', text: '' }], takeaway: '' }, note: 'The network does not share this file, often because of licensed music. Upload a screen recording to read it in full.' })
  await winner({}, { status: 'queued' })
  await winner({}, { status: 'failed', note: 'The breakdown came back incomplete twice. Upload the file again to retry.' })
  await winner({ purpose: null, purpose_confidence: null })
  for (let i = 0; i < 24; i++) await winner({ verdict: 'usual', ratio: 1 })
  doc = page()
  const real = globalThis.fetch
  globalThis.fetch = (url, o = {}) => (String(url).startsWith('/') ? real(`http://127.0.0.1:${env.port}${url}`, { ...o, headers: { ...o.headers, cookie: c.cookie, origin: 'http://127.0.0.1:' + env.port } }) : real(url, o))
  ui = await import('../web/ui.js')
  M = await import('../web/winners.js')
  L = await import('../web/learn.js')
  ui.state.session = (await c.get('/api/v1/auth/session')).data
  if (!ui.state.session?.permissions) ui.state.session = { permissions: ['competitors.manage', 'automation.manage', 'analytics.view', 'content.create', 'ai.use'], org: { timezone: 'Asia/Kolkata', locale: 'en-IN' }, ai: true }
})
after(() => env.close())

const load = async () => Promise.all(['/intel/winners', '/intel/labels', '/intel/ads', '/competitors'].map((p) => ui.get(p)))
const INTERNAL = /claude|haiku|sonnet|whisper|undefined|null|NaN|\[object|brand_push|few-posts|needs_file|—\s*—/i

describe('winners', () => {
  test('the list draws every state, and shows the rest on request', async () => {
    const [w, l] = await load()
    const el = M.winnersModule(w, l, reload)
    doc.body.append(el)
    for (const t of ['Read in full', 'Partly read', 'Needs a file', 'Being read', 'Could not be read', '3.1×', '@rival.one', 'Last 90 days']) assert.ok(el.textContent.includes(t), t)
    assert.doesNotMatch(el.textContent, INTERNAL)
    assert.equal(el.querySelectorAll('tbody tr').length, 6)
    el.remove()
  })
  test('each breakdown opens; speech and captions stay plain text', async () => {
    const [w, l] = await load()
    const el = M.winnersModule(w, l, reload)
    doc.body.append(el)
    const seen = []
    for (const b of el.querySelectorAll('tbody button')) {
      await b.click()
      const d = dialog()
      assert.doesNotMatch(d.textContent, INTERNAL)
      seen.push(d.textContent)
      await find(d, 'button', '').click()
      await new Promise((r) => setTimeout(r, 320))
    }
    const all = seen.join('\n')
    for (const t of ['Shot list', '0:00 to 0:02', 'first at 1:05', 'Slide by slide', 'Slide 2', 'What the cover shows', 'less certain', 'may have been boosted', 'Meta’s Ad Library', 'Listen to <b>this</b>', 'Upload and read']) assert.ok(all.includes(t), t)
    assert.ok(!seen.find((t) => t.includes('Everything that is said')).includes('Upload and read'), 'a full read asks for nothing')
    el.remove()
  })
  test('someone who can only look gets no forms or buttons that change things', async () => {
    const [w, l, a, k2] = await load()
    const was = ui.state.session.permissions
    ui.state.session.permissions = ['analytics.view', 'content.view']
    try {
      const el = M.winnersModule(w, l, reload)
      const ads = M.adsModule(a, w.clipReader, k2, reload)
      assert.ok(!find(el, 'button', 'Save') && el.querySelectorAll('input').every((i) => i.disabled))
      assert.ok(!find(ads, 'button', 'Add an ad'))
    } finally {
      ui.state.session.permissions = was
    }
  })
  test('an empty workspace explains itself', () => {
    const settings = { settleDays: 3, ratio: 1.5, minInteractions: 20, perMonth: 5, minConfidence: 0.6, longDays: 30 }
    const el = M.winnersModule({ settings, winners: [], counts: {}, unsorted: 0 }, { agreement: { n: 0, doubtful: false } }, reload)
    assert.match(el.textContent, /No winners yet.*3 days old.*1.5×.*20 or more/)
    assert.match(M.adsModule({ ads: [], longDays: 30 }, false, [], reload).textContent, /No ads yet/)
  })
})

describe('ads', () => {
  test('added with a picture, opened, marked as running and removed', async () => {
    let [w, , a, comps] = await load()
    let el = M.adsModule(a, w.clipReader, comps, reload)
    doc.body.append(el)
    await find(el, 'button', 'Add an ad').click()
    let d = dialog()
    const form = d.querySelector('form')
    assert.ok(!form.elements.files.getAttribute('accept').includes('video'), 'no clips while the reader is off')
    form.elements.advertiser.value = '@rival.one'
    form.elements.startedOn.value = '2030-01-01'
    form.elements.files.files = [new File([PNG], 'ad.heic', { type: 'image/gif' })]
    await form.fire('submit')
    assert.match(form.textContent, /cannot be in the future/)
    form.elements.startedOn.value = new Date(NOW - 40 * DAY).toISOString().slice(0, 10)
    form.elements.body.value = 'Roasted, not fried'
    form.elements.files.files = [new File(['plain text'], 'ad.txt', { type: 'text/plain' })]
    await form.fire('submit')
    assert.match(form.textContent, /The ad is saved, but the file was not/)
    form.elements.files.files = [new File([PNG], 'ad.png', { type: 'image/x-png' })]
    await form.fire('submit')
    ;[w, , a, comps] = await load()
    assert.equal(a.ads.length, 1, 'trying again does not add it twice')
    assert.deepEqual([a.ads[0].status, a.ads[0].competitor_id], ['queued', k.id])
    el.remove()
    el = M.adsModule(a, w.clipReader, comps, reload)
    doc.body.append(el)
    await find(el, 'button', 'View').click()
    d = dialog()
    assert.match(d.textContent, /Ran (39|40|41) days.*Being read/s)
    assert.doesNotMatch(d.textContent, INTERNAL)
    await find(d, 'button', 'Still running today').click()
    await wait(() => reloads > 0, 'reload')
    await new Promise((r) => setTimeout(r, 320))
    await find(el, 'button', 'View').click()
    const removing = find(dialog(), 'button', 'Remove').click()
    await wait(() => doc.querySelector('dialog'), 'confirm box')
    await doc.querySelector('dialog form').fire('submit')
    doc.querySelector('dialog').returnValue = 'ok'
    doc.querySelector('dialog').close()
    await removing
    await wait(async () => (await ui.get('/intel/ads')).ads.length === 0, 'removal')
    el.remove()
  })
  test('too many pictures, or a clip with pictures, are explained before anything is sent', async () => {
    const [w] = await load()
    const el = M.winnersModule(w, (await load())[1], reload)
    doc.body.append(el)
    await el.querySelectorAll('tbody button')[2].click()
    const form = dialog().querySelector('form')
    const pic = new File([PNG], 'a.png', { type: 'image/x-png' })
    const vid = new File(['x'], 'a.mp4', { type: 'video/mp4' })
    for (const [files, says] of [[[], /Choose a file first/], [Array(11).fill(pic), /up to 10 pictures/], [[vid, pic], /either one clip/]]) {
      form.elements.files.files = files
      await form.fire('submit')
      assert.match(form.textContent, says)
    }
    el.remove()
  })
})

describe('labelling', () => {
  test('the warning shows as soon as the answers are clearly poor', async () => {
    const [w] = await load()
    const at = (agreement) => M.winnersModule(w, { agreement }, reload).textContent
    assert.match(at({ n: 6, right: 2, doubtful: true }), /got 2 of the 6 posts you checked right/)
    assert.doesNotMatch(at({ n: 4, right: 3, doubtful: false }), /posts you checked/)
  })
  test('buttons and keys label, back and skip work, and progress counts up', async () => {
    // Posts come in a random order. One has not been sorted; answered first, it would rightly show no figure yet.
    await env.superDb`update media_understanding set purpose = 'brand_push' where purpose is null`
    const [w, l] = await load()
    const el = M.winnersModule(w, l, reload)
    doc.body.append(el)
    await find(el, 'button', 'Check the sorting').click()
    await wait(() => dialog()?.querySelectorAll('.choice').length === 4, 'first post')
    const d = dialog()
    assert.doesNotMatch(d.textContent, INTERNAL)
    assert.match(d.textContent, /Optional\./)
    assert.doesNotMatch(d.textContent, /checked|of 100|agrees with you/, 'no target and no figure before the first answer')
    await d.querySelectorAll('.choice')[3].click()
    await wait(() => d.textContent.includes('1 checked'), 'second post')
    assert.match(d.textContent, /of 1 the same\. Over all posts it is probably right between \d+% and \d+% of the time/)
    await doc.fire('keydown', { key: '1', target: { tagName: 'BODY' } })
    await wait(() => d.textContent.includes('2 checked'), 'third post')
    await doc.fire('keydown', { key: '9', target: { tagName: 'BODY' } })
    await find(d, 'button', 'Back').click()
    assert.equal(d.querySelectorAll('.choice')[0].getAttribute('aria-pressed'), 'true')
    await d.querySelectorAll('.choice')[1].click()
    await new Promise((r) => setTimeout(r, 60))
    assert.match(d.textContent, /2 checked/, 'changing an answer does not count twice')
    const rows = await env.superDb`select purpose from purpose_labels order by created_at`
    assert.deepEqual(rows.map((r) => r.purpose), ['casual', 'brand_content'])
    for (let i = 0; i < 25 && find(d, 'button', 'Skip'); i++) await find(d, 'button', 'Skip').click()
    const before = reloads
    await find(d, 'button', '').click()
    assert.equal(reloads, before + 1, 'closing after a change refreshes the page')
    el.remove()
  })
})

test('Suggest a post names the ads it looked at', () => {
  L.showSuggestion({ caption: 'c', problems: [], post: { status: 'draft', scheduled_at: new Date().toISOString() }, plan: { theme: 'taste', medium: 'reel', why: [], evidence: [], ads: [{ id: '1', advertiser: 'Rival Snacks', days: 45 }], brief: { beats: [] } } })
  assert.match(dialog().textContent, /Ads it looked at: Rival Snacks, ran 45 days/)
})

// Last, because judging again replaces the verdicts set up above.
test('rules save and judge again', async () => {
  const [w, l] = await load()
  const el = M.winnersModule(w, l, reload)
  const form = el.querySelector('form')
  form.elements.ratio.value = '2'
  const before = reloads
  await form.fire('submit')
  assert.equal(reloads, before + 1)
  assert.equal((await ui.get('/intel/winners')).settings.ratio, 2)
  form.elements.ratio.value = '99'
  await form.fire('submit')
  assert.match(form.textContent, /Times its usual/)
  assert.ok(form.querySelector('.field.invalid'))
})

test('a wrong kind is put right where it is seen, and the post stops being a winner', async () => {
  // Labelling above judged every post again, so one is made a winner by hand here: one without a label yet, because a
  // label given to a random sample stays part of the sample when it is corrected.
  await env.superDb`update media_understanding set verdict = 'winner', ratio = 2 where media_id = (select media_id from media_understanding u where not exists (select 1 from purpose_labels l where l.media_id = u.media_id) order by media_id limit 1)`
  const [w, l] = await load()
  const el = M.winnersModule(w, l, reload)
  doc.body.append(el)
  await el.querySelector('tbody button').click()
  const pick = dialog().querySelector('select')
  assert.equal(pick.value, w.winners[0].purpose)
  pick.value = 'casual'
  const before = reloads
  await pick.fire('change')
  await wait(() => reloads === before + 1, 'the page to reload')
  assert.ok(!(await ui.get('/intel/winners')).winners.some((x) => x.id === w.winners[0].id))
  const [label] = await env.superDb`select purpose, sampled from purpose_labels where media_id = ${w.winners[0].id}`
  assert.deepEqual({ ...label }, { purpose: 'casual', sampled: false })
  el.remove()
})
