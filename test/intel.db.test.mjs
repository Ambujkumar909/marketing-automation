// Competitor intelligence, phase 1, against a real Postgres with pgvector and row-level security:
// capture fields, the job queue under concurrency, capture into files, retention,
// tenant isolation and the HTTP routes.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { boot, signup, PASSWORD } from './helpers.mjs'
import { adapters } from '../src/channels/index.mjs'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const jpg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(48)])
const DAY = 86400_000

let env, a, b, orgA, orgB, tenant, system, jobs, capture, recordProfile, FetchRefused

// Competitor posts as the platform would return them, including a reel whose file Instagram
// withheld and a carousel.
const rivalPosts = () => [
  { externalId: 'p1', caption: 'Peri peri makhana is here', format: 'IMAGE', publishedAt: new Date(Date.now() - DAY), likes: 300, comments: 12, mediaUrl: 'https://cdn.bsky.app/img/p1', thumbnailUrl: null, children: [] },
  { externalId: 'r1', caption: 'Diwali gifting reel', format: 'VIDEO', productType: 'REELS', publishedAt: new Date(Date.now() - 2 * DAY), likes: 900, comments: 40, mediaUrl: null, thumbnailUrl: 'https://cdn.bsky.app/img/r1-cover', children: [] },
  { externalId: 'c1', caption: 'Three flavours', format: 'CAROUSEL', publishedAt: new Date(Date.now() - 3 * DAY), likes: 150, comments: 5, children: [{ mediaType: 'IMAGE', mediaUrl: 'https://cdn.bsky.app/img/c1-a' }, { mediaType: 'IMAGE', mediaUrl: 'https://cdn.bsky.app/img/c1-b' }] },
  { externalId: 't1', caption: 'Text only', format: 'TEXT', publishedAt: new Date(Date.now() - 4 * DAY), likes: 10, comments: 1 },
]
let currentPosts = rivalPosts()
adapters.bluesky.profile = async (c, handle) => ({ handle, name: handle, followers: 5000, posts: currentPosts })

before(async () => {
  env = await boot()
  ;({ tenant, system } = await import('../src/db.mjs'))
  jobs = await import('../src/jobs.mjs')
  capture = await import('../src/modules/intel/capture.mjs')
  ;({ recordProfile } = await import('../src/worker.mjs'))
  ;({ FetchRefused } = await import('../src/modules/intel/fetch.mjs'))
  a = env.client()
  b = env.client()
  orgA = (await signup(a, 'owner@moomba.test', 'Moomba')).org.id
  orgB = (await signup(b, 'owner@other.test', 'Other Snacks')).org.id
  assert.equal((await a.post('/api/v1/competitors', { platform: 'bluesky', handle: 'rival.bsky.social' })).status, 201)
  assert.equal((await b.post('/api/v1/competitors', { platform: 'bluesky', handle: 'rival.bsky.social' })).status, 201)
  assert.equal((await a.post('/api/v1/sync')).status, 200)
  assert.equal((await b.post('/api/v1/sync')).status, 200)
})
after(() => env.close())

const media = (org, ext) => tenant(env.sql, org, (tx) => tx`select * from media where external_id = ${ext}`).then((r) => r[0])
const jobsFor = (org) => tenant(env.sql, org, (tx) => tx`select * from jobs order by id`)
const okFetch = async (url) => ({ bytes: url.endsWith('-b') ? jpg() : PNG, mime: url.endsWith('-b') ? 'image/jpeg' : 'image/png' })
const deps = (fetchImage = okFetch) => ({ fetchImage })
async function runCapture(org, ext, d = deps()) {
  const m = await media(org, ext)
  return capture.processCapture(env.sql, { org_id: org, ref_id: m.id }, d)
}

describe('schema', () => {
  test('every new table has forced row-level security and the tenant policy', async () => {
    const rows = await env.superDb`select c.relname, c.relrowsecurity, c.relforcerowsecurity,
        exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'tenant') has_policy
      from pg_class c where c.relname in ('media_assets','media_understanding','media_embeddings','categories','media_categories','jobs')`
    assert.equal(rows.length, 6)
    for (const r of rows) assert.ok(r.relrowsecurity && r.relforcerowsecurity && r.has_policy, r.relname)
  })
  test('retention limits are enforced by the database, not only the API', async () => {
    await assert.rejects(env.superDb`update orgs set retain_frames_hours = 73 where id = ${orgA}`)
    await assert.rejects(env.superDb`update orgs set retain_images_hours = 169 where id = ${orgA}`)
    await assert.rejects(env.superDb`update orgs set retain_images_hours = 0 where id = ${orgA}`)
  })
  test('the app role cannot create extensions (pgvector is installed by a superuser)', async () => {
    await assert.rejects(env.sql`create extension if not exists postgres_fdw`)
  })
})

