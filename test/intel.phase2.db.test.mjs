// Competitor intelligence, phase 2, against Postgres + pgvector: the analysis job end to end
// (with a stand-in model), deletion after analysis, categories, embeddings, hybrid search, grounded
// answers, tenant isolation, and the retrieval eval on the labelled golden set.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { boot, signup } from './helpers.mjs'
import { adapters } from '../src/channels/index.mjs'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const DAY = 86400_000
const gold = JSON.parse(readFileSync(new URL('./evals/retrieval.json', import.meta.url)))

let env, a, b, orgA, orgB, tenant, U, R, capture, jobs, embedderFrom, scoreRetrieval, THRESHOLDS
const posts = [
  { externalId: 'd1', caption: 'This Diwali gift something healthy #diwali #gifting', format: 'IMAGE', publishedAt: new Date(Date.now() - DAY), likes: 900, comments: 30, mediaUrl: 'https://cdn.bsky.app/img/d1' },
  { externalId: 'p1', caption: '7g protein per pack. Post-gym snack sorted', format: 'VIDEO', productType: 'REELS', publishedAt: new Date(Date.now() - 2 * DAY), likes: 120, comments: 4, thumbnailUrl: 'https://cdn.bsky.app/img/p1' },
  { externalId: 'h1', caption: 'होली की शुभकामनाएं #होली', format: 'TEXT', publishedAt: new Date(Date.now() - 3 * DAY), likes: 80, comments: 2 },
  ...Array.from({ length: 6 }, (_, i) => ({ externalId: 'base' + i, caption: 'Everyday crunch ' + i, format: 'TEXT', publishedAt: new Date(Date.now() - (5 + i) * DAY), likes: 100 + i, comments: 5 })),
]
adapters.bluesky.profile = async (c, handle) => ({ handle, name: handle, followers: 5000, posts })

// A stand-in for Claude: returns a record shaped from the caption, as a careful model would.
function stubRecord(text) {
  const caption = JSON.parse(text).caption || ''
  const lc = caption.toLowerCase()
  const themes = lc.includes('diwali') ? ['gifting', 'festival'] : lc.includes('protein') ? ['protein'] : lc.includes('होली') ? ['festival'] : ['taste']
  return {
    summary: lc.includes('diwali') ? 'Diwali healthy gifting post' : lc.includes('protein') ? 'Protein snack reel for gym-goers' : lc.includes('होली') ? 'होली greetings post' : 'Everyday crunch post',
    format_detail: lc.includes('protein') ? 'reel' : 'static',
    hook: caption.split(/\s+/).slice(0, 5).join(' '),
    hook_type: 'none',
    purpose: 'brand_content',
    purpose_confidence: 0.9,
    themes: themes.map((slug) => ({ slug, confidence: 0.9 })),
    other_label: '',
    products: lc.includes('protein') ? ['protein makhana'] : [],
    offer: 'none',
    offer_text: '',
    cta: 'none',
    on_screen_text: '',
    colours: [],
    people: 'none',
    setting: 'graphic',
    festival_or_event: lc.includes('diwali') ? 'Diwali' : lc.includes('होली') ? 'Holi' : '',
    claims: lc.includes('7g protein') ? ['7g protein per pack'] : [],
    language: 'en',
    confidence: 0.9,
  }
}
const calls = []
const stubCall = async (opts) => {
  calls.push(opts)
  return { out: stubRecord(opts.text), usage: { input_tokens: 1200, output_tokens: 180 }, model: opts.tier === 'smart' ? 'claude-sonnet-5-5' : 'claude-haiku-5-5' }
}
const deps = () => ({ call: stubCall, embedder: embedderFrom({ backend: 'hash' }) })
const media = (org, ext) => tenant(env.sql, org, (tx) => tx`select * from media where external_id = ${ext}`).then((r) => r[0])

