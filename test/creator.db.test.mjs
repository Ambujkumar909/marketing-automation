// The picture maker end to end against Postgres, with stand-ins for Claude and the renderer: products,
// claims, photos, cutouts, "Suggest a post" to the approval queue, another idea, own words, every way it can
// fail, tenant isolation and permissions.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { boot, signup } from './helpers.mjs'
import { aiMock, rendererMock, JPEG, PNG, MP4 } from './creator-mocks.mjs'

const DAY = 86400_000
let env, ai, rr, a, b, orgA, orgB, tenant, system, J, F, I, W, R, renderer, embed, ig, mint, peri, pack, closeup, complete
const db = (...x) => env.superDb(...x)
const ins = (table, row) => env.superDb`insert into ${env.superDb(table)} ${env.superDb(row)} returning *`.then((r) => r[0])
const upload = (c, title, bytes = JPEG, type = 'image/jpeg', q = '') => c.raw('POST', `/api/v1/assets/upload?title=${encodeURIComponent(title)}${q}`, bytes, { 'content-type': type })
const call = (org) => (o) => complete(env.sql, org, o)
const cutout = async () => ({ png: PNG, width: 800, height: 1300, note: null })
// One round of the worker's own job loops.
const photos = (o = {}) => J.drain(env.sql, { photo: (s, j) => I.processPhoto(s, j, { renderer, cutout, call: call(j.org_id), ...o }) }, { limit: 20 })
const draw = (o = {}) => J.drain(env.sql, { creative: (s, j) => F.processCreative(s, j, { renderer, call: call(j.org_id), ...o }) }, { limit: 5 })
const creative = async (postId) => (await db`select * from creatives where post_id = ${postId}`)[0]
const post = async (id) => (await db`select * from posts where id = ${id}`)[0]
const files = async (id) => (await db`select asset_id from post_assets where post_id = ${id} order by position`).map((x) => x.asset_id)
const newPost = async (org, channel, o = {}) => ins('posts', { org_id: org, channel_id: channel, caption: 'Tea time with mint makhana', status: 'draft', source: 'ai', scheduled_at: new Date(Date.now() + 3 * DAY), ...o })

before(async () => {
  ai = await aiMock()
  rr = await rendererMock()
  Object.assign(process.env, { TEST_AI_KEY: 'sk-mock', ANTHROPIC_BASE_URL: ai.url, RENDERER_URL: rr.url })
  env = await boot()
  ;({ tenant, system } = await import('../src/db.mjs'))
  J = await import('../src/jobs.mjs')
  F = await import('../src/modules/creative/flow.mjs')
  I = await import('../src/modules/creative/intake.mjs')
  R = await import('../src/modules/automation/run.mjs')
  W = await import('../src/worker.mjs')
  ;({ complete } = await import('../src/modules/ai.mjs'))
  renderer = (await import('../src/modules/creative/renderer.mjs')).rendererFrom()
  const { encrypt } = await import('../src/security.mjs')
  a = env.client()
  b = env.client()
  orgA = (await signup(a, 'owner@snack.test', 'Snack')).org.id
  orgB = (await signup(b, 'owner@other.test', 'Other')).org.id
  ig = await ins('channels', { org_id: orgA, platform: 'instagram', handle: 'snack', credentials: encrypt({ id: '1', token: 'x', version: 'v24.0' }) })
  await db`update orgs set ai_daily_limit = 1000, ai_creative_limit = 1000`
})
after(async () => {
  await env.close()
  ai.close()
  rr.close()
})

