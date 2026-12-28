// Competitor intelligence, phase 3, against Postgres + pgvector: alert scans (breakout, offer, cadence,
// once only, dismissals), the gap map, weekly category discovery with promotion and re-labelling,
// theme status changes, the category view data, the worker's insights loop, and tenant isolation.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { boot, signup } from './helpers.mjs'

const H = 3600_000
const DAY = 24 * H
const NOW = new Date('2026-12-21T12:00:00Z')
let env, a, b, orgA, orgB, A, D, W, rivalA, rivalA2, rivalB, ownA

const ins = (table, row) => env.superDb`insert into ${env.superDb(table)} ${env.superDb(row)} returning *`.then((r) => r[0])
const rec = (over = {}) => ({
  summary: 'Crunchy makhana in a studio shot',
  format_detail: 'static',
  hook: 'Crunch time',
  hook_type: 'none',
  purpose: 'brand_content',
  purpose_confidence: 0.9,
  themes: [{ slug: 'taste', confidence: 0.9 }],
  other_label: '',
  products: [],
  offer: 'none',
  offer_text: '',
  cta: 'none',
  on_screen_text: '',
  colours: [],
  people: 'none',
  setting: 'studio',
  festival_or_event: '',
  claims: [],
  language: 'en',
  confidence: 0.9,
  ...over,
})

// One observed post with its metric history: snaps are [hoursAfterPosting, interactions].
let seq = 0
async function post(org, kind, accountId, { ageH, snaps = [], seenUntilH = ageH, caption = 'Crunch time', fields = rec(), vec } = {}) {
  const published = new Date(NOW - ageH * H)
  const last = snaps.at(-1)?.[1] ?? null
  const m = await ins('media', {
    org_id: org,
    account_kind: kind,
    account_id: accountId,
    platform: 'bluesky',
    external_id: 'x' + seq++,
    caption,
    format: 'IMAGE',
    published_at: published,
    likes: last,
    observed_at: new Date(+published + seenUntilH * H),
  })
  for (const [h, v] of snaps) await ins('media_metrics', { media_id: m.id, org_id: org, observed_at: new Date(+published + h * H), likes: v })
  if (fields)
    await ins('media_understanding', { media_id: m.id, org_id: org, summary: fields.summary, fields, model: 'stub', prompt_version: 'test', confidence: fields.confidence, search_text: fields.summary })
  if (vec) await env.superDb`insert into media_embeddings (media_id, org_id, space, model, dims, vec) values (${m.id}, ${org}, 'text', 'test', ${vec.length}, ${'[' + vec.join(',') + ']'}::halfvec)`
  return m
}
// An account's usual posts: watched from 3 hours old, 24-hour value about 70.
async function history(org, accountId, n = 10, startAgeH = 30 * 24) {
  const scales = [0.7, 0.8, 0.9, 0.95, 1, 1, 1.05, 1.1, 1.2, 1.3]
  for (let i = 0; i < n; i++) {
    const k = scales[i % scales.length]
    await post(org, 'competitor', accountId, { ageH: startAgeH - i * 24, snaps: [[3, Math.round(15 * k)], [24, Math.round(70 * k)], [72, Math.round(95 * k)], [168, Math.round(100 * k)]] })
  }
}

before(async () => {
  env = await boot()
  A = await import('../src/modules/intel/alerts.mjs')
  D = await import('../src/modules/intel/discover.mjs')
  W = await import('../src/worker.mjs')
  a = env.client()
  b = env.client()
  orgA = (await signup(a, 'owner@moomba.test', 'Moomba')).org.id
  orgB = (await signup(b, 'owner@other.test', 'Other')).org.id
  rivalA = await ins('competitors', { org_id: orgA, platform: 'bluesky', handle: 'rival.one' })
  rivalA2 = await ins('competitors', { org_id: orgA, platform: 'bluesky', handle: 'rival.two' })
  rivalB = await ins('competitors', { org_id: orgB, platform: 'bluesky', handle: 'rival.b' })
  ownA = await ins('channels', { org_id: orgA, platform: 'bluesky', handle: 'moomba', credentials: Buffer.from('x') })
  for (const [org, slug, label] of [orgA, orgB].flatMap((o) => [[o, 'taste', 'Taste'], [o, 'festival', 'Festivals'], [o, 'recipe', 'Recipes']]))
    await ins('categories', { org_id: org, slug, label, definition: label, facet: 'theme', source: 'starter' })
})
after(() => env.close())