describe('sync records capture fields and queues capture once', () => {
  test('media rows carry file links and product type', async () => {
    const r1 = await media(orgA, 'r1')
    assert.equal(r1.thumbnail_url, 'https://cdn.bsky.app/img/r1-cover')
    assert.equal(r1.media_url, null)
    assert.equal(r1.product_type, 'REELS')
    assert.equal(r1.capture_level, 'none')
    const c1 = await media(orgA, 'c1')
    assert.equal(c1.children.length, 2)
  })
  test('one capture job per post with files; text posts go straight to analysis', async () => {
    const js = await jobsFor(orgA)
    const caps = js.filter((j) => j.kind === 'capture')
    assert.equal(caps.length, 3)
    assert.ok(caps.every((j) => j.status === 'pending'))
    const t1 = await media(orgA, 't1')
    assert.ok(!caps.some((j) => j.ref_id === t1.id))
    assert.deepEqual(js.filter((j) => j.ref_id === t1.id).map((j) => j.kind), ['understand'])
  })
  test('a second sync refreshes expiring links without duplicating jobs', async () => {
    currentPosts = rivalPosts().map((p) => (p.externalId === 'p1' ? { ...p, mediaUrl: 'https://cdn.bsky.app/img/p1-fresh' } : p))
    await env.superDb`update competitors set last_synced_at = null`
    assert.equal((await a.post('/api/v1/sync')).status, 200)
    assert.equal((await media(orgA, 'p1')).media_url, 'https://cdn.bsky.app/img/p1-fresh')
    assert.equal((await jobsFor(orgA)).length, 4)
    currentPosts = rivalPosts()
  })
  test('recordProfile tolerates junk media fields from a platform', async () => {
    const [k] = await tenant(env.sql, orgA, (tx) => tx`select id from competitors limit 1`)
    await tenant(env.sql, orgA, (tx) =>
      recordProfile(tx, orgA, 'competitor', k.id, 'bluesky', {
        followers: 1,
        posts: [{ externalId: 'junk', caption: 'x', format: 'IMAGE', publishedAt: new Date(), mediaUrl: '', thumbnailUrl: undefined, children: 'nope' }],
      }),
    )
    const j = await media(orgA, 'junk')
    assert.deepEqual(j.children, [])
    assert.equal(j.media_url, null)
    assert.ok(!(await jobsFor(orgA)).some((x) => x.ref_id === j.id && x.kind === 'capture'), 'no files, no capture job')
  })
})

describe('capture', () => {
  test('photo: stores the image with a 7-day hard limit', async () => {
    const r = await runCapture(orgA, 'p1')
    assert.deepEqual({ planned: r.planned, stored: r.stored }, { planned: 1, stored: 1 })
    const m = await media(orgA, 'p1')
    assert.equal(m.capture_level, 'image')
    const [f] = await tenant(env.sql, orgA, (tx) => tx`select role, mime, size, extract(epoch from expires_at - created_at)::int / 86400 days from media_assets where media_id = ${m.id}`)
    assert.equal(f.role, 'image')
    assert.equal(f.mime, 'image/png')
    assert.equal(f.size, PNG.length)
    assert.equal(f.days, 7)
  })
  test('reel: only the cover, kept 3 days; the level says thumbnail', async () => {
    await runCapture(orgA, 'r1')
    const m = await media(orgA, 'r1')
    assert.equal(m.capture_level, 'thumbnail')
    const fs = await tenant(env.sql, orgA, (tx) => tx`select role, extract(epoch from expires_at - created_at)/3600 h from media_assets where media_id = ${m.id}`)
    assert.equal(fs.length, 1)
    assert.equal(fs[0].role, 'thumb')
    assert.ok(Math.abs(Number(fs[0].h) - 72) < 0.1)
  })
  test('carousel: both slides, in order', async () => {
    const r = await runCapture(orgA, 'c1')
    assert.equal(r.stored, 2)
    const m = await media(orgA, 'c1')
    const fs = await tenant(env.sql, orgA, (tx) => tx`select position, mime from media_assets where media_id = ${m.id} order by position`)
    assert.deepEqual(fs.map((f) => [f.position, f.mime]), [[0, 'image/png'], [1, 'image/jpeg']])
  })
  test('capturing twice replaces files instead of duplicating them', async () => {
    await runCapture(orgA, 'c1')
    const m = await media(orgA, 'c1')
    const [{ n }] = await tenant(env.sql, orgA, (tx) => tx`select count(*)::int n from media_assets where media_id = ${m.id}`)
    assert.equal(n, 2)
  })
  test('a refused file is recorded, not thrown; nothing stored', async () => {
    const refuse = async () => {
      throw new FetchRefused('host not on the allow-list')
    }
    const r = await runCapture(orgB, 'p1', deps(refuse))
    assert.equal(r.stored, 0)
    assert.deepEqual(r.refused, [{ position: 0, reason: 'host not on the allow-list' }])
    assert.equal((await media(orgB, 'p1')).capture_level, 'none')
  })
  test('an unexpected error propagates so the job retries', async () => {
    const boom = async () => {
      throw new Error('socket hang up')
    }
    await assert.rejects(runCapture(orgB, 'r1', deps(boom)), /socket hang up/)
  })
  test('a post deleted before its job runs is skipped', async () => {
    const r = await capture.processCapture(env.sql, { org_id: orgA, ref_id: '00000000-0000-4000-8000-000000000000' }, deps())
    assert.deepEqual(r, { skipped: 'gone' })
  })
  test("a job cannot read another workspace's post even with its id", async () => {
    const theirs = await media(orgB, 'r1')
    const r = await capture.processCapture(env.sql, { org_id: orgA, ref_id: theirs.id }, deps())
    assert.deepEqual(r, { skipped: 'gone' })
  })
})

