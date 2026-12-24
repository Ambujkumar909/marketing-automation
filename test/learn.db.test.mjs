// Self-learning posting against Postgres: the playbook from stored records, planned drafts with their
// evidence and grounding, calendar drafts carrying plans, the next-post and counter-post routes,
// settling outcomes, plans of unanalysed posts feeding back, calibration, and tenant isolation.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { boot, signup, mail } from './helpers.mjs'

const DAY = 86400_000
const NOW = new Date('2026-12-21T06:30:00Z')
let env, a, b, orgA, orgB, encrypt, tenant, L, C, W, rival, own
const ins = (table, row) => env.superDb`insert into ${env.superDb(table)} ${env.superDb(row)} returning *`.then((r) => r[0])
let seq = 0
async function post(org, kind, account, { daysAgo, interactions, theme, format = 'static', hook = 'none', hookText = 'Crunch time', hourUtc = 13 }) {
  const published = new Date(Date.UTC(2026, 11, 21 - daysAgo, hourUtc))
  const m = await ins('media', { org_id: org, account_kind: kind, account_id: account, platform: 'bluesky', external_id: 'p' + seq++, caption: 'x', published_at: published, likes: interactions })
  await ins('media_understanding', { media_id: m.id, org_id: org, model: 'stub', prompt_version: 't', confidence: 0.9, summary: `${theme} ${format} post`, fields: { hook: hookText, hook_type: hook, format_detail: format } })
  const [cat] = await env.superDb`select id from categories where org_id = ${org} and slug = ${theme}`
  if (cat) await ins('media_categories', { media_id: m.id, category_id: cat.id, org_id: org, confidence: 0.9, method: 'model' })
  return m
}
const writes = []
const writer = (caption) => async (tx, o) => (writes.push(o), { caption: typeof caption === 'function' ? caption(o) : caption, review: { pass: true }, angle: 'a' })

before(async () => {
  env = await boot()
  ;({ encrypt } = await import('../src/security.mjs'))
  ;({ tenant } = await import('../src/db.mjs'))
  L = await import('../src/modules/intel/learn.mjs')
  C = await import('../src/modules/intel/calendar.mjs')
  W = await import('../src/worker.mjs')
  a = env.client()
  b = env.client()
  orgA = (await signup(a, 'owner@moomba.test', 'Moomba')).org.id
  orgB = (await signup(b, 'owner@other.test', 'Other')).org.id
  await env.superDb`update orgs set timezone = 'Asia/Kolkata'`
  for (const org of [orgA, orgB])
    for (const slug of ['taste', 'festival', 'recipe']) await ins('categories', { org_id: org, slug, label: slug, facet: 'theme', source: 'starter' })
  rival = await ins('competitors', { org_id: orgA, platform: 'bluesky', handle: 'rival' })
  own = await ins('channels', { org_id: orgA, platform: 'bluesky', handle: 'moomba', credentials: encrypt({ handle: 'm', password: 'x' }) })
  // Competitor: recipe posts with question hooks do about 3x; taste posts are usual.
  for (let i = 0; i < 8; i++) await post(orgA, 'competitor', rival.id, { daysAgo: 10 + i, interactions: 100 + i, theme: 'taste' })
  for (let i = 0; i < 6; i++) await post(orgA, 'competitor', rival.id, { daysAgo: 20 + i, interactions: 300 + i, theme: 'recipe', hook: 'question', hookText: 'Ever tried this?', format: 'reel' })
  // Own: a few usual taste posts, and one fresh post (not settled, so not counted).
  for (let i = 0; i < 6; i++) await post(orgA, 'channel', own.id, { daysAgo: 5 + i, interactions: 50 + i, theme: 'taste' })
  await post(orgA, 'channel', own.id, { daysAgo: 1, interactions: 9999, theme: 'festival' })
})
after(() => env.close())

