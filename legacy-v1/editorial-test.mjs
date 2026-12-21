import assert from 'node:assert/strict'
import { insightsFor } from './modules/intelligence.mjs'
const nowForAnalysis = Date.UTC(2026, 11, 21)
const samples = Array.from({ length: 12 }, (_, i) => ({
  published: nowForAnalysis - (4 + i) * 86400000 + (i % 2) * 14400000,
  caption: '#Food #food',
  likes: i,
  comments: 1,
}))
const analysis = insightsFor(samples, nowForAnalysis)
assert.equal(analysis.windows[0].hour, 8)
assert.equal(analysis.median, 6.5)
assert.deepEqual(analysis.tags, [{ tag: '#food', current: 10, previous: 2 }])
samples[0].likes = null
assert.deepEqual(insightsFor(samples, nowForAnalysis).windows, [])
import { configure, editorialWorker } from './modules/editorial.mjs'
import { storage } from './modules/storage.mjs'
import { access } from './modules/access.mjs'
import { instagram } from './modules/instagram.mjs'
import { prepare } from './modules/campaigns.mjs'
import { importPhotos } from './modules/photos.mjs'
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.ANTHROPIC_API_KEY = 'fake-only'
process.env.SETUP_CODE = 'setup-test'
const db = storage(':memory:', 'workflow')
const auth = access(db.db)
const response = { setHeader() {}, end() {}, statusCode: 200 }
const user = { setup: true, password: 'local testing only' }
await auth.login(user, response)
assert.equal(response.statusCode, 403)
assert.equal(auth.setup(), true)
await auth.login({ ...user, code: process.env.SETUP_CODE }, response)
assert.equal(auth.setup(), false)
const dir = mkdtempSync(join(tmpdir(), 'relay-images-'))
const image = join(dir, 'sample.jpg')
writeFileSync(image, Buffer.from([255, 216, 255, 217]))
let s = {
  live: true,
  profile: { name: 'test', posts: [] },
  rivals: [],
  queue: [],
  messages: [{ body: 'private-chat-text' }],
  brand: {
    name: 'Moomba',
    cta: 'Comment',
    voice: 'Direct',
    audience: 'Snack fans',
  },
}
prepare(s)
importPhotos(s, dir)
const args = {
  op: 'editorial',
  assets: [s.assets[0].id],
  goal: 'Sales',
  facts: 'Roasted makhana',
  mode: 'publish',
  gap: 1,
  time: new Date(Date.now() + 3600000).toISOString(),
}
configure(s, args)
let calls = 0
const strategy = { angle: 'Snack break', reason: 'Compare saves', kpi: 'Saves' }
const results = [
  strategy,
  { caption: 'Try our new snack' },
  { pass: false, reason: 'Novelty unverified' },
  { caption: 'How do you eat your makhana?' },
  { pass: true, reason: 'Approved' },
]
globalThis.fetch = async (url, opts) => {
  assert.equal(url, 'https://api.anthropic.com/v1/messages')
  assert.ok(!opts.body.includes('private-chat-text'))
  if ([1, 3].includes(calls))
    assert.equal(JSON.parse(opts.body).messages[0].content[0].type, 'image')
  calls++
  return Response.json({
    content: [{ type: 'text', text: JSON.stringify(results.shift()) }],
  })
}
function job() {
  return editorialWorker(
    s,
    () => db.save(s),
    async (fn) => fn(),
  )
}
for (let i = 0; i < 5; i++) {
  const next = job()
  await Promise.all([next(), next()])
  s = db.read()
}
assert.equal(calls, 5)
assert.equal(s.queue.length, 1)
assert.equal(s.queue[0].status, 'Scheduled')
assert.ok(s.queue[0].caption.startsWith('How'))
configure(s, { op: 'stopEditorial' })
assert.equal(s.queue[0].status, 'Draft')
configure(s, args)
results.push(
  strategy,
  { caption: 'How do you eat your makhana?' },
  { pass: true, reason: 'yes' },
  { caption: 'How do you eat your makhana?' },
  { pass: true, reason: 'yes' },
)
for (let i = 0; i < 5; i++) await job()()
assert.equal(s.queue[1].status, 'Draft')
assert.equal(s.runs[0].stage, 'Needs review')
configure(s, args)
s.paused = true
await job()()
assert.equal(calls, 10)
s.paused = false
results.push(strategy)
await job()()
configure(s, { op: 'stopEditorial' })
assert.equal(s.runs[0].stage, 'Cancelled')
for (let i = 0; i < 12; i++)
  s.runs.push({ created: Date.now(), stage: 'Draft' })
assert.throws(() => configure(s, { ...args, op: 'generate' }), /Daily limit/)
globalThis.fetch = async (url, opts) => {
  assert.equal(opts.body, undefined)
  if (url.includes('me/accounts'))
    return Response.json({
      data: [
        {
          id: '1',
          instagram_business_account: { id: '2' },
          access_token: 'page-token',
        },
      ],
    })
  assert.equal(opts.headers.Authorization, 'Bearer page-token')
  return Response.json({ data: [] })
}
assert.deepEqual(
  await instagram({
    id: '2',
    version: 'v27.0',
    token: 'user',
    pageId: '1',
  }).inbox(),
  [],
)
unlinkSync(image)
rmdirSync(dir)
db.db.close()
console.log(
  'Owner enrollment, Page token, image input, workflow recovery, revision, duplicate detection, cancellation and limits passed',
)
