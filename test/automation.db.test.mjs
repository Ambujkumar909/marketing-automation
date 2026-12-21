// Automation against Postgres with row-level security: signing policies, templates, automatic comment
// replies with every guard (review mode, template, one per person, cap, quiet hours, pause, freshness,
// complaints, provider errors), the model fallback, private replies behind their switch, calendar
// approval with review checks, the circuit breaker, the worker loop, roles and tenant isolation.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { boot, signup, PASSWORD } from './helpers.mjs'
import { adapters } from '../src/channels/index.mjs'

const MIN = 60_000
const H = 60 * MIN
let env, a, b, orgA, orgB, chA, chB, R, W, encrypt, tenant
const sent = []
const privates = []
let failNext = false
adapters.bluesky.commentReply = async (c, m, text) => {
  if (failNext) {
    failNext = false
    throw new Error('socket hang up')
  }
  sent.push({ to: m.sender_name, text, id: m.external_id })
}
adapters.bluesky.privateReply = async (c, m, text) => privates.push({ to: m.sender_name, text })

const ins = (table, row) => env.superDb`insert into ${env.superDb(table)} ${env.superDb(row)} returning *`.then((r) => r[0])
let seq = 0
const comment = (org, ch, body, { ago = 5 * MIN, sender = 'fan' + seq, now = Date.now(), media } = {}) =>
  ins('messages', { org_id: org, channel_id: ch, kind: 'comment', external_id: 'c' + seq++, sender_name: sender, body, received_at: new Date(now - ago), media_external_id: media ?? null })
const intentOf = async (id) => (await env.superDb`select intent, intent_source, reply, reply_attempted from messages where id = ${id}`)[0]
const runs = (org, action) => env.superDb`select outcome, reason, policy_hash, ref_id from automation_runs where org_id = ${org} and action = ${action} order by id`
const sign = (c, action, extra = {}) => c.put(`/api/v1/automation/policies/${action}`, { mode: 'auto', confirm: true, dailyCap: 50, ...extra })

before(async () => {
  env = await boot()
  ;({ encrypt } = await import('../src/security.mjs'))
  ;({ tenant } = await import('../src/db.mjs'))
  R = await import('../src/modules/automation/run.mjs')
  W = await import('../src/worker.mjs')
  a = env.client()
  b = env.client()
  orgA = (await signup(a, 'owner@moomba.test', 'Moomba')).org.id
  orgB = (await signup(b, 'owner@other.test', 'Other')).org.id
  await env.superDb`update orgs set timezone = 'Asia/Kolkata'`
  chA = await ins('channels', { org_id: orgA, platform: 'bluesky', handle: 'moomba', credentials: encrypt({ handle: 'moomba', password: 'x' }) })
  chB = await ins('channels', { org_id: orgB, platform: 'bluesky', handle: 'other', credentials: encrypt({ handle: 'other', password: 'x' }) })
})
after(() => env.close())

// 12:00 in Kolkata, outside any quiet hours used below.
const NOON = new Date('2026-12-21T06:30:00Z')

