// Phase 5 against Postgres: the festival table and its source, per-workspace festival choices and
// brand dates, the daily drafting run (image-needing platforms, moon dates, flagged captions, never
// twice), handing calendar posts to the publishing policy, the hook lab with and without embeddings,
// and tenant isolation.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { boot, signup } from './helpers.mjs'

const DAY = 86400_000
let env, a, b, orgA, orgB, encrypt, tenant, C, K, W, R
const ins = (table, row) => env.superDb`insert into ${env.superDb(table)} ${env.superDb(row)} returning *`.then((r) => r[0])
const writes = []
const write = (review = { pass: true }) => async (tx, opts) => (writes.push(opts), { caption: `Happy days from us (${opts.goal.slice(0, 30)})`, review })

before(async () => {
  env = await boot()
  ;({ encrypt } = await import('../src/security.mjs'))
  ;({ tenant } = await import('../src/db.mjs'))
  C = await import('../src/modules/intel/calendar.mjs')
  K = await import('../src/modules/intel/hooks.mjs')
  W = await import('../src/worker.mjs')
  R = await import('../src/modules/automation/run.mjs')
  a = env.client()
  b = env.client()
  orgA = (await signup(a, 'owner@moomba.test', 'Moomba')).org.id
  orgB = (await signup(b, 'owner@other.test', 'Other')).org.id
  await env.superDb`update orgs set timezone = 'Asia/Kolkata'`
})
after(() => env.close())

describe('festival table', () => {
  test('2027 dates from the published government list, with their source', async () => {
    const rows = await env.superDb`select key, day::text as day, moon_dependent, source from festivals where year = 2027 order by day`
    assert.equal(rows.length, 25)
    const get = (k) => rows.find((r) => r.key === k)
    assert.equal(get('diwali').day, '2027-10-29')
    assert.equal(get('holi').day, '2027-03-23')
    assert.equal(get('raksha-bandhan').day, '2027-08-17')
    assert.equal(get('id-ul-fitr').moon_dependent, true)
    assert.ok(rows.every((r) => /12\/2\/2023-JCA/.test(r.source)))
  })
  test('the API lists upcoming festivals with each workspace’s choice', async () => {
    const r = await a.get('/api/v1/calendar')
    assert.equal(r.status, 200)
    assert.deepEqual(r.data.settings, { enabled: true, leadDays: 7, postHour: 9 })
    assert.ok(r.data.festivals.find((f) => f.key === 'diwali').enabled)
    assert.equal(r.data.festivals.find((f) => f.key === 'onam').enabled, false)
    assert.equal((await a.put('/api/v1/calendar/festivals/onam', { enabled: true })).status, 200)
    assert.equal((await a.put('/api/v1/calendar/festivals/nope', { enabled: true })).status, 404)
    assert.ok((await a.get('/api/v1/calendar')).data.festivals.find((f) => f.key === 'onam').enabled)
    assert.equal((await b.get('/api/v1/calendar')).data.festivals.find((f) => f.key === 'onam').enabled, false, 'choices are per workspace')
  })
  test('settings and brand dates validate and audit', async () => {
    assert.equal((await a.put('/api/v1/calendar/settings', { enabled: true, leadDays: 40, postHour: 9 })).status, 400)
    assert.equal((await a.put('/api/v1/calendar/settings', { enabled: true, leadDays: 7, postHour: 10 })).status, 200)
    for (const day of ['2027-02-30', '2027-13-45', '27-1-1', 'soon']) assert.equal((await a.post('/api/v1/calendar/events', { title: 'Store opening', day })).status, 400, day)
    const e = await a.post('/api/v1/calendar/events', { title: 'Pune store opening', day: '2026-12-26', note: 'FC Road, 10 am' })
    assert.equal(e.status, 201)
    assert.equal((await b.get('/api/v1/calendar')).data.events.length, 0)
    assert.equal((await b.del(`/api/v1/calendar/events/${e.data.id}`)).status, 404)
    const [log] = await env.superDb`select action from audit_log where target_id = ${e.data.id}`
    assert.equal(log.action, 'calendar.event_added')
  })
})

