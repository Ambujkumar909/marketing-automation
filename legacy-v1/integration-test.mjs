import assert from 'node:assert/strict'
import { benchmark } from './modules/benchmarks.mjs'
import { automation } from './modules/automation.mjs'
import { instagram } from './modules/instagram.mjs'
import { prepare, toot } from './modules/campaigns.mjs'
import { storage } from './modules/storage.mjs'
import { analyze } from './modules/claude.mjs'
const now = Date.now(),
  day = 86400000
const raw = [60, 5, 15, null, 25, 35].map((likes, i) => ({
  published: now - i * day,
  format: 'VIDEO',
  likes,
  comments: 5,
  caption: 'Post ' + i,
}))
const rows = benchmark(
  [
    ...raw,
    { ...raw[1], format: 'IMAGE', likes: 999 },
    { ...raw[2], published: now - 105 * day, likes: 999 },
  ],
  now,
)
assert.equal(rows[0].median, 25)
assert.equal(rows[0].multiple, 2.6)
assert.equal(rows[0].sample, 4)
assert.deepEqual(benchmark(raw.slice(0, 3), now), [])
console.log('Same-format median and time window checks passed')
const store = storage(':memory:', 'integration')
const state = {
  live: true,
  queue: [],
  messages: [],
  rivals: [{ name: 'rival' }],
  rules: [{ keyword: 'quote', body: 'Thanks', created: now - day }],
}
prepare(state)
const msg = (id, from, age) => ({
  id,
  from: { id: from, username: 'test' },
  created_time: new Date(now - age).toISOString(),
  message: 'Quote please',
})
let sent = 0,
  created = 0,
  published = 0,
  fail = false
const media = {
  id: 'm1',
  caption: 'Caption',
  media_type: 'IMAGE',
  timestamp: new Date(now - day).toISOString(),
  comments_count: 9,
  like_count: 20,
}
const profile = {
  username: 'brand',
  followers_count: 100,
  media: { data: [media] },
}
const provider = instagram({
  id: '123',
  token: 'test-profile',
  dmToken: 'test-inbox',
  version: 'v1.0',
})
const api = automation({
  state,
  live: true,
  provider,
  env: { INBOX: 'on' },
  save: () => store.save(state),
  research: () => store.summaries(state).accounts,
})
const submit = (data) => api.submit(data, () => true)
globalThis.fetch = async (input, opts) => {
  const url = new URL(input)
  assert.equal(url.hostname, 'graph.facebook.com')
  const endpoint = url.pathname.split('/').at(-1)
  const body = opts.body && JSON.parse(opts.body)
  if (endpoint === 'conversations') {
    assert.equal(opts.headers.Authorization, 'Bearer test-inbox')
    return Response.json({
      data: [
        { messages: { data: [msg('a', '1', 3000), msg('b', '1', 1000)] } },
        { messages: { data: [msg('c', '2', 3000), msg('d', '123', 500)] } },
        { messages: { data: [msg('old', '3', day * 2)] } },
      ],
    })
  }
  if (endpoint === 'messages') {
    sent++
    assert.equal(body.recipient.id, '1')
    return Response.json({ message_id: 'sent' })
  }
  assert.equal(opts.headers.Authorization, 'Bearer test-profile')
  if (endpoint === '123') {
    if (url.searchParams.get('fields').includes('business_discovery')) {
      return Response.json({
        business_discovery: { ...profile, username: 'rival' },
      })
    }
    return Response.json(profile)
  }
  if (endpoint === 'media') {
    created++
    assert.equal(body.media_type, 'REELS')
    assert.ok(body.video_url.startsWith('https://'))
    return Response.json({ id: 'upload' })
  }
  if (endpoint === 'upload') return Response.json({ status_code: 'FINISHED' })
  if (endpoint === 'media_publish') {
    published++
    return fail
      ? Response.json({ error: { code: 100 } }, { status: 400 })
      : Response.json({ id: 'published' })
  }
  throw Error('Unexpected request')
}
await submit({ op: 'sync' })
await submit({ op: 'sync' })
assert.equal(sent, 1)
assert.equal(state.messages.length, 4)
assert.equal(state.messages.find((m) => m.id === 'b').reply, 'Thanks')
assert.equal(state.messages.find((m) => m.id === 'a').answered, true)
assert.equal(state.messages.find((m) => m.id === 'c').answered, true)
await assert.rejects(
  submit({ op: 'reply', id: 'c', body: 'hello' }),
  /unavailable/,
)
await assert.rejects(
  submit({ op: 'reply', id: 'old', body: 'hello' }),
  /unavailable/,
)
assert.equal(store.history('rival')[0].latest.likes, 20)
assert.equal(state.leads.length, 3)
const post = {
  op: 'post',
  type: 'Reel',
  url: 'https://example.org/video.mp4',
  caption: 'Launch',
  immediate: true,
}
await submit({ op: 'pause', value: 'yes' })
await assert.rejects(submit(post), /Resume automation/)
await submit({
  ...post,
  immediate: false,
  time: new Date(Date.now() + day).toISOString(),
})
state.queue[0].time = now - 1
assert.equal(created, 0)
await submit({ op: 'pause', value: 'no' })
assert.equal(state.queue[0].remote, 'published')
assert.equal(state.queue[0].status, 'Published')
fail = true
await submit(post)
assert.equal(state.queue[1].status, 'Review')
await submit({ op: 'sync' })
assert.equal(published, 2)
assert.equal(created, 2)
console.log(
  'Mocked profile discovery, DM deduplication, pause, publishing and failure handling passed',
)
process.env.MASTODON_SERVER = 'https://example.org'
process.env.MASTODON_TOKEN = 'test'
globalThis.fetch = async (url, opts) => {
  assert.equal(url, 'https://example.org/api/v1/statuses')
  assert.equal(opts.headers['Idempotency-Key'], 'abc')
  return Response.json({ id: 'abc' })
}
const text = { id: 'abc', caption: 'Text' }
await toot(text)
assert.equal(text.remote, 'abc')
process.env.ANTHROPIC_API_KEY = 'mock'
globalThis.fetch = async () =>
  Response.json({ content: [{ type: 'text', text: 'invalid response' }] })