describe('policies and templates', () => {
  test('defaults: replies and publishing in review, private replies off', async () => {
    const r = await a.get('/api/v1/automation')
    assert.equal(r.status, 200)
    assert.deepEqual(r.data.policies.map((p) => [p.action, p.mode]), [['comment_reply', 'review'], ['calendar_publish', 'review'], ['dm_intent', 'off']])
    assert.deepEqual(r.data.templates, [])
  })
  test('automatic mode needs the signer to confirm, and records signer and hash', async () => {
    assert.equal((await a.put('/api/v1/automation/policies/comment_reply', { mode: 'auto' })).status, 400)
    assert.equal((await a.put('/api/v1/automation/policies/nope', { mode: 'auto', confirm: true })).status, 400)
    assert.equal((await a.put('/api/v1/automation/policies/comment_reply', { mode: 'auto', confirm: true, quietStart: 22 })).status, 400)
    const r = await sign(a, 'comment_reply', { dailyCap: 3 })
    assert.equal(r.status, 200)
    assert.match(r.data.policy_hash, /^[0-9a-f]{16}$/)
    const [p] = await env.superDb`select p.*, u.email from automation_policies p join users u on u.id = p.signed_by where org_id = ${orgA}`
    assert.equal(p.email, 'owner@moomba.test')
    assert.equal(p.policy_hash, r.data.policy_hash)
    const [log] = await env.superDb`select action, meta from audit_log where org_id = ${orgA} and action = 'automation.policy_signed'`
    assert.equal(log.meta.policy, r.data.policy_hash)
  })
  test('the table refuses an automatic policy without a signer', async () => {
    await assert.rejects(ins('automation_policies', { org_id: orgB, action: 'dm_intent', mode: 'auto' }))
  })
  test('templates: save, validate, isolate', async () => {
    assert.equal((await a.put('/api/v1/automation/templates/comment/price', { body: 'Our 80g pack is ₹99. Order at moomba.in' })).status, 200)
    assert.equal((await a.put('/api/v1/automation/templates/comment/thanks', { body: 'Thank you! 💛' })).status, 200)
    assert.equal((await a.put('/api/v1/automation/templates/comment/complaint', { body: 'x' })).status, 400)
    assert.equal((await a.put('/api/v1/automation/templates/comment/price', { body: '' })).status, 400)
    assert.equal((await a.get('/api/v1/automation')).data.templates.length, 2)
    assert.equal((await b.get('/api/v1/automation')).data.templates.length, 0)
  })
  test('only owners and admins change policies or templates', async () => {
    const inv = await a.post('/api/v1/invites', { email: 'creator@moomba.test', role: 'manager' })
    const m = env.client()
    assert.equal((await m.post('/api/v1/invites/accept', { token: new URL(inv.data.link).searchParams.get('token'), name: 'Mo', password: PASSWORD })).status, 200)
    assert.equal((await m.get('/api/v1/automation')).status, 200)
    assert.equal((await sign(m, 'comment_reply')).status, 403)
    assert.equal((await m.put('/api/v1/automation/templates/comment/price', { body: 'hi' })).status, 403)
  })
})

