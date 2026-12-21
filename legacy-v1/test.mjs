import { root, requestFor } from './contract.mjs'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { instagram } from './modules/instagram.mjs'
process.env.MODE = 'demo'
process.env.DB_FILE = ':memory:'
process.env.PORT = '43219'
const { handler } = await import('./server.mjs')
const host = '127.0.0.1:43219',
  origin = 'http://' + host
let cookie
async function request(url, options) {
  const req = Object.assign(Readable.from([options.body || '']), {
    url: new URL(url, origin).pathname + new URL(url, origin).search,
    method: options.method,
    headers: { host, cookie, ...options.headers },
  })
  let result
  const res = {
    setHeader(k, v) {
      if (k === 'Set-Cookie') cookie = v.split(';')[0]
    },
    statusCode: 200,
    end(data) {
      result = JSON.parse(data)
    },
  }
  await handler(req, res)
  return { status: res.statusCode, json: () => result }
}
const login = (password, setup) =>
  request(root + 'session', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ password, setup }),
  })
assert.equal((await request(root + 'workspace', { method: 'GET' })).status, 401)
assert.equal((await login('test-only-not-a-secret', true)).status, 200)
assert.equal((await login('test-only-not-a-secret', true)).status, 409)
assert.equal((await login('not the password', false)).status, 401)
let revision = 1
const post = async (data) => {
  const spec = requestFor(data)
  const r = await request(spec.url, {
    method: spec.method,
    body: spec.body,
    headers: {
      origin,
      'content-type': 'application/json',
      'if-match': '"' + revision + '"',
    },
  })
  const result = await r.json()
  revision = result.revision
  assert.equal(r.status, 200, result.error)
  return result
}
const a = await post({ op: 'post', caption: 'hello', draft: true })
const id = a.queue.at(-1).id
assert.equal(a.queue.at(-1).status, 'Draft')
const b = await post({
  op: 'post',
  caption: 'edited',
  id,
  immediate: true,
})
assert.equal(b.queue.at(-1).status, 'Published')
assert.equal(b.queue.length, a.queue.length)
const c = await post({ op: 'track', name: '@brand' })
assert.equal(c.rivals.at(-1).name, 'brand')
assert.equal(
  (
    await (
      await request(root + 'archive?handle=brand', { method: 'GET' })
    ).json()
  ).length,
  14,
)
await post({ op: 'rule', keyword: 'price', body: 'See shop' })
assert.equal(
  (await post({ op: 'simulate', body: 'PRICE?' })).messages[0].reply,
  'See shop',
)
const m = (await post({ op: 'simulate', body: 'Hi' })).messages[0]
assert.equal(
  (await post({ op: 'reply', id: m.id, body: 'Welcome' })).messages[0].reply,
  'Welcome',
)
assert.equal(
  (await request(origin + root + 'workspace', { method: 'POST' })).status,
  400,
)
const ig = instagram({ version: 'v1.0', id: '1', token: 'mock' })
const responses = [
  { id: '2' },
  { status_code: 'IN_PROGRESS' },
  { status_code: 'FINISHED' },
  { id: '3' },
]
globalThis.fetch = async () => Response.json(responses.shift())
const p = { caption: 'Hi', url: 'https://example.org/photo.jpg' }
assert.equal(await ig.publish(p, () => {}), false)
assert.equal(await ig.publish(p, () => {}), true)
assert.equal(p.remote, '3')
console.log('Demo workflows and mocked publishing passed')

import { readFileSync } from 'node:fs'
import vm from 'node:vm'
const elements = {}
const context = vm.createContext({
  document: { querySelector: (q) => (elements[q] ??= {}) },
  setInterval() {},
})
const code = readFileSync('frontend/app.js', 'utf8')
vm.runInContext(
  code.slice(code.indexOf('const $ =')).split('\nasync function boot')[0],
  context,
)
context.snapshot = await (
  await request(root + 'workspace', { method: 'GET' })
).json()
for (let i = 0; i < 11; i++) {
  vm.runInContext('s=snapshot; page=' + i + '; render()', context)
  assert.ok(elements['#view'].innerHTML.length > 50)
}
console.log('Eleven view rendering checks passed')