describe('playbook from stored records', () => {
  test('values with their lift, own and competitor counts, and evidence', async () => {
    // The page reads the real clock, so the fresh post is made a day old by that clock while it is read.
    const [fresh] = await env.superDb`update media set published_at = now() - interval '1 day' where likes = 9999 returning id`
    const r = await a.get('/api/v1/intel/playbook')
    await env.superDb`update media set published_at = ${new Date(NOW - DAY)} where id = ${fresh.id}`
    assert.equal(r.status, 200)
    assert.equal(r.data.own, 6, 'the 1-day-old post is not settled yet')
    assert.equal(r.data.competitor, 14)
    const recipe = r.data.playbook.theme.find((t) => t.value === 'recipe')
    assert.ok(recipe.lift > 1.5, JSON.stringify(recipe))
    assert.equal(recipe.competitor, 6)
    assert.equal(recipe.evidence.length, 5)
    assert.equal(r.data.playbook.theme.find((t) => t.value === 'festival'), undefined)
    assert.ok(r.data.playbook.slot.length > 0)
    assert.deepEqual(r.data.calibration.n, 0)
  })
  test('another workspace has an empty playbook', async () => {
    const r = await b.get('/api/v1/intel/playbook')
    assert.deepEqual([r.data.own, r.data.competitor, r.data.playbook.theme.length], [0, 0, 0])
  })
})

describe('planned drafts', () => {
  test('a plan picks allowed values, cites evidence and passes it to the writer', async () => {
    writes.length = 0
    const r = await tenant(env.sql, orgA, (tx) => L.planAndWrite(tx, { goal: 'g', platform: 'bluesky', limit: 300, write: writer((o) => (o.plan.hook === 'question' ? 'Ever tried makhana in a recipe?' : o.plan.hook === 'number' ? '3 ways to snack' : 'Crunch time.')), timeZone: 'Asia/Kolkata', now: NOW, seed: 4 }))
    assert.ok(['taste', 'festival', 'recipe'].includes(r.plan.theme))
    assert.ok(['question', 'number', 'none'].includes(r.plan.hook))
    assert.deepEqual(r.problems, [], 'the stub follows the plan')
    assert.ok(r.plan.evidence.every((e) => /^e\d$/.test(e.ref) && e.id && e.handle))
    assert.equal(writes[0].plan.examples.length, r.plan.evidence.length)
    assert.ok(!JSON.stringify(writes[0].plan).includes(rival.id), 'the writer sees examples, not ids')
  })
  test('a caption that misses its plan is reported', async () => {
    const r = await tenant(env.sql, orgA, (tx) => L.planAndWrite(tx, { goal: 'g', platform: 'bluesky', limit: 300, write: writer('Plain words only.'), fixed: {}, timeZone: 'Asia/Kolkata', now: NOW, seed: 4 }))
    if (r.plan.hook === 'none') assert.deepEqual(r.problems, [])
    else assert.match(r.problems[0], /hook/)
  })
  test('over many drafts the proven recipe theme is used most, and the theme posted yesterday is not repeated', async () => {
    const count = {}
    for (let seed = 1; seed <= 60; seed++) {
      const r = await tenant(env.sql, orgA, (tx) => L.planAndWrite(tx, { goal: 'g', platform: 'bluesky', limit: 300, write: writer('x'), timeZone: 'Asia/Kolkata', now: NOW, seed }))
      count[r.plan.theme] = (count[r.plan.theme] || 0) + 1
    }
    assert.ok(count.recipe > 30, JSON.stringify(count))
    assert.equal(count.festival, undefined, 'Moomba posted a festival post yesterday: ' + JSON.stringify(count))
  })
})