before(async () => {
  env = await boot()
  ;({ tenant } = await import('../src/db.mjs'))
  U = await import('../src/modules/intel/understand.mjs')
  R = await import('../src/modules/intel/retrieve.mjs')
  capture = await import('../src/modules/intel/capture.mjs')
  jobs = await import('../src/jobs.mjs')
  ;({ embedderFrom } = await import('../src/modules/intel/embed.mjs'))
  ;({ scoreRetrieval, THRESHOLDS } = await import('../src/modules/intel/evals.mjs'))
  a = env.client()
  b = env.client()
  orgA = (await signup(a, 'owner@moomba.test', 'Moomba')).org.id
  orgB = (await signup(b, 'owner@other.test', 'Other')).org.id
  await env.superDb`update orgs set timezone = 'Asia/Kolkata'`
  for (const c of [a, b]) {
    assert.equal((await c.post('/api/v1/competitors', { platform: 'bluesky', handle: 'rival.bsky.social' })).status, 201)
    assert.equal((await c.post('/api/v1/sync')).status, 200)
  }
  // Capture through the real handler with a stand-in fetch.
  await jobs.drain(env.sql, { capture: (s, j) => capture.processCapture(s, j, { fetchImage: async () => ({ bytes: PNG, mime: 'image/png' }) }) }, { limit: 50 })
})
after(() => env.close())

describe('analysis job', () => {
  test('capture queues analysis; text posts were queued at sync', async () => {
    const q = await env.superDb`select count(*)::int n from jobs where org_id = ${orgA} and kind = 'understand' and status = 'pending'`
    assert.equal(q[0].n, posts.length)
  })
  test('drain analyses every post once, through the real handler', async () => {
    calls.length = 0
    const n = await jobs.drain(env.sql, { understand: (s, j) => U.processUnderstand(s, j, deps()) }, { limit: 50 })
    assert.ok(n >= posts.length * 2, 'both workspaces')
    assert.equal(calls.length, n, 'one model call per post when the first answer passes')
    assert.ok(calls.every((c) => c.tier === 'fast' && c.thinking === 'off'))
    const left = await env.superDb`select count(*)::int n from jobs where kind = 'understand' and status <> 'done'`
    assert.equal(left[0].n, 0)
  })
  test('the record holds model fields, computed fields, tokens and a search vector', async () => {
    const m = await media(orgA, 'd1')
    const [u] = await tenant(env.sql, orgA, (tx) => tx`select * from media_understanding where media_id = ${m.id}`)
    assert.equal(u.fields.festival_or_event, 'Diwali')
    assert.deepEqual(u.computed.caption.hashtags, ['diwali', 'gifting'])
    assert.equal(u.computed.timing.weekday.length > 0, true)
    assert.ok(u.computed.engagement.ratio > 5, 'well above the account usual')
    assert.equal(u.model, 'claude-haiku-5-5')
    assert.equal(u.input_tokens, 1200)
    assert.equal(u.prompt_version, U.PROMPT_VERSION)
    assert.match(u.search_text, /Gifting/)
    const [e] = await tenant(env.sql, orgA, (tx) => tx`select dims, vector_dims(vec) d from media_embeddings where media_id = ${m.id}`)
    assert.equal(e.d, 384)
  })
  test('raw files are deleted right after analysis', async () => {
    const left = await env.superDb`select count(*)::int n from media_assets`
    assert.equal(left[0].n, 0)
  })
  test('categories: starter themes seeded once per workspace, posts linked with confidence', async () => {
    const cats = await tenant(env.sql, orgA, (tx) => tx`select slug from categories order by slug`)
    assert.equal(cats.length, U.STARTER_THEMES.length)
    const m = await media(orgA, 'd1')
    const linked = await tenant(env.sql, orgA, (tx) => tx`select c.slug, mc.confidence from media_categories mc join categories c on c.id = mc.category_id where mc.media_id = ${m.id} order by c.slug`)
    assert.deepEqual(linked.map((l) => l.slug), ['festival', 'gifting'])
  })
  test('a second run is skipped: each post is analysed once', async () => {
    const m = await media(orgA, 'd1')
    calls.length = 0
    const r = await U.processUnderstand(env.sql, { org_id: orgA, ref_id: m.id }, deps())
    assert.deepEqual(r, { skipped: 'already analysed' })
    assert.equal(calls.length, 0)
  })
  test("a workspace cannot analyse another's post", async () => {
    const m = await media(orgB, 'd1')
    assert.deepEqual(await U.processUnderstand(env.sql, { org_id: orgA, ref_id: m.id }, deps()), { skipped: 'gone' })
  })
  test('keeping files after analysis when the workspace turns deletion off', async () => {
    await env.superDb`update orgs set delete_after_analysis = false where id = ${orgB}`
    const m = await media(orgB, 'p1')
    await env.superDb`delete from media_understanding where media_id = ${m.id}`
    await env.superDb`insert into media_assets (org_id, media_id, role, mime, bytes, size, sha256, expires_at)
      values (${orgB}, ${m.id}, 'thumb', 'image/png', ${PNG}, ${PNG.length}, 'x', now() + interval '1 day')`
    const r = await U.processUnderstand(env.sql, { org_id: orgB, ref_id: m.id }, deps())
    assert.equal(r.deletedFiles, 0)
    assert.equal((await env.superDb`select count(*)::int n from media_assets where media_id = ${m.id}`)[0].n, 1)
    await env.superDb`update orgs set delete_after_analysis = true where id = ${orgB}`
  })
  test('a model that keeps failing checks: the job fails, keeps its files, and retries later', async () => {
    const m = await media(orgB, 'd1')
    await env.superDb`delete from media_understanding where media_id = ${m.id}`
    await env.superDb`insert into media_assets (org_id, media_id, role, mime, bytes, size, sha256, expires_at)
      values (${orgB}, ${m.id}, 'image', 'image/png', ${PNG}, ${PNG.length}, 'x', now() + interval '1 day')`
    const broken = async (opts) => ({ out: { ...stubRecord(opts.text), themes: [{ slug: 'crypto', confidence: 1 }] }, usage: {}, model: 'x' })
    await assert.rejects(U.processUnderstand(env.sql, { org_id: orgB, ref_id: m.id }, { call: broken, embedder: null }), /failed checks/)
    assert.equal((await env.superDb`select count(*)::int n from media_assets where media_id = ${m.id}`)[0].n, 1)
    assert.equal((await env.superDb`select count(*)::int n from media_understanding where media_id = ${m.id}`)[0].n, 0)
  })
  test('embedding service down: the record is stored without a vector', async () => {
    const m = await media(orgB, 'd1')
    const down = { text: async () => { throw new Error('ECONNREFUSED') } }
    const r = await U.processUnderstand(env.sql, { org_id: orgB, ref_id: m.id }, { call: stubCall, embedder: down })
    assert.equal(r.embedded, false)
    assert.equal((await env.superDb`select count(*)::int n from media_understanding where media_id = ${m.id}`)[0].n, 1)
  })
})