process.env.ANTHROPIC_API_KEY = 'test-only'
let calls = 0
globalThis.fetch = async (url, opts) => {
  assert.equal(url, 'https://api.anthropic.com/v1/messages')
  assert.equal(opts.headers['x-api-key'], 'test-only')
  const body = JSON.parse(opts.body)
  const data = JSON.parse(body.messages[0].content)
  assert.ok(!data.messages && !data.leads && !data.queue)
  calls++
  const result = data.accounts
    ? {
        summary: 'Summary',
        findings: ['Measured'],
        ideas: [
          { title: 'Recipe', brief: 'Try a video', caption: 'Coffee time' },
        ],
      }
    : { captions: ['First', 'Second'] }
  return Response.json({
    content: [{ type: 'text', text: JSON.stringify(result) }],
  })
}
await post({
  op: 'brand',
  name: 'Test',
  audience: 'Readers',
  voice: 'Calm',
  cta: 'Join',
})
const report = await post({ op: 'analyze' })
assert.equal(report.brief.ideas[0].title, 'Recipe')
assert.equal((await post({ op: 'weekly', enabled: true })).weekly, true)
const plan = await post({
  op: 'plan',
  writer: 'ai',
  offer: 'Launch',
  goal: 'Sales',
  count: 2,
  gap: 2,
  channel: 'Both',
  time: new Date(Date.now() + 86400000),
  link: 'https://example.org',
})
assert.equal(calls, 2)
const campaign = plan.campaigns[0].id
const scheduled = await post({ op: 'approve', id: campaign })
assert.equal(
  scheduled.queue.filter(
    (p) => p.campaign === campaign && p.status === 'Scheduled',
  ).length,
  4,
)
assert.match(scheduled.queue.at(-1).caption, /utm_source=mastodon/)
assert.ok(
  (await post({ op: 'hold', id: campaign })).queue
    .filter((p) => p.campaign === campaign)
    .every((p) => p.status === 'Draft'),
)
const paused = await post({ op: 'pause', value: 'yes' })
assert.ok(paused.paused)
const sim = await post({ op: 'simulate', body: 'price please' })
assert.ok(!sim.messages[0].reply)
const leads = await post({
  op: 'stage',
  id: sim.leads[0].id,
  stage: 'Won',
  value: 123,
  campaign,
})
assert.equal(leads.leads[0].value, 123)
console.log(
  'Claude mocks, campaigns, automation pause and lead tracking passed',
)
import { storage } from './modules/storage.mjs'
const archiveStore = storage(':memory:', 'tests')
const samplePost = {
  url: 'https://example.com/1',
  time: 1000,
  caption: 'First',
  type: 'IMAGE',
  comments: 2,
}
const profile = {
  name: 'example',
  followers: 12,
  updated: 86400000,
  posts: [samplePost],
}
const demo = { profile, rivals: [] }
archiveStore.save(demo)
profile.updated += 100
archiveStore.save(demo)
assert.equal(
  archiveStore.db.prepare('SELECT COUNT(*) AS n FROM measurements').get().n,
  1,
)
profile.updated += 86400000
profile.followers = 16
samplePost.likes = 4
archiveStore.save(demo)
profile.updated += 100
profile.posts = []
archiveStore.save(demo)
const archived = archiveStore.history('example')[0]
assert.equal(archived.first.likes, null)
assert.equal(archived.latest.likes, 4)
assert.equal(archiveStore.summaries(demo).accounts[0].days.length, 2)
assert.equal(
  archiveStore.db.prepare('PRAGMA integrity_check').get().integrity_check,
  'ok',
)
archiveStore.db.close()
console.log('Archive history, missing counts and deduplication passed')