describe('setting up', () => {
  test('the page starts with an honest checklist', async () => {
    const s = (await a.get('/api/v1/creative/setup')).data
    assert.deepEqual([s.renderer, s.ai, s.videoMaker, s.products, s.packs, s.facts, s.logo], [true, true, null, 0, 0, 0, false])
    assert.deepEqual(s.settings, { model: 'haiku', auto: false, dailyLimit: 1000, usedToday: 0 })
  })
  test('products', async () => {
    mint = (await a.post('/api/v1/products', { name: 'Crunchy Makhana', flavour: 'Mint', colour: '#2E7D32' })).data
    peri = (await a.post('/api/v1/products', { name: 'Crunchy Makhana', flavour: 'Peri-Peri', colour: '#c62828' })).data
    assert.equal(mint.colour, '#2e7d32')
    assert.equal((await a.post('/api/v1/products', { name: 'crunchy makhana', flavour: 'MINT', colour: '#000000' })).status, 409)
    assert.equal((await a.post('/api/v1/products', { name: 'X', colour: 'red; url(http://x)' })).status, 400)
    assert.equal((await b.put('/api/v1/products/' + mint.id, { name: 'Stolen', colour: '#000000' })).status, 404)
    assert.deepEqual((await b.get('/api/v1/products')).data, [])
  })
  test('a claim needs proof, medical claims are refused, and the approver is recorded', async () => {
    assert.equal((await a.post('/api/v1/claims', { claim: 'Vegan' })).status, 400)
    const no = await a.post('/api/v1/claims', { claim: 'Boosts immunity', proof: 'A blog said so' })
    assert.equal(no.status, 400)
    assert.match(no.data.error.message, /with or without proof: boosts immunity/)
    const ok = await a.post('/api/v1/claims', { claim: 'Vegan', proof: 'Recipe sheet v3, checked by QA', productId: mint.id, expiresOn: '2027-12-31' })
    assert.equal(ok.status, 201)
    const [f] = (await a.get('/api/v1/claims')).data
    assert.deepEqual([f.claim, f.approvedBy, f.expired], ['Vegan', 'owner', false])
    assert.equal((await b.post('/api/v1/claims', { claim: 'Vegan', proof: 'Trust me', productId: mint.id })).status, 400, "another workspace's product")
    assert.equal((await b.del('/api/v1/claims/' + ok.data.id)).status, 404)
  })
  test('the look', async () => {
    const r = await a.put('/api/v1/brand/look', { companyLine: 'Test Foods', colour: '#D32F2F', language: 'english' })
    assert.equal(r.data.colour, '#d32f2f')
    assert.equal((await a.put('/api/v1/brand/look', { language: 'klingon' })).status, 400)
  })
})

describe('photos', () => {
  test('an upload is read, sorted, cut out, and waits for a person', async () => {
    pack = (await upload(a, 'Mint front')).data
    await photos()
    const { photos: list } = (await a.get('/api/v1/creative/photos')).data
    const p = list.find((x) => x.id === pack.id)
    assert.deepEqual([p.status, p.shot, p.productId, p.cutout, p.usable], ['ready', 'pack_front', mint.id, 'waiting', false])
    const c = await a.get(`/api/v1/creative/photos/${pack.id}/cutout`)
    assert.equal(c.headers.get('content-type'), 'image/png')
    assert.equal((await b.get(`/api/v1/creative/photos/${pack.id}/cutout`)).status, 404)
    assert.equal((await b.post(`/api/v1/creative/photos/${pack.id}/cutout`, { approve: true })).status, 404)
    assert.equal((await a.post(`/api/v1/creative/photos/${pack.id}/cutout`, { approve: true })).status, 200)
    assert.equal((await a.get('/api/v1/creative/setup')).data.packs, 1)
  })
  test('a pack whose spelling is off needs a person to confirm it', async () => {
    const pepper = (await a.post('/api/v1/products', { name: 'Crunchy Makhana', flavour: 'Salt & Pepper', colour: '#9e9e9e' })).data
    ai.answers['Sort one photo'] = () => ({ shot: 'pack_front', product: 3, packWords: 'MAKHANA SALT AND PAPPER', x: 50, y: 50 })
    const u = (await upload(a, 'Pepper')).data
    await photos()
    const no = await a.post(`/api/v1/creative/photos/${u.id}/cutout`, { approve: true })
    assert.equal(no.status, 400)
    assert.match(no.data.error.message, /reads "PAPPER" where the product says "pepper"/)
    assert.equal((await a.post(`/api/v1/creative/photos/${u.id}/cutout`, { approve: true, spellingIsRight: true })).status, 200)
    await a.put('/api/v1/products/' + pepper.id, { ...pepper, active: false })
  })
  test('finished adverts, blurred photos and unreadable files are left out with a reason', async () => {
    ai.answers['Sort one photo'] = () => ({ shot: 'other', product: 1, packWords: '', x: 50, y: 50 })
    const ad = (await upload(a, 'Poster')).data
    await photos()
    ai.answers['Sort one photo'] = () => ({ shot: 'closeup', product: 1, packWords: '', x: 30, y: 70 })
    rr.photo = () => ({ width: 2000, height: 2000, blur: 20, light: 100, cutout: false, problem: 'It is out of focus.' })
    const blurred = (await upload(a, 'Blurred')).data
    await photos()
    rr.photo = () => ({ width: 2000, height: 2000, blur: 3, light: 100, cutout: false, problem: null })
    closeup = (await upload(a, 'Close')).data
    await photos()
    const { photos: list } = (await a.get('/api/v1/creative/photos')).data
    const of = (x) => list.find((p) => p.id === x.id)
    assert.match(of(ad).problem, /finished design/)
    assert.equal(of(blurred).usable, false)
    assert.equal(of(closeup).usable, true)
    assert.equal(of(closeup).cutout, null)
  })
  test('what a person sets is never overwritten by a later reading', async () => {
    const r = await a.put('/api/v1/creative/photos/' + closeup.id, { shot: 'use', productId: mint.id })
    assert.equal(r.status, 200, JSON.stringify(r.data))
    await tenant(env.sql, orgA, (tx) => I.queuePhoto(tx, orgA, closeup.id))
    await photos()
    const [d] = await db`select shot, checked from asset_details where asset_id = ${closeup.id}`
    assert.deepEqual({ ...d }, { shot: 'use', checked: true })
    assert.equal((await a.put('/api/v1/creative/photos/' + closeup.id, { shot: 'pack_front' })).status, 400, 'a pack must say which product')
  })
  test('no cutout service: the note says what to upload; a clear PNG is approved as it is', async () => {
    ai.answers['Sort one photo'] = () => ({ shot: 'bowl', product: 1, packWords: '', x: 50, y: 50 })
    const u = (await upload(a, 'Bowl')).data
    await photos({ cutout: async () => null })
    const [c] = await db`select status, note from cutouts where asset_id = ${u.id}`
    assert.equal(c.status, 'failed')
    assert.match(c.note, /clear background/)
    rr.photo = () => ({ width: 900, height: 900, blur: 3, light: 100, cutout: true, problem: null })
    const p = (await upload(a, 'Bowl cut', PNG, 'image/png')).data
    await photos()
    assert.equal((await db`select status from cutouts where asset_id = ${p.id}`)[0].status, 'approved')
    rr.photo = () => ({ width: 2000, height: 2500, blur: 4, light: 120, cutout: false, problem: null })
  })
  test('a renderer that is away costs no attempt', async () => {
    rr.status = 503
    const u = (await upload(a, 'Later')).data
    await photos()
    const [j] = await db`select status, attempts from jobs where ref_id = ${u.id}`
    assert.deepEqual({ ...j }, { status: 'pending', attempts: 0 })
    rr.status = 200
    await db`delete from assets where id = ${u.id}`
    await db`delete from jobs where ref_id = ${u.id}`
  })
})