describe('alert scan', () => {
  let breakoutPost
  test('a post at 6x the same-age median becomes one breakout alert with an explanation', async () => {
    await history(orgA, rivalA.id)
    breakoutPost = await post(orgA, 'competitor', rivalA.id, {
      ageH: 24,
      snaps: [[3, 60], [9, 250], [24, 420]],
      fields: rec({ format_detail: 'reel', hook_type: 'question', themes: [{ slug: 'festival', confidence: 0.9 }], summary: 'Diwali reel with a question hook' }),
    })
    const made = await A.scanAlerts(env.sql, orgA, { now: NOW })
    assert.deepEqual(made.map((x) => x.kind), ['breakout'])
    const [row] = await env.superDb`select * from intel_alerts where media_id = ${breakoutPost.id}`
    assert.equal(row.org_id, orgA)
    assert.equal(row.status, 'open')
    assert.ok(row.score >= 5)
    assert.equal(row.facts.mode, 'same-age')
    assert.deepEqual(row.facts.differences.map((d) => d.field), ['format', 'hook', 'theme'])
    assert.match(row.explanation, /^@rival\.one's post is at [\d.]+× .*24 hours after posting.*Unlike its usual posts, this one is a reel \(usually a photo\).*Diwali reel/)
  })
  test('scanning again creates nothing new', async () => {
    assert.deepEqual(await A.scanAlerts(env.sql, orgA, { now: NOW }), [])
    const [{ n }] = await env.superDb`select count(*)::int n from intel_alerts where org_id = ${orgA}`
    assert.equal(n, 1)
  })
  test('an ordinary post and a post with backfilled history raise nothing', async () => {
    await post(orgA, 'competitor', rivalA.id, { ageH: 26, snaps: [[24, 75]] })
    // A second account whose history was only found old: no same-age numbers, so no young breakout.
    for (let i = 0; i < 8; i++) await post(orgA, 'competitor', rivalA2.id, { ageH: 40 * 24 - i * 24, snaps: [[40 * 24 - i * 24 - 1, 100]] })
    await post(orgA, 'competitor', rivalA2.id, { ageH: 24, snaps: [[24, 300]] })
    assert.deepEqual(await A.scanAlerts(env.sql, orgA, { now: NOW }), [])
  })
  test('a fresh offer post raises an offer alert quoting its own words; an old one does not', async () => {
    const fresh = await post(orgA, 'competitor', rivalA2.id, {
      ageH: 20,
      caption: 'Diwali special: 20% off all boxes',
      snaps: [[20, 40]],
      fields: rec({ offer: 'discount', offer_text: '20% off', summary: 'Diwali box discount' }),
    })
    await post(orgA, 'competitor', rivalA2.id, { ageH: 5 * 24, caption: 'Flat 30% off', snaps: [[100, 40]], fields: rec({ offer: 'discount', offer_text: '30% off' }) })
    const made = await A.scanAlerts(env.sql, orgA, { now: NOW })
    assert.deepEqual(made.map((x) => x.kind), ['offer'])
    const [row] = await env.superDb`select * from intel_alerts where kind = 'offer'`
    assert.equal(row.media_id, fresh.id)
    assert.match(row.explanation, /@rival\.two posted a discount: "20% off"/)
  })
  test('a dismissed alert stays dismissed and is not raised again', async () => {
    const [al] = await env.superDb`select id from intel_alerts where kind = 'offer'`
    assert.equal((await a.post(`/api/v1/intel/alerts/${al.id}/dismiss`)).status, 200)
    await A.scanAlerts(env.sql, orgA, { now: NOW })
    const rows = await env.superDb`select status from intel_alerts where kind = 'offer'`
    assert.deepEqual(rows.map((r) => r.status), ['dismissed'])
    const [log] = await env.superDb`select action from audit_log where target_id = ${al.id}`
    assert.equal(log.action, 'intel.alert_dismissed')
  })
  test('a posting-rate rise with 12 weeks of history raises one cadence alert per 4 weeks', async () => {
    const acc = await ins('competitors', { org_id: orgA, platform: 'bluesky', handle: 'rival.three' })
    for (let w = 0; w < 13; w++) {
      const n = w < 4 ? 6 : 2
      for (let i = 0; i < n; i++) await post(orgA, 'competitor', acc.id, { ageH: w * 168 + (i + 1) * Math.floor(168 / (n + 1)), snaps: [], fields: null })
    }
    const made = await A.scanAlerts(env.sql, orgA, { now: NOW })
    assert.deepEqual(made.map((x) => x.kind), ['cadence'])
    const [row] = await env.superDb`select * from intel_alerts where kind = 'cadence'`
    assert.equal(row.period.toISOString?.().slice(0, 10) ?? row.period, '2026-12-21')
    assert.match(row.explanation, /@rival\.three is posting 6 times a week over the last 4 weeks, against [\d.]+ a week over 12 weeks/)
    // A week later the rise still shows, but one alert per 4 weeks is enough.
    assert.deepEqual(await A.scanAlerts(env.sql, orgA, { now: new Date(+NOW + 7 * DAY) }), [])
  })
})

describe('alerts API and isolation', () => {
  test('lists open alerts newest first with handle and permalink fields', async () => {
    const r = await a.get('/api/v1/intel/alerts')
    assert.equal(r.status, 200)
    assert.deepEqual(r.data.map((x) => x.kind).sort(), ['breakout', 'cadence'])
    assert.ok(r.data.every((x) => x.handle && x.explanation && 'permalink' in x))
    const all = await a.get('/api/v1/intel/alerts?status=all')
    assert.equal(all.data.length, 3)
    assert.equal((await a.get('/api/v1/intel/alerts?status=nope')).status, 400)
  })
  test('another workspace sees none and cannot dismiss them', async () => {
    assert.deepEqual((await b.get('/api/v1/intel/alerts?status=all')).data, [])
    const [al] = await env.superDb`select id from intel_alerts where org_id = ${orgA} limit 1`
    assert.equal((await b.post(`/api/v1/intel/alerts/${al.id}/dismiss`)).status, 404)
    assert.equal((await a.post('/api/v1/intel/alerts/not-a-uuid/dismiss')).status, 400)
  })
  test('RLS: a workspace context cannot read or write another workspace alert', async () => {
    const { tenant } = await import('../src/db.mjs')
    const seen = await tenant(env.sql, orgB, (tx) => tx`select id from intel_alerts`)
    assert.equal(seen.length, 0)
    await assert.rejects(tenant(env.sql, orgB, (tx) => tx`insert into intel_alerts ${tx({ org_id: orgA, kind: 'cadence', account_id: rivalA.id, period: '2026-01-05' })}`), /row-level security/)
  })
  test('table checks: cadence alerts need a week and no post; post alerts need a post', async () => {
    await assert.rejects(ins('intel_alerts', { org_id: orgA, kind: 'cadence', account_id: rivalA.id }))
    await assert.rejects(ins('intel_alerts', { org_id: orgA, kind: 'breakout', account_id: rivalA.id, period: '2026-12-21' }))
  })
  test('a counter-post draft needs AI configured', async () => {
    const [al] = await env.superDb`select id from intel_alerts where org_id = ${orgA} and kind = 'breakout'`
    const r = await a.post(`/api/v1/intel/alerts/${al.id}/draft`)
    assert.equal(r.status, 503)
    assert.equal(r.data.error.code ?? r.data.code, 'ai_unavailable')
  })
})

describe('gap map', () => {
  test('ranks festival first: it lifts both competitors and we never post it', async () => {
    const { tenant } = await import('../src/db.mjs')
    // A clean workspace for exact numbers.
    const c = env.client()
    const org = (await signup(c, 'owner@gaps.test', 'Gaps')).org.id
    const cats = {}
    for (const [slug, label] of [['taste', 'Taste'], ['festival', 'Festivals'], ['recipe', 'Recipes']])
      cats[slug] = (await ins('categories', { org_id: org, slug, label, facet: 'theme', source: 'starter' })).id
    const k1 = await ins('competitors', { org_id: org, platform: 'bluesky', handle: 'g.one' })
    const k2 = await ins('competitors', { org_id: org, platform: 'bluesky', handle: 'g.two' })
    const ch = await ins('channels', { org_id: org, platform: 'bluesky', handle: 'g.me', credentials: Buffer.from('x') })
    const tag = async (m, slug, confidence = 0.9) => ins('media_categories', { media_id: m.id, category_id: cats[slug], org_id: org, confidence, method: 'model' })
    let age = 10
    // This page reads the real clock, so ages here count from now and not from NOW.
    const since = (Date.now() - NOW) / H
    for (const [acc, kind, slug, v] of [
      ...[100, 110, 90, 105, 95].map((v) => [k1.id, 'competitor', 'taste', v]),
      ...[300, 320].map((v) => [k1.id, 'competitor', 'festival', v]),
      ...[1000, 1100, 900, 1050].map((v) => [k2.id, 'competitor', 'taste', v]),
      ...[3000, 2900, 3100].map((v) => [k2.id, 'competitor', 'festival', v]),
      ...[50, 60, 55].map((v) => [ch.id, 'channel', 'taste', v]),
    ]) {
      const m = await post(org, kind, acc, { ageH: 24 * age++ - since, snaps: [[24, v]] })
      await tag(m, slug)
    }
    // Too fresh to count, and a low-confidence tag that must not count.
    await tag(await post(org, 'competitor', k1.id, { ageH: 24 - since, snaps: [[24, 9999]] }), 'festival')
    await tag(await post(org, 'competitor', k1.id, { ageH: 24 * 40 - since, snaps: [[24, 9999]] }), 'recipe', 0.3)
    const r = await c.get('/api/v1/intel/gaps')
    assert.equal(r.status, 200)
    assert.equal(r.data.ownAnalysed, 3)
    assert.equal(r.data.competitorAnalysed, 15)
    const [first] = r.data.themes
    assert.equal(first.slug, 'festival')
    assert.equal(first.competitorPosts, 5)
    assert.equal(first.accounts, 2)
    assert.equal(first.ownShare, 0)
    assert.ok(first.lift > 2.5)
    assert.equal(r.data.themes.find((x) => x.slug === 'taste').gap, 0)
    assert.equal(r.data.themes.find((x) => x.slug === 'recipe').enough, false)
    // Isolation: workspace A's gap map does not see these posts.
    const ga = await a.get('/api/v1/intel/gaps')
    assert.equal(ga.data.themes.find((x) => x.slug === 'festival').competitorPosts, 0)
    void tenant
  })
})

describe('weekly category discovery', () => {
  const dims = 384
  const base = Array.from({ length: dims }, (_, i) => Math.sin(i + 1))
  const near = (seed) => base.map((x, i) => +(x + 0.05 * Math.sin(seed * 31 + i * 7)).toFixed(4))
  const far = (seed) => base.map((_, i) => +Math.cos(seed * 13 + i * 3.7).toFixed(4))
  let members = []
  let lookalike, unrelated
  const calls = []
  const stub = (answer) => async (opts) => {
    calls.push(opts)
    return { out: typeof answer === 'function' ? answer(opts) : answer, usage: { input_tokens: 2000, output_tokens: 200 }, model: 'claude-sonnet-5-5' }
  }
  const refsFor = (opts, n = 6) => opts.text.split('\n').filter((l) => l.includes('snack hack')).slice(0, n).map((l) => l.split(' | ')[0])
  const propose = (opts) => ({ themes: [{ slug: 'snack-hacks', label: 'Snack hacks', definition: 'Quick ways to use the snack', refs: refsFor(opts) }] })

  test('fewer than 6 unplaced posts: no model call', async () => {
    calls.length = 0
    const r = await D.discoverCategories(env.sql, orgB, { call: stub({ themes: [] }) }, { now: NOW })
    assert.equal(r.called, false)
    assert.equal(calls.length, 0)
  })
  test('first run proposes a candidate theme; nothing is relabelled yet', async () => {
    const other = (label) => rec({ themes: [{ slug: 'other', confidence: 0.6 }], other_label: label, summary: `A ${label} post` })
    for (let i = 0; i < 6; i++)
      members.push(await post(orgA, 'competitor', i % 2 ? rivalA.id : rivalA2.id, { ageH: 48 + i, snaps: [[24, 50]], fields: other('snack hack'), vec: near(i) }))
    lookalike = await post(orgA, 'competitor', rivalA.id, { ageH: 60, snaps: [[24, 50]], fields: other('snack trick'), vec: near(0).map((x, i) => +((x + near(1)[i]) / 2).toFixed(4)) })
    unrelated = await post(orgA, 'competitor', rivalA.id, { ageH: 61, snaps: [[24, 50]], fields: other('pet photo'), vec: far(5) })
    calls.length = 0
    const r = await D.discoverCategories(env.sql, orgA, { call: stub(propose) }, { now: NOW })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].tier, 'smart')
    assert.equal(calls[0].task, 'intel_discover')
    assert.ok(calls[0].text.split('\n').length === 8, 'one line per unplaced post')
    assert.match(calls[0].instructions, /- taste: Taste/)
    assert.deepEqual(r.proposed.map((x) => x.slug), ['snack-hacks'])
    const [c] = await env.superDb`select * from categories where org_id = ${orgA} and slug = 'snack-hacks'`
    assert.equal(c.status, 'candidate')
    assert.equal(c.source, 'discovered')
    assert.equal(c.seen_runs, 1)
    assert.equal(c.evidence.length, 6)
    const [{ n }] = await env.superDb`select count(*)::int n from media_categories where category_id = ${c.id}`
    assert.equal(n, 0)
    const [log] = await env.superDb`select action, meta from audit_log where target_id = ${c.id}`
    assert.equal(log.action, 'intel.category_proposed')
  })
  test('second weekly run promotes it, gives it an anchor, and relabels a lookalike but not an unrelated post', async () => {
    const r = await D.discoverCategories(env.sql, orgA, { call: stub(propose) }, { now: new Date(+NOW + 7 * DAY) })
    assert.deepEqual(r.promoted.map((x) => x.slug), ['snack-hacks'])
    const [c] = await env.superDb`select * from categories where org_id = ${orgA} and slug = 'snack-hacks'`
    assert.equal(c.status, 'active')
    assert.equal(c.seen_runs, 2)
    assert.equal(c.anchor.length, 3)
    assert.ok(c.centroid)
    const tagged = await env.superDb`select media_id, method from media_categories where category_id = ${c.id}`
    const ids = new Map(tagged.map((t) => [t.media_id, t.method]))
    for (const m of members) assert.equal(ids.get(m.id), 'model')
    assert.equal(ids.get(lookalike.id), 'centroid')
    assert.equal(ids.has(unrelated.id), false)
    const actions = (await env.superDb`select action from audit_log where target_id = ${c.id} order by id`).map((x) => x.action)
    assert.deepEqual(actions, ['intel.category_proposed', 'intel.category_promoted'])
  })
  test('the audit chain still verifies', async () => {
    const r = await a.get('/api/v1/audit/verify')
    assert.equal(r.status, 200)
    assert.equal(r.data.ok, true, JSON.stringify(r.data))
  })
  test('the new theme reaches the one-pass analysis taxonomy', async () => {
    const { ensureTaxonomy } = await import('../src/modules/intel/understand.mjs')
    const { tenant } = await import('../src/db.mjs')
    const rows = await tenant(env.sql, orgA, (tx) => ensureTaxonomy(tx, orgA))
    assert.ok(rows.some((t) => t.slug === 'snack-hacks'))
  })
  test('junk answers insert nothing, and a retired theme is never proposed back in', async () => {
    const [c] = await env.superDb`select id from categories where org_id = ${orgA} and slug = 'snack-hacks'`
    assert.equal((await a.put(`/api/v1/intel/categories/${c.id}`, { status: 'retired' })).status, 200)
    for (let i = 0; i < 6; i++)
      await post(orgA, 'competitor', i % 2 ? rivalA.id : rivalA2.id, { ageH: 30 + i, snaps: [[24, 50]], fields: rec({ themes: [{ slug: 'other', confidence: 0.5 }], other_label: 'snack hack' }) })
    const before = (await env.superDb`select count(*)::int n from categories where org_id = ${orgA}`)[0].n
    const r1 = await D.discoverCategories(env.sql, orgA, { call: stub(propose) }, { now: new Date(+NOW + 14 * DAY) })
    assert.equal(r1.proposed.length + r1.promoted.length, 0)
    assert.ok(r1.problems.some((p) => /repeats an existing theme/.test(p)))
    const r2 = await D.discoverCategories(env.sql, orgA, { call: stub({ themes: [{ slug: 'BAD SLUG', label: 'x', definition: '', refs: ['p1'] }] }) }, { now: new Date(+NOW + 21 * DAY) })
    assert.equal(r2.proposed.length, 0)
    assert.equal((await env.superDb`select count(*)::int n from categories where org_id = ${orgA}`)[0].n, before)
    const [st] = await env.superDb`select status from categories where id = ${c.id}`
    assert.equal(st.status, 'retired')
  })
})