describe('job queue', () => {
  test('concurrent claimers never get the same job', async () => {
    const [k] = await tenant(env.sql, orgB, (tx) => tx`select id from competitors limit 1`)
    const refs = []
    await tenant(env.sql, orgB, async (tx) => {
      for (let i = 0; i < 40; i++) {
        const ref = crypto.randomUUID()
        refs.push(ref)
        await jobs.enqueue(tx, orgB, 'embed', ref)
      }
    })
    const claims = await Promise.all(Array.from({ length: 8 }, () => jobs.claim(env.sql, ['embed'], 7)))
    const ids = claims.flat().map((j) => j.id)
    assert.equal(ids.length, new Set(ids).size, 'no job claimed twice')
    assert.ok(ids.length <= 40)
    const rest = await jobs.claim(env.sql, ['embed'], 100)
    assert.equal(ids.length + rest.length, 40)
    assert.ok(k)
  })
  test('enqueue is idempotent while pending; requeue only revives finished jobs', async () => {
    const ref = crypto.randomUUID()
    const first = await tenant(env.sql, orgA, (tx) => jobs.enqueue(tx, orgA, 'categorise', ref))
    const again = await tenant(env.sql, orgA, (tx) => jobs.enqueue(tx, orgA, 'categorise', ref))
    assert.ok(first)
    assert.equal(again, null)
    assert.equal(await tenant(env.sql, orgA, (tx) => jobs.enqueue(tx, orgA, 'categorise', ref, { requeue: true })), null, 'still pending')
    await env.superDb`update jobs set status = 'done' where id = ${first}`
    assert.equal(await tenant(env.sql, orgA, (tx) => jobs.enqueue(tx, orgA, 'categorise', ref, { requeue: true })), first)
  })
  test('failures back off, then park the job as dead after the last attempt', async () => {
    const ref = crypto.randomUUID()
    await tenant(env.sql, orgA, (tx) => jobs.enqueue(tx, orgA, 'categorise', ref))
    for (let i = 1; i <= jobs.MAX_ATTEMPTS; i++) {
      await env.superDb`update jobs set run_after = now() where ref_id = ${ref}`
      const n = await jobs.drain(env.sql, { categorise: async () => { throw new Error('fail ' + i) } }, { limit: 50 })
      assert.ok(n >= 1)
    }
    const [j] = await env.superDb`select status, attempts, last_error, run_after > now() later from jobs where ref_id = ${ref}`
    assert.equal(j.status, 'dead')
    assert.equal(j.attempts, jobs.MAX_ATTEMPTS)
    assert.match(j.last_error, /fail 5/)
  })
  test('a job whose lease expired goes back to the queue', async () => {
    const ref = crypto.randomUUID()
    await tenant(env.sql, orgA, (tx) => jobs.enqueue(tx, orgA, 'categorise', ref))
    await env.superDb`update jobs set status = 'running', attempts = 1, locked_until = now() - interval '1 minute' where ref_id = ${ref}`
    const got = await jobs.claim(env.sql, ['categorise'], 50)
    assert.ok(got.some((j) => j.ref_id === ref), 'reclaimed')
    await env.superDb`update jobs set status = 'done' where kind = 'categorise'`
  })
  test('drain: with warm, one job per workspace goes first so the rest can reuse its instructions', async () => {
    const seen = []
    let running = 0
    const handler = async (_, j) => {
      const entry = { org: j.org_id, more: j.more, alone: ++running === 1 }
      seen.push(entry)
      await new Promise((r) => setTimeout(r, 30))
      running--
      if (seen.filter((x) => x.org === j.org_id).length === 1) throw new Error('the first one fails')
    }
    const add = (org, n) => tenant(env.sql, org, async (tx) => { for (let i = 0; i < n; i++) await jobs.enqueue(tx, org, 'categorise', crypto.randomUUID()) })
    const run = (limit, warm = ['categorise']) => (seen.splice(0), jobs.drain(env.sql, { categorise: handler }, { limit, warm }))
    await env.superDb`delete from jobs where kind = 'categorise'`
    await add(orgA, 4)
    assert.equal(await run(4), 4)
    assert.deepEqual(seen.map((x) => x.alone), [true, true, false, false], 'the first runs alone, even when it fails; the rest run together')
    assert.ok(seen.every((x) => x.more))
    // A lone post must not pay to store instructions nobody reads back.
    await env.superDb`delete from jobs where kind = 'categorise'`
    await add(orgA, 1)
    await add(orgB, 1)
    await run(5)
    assert.deepEqual(seen.map((x) => x.more), [false, false])
    // One claimed, more waiting: worth storing.
    await env.superDb`delete from jobs where kind = 'categorise'`
    await add(orgA, 3)
    await run(1)
    assert.deepEqual(seen.map((x) => x.more), [true])
    await run(5, [])
    assert.deepEqual(seen.map((x) => x.more), [undefined, undefined], 'other work is left as it was')
    await env.superDb`delete from jobs where kind = 'categorise'`
  })
  test('drain: an answer another try would only pay for again ends the job at once', async () => {
    for (const e of [Object.assign(new Error('checks'), { final: true }), Object.assign(new Error('no'), { code: 'ai_declined' })]) {
      const ref = crypto.randomUUID()
      await tenant(env.sql, orgA, (tx) => jobs.enqueue(tx, orgA, 'categorise', ref))
      await jobs.drain(env.sql, { categorise: async () => { throw e } })
      assert.equal((await env.superDb`select status from jobs where ref_id = ${ref}`)[0].status, 'dead')
    }
  })
  test('drain runs capture jobs end to end through the real handler', async () => {
    const n = await jobs.drain(env.sql, { capture: (s, j) => capture.processCapture(s, j, deps()) }, { limit: 20 })
    assert.ok(n >= 3)
    const left = await env.superDb`select count(*)::int n from jobs where kind = 'capture' and status = 'pending' and run_after <= now()`
    assert.equal(left[0].n, 0)
  })
})