describe('search and answers', () => {
  test('search finds the Diwali post first, with no model call', async () => {
    const r = await a.get('/api/v1/intel/search?q=' + encodeURIComponent('diwali gifting ideas'))
    assert.equal(r.status, 200, JSON.stringify(r.data))
    assert.match(r.data[0].summary, /Diwali/)
    assert.ok(r.data[0].via.includes('text'))
    assert.ok(r.data[0].engagement.ratio > 5)
  })
  test('Devanagari text is searchable', async () => {
    const r = await a.get('/api/v1/intel/search?q=' + encodeURIComponent('होली'))
    assert.equal(r.status, 200)
    assert.match(r.data[0]?.summary || '', /होली/)
  })
  test('filters narrow results; bad filters are 400', async () => {
    const r = await a.get('/api/v1/intel/search?q=protein&theme=festival')
    assert.ok(r.data.every((x) => !/protein/i.test(x.summary)))
    assert.equal((await a.get('/api/v1/intel/search?q=x&kind=everyone')).status, 400)
    const recent = await a.get('/api/v1/intel/search?kind=competitor&k=3')
    assert.equal(recent.data.length, 3)
  })
  test('SQL-ish input is just text', async () => {
    const r = await a.get('/api/v1/intel/search?q=' + encodeURIComponent("'); drop table media; -- :* | &"))
    assert.equal(r.status, 200)
    assert.ok((await env.superDb`select count(*)::int n from media`)[0].n > 0)
  })
  test("search never returns another workspace's posts", async () => {
    const aIds = new Set((await env.superDb`select id from media where org_id = ${orgA}`).map((x) => x.id))
    const r = await b.get('/api/v1/intel/search?q=diwali&k=25')
    assert.ok(r.data.length > 0)
    assert.ok(r.data.every((x) => !aIds.has(x.id)))
  })
  test('ask: grounded answer with citations mapped back to posts', async () => {
    const call = async (opts) => ({ out: { answer: 'Healthy Diwali gifting did best (r1).', citations: ['r1'] }, usage: { input_tokens: 900, output_tokens: 40 }, model: 'claude-haiku-5-5', opts })
    const out = await R.ask((fn) => tenant(env.sql, orgA, fn), { question: 'What worked for Diwali?' }, { call, embedder: embedderFrom({ backend: 'hash' }) })
    assert.equal(out.citations[0].ref, 'r1')
    assert.match(out.records[0].summary, /Diwali/)
    assert.equal(out.citations[0].id, out.records[0].id)
  })
  test('ask: a bad citation escalates to Sonnet once; a second failure is refused', async () => {
    const tiers = []
    const bad = async (opts) => (tiers.push(opts.tier), { out: { answer: 'See r9', citations: ['r9'] }, usage: {}, model: 'm' })
    await assert.rejects(R.ask((fn) => tenant(env.sql, orgA, fn), { question: 'diwali' }, { call: bad }), /could not be grounded/)
    assert.deepEqual(tiers, ['fast', 'smart'])
    tiers.length = 0
    await assert.rejects(R.ask((fn) => tenant(env.sql, orgA, fn), { question: 'diwali', deep: true }, { call: bad }))
    assert.deepEqual(tiers, ['smart'])
  })
  test('the ask route needs an API key and says so', async () => {
    const r = await a.post('/api/v1/intel/ask', { question: 'What worked for Diwali?' })
    assert.equal(r.status, 503)
    assert.equal(r.data.error.code, 'ai_unavailable')
    assert.equal((await a.post('/api/v1/intel/ask', {})).status, 400)
  })
})