describe('daily drafting run', () => {
  const NOW = new Date('2026-12-21T06:30:00Z') // 12:00 in Kolkata
  test('no active channel: nothing is drafted', async () => {
    assert.deepEqual(await C.runCalendar(env.sql, orgA, { now: NOW, write: write() }), [])
  })
  test('a text platform gets calendar posts submitted for approval at the posting hour; never twice', async () => {
    await ins('channels', { org_id: orgA, platform: 'bluesky', handle: 'moomba', credentials: encrypt({ handle: 'm', password: 'x' }) })
    writes.length = 0
    const made = await C.runCalendar(env.sql, orgA, { now: NOW, write: write(), limits: { bluesky: 300 } })
    // Within 7 days of 21 Dec: the brand's store opening (26 Dec) and New Year's Day (1 Jan) is 11 days away.
    assert.deepEqual(made.map((m) => [m.ref.split(':')[0], m.status]), [['event', 'pending_approval']])
    const [p] = await env.superDb`select caption, status, source, scheduled_at, review_note from posts where id = ${made[0].postId}`
    assert.equal(p.source, 'calendar')
    assert.equal(p.scheduled_at.toISOString(), '2026-12-26T04:30:00.000Z', '10:00 in Kolkata')
    assert.equal(writes[0].platform, 'bluesky')
    assert.equal(writes[0].limit, 300)
    assert.match(writes[0].goal, /Notes from the team: FC Road, 10 am/)
    assert.deepEqual(await C.runCalendar(env.sql, orgA, { now: NOW, write: write() }), [])
  })
  test('a week before New Year: a festival draft', async () => {
    const made = await C.runCalendar(env.sql, orgA, { now: new Date('2026-12-25T06:30:00Z'), write: write() })
    assert.deepEqual(made.map((m) => m.ref), ['festival:new-year:2027'])
    const [log] = await env.superDb`select meta from audit_log where target_id = ${made[0].postId} and action = 'calendar.drafted'`
    assert.equal(log.meta.ref, 'festival:new-year:2027')
  })
  test('a flagged caption stays a draft with the reviewer’s reason', async () => {
    const made = await C.runCalendar(env.sql, orgA, { now: new Date('2027-01-08T06:30:00Z'), write: write({ pass: false, reason: 'Health claim not in facts.' }) })
    assert.deepEqual(made.map((m) => [m.ref, m.status]), [['festival:makar-sankranti:2027', 'draft']])
    const [p] = await env.superDb`select review_note from posts where id = ${made[0].postId}`
    assert.equal(p.review_note, 'Review flagged: Health claim not in facts.')
  })
  test('a moon-dependent date waits for a person even when the publishing policy is automatic', async () => {
    const made = await C.runCalendar(env.sql, orgA, { now: new Date('2027-03-04T06:30:00Z'), write: write() })
    const eid = made.find((m) => m.ref === 'festival:id-ul-fitr:2027')
    assert.ok(eid)
    const [p] = await env.superDb`select source, review_note from posts where id = ${eid.postId}`
    assert.equal(p.source, 'calendar_review')
    assert.match(p.review_note, /moon/)
    await a.put('/api/v1/automation/policies/calendar_publish', { mode: 'auto', confirm: true, dailyCap: 10 })
    await R.autoPublish(env.sql, orgA, { now: new Date('2027-03-08T06:30:00Z') })
    assert.equal((await env.superDb`select status from posts where id = ${eid.postId}`)[0].status, 'pending_approval')
  })
  test('a platform that needs an image gets a draft for a person to finish', async () => {
    const ch = await ins('channels', { org_id: orgB, platform: 'instagram', handle: 'other', credentials: encrypt({ id: '1', token: 'x' }) })
    const made = await C.runCalendar(env.sql, orgB, { now: new Date('2026-12-25T06:30:00Z'), write: write(), media: new Set(['instagram']) })
    assert.deepEqual(made.map((m) => m.status), ['draft'])
    const [p] = await env.superDb`select channel_id, review_note from posts where id = ${made[0].postId}`
    assert.equal(p.channel_id, ch.id)
    assert.match(p.review_note, /Add an image/)
  })
  test('switched off or paused: nothing', async () => {
    await env.superDb`update orgs set calendar_enabled = false where id = ${orgB}`
    assert.deepEqual(await C.runCalendar(env.sql, orgB, { now: new Date('2027-01-10T06:30:00Z'), write: write() }), [])
    await env.superDb`update orgs set calendar_enabled = true, paused = true where id = ${orgB}`
    assert.deepEqual(await C.runCalendar(env.sql, orgB, { now: new Date('2027-01-10T06:30:00Z'), write: write() }), [])
    await env.superDb`update orgs set paused = false where id = ${orgB}`
  })
  test('the worker runs it only with AI configured', async () => {
    let n = 0
    const r1 = await W.runInsights(env.sql, { now: new Date('2027-01-20T06:30:00Z'), ai: false, write: async () => (n++, { caption: 'x', review: { pass: true } }) })
    assert.equal(r1.drafted, 0)
    const r2 = await W.runInsights(env.sql, { now: new Date('2027-01-20T06:30:00Z'), ai: true, call: async () => ({ out: { themes: [] }, usage: {}, model: 'x' }), write: async (orgId, tx, o) => (n++, { caption: 'Republic Day ' + orgId.slice(0, 4), review: { pass: true } }) })
    assert.equal(r2.drafted, 2, 'Republic Day for both workspaces')
    assert.equal(n, 2)
  })
  test('isolation: drafts, events and choices stay in their workspace', async () => {
    for (const t of ['calendar_drafts', 'brand_events', 'org_festivals'])
      assert.equal((await tenant(env.sql, orgB, (tx) => tx`select 1 from ${tx(t)} where org_id = ${orgA}`)).length, 0, t)
  })
})