describe('from "Suggest a post" to the approval queue', () => {
  let made
  test('the caption is about a product that has photos, and the picture is queued at once', async () => {
    const r = await a.post('/api/v1/intel/next-post', {})
    assert.equal(r.status, 201, JSON.stringify(r.data))
    made = r.data
    assert.equal(made.product, 'Crunchy Makhana Mint')
    assert.equal(made.post.status, 'draft')
    assert.ok(made.post.creativeId)
    assert.deepEqual(ai.calls.find((c) => c.kind === 'Write one original').data.product, { name: 'Crunchy Makhana', flavour: 'Mint' })
    assert.ok(['photo', 'carousel'].includes(made.plan.medium), 'never a reel Relay cannot make')
    const k = (await a.get('/api/v1/creatives/' + made.post.creativeId)).data
    assert.deepEqual([k.status, k.step], ['queued', 'words'])
  })
  test('it cannot be approved while the picture is being made', async () => {
    await db`update posts set asset_id = ${closeup.id} where id = ${made.post.id}`
    const r = await a.post(`/api/v1/posts/${made.post.id}/approve`)
    assert.equal(r.status, 400)
    assert.match(r.data.error.message, /still being made/)
    await db`update posts set asset_id = null where id = ${made.post.id}`
  })
  test('one words call and one last look later it waits for approval, with files and descriptions', async () => {
    const before = ai.calls.length
    await draw()
    const mine = ai.calls.slice(before)
    assert.deepEqual(mine.map((c) => c.kind), ['Write the words', 'Take a last look'])
    assert.equal(mine[1].images, 1)
    const k = (await a.get('/api/v1/creatives/' + made.post.creativeId)).data
    assert.equal(k.status, 'ready', k.error)
    assert.ok(k.costUsd > 0 && k.costUsd < 0.001, `cost ${k.costUsd}`)
    const p = await post(made.post.id)
    assert.equal(p.status, 'pending_approval')
    assert.equal(p.review_note, null)
    const list = await files(p.id)
    assert.equal(p.asset_id, k.assetIds[0])
    if (k.medium === 'carousel') assert.deepEqual(k.assetIds, list)
    const alts = await db`select alt_text, origin from assets where id = any(${k.assetIds})`
    assert.ok(alts.every((x) => x.origin === 'render' && x.alt_text.length > 20))
    assert.ok(!(await a.get('/api/v1/assets')).data.some((x) => k.assetIds.includes(x.id)), 'drawn files stay out of the library')
    assert.equal((await b.get('/api/v1/creatives/' + k.id)).status, 404)
    assert.equal((await b.get(`/api/v1/assets/${k.assetIds[0]}/file`)).status, 404)
  })
  test('only allowed files and the brand’s own look reach the renderer', async () => {
    const { spec, files: sent } = rr.calls.filter((c) => c.path === '/render').at(-1)
    assert.ok(sent.every((f) => /^(f\d+|logo)$/.test(f.name)))
    assert.equal(spec.company, 'Test Foods')
    assert.ok(!JSON.stringify(spec).includes('http'))
  })
  test('another idea: the ones already written cost no words call', async () => {
    const k0 = await creative(made.post.id)
    const old = (await a.get('/api/v1/creatives/' + k0.id)).data.assetIds
    if (k0.concepts.length > 1) {
      assert.equal((await a.post(`/api/v1/creatives/${k0.id}/another`)).status, 202)
      assert.equal((await a.post(`/api/v1/creatives/${k0.id}/another`)).status, 400, 'one at a time')
      const before = ai.calls.length
      await draw()
      assert.deepEqual(ai.calls.slice(before).map((c) => c.kind), ['Take a last look'])
      const k1 = await creative(made.post.id)
      assert.equal(k1.chosen, 1)
      assert.equal((await db`select count(*)::int n from assets where id = any(${old})`)[0].n, 0, 'the old files are gone')
    } else assert.fail('expected more than one idea')
  })
  test('after the last idea new ones are written, told what was tried', async () => {
    const k = await creative(made.post.id)
    for (let i = k.chosen; i < k.concepts.length; i++) {
      assert.equal((await a.post(`/api/v1/creatives/${k.id}/another`)).status, 202)
      await draw()
    }
    const last = ai.calls.filter((c) => c.kind === 'Write the words').at(-1)
    assert.ok(last.data.avoid.length >= 2)
  })
  test('a person’s own words are checked, then drawn with no words call', async () => {
    const k = (await a.get('/api/v1/creatives/' + made.post.creativeId)).data
    const words = Object.fromEntries(k.words.map((w) => [w.slot, w.slot === 'hook' ? 'Desk drawer approved?' : w.text]))
    const no = await a.put(`/api/v1/creatives/${k.id}/words`, { words: { ...words, hook: 'The purest crunch?' } })
    assert.equal(no.status, 400)
    assert.match(no.data.error.message, /approved proof: purest/)
    const before = ai.calls.length
    assert.equal((await a.put(`/api/v1/creatives/${k.id}/words`, { words })).status, 202)
    await draw()
    assert.ok(!ai.calls.slice(before).some((c) => c.kind === 'Write the words'))
    assert.equal((await a.get('/api/v1/creatives/' + k.id)).data.words.find((w) => w.slot === 'hook').text, 'Desk drawer approved?')
  })
  test('approving works, and then the picture is locked', async () => {
    assert.equal((await a.post(`/api/v1/posts/${made.post.id}/approve`)).status, 200)
    const r = await a.post(`/api/v1/creatives/${made.post.creativeId}/another`)
    assert.equal(r.status, 400)
    assert.match(r.data.error.message, /already approved/)
  })
  test('a caption with an unproven claim stays a draft and says why', async () => {
    const old = ai.answers['Write one original']
    ai.answers['Write one original'] = (d) => ({ ...old(d), caption: 'Fresh, natural mint makhana.' })
    const r = await a.post('/api/v1/intel/next-post', { productId: mint.id })
    ai.answers['Write one original'] = old
    await draw()
    const p = await post(r.data.post.id)
    assert.equal(p.status, 'draft')
    assert.match(p.review_note, /without an approved proof: fresh, natural/)
    assert.ok(p.asset_id, 'the picture is still made')
  })
  test('without a usable photo it falls back to the brief, as before', async () => {
    const { encrypt } = await import('../src/security.mjs')
    await ins('channels', { org_id: orgB, platform: 'instagram', handle: 'other', credentials: encrypt({ id: '2', token: 'x', version: 'v24.0' }) })
    const r = await b.post('/api/v1/intel/next-post', {})
    assert.equal(r.status, 201, JSON.stringify(r.data))
    assert.equal(r.data.post.creativeId, null)
    assert.match((await post(r.data.post.id)).review_note, /Add the photo or reel/)
  })
})