await assert.rejects(analyze(state), /incomplete JSON/)
globalThis.fetch = async () => Response.json({}, { status: 429 })
await assert.rejects(analyze(state), /429/)
assert.ok(!state.brief)
store.db.close()
console.log('Mocked Mastodon and Claude error paths passed')
const weeklyState = {
  live: false,
  profile: { name: 'test', posts: [], updated: now },
  rivals: [],
  queue: [],
  rules: [],
  messages: [],
  weekly: true,
  nextReport: now - 1,
}
prepare(weeklyState)
const weeklyStore = storage(':memory:', 'weekly')
let reports = 0
globalThis.fetch = async (url, opts) => {
  assert.equal(url, 'https://api.anthropic.com/v1/messages')
  reports++
  return Response.json({
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          summary: 'Scheduled analysis',
          findings: ['Finding'],
          ideas: [{ title: 'Original', brief: 'Brief', caption: 'Caption' }],
        }),
      },
    ],
  })
}
const weeklyWorker = automation({
  state: weeklyState,
  live: false,
  env: {},
  save: () => weeklyStore.save(weeklyState),
  research: () => [],
})
await weeklyWorker.start()()
await weeklyWorker.start()()
assert.equal(reports, 1)
assert.equal(
  weeklyStore.brief(weeklyState.brief.time).summary,
  'Scheduled analysis',
)
assert.ok(weeklyState.nextReport > now + 6 * day)
weeklyStore.db.close()
console.log(
  'Scheduled Claude brief and archive checks passed with mocked responses',
)
import { deliveryHints } from './modules/automation.mjs'
{
  const post = {
    status: 'Review',
    caption: 'Example',
    attemptedAt: 9000,
    type: 'Photo',
  }
  const m = {
    id: 'a',
    caption: 'Example',
    time: 10000,
    type: 'IMAGE',
    url: 'https://www.instagram.com/p/abc/',
  }
  deliveryHints([post], [m])
  if (post.possiblePost !== m.url || post.status !== 'Review')
    throw Error('Review link missing')
  for (const [q, feed] of [
    [[post], [m, { ...m, id: 'b' }]],
    [[post, { ...post }], [m]],
    [[post], [{ ...m, time: 1 }]],
    [[post, { remote: 'a' }], [m]],
  ]) {
    deliveryHints(q, feed)
    if (post.possiblePost) throw Error('Ambiguous match linked')
  }
}