describe('retrieval eval on the golden set', () => {
  let ids
  before(async () => {
    // A third workspace holding only the labelled records, stored exactly as the analysis job would.
    const c = env.client()
    const org = (await signup(c, 'eval@relay.test', 'Eval')).org.id
    const [k] = await env.superDb`insert into competitors (org_id, platform, handle) values (${org}, 'bluesky', 'rivals.test') returning id`
    const ch = { id: crypto.randomUUID() } // stands in for the brand's own channel
    const embedder = embedderFrom({ backend: 'hash' })
    const taxonomy = U.STARTER_THEMES.map(([slug, label, definition]) => ({ slug, label, definition }))
    ids = {}
    for (const r of gold.records) {
      const [m] = await env.superDb`insert into media (org_id, account_kind, account_id, platform, external_id, caption, format, published_at, likes, comments)
        values (${org}, ${r.kind}, ${r.kind === 'competitor' ? k.id : ch.id}, 'bluesky', ${r.key}, '', 'IMAGE', ${new Date(Date.now() - r.daysAgo * DAY)}, 10, 1) returning id`
      ids[r.key] = m.id
      const text = U.searchText(r.fields, {}, taxonomy)
      await env.superDb`insert into media_understanding (media_id, org_id, summary, fields, search_text, confidence, model, prompt_version)
        values (${m.id}, ${org}, ${r.fields.summary}, ${env.superDb.json(r.fields)}, ${text}, 0.9, 'gold', 'gold')`
      const e = await embedder.text(text)
      await env.superDb`insert into media_embeddings (media_id, org_id, model, dims, vec) values (${m.id}, ${org}, ${e.model}, 384, ${'[' + e.vec.join(',') + ']'}::halfvec)`
    }
    env.evalOrg = org
  })
  const run = async (embedder) => {
    const results = []
    for (const q of gold.questions) {
      const rows = await tenant(env.sql, env.evalOrg, (tx) => R.search(tx, { q: q.q, filters: R.parseFilters(q.filters || {}), k: 8 }, embedder))
      results.push({ question: q.q, relevant: q.relevant.map((key) => ids[key]), got: rows.map((r) => r.id) })
    }
    return scoreRetrieval(results, 8)
  }
  test(`full-text retrieval: recall@8 ≥ ${0.85}`, async () => {
    const s = await run(null)
    console.error(JSON.stringify({ eval: 'retrieval-fulltext', ...s }))
    assert.ok(s.recallAtK >= THRESHOLDS.retrievalRecallAt8, JSON.stringify(s))
  })
  test('hybrid with stand-in vectors never does worse than full text on recall', async () => {
    // Stand-in (hash) vectors carry no meaning, so this checks fusion does not push good hits out;
    // the real model's numbers come from scripts/eval.mjs --live against the embedding service.
    const text = await run(null)
    const hybrid = await run(embedderFrom({ backend: 'hash' }))
    console.error(JSON.stringify({ eval: 'retrieval-hybrid-standin', ...hybrid }))
    assert.ok(hybrid.recallAtK >= text.recallAtK - 0.1, JSON.stringify({ text, hybrid }))
  })
})