describe('when things go wrong', () => {
  const start = async (o = {}, p = {}) => {
    const x = await newPost(orgA, ig.id, p)
    await tenant(env.sql, orgA, (tx) => F.startCreative(tx, orgA, x.id, { productId: mint.id, submit: true, ...o }))
    return x
  }
  const words = ai_ => (ai.answers['Write the words'] = ai_)
  let good
  before(() => (good = ai.answers['Write the words']))
  const reset = () => (words(good), (rr.problems = () => []), (rr.status = 200), (ai.status = 200), (ai.answers['Take a last look'] = () => ({ problems: [] })))

  test('refused words are written once more with the reasons, then it stops', async () => {
    let n = 0
    words((d) => (n++, { designs: d.designs.map(() => ({ hook: 'Boosts immunity', line: '', line2: 'x', cta: 'Go' })) }))
    const p = await start()
    await draw()
    assert.equal(n, 2)
    assert.match(JSON.stringify(ai.calls.filter((c) => c.kind === 'Write the words').at(-1).data.yourLastTry), /medical or guarantee/)
    const k = await creative(p.id)
    assert.equal(k.status, 'failed')
    assert.match(k.error, /did not pass the checks/)
    const x = await post(p.id)
    assert.equal(x.status, 'draft')
    assert.match(x.review_note, /Add a picture yourself or try again/)
    assert.equal(x.asset_id, null)
    reset()
  })
  test('a design that fails its checks is skipped for the next', async () => {
    let first
    await db`update creatives set created_at = now() - interval '60 days'`
    rr.problems = (s) => ((first ||= s.template), s.template === first ? ['the hook does not fit on the picture'] : [])
    const p = await start()
    await draw()
    const k = await creative(p.id)
    assert.equal(k.status, 'ready', k.error)
    assert.notEqual(k.template, first)
    reset()
  })
  test('no design passes: it fails with the reason and nothing is attached', async () => {
    rr.problems = () => ['the pack is covered or changed on the picture (80% the same)']
    const p = await start()
    await draw()
    const k = await creative(p.id)
    assert.equal(k.status, 'failed')
    assert.match(k.error, /pack is covered/)
    assert.equal((await post(p.id)).asset_id, null)
    reset()
  })
  test('what the last look finds goes to the person, never to automatic approval', async () => {
    ai.answers['Take a last look'] = () => ({ problems: ['The bowl looks cut off.'] })
    const p = await start()
    await draw()
    reset()
    const k = await creative(p.id)
    assert.deepEqual([k.status, k.problems], ['held', ['The bowl looks cut off.']])
    assert.equal((await post(p.id)).status, 'pending_approval')
  })
  test('the AI being away or over its allowance waits; nothing is lost and no attempt is used', async () => {
    await db`update orgs set ai_creative_limit = 0 where id = ${orgA}`
    const p = await start()
    await draw()
    let k = await creative(p.id)
    assert.equal(k.status, 'queued')
    assert.match(k.error, /Daily AI limit of 0/)
    const [j] = await db`select attempts, status from jobs where ref_id = ${k.id}`
    assert.deepEqual({ ...j }, { attempts: 0, status: 'pending' })
    await db`update orgs set ai_creative_limit = 1000 where id = ${orgA}`
    await db`update jobs set run_after = now() where ref_id = ${k.id}`
    await draw()
    k = await creative(p.id)
    assert.equal(k.status, 'ready')
    assert.equal(k.error, null)
  })
  test('people’s own allowance is untouched by pictures', async () => {
    const tasks = ['creative_words', 'creative_look', 'photo_read', 'intel_onepass', 'intel_purpose', 'intel_deep', 'intel_discover', 'comment_intent']
    const [{ n }] = await db`select count(*)::int n from ai_usage where org_id = ${orgA} and task <> all(${tasks})`
    await db`update orgs set ai_daily_limit = ${n + 2} where id = ${orgA}`
    const write = () => a.post('/api/v1/ai/caption', { goal: 'x', platform: 'instagram' })
    assert.equal((await write()).status, 200, 'pictures did not count')
    assert.equal((await write()).data.error.code, 'ai_limit')
    await db`update orgs set ai_daily_limit = 1000 where id = ${orgA}`
  })
  test('the renderer restarting mid-way keeps the written words', async () => {
    const p = await start()
    rr.status = 503
    await draw()
    let k = await creative(p.id)
    assert.deepEqual([k.status, k.step], ['queued', 'drawing'])
    rr.status = 200
    await db`update jobs set run_after = now() where ref_id = ${k.id}`
    const before = ai.calls.length
    await draw()
    k = await creative(p.id)
    assert.equal(k.status, 'ready')
    assert.ok(!ai.calls.slice(before).some((c) => c.kind === 'Write the words'), 'words are not paid for twice')
  })
  test('a renderer that keeps crashing is given up on after five tries, and the page shows it', async () => {
    const p = await start()
    rr.status = 500
    for (let i = 0; i < 6; i++) {
      await db`update jobs set run_after = now() where status = 'pending' and kind = 'creative'`
      await draw()
    }
    reset()
    const k = await creative(p.id)
    assert.equal(k.status, 'failed')
    assert.match(k.error, /Something went wrong/)
  })
  test('a worker that dies is picked up; one that never finishes is marked failed', async () => {
    const p = await start()
    const k = await creative(p.id)
    await db`update jobs set status = 'running', attempts = 5, locked_until = now() - interval '1 minute' where ref_id = ${k.id}`
    await J.claim(env.sql, ['creative'], 1)
    await F.sweepCreatives(env.sql)
    assert.equal((await creative(p.id)).status, 'failed')
  })
  test('approved while it was being drawn: the approved post is left alone', async () => {
    const p = await start({}, { asset_id: closeup.id, status: 'pending_approval' })
    rr.problems = () => (db`update posts set status = 'scheduled' where id = ${p.id}`.execute(), [])
    ai.answers['Take a last look'] = async () => (await db`update posts set status = 'scheduled' where id = ${p.id}`, { problems: [] })
    await draw()
    reset()
    const x = await post(p.id)
    assert.deepEqual([x.status, x.asset_id], ['scheduled', closeup.id])
    assert.match((await creative(p.id)).error, /approved before/)
  })
  test('deleting the post while its picture is drawn is not an error', async () => {
    const p = await start()
    await a.del('/api/v1/posts/' + p.id)
    await draw()
    assert.equal((await db`select count(*)::int n from jobs where kind = 'creative' and status in ('pending','running')`)[0].n, 0)
  })
  test('the planned time passing leaves a draft that says so', async () => {
    const p = await start({}, { scheduled_at: new Date(Date.now() - DAY) })
    await draw()
    const x = await post(p.id)
    assert.equal(x.status, 'draft')
    assert.match(x.review_note, /time has passed/)
  })
  test('ten posts at once: each gets its own picture, none is made twice', async () => {
    const list = await Promise.all(Array.from({ length: 10 }, () => start()))
    await Promise.all([draw(), draw(), draw()])
    await draw()
    const done = await db`select status, count(*)::int n from creatives where post_id = any(${list.map((p) => p.id)}) group by 1`
    assert.deepEqual(done.map((x) => ({ ...x })), [{ status: 'ready', n: 10 }])
    const [{ n, d }] = await db`select count(*)::int n, count(distinct asset_id)::int d from posts where id = any(${list.map((p) => p.id)})`
    assert.deepEqual([n, d], [10, 10])
  })
  test('drawn files nothing uses are removed after a day; used and uploaded ones stay', async () => {
    const orphan = await ins('assets', { org_id: orgA, title: 'x', kind: 'image', mime: 'image/jpeg', bytes: JPEG, origin: 'render', created_at: new Date(Date.now() - 2 * DAY) })
    await db`update assets set created_at = now() - interval '2 days' where org_id = ${orgA}`
    const before = (await db`select count(*)::int n from assets`)[0].n
    assert.equal(await F.sweepRenders(env.sql), 1)
    assert.equal((await db`select count(*)::int n from assets`)[0].n, before - 1)
    assert.equal((await db`select 1 from assets where id = ${orphan.id}`).length, 0)
  })
})