describe('theme status and the category view', () => {
  test('allowed moves only, with audit, and isolation', async () => {
    const [cand] = await env.superDb`insert into categories ${env.superDb({ org_id: orgA, slug: 'gym-snacks', label: 'Gym snacks', facet: 'theme', source: 'discovered', status: 'candidate' })} returning id`
    assert.equal((await b.put(`/api/v1/intel/categories/${cand.id}`, { status: 'active' })).status, 404)
    assert.equal((await a.put(`/api/v1/intel/categories/${cand.id}`, { status: 'candidate' })).status, 400)
    assert.equal((await a.put(`/api/v1/intel/categories/${cand.id}`, { status: 'active' })).status, 200)
    assert.equal((await a.put(`/api/v1/intel/categories/${cand.id}`, { status: 'candidate' })).status, 400)
    const [c] = await env.superDb`select status, anchor from categories where id = ${cand.id}`
    assert.equal(c.status, 'active')
    assert.equal(c.anchor.length, 3)
    const [log] = await env.superDb`select meta from audit_log where target_id = ${cand.id} and action = 'intel.category_status'`
    assert.deepEqual([log.meta.from, log.meta.to], ['candidate', 'active'])
  })
  test('categories list counts posts', async () => {
    const r = await a.get('/api/v1/intel/categories')
    assert.equal(r.status, 200)
    assert.ok(r.data.find((x) => x.slug === 'snack-hacks' && x.status === 'retired' && x.posts >= 7))
  })
  test('map: every active theme has its own fixed anchor; posts carry their best active theme', async () => {
    const r = await a.get('/api/v1/intel/map?days=90')
    assert.equal(r.status, 200)
    const keys = r.data.themes.map((t) => t.anchor.join(','))
    assert.equal(new Set(keys).size, keys.length)
    assert.ok(r.data.themes.every((t) => t.anchor.length === 3))
    assert.ok(r.data.posts.length > 10)
    assert.ok(r.data.posts.every((p) => p.category_id === null || r.data.themes.some((t) => t.id === p.category_id)))
    const again = await a.get('/api/v1/intel/map?days=90')
    assert.deepEqual(again.data.themes.map((t) => t.anchor), r.data.themes.map((t) => t.anchor))
    assert.ok((await b.get('/api/v1/intel/map')).data.posts.length === 0)
  })
})