describe('retention purge', () => {
  test('deletes only expired files, keeps posts, writes one audit entry per workspace', async () => {
    const before = await env.superDb`select count(*)::int n from media_assets`
    await env.superDb`update media_assets set expires_at = now() - interval '1 second' where org_id = ${orgA} and role = 'thumb'`
    const postsBefore = await env.superDb`select count(*)::int n from media`
    const counts = await capture.purgeExpired(env.sql, { batch: 1 })
    assert.equal(counts.get(orgA).thumb, 1)
    assert.equal(counts.has(orgB), false)
    const afterRows = await env.superDb`select count(*)::int n from media_assets`
    assert.equal(afterRows[0].n, before[0].n - 1)
    assert.deepEqual(await env.superDb`select count(*)::int n from media`, postsBefore)
    const [ev] = await env.superDb`select meta from audit_log where org_id = ${orgA} and action = 'intel.retention_purged' order by id desc limit 1`
    assert.equal(ev.meta.deleted.thumb, 1)
  })
  test('nothing expired: no audit noise', async () => {
    const n0 = await env.superDb`select count(*)::int n from audit_log where action = 'intel.retention_purged'`
    const counts = await capture.purgeExpired(env.sql)
    assert.equal(counts.size, 0)
    assert.deepEqual(await env.superDb`select count(*)::int n from audit_log where action = 'intel.retention_purged'`, n0)
  })
  test('the audit chain still verifies after purges', async () => {
    const r = await a.get('/api/v1/audit/verify')
    assert.equal(r.status, 200, JSON.stringify(r.data))
    const bad = r.data.ok ? null : (await env.superDb`select action, meta from audit_log where id = ${r.data.brokenAt}`)[0]
    assert.equal(r.data.ok, true, JSON.stringify(bad))
  })
})