describe('automatic approval', () => {
  test('a picture Relay made waits for a person until the owner says otherwise, and never with a finding', async () => {
    await env.superDb`delete from posts where org_id = ${orgA} and status in ('pending_approval','scheduled')`
    const NOON = new Date(Date.now())
    await db`update orgs set timezone = 'UTC' where id = ${orgA}`
    const put = await a.put('/api/v1/automation/policies/calendar_publish', { mode: 'auto', confirm: true, dailyCap: 50 })
    if (put.status !== 200) assert.fail(JSON.stringify(put.data))
    await db`update automation_policies set quiet_start = null, quiet_end = null where org_id = ${orgA}`
    const soon = { scheduled_at: new Date(Date.now() + 5 * 3600_000), status: 'draft' }
    const x = await newPost(orgA, ig.id, soon)
    await tenant(env.sql, orgA, (tx) => F.startCreative(tx, orgA, x.id, { productId: mint.id, submit: true }))
    await draw()
    assert.equal((await post(x.id)).status, 'pending_approval')
    await R.autoPublish(env.sql, orgA, { now: NOON, limits: { instagram: 2200 } })
    assert.equal((await post(x.id)).status, 'pending_approval')
    const why = async (id) => (await db`select reason from automation_runs where ref_id = ${id} order by created_at desc limit 1`)[0]?.reason
    assert.match(await why(x.id), /a person approves it/)

    assert.equal((await a.put('/api/v1/creative/settings', { model: 'haiku', auto: true, dailyLimit: 1000 })).status, 200)
    await db`update posts set updated_at = now() + interval '1 second' where id = ${x.id}`
    await R.autoPublish(env.sql, orgA, { now: new Date(Date.now() + 2000), limits: { instagram: 2200 } })
    assert.equal((await post(x.id)).status, 'scheduled')

    // Words on the picture are held to the caption's rules even when set on.
    const y = await newPost(orgA, ig.id, soon)
    await tenant(env.sql, orgA, (tx) => F.startCreative(tx, orgA, y.id, { productId: mint.id, submit: true }))
    await draw()
    await db`update assets set alt_text = 'The purest makhana' where id = (select asset_id from posts where id = ${y.id})`
    await R.autoPublish(env.sql, orgA, { now: new Date(), limits: { instagram: 2200 } })
    assert.equal((await post(y.id)).status, 'pending_approval')
    assert.match(await why(y.id), /purest/)
    await a.put('/api/v1/creative/settings', { model: 'haiku', auto: false, dailyLimit: 1000 })
  })
})