describe('automatic comment replies', () => {
  test('a fresh price question gets the approved template, logged and audited', async () => {
    const m = await comment(orgA, chA.id, 'Price?', { now: +NOON, sender: 'riya' })
    const r = await R.processMessages(env.sql, orgA, { now: NOON })
    assert.equal(r.replied, 1)
    assert.deepEqual(sent.at(-1), { to: 'riya', text: 'Our 80g pack is ₹99. Order at moomba.in', id: m.external_id })
    const x = await intentOf(m.id)
    assert.deepEqual([x.intent, x.intent_source, x.reply], ['price', 'rule', 'Our 80g pack is ₹99. Order at moomba.in'])
    const [run] = await runs(orgA, 'comment_reply')
    assert.equal(run.outcome, 'done')
    assert.match(run.policy_hash, /^[0-9a-f]{16}$/)
    const [log] = await env.superDb`select meta from audit_log where target_id = ${m.id} and action = 'message.auto_replied'`
    assert.equal(log.meta.intent, 'price')
  })
  test('each message is read once', async () => {
    const before = sent.length
    const r = await R.processMessages(env.sql, orgA, { now: NOON })
    assert.equal(r.read, 0)
    assert.equal(sent.length, before)
  })
  test('one automatic reply per person per day', async () => {
    await comment(orgA, chA.id, 'So tasty 😋', { now: +NOON, sender: 'riya' })
    assert.equal((await R.processMessages(env.sql, orgA, { now: NOON })).replied, 0)
  })
  test('complaints, health questions, mixed asks, intents without a template and old comments are never answered', async () => {
    const before = sent.length
    const ids = []
    ids.push((await comment(orgA, chA.id, 'Price? my last order never arrived', { now: +NOON })).id)
    ids.push((await comment(orgA, chA.id, 'Is it safe for diabetics?', { now: +NOON })).id)
    ids.push((await comment(orgA, chA.id, 'Price and where to buy?', { now: +NOON })).id)
    ids.push((await comment(orgA, chA.id, 'Do you deliver to Lucknow?', { now: +NOON })).id)
    ids.push((await comment(orgA, chA.id, 'Price?', { now: +NOON, ago: 2 * H })).id)
    await R.processMessages(env.sql, orgA, { now: NOON })
    assert.equal(sent.length, before)
    const got = await Promise.all(ids.map(intentOf))
    assert.deepEqual(got.map((x) => x.intent), ['complaint', 'question', 'question', 'shipping', 'price'])
    assert.ok(got.every((x) => !x.reply && !x.reply_attempted))
  })
  test('the model reads only what code cannot place, and only a confident answer is acted on', async () => {
    const calls = []
    const call = (answer) => async (opts) => (calls.push(opts), { out: answer })
    const sure = await comment(orgA, chA.id, 'Price?', { now: +NOON })
    const unsure1 = await comment(orgA, chA.id, 'tell me about the big jar for my party', { now: +NOON })
    await R.processMessages(env.sql, orgA, { now: NOON, deps: { call: call({ intent: 'price', confidence: 0.95 }) } })
    assert.equal(calls.length, 1, 'the clear price question needed no model')
    assert.equal(calls[0].tier, 'fast')
    assert.equal(calls[0].maxTokens, 60)
    assert.equal(calls[0].text, 'tell me about the big jar for my party')
    assert.deepEqual([(await intentOf(unsure1.id)).intent_source, (await intentOf(unsure1.id)).reply != null], ['model', true])
    assert.equal((await intentOf(sure.id)).intent_source, 'rule')
    const unsure2 = await comment(orgA, chA.id, 'the big jar for my party', { now: +NOON })
    await R.processMessages(env.sql, orgA, { now: NOON, deps: { call: call({ intent: 'price', confidence: 0.6 }) } })
    assert.equal((await intentOf(unsure2.id)).reply, null)
    const unsure3 = await comment(orgA, chA.id, 'tell me about this one', { now: +NOON })
    await R.processMessages(env.sql, orgA, { now: NOON, deps: { call: async () => { throw new Error('ai down') } } })
    assert.deepEqual([(await intentOf(unsure3.id)).intent, (await intentOf(unsure3.id)).reply], ['other', null])
  })
  test('the daily limit holds further replies, with the reason logged', async () => {
    // Cap is 3: two replies so far today, plus the model one, so the next is held.
    const m = await comment(orgA, chA.id, 'Price?', { now: +NOON })
    await R.processMessages(env.sql, orgA, { now: NOON })
    assert.equal((await intentOf(m.id)).reply, null)
    const held = (await runs(orgA, 'comment_reply')).filter((x) => x.ref_id === m.id)
    assert.deepEqual(held.map((x) => [x.outcome, x.reason]), [['held', 'The daily limit of 3 is used up.']])
  })
  test('quiet hours and the workspace pause hold replies', async () => {
    await sign(a, 'comment_reply', { dailyCap: 100, quietStart: 22, quietEnd: 8 })
    const night = new Date('2026-12-21T18:00:00Z') // 23:30 in Kolkata
    const q = await comment(orgA, chA.id, 'Price?', { now: +night })
    await R.processMessages(env.sql, orgA, { now: night })
    assert.equal((await intentOf(q.id)).reply, null)
    await env.superDb`update orgs set paused = true where id = ${orgA}`
    const p = await comment(orgA, chA.id, 'Price?', { now: +NOON })
    await R.processMessages(env.sql, orgA, { now: NOON })
    await env.superDb`update orgs set paused = false where id = ${orgA}`
    assert.equal((await intentOf(p.id)).reply, null)
    const reasons = (await runs(orgA, 'comment_reply')).filter((x) => [q.id, p.id].includes(x.ref_id)).map((x) => x.reason)
    assert.deepEqual(reasons, ['Quiet hours.', 'The workspace is paused.'])
  })
  test('a failed send is logged and never retried (it may have gone out)', async () => {
    failNext = true
    const m = await comment(orgA, chA.id, 'Price?', { now: +NOON })
    const r = await R.processMessages(env.sql, orgA, { now: NOON })
    assert.equal(r.errors, 1)
    assert.equal((await intentOf(m.id)).reply_attempted, true)
    const before = sent.length
    await env.superDb`update messages set intent = null where id = ${m.id}`
    await R.processMessages(env.sql, orgA, { now: NOON })
    assert.equal(sent.length, before)
  })
  test('in review mode nothing is sent and nothing is logged', async () => {
    await b.put('/api/v1/automation/templates/comment/price', { body: 'B price' })
    const m = await comment(orgB, chB.id, 'Price?', { now: +NOON })
    await R.processMessages(env.sql, orgB, { now: NOON })
    assert.equal((await intentOf(m.id)).intent, 'price')
    assert.equal((await intentOf(m.id)).reply, null)
    assert.equal((await runs(orgB, 'comment_reply')).length, 0)
  })
})