describe('HTTP routes', () => {
  test('captured posts list shows capture level and files', async () => {
    const r = await a.get('/api/v1/intel/posts?limit=10')
    assert.equal(r.status, 200)
    const p1 = r.data.find((p) => p.caption.startsWith('Peri peri'))
    assert.equal(p1.capture_level, 'image')
    assert.equal(p1.embedded, false)
    assert.equal(p1.files.length, 1)
    assert.equal(p1.handle, 'rival.bsky.social')
    const onlyThumbs = await a.get('/api/v1/intel/posts?capture=thumbnail')
    assert.ok(onlyThumbs.data.every((p) => p.capture_level === 'thumbnail'))
    assert.equal((await a.get('/api/v1/intel/posts?capture=bogus')).status, 400)
    assert.equal((await a.get('/api/v1/intel/posts?account=not-a-uuid')).status, 400)
  })
  test('a retained file is served with its type; an expired one is 404 even before the purge', async () => {
    const r = await a.get('/api/v1/intel/posts?limit=10')
    const file = r.data.find((p) => p.caption.startsWith('Peri peri')).files[0]
    const res = await fetch(`http://127.0.0.1:${env.port}/api/v1/intel/files/${file.id}`, { headers: { cookie: a.cookie } })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'image/png')
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG)
    await env.superDb`update media_assets set expires_at = now() - interval '1 second' where id = ${file.id}`
    assert.equal((await a.get(`/api/v1/intel/files/${file.id}`)).status, 404)
  })
  test('another workspace cannot read a file or see the posts', async () => {
    const [f] = await env.superDb`select id from media_assets where org_id = ${orgA} and expires_at > now() limit 1`
    assert.equal((await b.get(`/api/v1/intel/files/${f.id}`)).status, 404)
    const list = await b.get('/api/v1/intel/posts?limit=100')
    const aIds = new Set((await env.superDb`select id from media where org_id = ${orgA}`).map((x) => x.id))
    assert.ok(list.data.every((p) => !aIds.has(p.id)))
  })
  test('retention settings: defaults, validation, permission, and shortening applies to held files', async () => {
    const g = await a.get('/api/v1/org/retention')
    assert.deepEqual(g.data, { framesHours: 72, imagesHours: 168, deleteAfterAnalysis: true, maxFramesHours: 72, maxImagesHours: 168 })
    assert.equal((await a.put('/api/v1/org/retention', { framesHours: 73, imagesHours: 10 })).status, 400)
    assert.equal((await a.put('/api/v1/org/retention', { framesHours: 0, imagesHours: 10 })).status, 400)
    assert.equal((await a.put('/api/v1/org/retention', { framesHours: 1.5, imagesHours: 10 })).status, 400)
    assert.equal((await a.put('/api/v1/org/retention', { framesHours: 'abc', imagesHours: 10 })).status, 400)
    const r = await a.put('/api/v1/org/retention', { framesHours: 24, imagesHours: 1, deleteAfterAnalysis: true })
    assert.equal(r.status, 200)
    const held = await env.superDb`select role, expires_at <= created_at + interval '24 hours' ok from media_assets where org_id = ${orgA}`
    assert.ok(held.every((h) => h.ok), 'existing files shortened')
    const [ev] = await env.superDb`select meta from audit_log where org_id = ${orgA} and action = 'intel.retention_updated'`
    assert.equal(ev.meta.imagesHours, 1)
    // A viewer may read but not change it.
    const inv = await a.post('/api/v1/invites', { email: 'viewer@moomba.test', role: 'viewer' })
    assert.equal(inv.status, 201, JSON.stringify(inv.data))
    const viewer = env.client()
    const token = new URL(inv.data.link).searchParams.get('token')
    assert.equal((await viewer.post('/api/v1/invites/accept', { token, name: 'Vee', password: PASSWORD })).status, 200)
    assert.equal((await viewer.get('/api/v1/org/retention')).status, 200)
    assert.equal((await viewer.put('/api/v1/org/retention', { framesHours: 1, imagesHours: 1 })).status, 403)
  })
  test('deleting a competitor removes its posts and files', async () => {
    const [k] = await tenant(env.sql, orgB, (tx) => tx`select id from competitors limit 1`)
    assert.equal((await b.del(`/api/v1/competitors/${k.id}`)).status, 204)
    for (const t of ['media', 'media_assets'])
      assert.equal((await env.superDb`select count(*)::int n from ${env.superDb(t)} where org_id = ${orgB}`)[0].n, 0, t)
  })
})