describe('videos', () => {
  const video = (c, body = MP4, type = 'video/mp4') => c.raw('POST', '/api/v1/assets/video?title=Reel', body, { 'content-type': type })
  test('a finished reel is handed on, and only the prepared copy is kept', async () => {
    const big = Buffer.alloc(20_000_000, 1)
    const r = await video(a, big)
    assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 200))
    assert.deepEqual([r.data.seconds, r.data.covers.length, r.data.size], [21, 1, MP4.length])
    assert.equal(rr.calls.filter((c) => c.path === '/video').at(-1).size, 20_000_000)
    assert.equal((await a.raw('PUT', `/api/v1/assets/${r.data.id}/cover`, JPEG, { 'content-type': 'image/jpeg' })).status, 200)
    assert.equal((await b.raw('PUT', `/api/v1/assets/${r.data.id}/cover`, JPEG, { 'content-type': 'image/jpeg' })).status, 404)
    assert.ok(!(await a.get('/api/v1/assets')).data.some((x) => /^Cover of/.test(x.title)), 'the cover stays out of the library')
    const part = await a.get(`/api/v1/assets/${r.data.id}/file`, { range: 'bytes=0-9' })
    assert.equal(part.status, 206)
  })
  test('refusals say why', async () => {
    rr.video = () => ({ error: 'it is shorter than 3 seconds, the least Instagram takes' })
    const r = await video(a)
    assert.equal(r.status, 400)
    assert.match(r.data.error.message, /shorter than 3 seconds/)
    rr.video = () => ({ width: 1080, height: 1920, seconds: 21, hasSound: true, notes: [] })
    assert.equal((await video(a, MP4, 'text/html')).status, 415)
    const anon = env.client()
    assert.equal((await video(anon)).status, 401)
  })
  test('too large is refused before it is read', async () => {
    const { request } = await import('node:http')
    const status = await new Promise((resolve, reject) => {
      const q = request({ port: env.port, host: '127.0.0.1', method: 'POST', path: '/api/v1/assets/video?title=x', headers: { origin: 'http://127.0.0.1:' + env.port, cookie: a.cookie, 'content-type': 'video/mp4', 'content-length': 900_000_000 } }, (r) => (resolve(r.statusCode), q.destroy()))
      q.on('error', reject)
      q.write('x')
    })
    assert.equal(status, 413)
  })
})