describe('hook lab', () => {
  const dims = 384
  const dir = (angle) => Array.from({ length: dims }, (_, i) => (i === 0 ? Math.cos(angle) : i === 1 ? Math.sin(angle) : 0))
  const embedder = { text: async (t) => ({ vec: dir(t.startsWith('Ever') ? 0.05 : 1.5), model: 'test' }) }
  test('without embeddings: hook type compared with past hook types only', async () => {
    const ch = (await env.superDb`select id from channels where org_id = ${orgA} limit 1`)[0]
    for (let i = 0; i < 40; i++) {
      const question = i % 2 === 0
      const angle = question ? 0.1 * (i / 40) : 1.4 + 0.1 * (i / 40)
      const m = await ins('media', { org_id: orgA, account_kind: 'channel', account_id: ch.id, platform: 'bluesky', external_id: 'h' + i, caption: 'x', published_at: new Date(Date.now() - (i + 1) * DAY) })
      await ins('media_understanding', {
        media_id: m.id, org_id: orgA, model: 'stub', prompt_version: 't', confidence: 0.9,
        fields: { hook: question ? 'Ever tried this?' : 'Crunch time', hook_type: question ? 'question' : 'none' },
        computed: { engagement: { ratio: question ? 2 + (i % 7) / 10 : 0.8 + (i % 5) / 10 } },
      })
      await env.superDb`insert into media_embeddings (media_id, org_id, space, model, dims, vec) values (${m.id}, ${orgA}, 'hook', 'test', ${dims}, ${'[' + dir(angle).join(',') + ']'}::halfvec)`
    }
    const r = await a.post('/api/v1/intel/hooks', { caption: 'Ever tried makhana with chai?\nMore below' })
    assert.equal(r.status, 200)
    assert.equal(r.data.hook, 'Ever tried makhana with chai?')
    assert.equal(r.data.hookType, 'question')
    assert.equal(r.data.typeStats[0].hookType, 'question')
    assert.equal(r.data.prediction, null, 'no embedding service in tests')
    assert.deepEqual(r.data.neighbours, [])
  })
  test('with embeddings: neighbours, a passing backtest, then a prediction', async () => {
    const r = await tenant(env.sql, orgA, (tx) => K.hookLab(tx, { caption: 'Ever tried makhana with chai?' }, embedder))
    assert.equal(r.quality.passes, true, JSON.stringify(r.quality))
    assert.ok(r.quality.n >= 30)
    assert.ok(r.prediction.lift >= 2, JSON.stringify(r.prediction))
    assert.ok(r.neighbours.every((n) => n.hook === 'Ever tried this?'))
    const other = await tenant(env.sql, orgA, (tx) => K.hookLab(tx, { caption: 'Crunch time again' }, embedder))
    assert.ok(other.prediction.lift < 1.5)
  })
  test('a failing backtest shows examples but no prediction', async () => {
    await env.superDb`update media_understanding set computed = jsonb_build_object('engagement', jsonb_build_object('ratio', random() * 3)) where org_id = ${orgA} and fields ? 'hook_type'`
    const r = await tenant(env.sql, orgA, (tx) => K.hookLab(tx, { caption: 'Ever tried makhana with chai?' }, embedder))
    assert.equal(r.prediction, null)
    assert.ok(r.neighbours.length > 0)
    assert.equal(r.quality.passes, false)
  })
  test('another workspace sees none of these posts', async () => {
    const r = await b.post('/api/v1/intel/hooks', { caption: 'Ever tried makhana?' })
    assert.deepEqual(r.data.typeStats, [])
  })
})