describe('private replies to buying intent', () => {
  test('off by default: nothing is sent', async () => {
    await comment(orgA, chA.id, 'Where can I buy this?', { now: +NOON, sender: 'dev' })
    await R.processMessages(env.sql, orgA, { now: NOON })
    assert.equal(privates.length, 0)
  })
  test('when switched on with a template: one private reply per comment, and a lead', async () => {
    await sign(a, 'dm_intent', { dailyCap: 10 })
    await a.put('/api/v1/automation/templates/dm/where_to_buy', { body: 'Hi! You can order on moomba.in or Blinkit.' })
    const m = await comment(orgA, chA.id, 'Where can I buy this?', { now: +NOON, sender: 'neha' })
    await R.processMessages(env.sql, orgA, { now: NOON })
    assert.deepEqual(privates, [{ to: 'neha', text: 'Hi! You can order on moomba.in or Blinkit.' }])
    const [lead] = await env.superDb`select contact from leads where org_id = ${orgA} and message_id = ${m.id}`
    assert.equal(lead.contact, 'neha')
    await env.superDb`update messages set intent = null where id = ${m.id}`
    await R.processMessages(env.sql, orgA, { now: NOON })
    assert.equal(privates.length, 1, 'never twice for one comment')
  })
  test('thanks and complaints get no private reply', async () => {
    await comment(orgA, chA.id, 'Love it', { now: +NOON, sender: 'zoe' })
    await comment(orgA, chA.id, 'refund please', { now: +NOON, sender: 'zed' })
    await R.processMessages(env.sql, orgA, { now: NOON })
    assert.equal(privates.length, 1)
  })
})

describe('calendar publishing', () => {
  const post = (org, ch, caption, { inH = 3, source = 'ai', status = 'pending_approval' } = {}) =>
    ins('posts', { org_id: org, channel_id: ch, caption, status, source, scheduled_at: new Date(+NOON + inH * H), updated_at: new Date(+NOON - H) })
  test('in review mode nothing is approved', async () => {
    const p = await post(orgA, chA.id, 'Roasted crunch for chai time')
    assert.deepEqual(await R.autoPublish(env.sql, orgA, { now: NOON }), { approved: 0, held: 0 })
    assert.equal((await env.superDb`select status from posts where id = ${p.id}`)[0].status, 'pending_approval')
    await env.superDb`delete from posts where id = ${p.id}`
  })
  test('automatic: a clean calendar post is approved under the policy; others are held with reasons, once', async () => {
    await env.superDb`insert into brands ${env.superDb({ org_id: orgA, facts: 'Roasted, not fried. Gluten free.', cta: 'Order at https://moomba.in' })}
      on conflict (org_id) do update set facts = excluded.facts, cta = excluded.cta`
    await ins('competitors', { org_id: orgA, platform: 'bluesky', handle: 'snackrival' })
    await sign(a, 'calendar_publish', { dailyCap: 2 })
    const good = await post(orgA, chA.id, 'Roasted, not fried. Order at https://moomba.in')
    const claim = await post(orgA, chA.id, 'Boosts immunity this winter!')
    const rival = await post(orgA, chA.id, 'Way better than @snackrival')
    const manual = await post(orgA, chA.id, 'A person wrote this', { source: 'manual' })
    const later = await post(orgA, chA.id, 'Roasted crunch', { inH: 72 })
    const r = await R.autoPublish(env.sql, orgA, { now: NOON })
    assert.deepEqual(r, { approved: 1, held: 2 }, JSON.stringify(await runs(orgA, 'calendar_publish')))
    const st = async (p) => (await env.superDb`select status, approved_by from posts where id = ${p.id}`)[0]
    assert.deepEqual(await st(good), { status: 'scheduled', approved_by: null })
    for (const p of [claim, rival, manual, later]) assert.equal((await st(p)).status, 'pending_approval')
    const log = await runs(orgA, 'calendar_publish')
    assert.match(log.find((x) => x.ref_id === claim.id).reason, /boosts immunity/)
    assert.match(log.find((x) => x.ref_id === rival.id).reason, /Names a competitor: snackrival/)
    const [aud] = await env.superDb`select meta from audit_log where target_id = ${good.id} and action = 'post.auto_approved'`
    assert.ok(aud.meta.policy && aud.meta.checks.includes('claims'))
    // Held posts are not re-checked until someone edits them.
    assert.deepEqual(await R.autoPublish(env.sql, orgA, { now: NOON }), { approved: 0, held: 0 })
    await env.superDb`update posts set caption = 'Roasted, not fried.', updated_at = now() where id = ${claim.id}`
    assert.deepEqual(await R.autoPublish(env.sql, orgA, { now: NOON }), { approved: 1, held: 0 })
  })
  test('the daily limit and quiet hours at publish time hold posts', async () => {
    const p1 = await post(orgA, chA.id, 'Roasted, not fried. Fresh batch.')
    const r = await R.autoPublish(env.sql, orgA, { now: NOON })
    assert.equal(r.approved, 0)
    assert.match((await runs(orgA, 'calendar_publish')).find((x) => x.ref_id === p1.id).reason, /daily limit of 2/)
    await sign(a, 'calendar_publish', { dailyCap: 100, quietStart: 22, quietEnd: 8 })
    const night = await post(orgA, chA.id, 'Roasted, not fried. Midnight crunch.', { inH: 11 }) // 23:00 in Kolkata
    await R.autoPublish(env.sql, orgA, { now: NOON })
    assert.equal((await runs(orgA, 'calendar_publish')).find((x) => x.ref_id === night.id).reason, 'Quiet hours.')
    assert.equal((await env.superDb`select status from posts where id = ${p1.id}`)[0].status, 'scheduled', 'the raised limit lets the held post through')
  })
})