describe('posts with several files', () => {
  test('order is kept, edits replace the set, and other networks refuse it', async () => {
    const ids = []
    for (let i = 0; i < 3; i++) ids.push((await upload(a, 'Slide ' + i)).data.id)
    const at = new Date(Date.now() + 5 * DAY).toISOString()
    const r = await a.post('/api/v1/posts', { action: 'schedule', caption: 'Three slides', channelIds: [ig.id], assetIds: [ids[2], ids[0], ids[1]], aiLabel: true, scheduledAt: at })
    assert.equal(r.status, 201, JSON.stringify(r.data))
    const id = r.data.ids[0]
    let p = (await a.get('/api/v1/posts/' + id)).data
    assert.deepEqual(p.asset_ids, [ids[2], ids[0], ids[1]])
    assert.equal(p.ai_label, true)
    assert.equal((await a.del('/api/v1/assets/' + ids[1])).status, 400, 'a file in use cannot be deleted')
    await a.put('/api/v1/posts/' + id, { version: p.version, caption: 'Edited', assetId: p.asset_id, scheduledAt: at })
    p = (await a.get('/api/v1/posts/' + id)).data
    assert.equal(p.asset_ids.length, 3, 'an edit of the words keeps the slides')
    await a.put('/api/v1/posts/' + id, { version: p.version, caption: 'Edited', assetIds: [ids[0]], scheduledAt: at })
    assert.deepEqual((await a.get('/api/v1/posts/' + id)).data.asset_ids, [ids[0]])
    const { encrypt } = await import('../src/security.mjs')
    const m = await ins('channels', { org_id: orgA, platform: 'mastodon', handle: 'snack', credentials: encrypt({}) })
    const no = await a.post('/api/v1/posts', { action: 'schedule', caption: 'x', channelIds: [m.id], assetIds: ids, scheduledAt: at })
    assert.match(no.data.error.message, /take one file/)
    assert.equal((await b.post('/api/v1/posts', { action: 'draft', caption: 'x', channelIds: [ig.id], assetIds: ids })).status, 400)
  })
})