describe('calendar and routes', () => {
  test('calendar drafts from the worker carry a plan; a festival keeps its theme and day', async () => {
    await env.superDb`delete from posts where org_id = ${orgA}`
    const r = await W.runInsights(env.sql, { now: new Date('2026-12-25T06:30:00Z'), ai: true, call: async () => ({ out: { themes: [] }, usage: {}, model: 'x' }), write: async (orgId, tx, o) => ({ caption: o.plan.hook === 'question' ? 'Ready for New Year?' : o.plan.hook === 'number' ? '2027 starts now' : 'Happy New Year from all of us.', review: { pass: true } }) })
    assert.ok(r.drafted >= 1)
    const [pp] = await env.superDb`select pp.plan, pp.grounded, p.scheduled_at from post_plans pp join posts p on p.id = pp.post_id where pp.org_id = ${orgA}`
    assert.equal(pp.plan.theme, 'festival')
    assert.equal(pp.grounded, true)
    assert.ok(pp.plan.slot.startsWith('weekday-'), '1 Jan 2027 is a Friday: ' + pp.plan.slot)
    assert.equal(pp.scheduled_at.toISOString().slice(0, 10) <= '2027-01-01', true)
  })
  test('next post needs a role that creates posts, and AI; counter-posts need AI', async () => {
    const inv = await a.post('/api/v1/invites', { email: 'analyst@moomba.test', role: 'analyst' })
    const token = new URL(mail.at(-1).text.match(/https?:\/\/\S+/)[0]).searchParams.get('token') || mail.at(-1).text.match(/token=([\w-]+)/)[1]
    const analyst = env.client()
    assert.equal((await analyst.post('/api/v1/invites/accept', { token, name: 'An', password: 'correct horse battery staple 9' })).status < 300, true, JSON.stringify(inv.data))
    assert.equal((await analyst.post('/api/v1/intel/next-post')).status, 403)
    assert.equal((await a.post('/api/v1/intel/next-post')).status, 503)
    const al = await ins('intel_alerts', { org_id: orgA, kind: 'offer', account_id: rival.id, media_id: (await env.superDb`select id from media where org_id = ${orgA} limit 1`)[0].id, explanation: '@rival posted an offer.' })
    assert.equal((await a.post(`/api/v1/intel/alerts/${al.id}/draft`)).status, 503)
    assert.equal((await b.post(`/api/v1/intel/alerts/${al.id}/draft`)).status, 404)
  })
  test('evidence lookup returns the posts behind a number, only from this workspace', async () => {
    const ids = (await env.superDb`select id from media where org_id = ${orgA} limit 3`).map((r) => r.id)
    const r = await a.get('/api/v1/intel/evidence?ids=' + ids.join(','))
    assert.equal(r.data.length, 3)
    assert.deepEqual((await b.get('/api/v1/intel/evidence?ids=' + ids.join(','))).data, [])
    assert.equal((await a.get('/api/v1/intel/evidence?ids=nope')).status, 400)
  })
})

describe('closing the loop', () => {
  test('a published planned post settles after 3 days against the account’s usual', async () => {
    const [p] = await env.superDb`select p.id from posts p join post_plans pp on pp.post_id = p.id where p.org_id = ${orgA} limit 1`
    await env.superDb`update posts set status = 'published', published_at = ${new Date(+NOW - 4 * DAY)}, external_id = 'ext' where id = ${p.id}`
    await ins('media', { org_id: orgA, account_kind: 'channel', account_id: own.id, platform: 'bluesky', external_id: 'ext', caption: 'x', published_at: new Date(+NOW - 4 * DAY), likes: 160, post_id: p.id })
    assert.equal(await L.settleOutcomes(env.sql, orgA, { now: new Date(+NOW - 2 * DAY) }), 0, 'not settled after 2 days')
    assert.equal(await L.settleOutcomes(env.sql, orgA, { now: NOW }), 1)
    const [pp] = await env.superDb`select outcome, settled_at from post_plans where post_id = ${p.id}`
    assert.ok(pp.outcome > 2.5 && pp.outcome < 3.5, String(pp.outcome))
  })
  test('an unanalysed planned post still teaches the playbook its result', async () => {
    const { posts } = await tenant(env.sql, orgA, (tx) => L.loadPlaybook(tx, { now: NOW, timeZone: 'Asia/Kolkata' }))
    const fromPlan = posts.filter((p) => p.fromPlan)
    assert.equal(fromPlan.length, 1)
    assert.equal(fromPlan[0].theme, 'festival')
    // Credited to when it actually went out (Thu 17 Dec, 12:00 IST), not to the slot the plan picked.
    const { slotOf, localParts } = await import('../src/modules/intel/playbook.mjs')
    const t = localParts(new Date(+NOW - 4 * DAY), 'Asia/Kolkata')
    assert.equal(fromPlan[0].slot, slotOf(t.hour, t.weekday))
    // Once analysed, the record counts instead (never twice).
    const [m] = await env.superDb`select id from media where external_id = 'ext'`
    await ins('media_understanding', { media_id: m.id, org_id: orgA, model: 'stub', prompt_version: 't', confidence: 0.9, fields: { hook_type: 'none', format_detail: 'static' } })
    const again = await tenant(env.sql, orgA, (tx) => L.loadPlaybook(tx, { now: NOW, timeZone: 'Asia/Kolkata' }))
    assert.equal(again.posts.filter((p) => p.fromPlan).length, 0)
  })
  test('calibration needs 5 settled plans', async () => {
    const c = await tenant(env.sql, orgA, (tx) => L.calibration(tx))
    assert.equal(c.n, 1)
    assert.equal(c.spearman, null)
  })
  test('isolation: another workspace cannot read plans', async () => {
    assert.equal((await tenant(env.sql, orgB, (tx) => tx`select 1 from post_plans`)).length, 0)
  })
})