describe('circuit breaker', () => {
  test('too many failures in an hour moves the action back to review and audits it', async () => {
    const now = new Date()
    for (let i = 0; i < 12; i++)
      await ins('automation_runs', { org_id: orgA, action: 'dm_intent', ref_id: crypto.randomUUID(), outcome: i < 8 ? 'done' : 'error', created_at: new Date(+now - i * MIN) })
    const notes = []
    const t = await R.checkBreakers(env.sql, orgA, { now, notify: async (x) => notes.push(x) })
    assert.deepEqual(t.map((x) => x.action), ['dm_intent'])
    assert.match(notes[0].reason, /4 of 1[23] attempts failed/)
    const [p] = await env.superDb`select breaker_tripped_at, breaker_reason from automation_policies where org_id = ${orgA} and action = 'dm_intent'`
    assert.ok(p.breaker_tripped_at)
    const [aud] = await env.superDb`select meta from audit_log where org_id = ${orgA} and action = 'automation.breaker_tripped'`
    assert.equal(aud.meta.action, 'dm_intent')
    // While tripped, nothing is sent.
    await comment(orgA, chA.id, 'Where can I buy this?', { now: +NOON, sender: 'late' })
    await R.processMessages(env.sql, orgA, { now: NOON })
    assert.equal(privates.length, 1)
    // A fresh signature clears it.
    await sign(a, 'dm_intent', { dailyCap: 10 })
    assert.equal((await env.superDb`select breaker_tripped_at from automation_policies where org_id = ${orgA} and action = 'dm_intent'`)[0].breaker_tripped_at, null)
  })
  test('three complaints on an automatic post trip calendar publishing', async () => {
    await env.superDb`update automation_policies set breaker_tripped_at = now() where org_id = ${orgA} and action = 'dm_intent'`
    const now = new Date()
    const p = await ins('posts', { org_id: orgA, channel_id: chA.id, caption: 'Roasted', status: 'published', source: 'ai', external_id: 'ext-1', published_at: new Date(+now - 2 * H) })
    await ins('automation_runs', { org_id: orgA, action: 'calendar_publish', ref_id: p.id, outcome: 'done', created_at: new Date(+now - 2 * 24 * H) })
    for (let i = 0; i < 3; i++) {
      const m = await comment(orgA, chA.id, 'this is the worst', { media: 'ext-1' })
      await env.superDb`update messages set intent = 'complaint' where id = ${m.id}`
    }
    const t = await R.checkBreakers(env.sql, orgA, { now })
    assert.deepEqual(t.map((x) => [x.action, x.reason]), [['calendar_publish', 'An automatic post drew 3 complaints.']])
  })
})

describe('worker loop and isolation', () => {
  test('runAutomation reads new messages for every workspace without AI', async () => {
    const m = await comment(orgB, chB.id, 'Love it')
    const out = await W.runAutomation(env.sql, { ai: false })
    assert.ok(out.some((x) => x.org === orgB && x.read >= 1))
    assert.equal((await intentOf(m.id)).intent, 'thanks')
  })
  test('a workspace context cannot see or write another workspace’s policies, templates or runs', async () => {
    for (const t of ['automation_policies', 'reply_templates', 'automation_runs'])
      assert.equal((await tenant(env.sql, orgB, (tx) => tx`select 1 from ${tx(t)} where org_id = ${orgA}`)).length, 0, t)
    await assert.rejects(tenant(env.sql, orgB, (tx) => tx`insert into automation_runs ${tx({ org_id: orgA, action: 'dm_intent', ref_id: crypto.randomUUID(), outcome: 'done' })}`), /row-level security/)
    const runsB = (await b.get('/api/v1/automation')).data.runs
    assert.ok(runsB.every((r) => r.action))
    assert.equal((await a.get('/api/v1/automation')).data.runs.length > runsB.length, true)
  })
  test('the audit chain still verifies', async () => {
    const r = await a.get('/api/v1/audit/verify')
    assert.equal(r.data.ok, true, JSON.stringify(r.data))
  })
})