describe('isolation and permissions', () => {
  test('row-level security covers every new table', async () => {
    for (const t of ['products', 'brand_facts', 'asset_details', 'cutouts', 'creatives', 'post_assets']) {
      const mine = await tenant(env.sql, orgB, (tx) => tx`select count(*)::int n from ${tx(t)} where org_id = ${orgA}`)
      assert.equal(mine[0].n, 0, t)
      const open = await env.sql`select count(*)::int n from ${env.sql(t)}`
      assert.equal(open[0].n, 0, t + ' without a workspace')
      const [f] = await db`select relforcerowsecurity f from pg_class where relname = ${t}`
      assert.equal(f.f, true, t)
    }
    await assert.rejects(tenant(env.sql, orgB, (tx) => tx`insert into products ${tx({ org_id: orgA, name: 'x', colour: '#000000' })}`), /row-level security/)
  })
  test('roles: a creator makes pictures but approves no cutout or claim; a viewer only looks', async () => {
    const [u] = await db`select user_id from memberships where org_id = ${orgA}`
    const p = await newPost(orgA, ig.id)
    const as = async (role) => db`update memberships set role = ${role} where user_id = ${u.user_id} and org_id = ${orgA}`
    await as('creator')
    assert.equal((await a.post(`/api/v1/posts/${p.id}/creative`, {})).status, 202)
    assert.equal((await a.post(`/api/v1/creative/photos/${pack.id}/cutout`, { approve: true })).status, 403)
    assert.equal((await a.post('/api/v1/claims', { claim: 'Vegan', proof: 'Lab sheet' })).status, 403)
    assert.equal((await a.put('/api/v1/creative/settings', { model: 'sonnet', auto: true, dailyLimit: 5 })).status, 403)
    await as('viewer')
    assert.equal((await a.post(`/api/v1/posts/${p.id}/creative`, {})).status, 403)
    assert.equal((await a.get('/api/v1/creatives')).status, 200)
    await as('owner')
    await draw()
  })
  test('another workspace cannot start, change or read a picture', async () => {
    const [k] = await db`select id, post_id from creatives where org_id = ${orgA} limit 1`
    assert.equal((await b.post(`/api/v1/posts/${k.post_id}/creative`, {})).status, 404)
    assert.equal((await b.post(`/api/v1/creatives/${k.id}/another`)).status, 404)
    assert.equal((await b.put(`/api/v1/creatives/${k.id}/words`, { words: { hook: 'x' } })).status, 404)
    assert.deepEqual((await b.get('/api/v1/creatives')).data, [])
  })
  test('Sonnet is used only when the workspace asks for it, and never for the last look', async () => {
    await a.put('/api/v1/creative/settings', { model: 'sonnet', auto: false, dailyLimit: 1000 })
    const p = await newPost(orgA, ig.id)
    await a.post(`/api/v1/posts/${p.id}/creative`, {})
    const before = ai.calls.length
    await draw()
    const m = Object.fromEntries(ai.calls.slice(before).map((c) => [c.kind, c.model]))
    assert.match(m['Write the words'], /sonnet-5-5/)
    assert.match(m['Take a last look'], /haiku/)
  })
})

test('results by design, and reels by watch time and early exits', async () => {
  const [k] = await db`select post_id, template from creatives where org_id = ${orgA} and template is not null limit 1`
  await db`update posts set status = 'published', published_at = now() where id = ${k.post_id}`
  await db`insert into post_plans ${db({ post_id: k.post_id, org_id: orgA, plan: {}, outcome: 1.8 })} on conflict (post_id) do update set outcome = 1.8`
  await ins('media', { org_id: orgA, account_kind: 'channel', account_id: ig.id, platform: 'instagram', external_id: 'reel1', caption: 'r', published_at: new Date(), avg_watch_ms: 6400, skip_rate: 31.5 })
  const r = (await a.get('/api/v1/creative/results')).data
  const d = r.designs.find((x) => x.id === k.template)
  assert.deepEqual([d.settled, d.usual], [1, 1.8])
  assert.deepEqual([r.reels.count, r.reels.skipRate, r.reels.watchSeconds], [1, 31.5, 6.4])
  assert.equal((await b.get('/api/v1/creative/results')).data.reels.count, 0)
})