describe('the Intelligence page', () => {
  test('the app serves the page route and its modules, with cache-busting links', async () => {
    const page = await a.get('/intel')
    assert.equal(page.status, 200)
    assert.match(page.headers.get('content-type'), /text\/html/)
    const js = await a.get('/intel.js')
    assert.equal(js.status, 200)
    assert.match(js.data, /from '\.\/orbit\.js\?v=[0-9a-f]{12}'/)
    assert.equal((await a.get('/orbit.js')).status, 200)
    const app = await a.get('/app.js')
    assert.match(app.data, /'\/intel': \['Intelligence'/)
  })
})

describe('worker insights loop', () => {
  test('without AI: alerts only, no discovery', async () => {
    let called = 0
    const r = await W.runInsights(env.sql, { now: new Date(+NOW + 30 * DAY), ai: false, call: async () => (called++, { out: { themes: [] }, usage: {}, model: 'x' }) })
    assert.equal(called, 0)
    assert.equal(typeof r.alerts, 'number')
  })
  test('with AI: discovery runs at most once a week per workspace', async () => {
    await env.superDb`update orgs set categories_checked_at = null`
    const seen = []
    const call = async (orgId, opts) => (seen.push(orgId), { out: { themes: [] }, usage: {}, model: 'x' })
    const t = new Date(+NOW + 40 * DAY)
    await W.runInsights(env.sql, { now: t, ai: true, call })
    const first = seen.length
    await W.runInsights(env.sql, { now: new Date(+t + DAY), ai: true, call })
    assert.equal(seen.length, first, 'no second run within the week')
    const checked = await env.superDb`select categories_checked_at from orgs where categories_checked_at is not null`
    assert.ok(checked.length >= 2)
  })
})
