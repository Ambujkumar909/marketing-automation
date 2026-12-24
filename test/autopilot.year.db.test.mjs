// A year of autopilot: the worker's own rounds, the real database, a stand-in account. Posts and synced copies
// are deleted now and then, the switch is signed again, lines are struck out, and publishing fails at times.
// At the end no caption, no first line with its text and no finished picture may have gone out twice.
// DAYS, PER_DAY and LANGUAGE change the run; the numbers are printed.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, DAY, dayOf } from './autopilot-world.mjs'
import { captionKey, pictureKey, plainText, textKey } from '../src/modules/autopilot/once.mjs'
import { seeded } from '../src/modules/intel/playbook.mjs'

const DAYS = Number(process.env.DAYS || 365)
const PER_DAY = Number(process.env.PER_DAY || 1)
const language = process.env.LANGUAGE_SET || 'hinglish'
let w
before(async () => { w = await world({ start: '2027-01-03T19:00:00Z', language, flavours: ['Mint', 'Peri-Peri', 'Himalayan Salt', 'Salt & Pepper', 'Cream & Onion', 'Chocolate', 'Phool Makhana'] }) })
after(() => w.close())

test(`${DAYS} days, ${PER_DAY} a day, in ${language}: nothing goes out twice`, async (t) => {
  const db = (...x) => w.db(...x)
  const times = [9, 18].slice(0, PER_DAY)
  await w.midnight()
  const a = await w.fresh({}, { perDay: PER_DAY, times })
  a.ig.checkFiles = false
  const normal = seeded(Number(process.env.SIM_SEED || 7))
  const roll = () => { const x = Math.abs(normal() * 997.13); return x - Math.floor(x) }
  const pictures = new Map() // as they were when they went out, whatever is deleted later
  a.ig.fault = (step) => (step === 'publish' && roll() < 0.05 ? ['lost', 'timeout', [400, { error: { message: 'Bad', type: 'OAuthException', code: 100 } }]][Math.floor(roll() * 3)] : null)
  const L = w.X.snapshot({ brand: { language } }).lines
  for (let d = 0; d < DAYS; d++) {
    const day = Date.now()
    await db`delete from rate_buckets`
    if (roll() < 0.02) await a.on({ perDay: PER_DAY, times })
    if (roll() < 0.02) await a.c.put('/api/v1/autopilot/lines', { off: Object.values(L.moments).flatMap((m) => m.openers).filter(() => roll() < 0.02) })
    if (roll() < 0.05) await db`delete from media where org_id = ${a.org}`
    if (roll() < 0.05) await db`delete from posts where org_id = ${a.org} and status = 'published' and random() < 0.3`
    if (roll() < 0.1) await w.W.syncOrg(w.env.sql, a.org)
    for (const h of times) {
      await w.set(day + (h - 0.5) * HOUR - 2 * HOUR)
      await w.round()
      await w.set(day + (h - 0.5) * HOUR + MIN)
      await w.round()
      // Failed or in doubt: looked at again until its time is over.
      for (let i = 0; i < 4 && (await db`select 1 from posts where org_id = ${a.org} and source = 'autopilot' and status in ('failed', 'needs_review') limit 1`).length; i++) { await w.skip(16 * MIN); await w.round() }
      for (const x of await db`select p.id, x.recipe, c.concepts->c.chosen concept from posts p join autopilot_posts x on x.post_id = p.id join creatives c on c.post_id = p.id where p.org_id = ${a.org} and p.status = 'published' and p.published_at > ${new Date(Date.now() - 3 * HOUR)}`) pictures.set(x.id, x)
    }
    await w.set(day + DAY)
  }
  const n = a.ig.posts.length
  const seen = new Map()
  let first = null, closest = Infinity
  for (const p of a.ig.posts) {
    const line = plainText(p.caption.split('\n')[0])
    if (seen.has(line)) { const gap = Math.round((p.at - seen.get(line)) / DAY); first ??= Math.round((p.at - a.ig.posts[0].at) / DAY); closest = Math.min(closest, gap) }
    seen.set(line, p.at)
  }
  const [{ keys }] = await db`select count(*)::int keys from posted_once where org_id = ${a.org}`
  t.diagnostic(JSON.stringify({ days: DAYS, perDay: PER_DAY, language, posts: n, firstLines: seen.size, firstLineComesBackOnDay: first, soonestAfterDays: first == null ? null : closest, carousels: a.ig.posts.filter((p) => p.carousel).length, keys }))
  assert.equal(new Set(a.ig.posts.map((p) => captionKey(p.caption))).size, n, 'a caption twice')
  const out = [...pictures.values()]
  assert.ok(out.length >= n * 0.97, `${out.length} of ${n} looked at`)
  assert.equal(new Set(out.map((x) => textKey(x.recipe))).size, out.length, 'a text twice')
  assert.equal(new Set(out.map((x) => pictureKey(x.concept))).size, out.length, 'a picture twice')
  const perDay = {}
  for (const p of a.ig.posts) perDay[dayOf(p.at)] = (perDay[dayOf(p.at)] || 0) + 1
  assert.ok(Object.values(perDay).every((x) => x <= PER_DAY))
  assert.ok(n >= DAYS * PER_DAY * 0.93, `${n} posts`)
  // First lines come back late, and never soon.
  assert.ok(first == null || (first >= 240 / PER_DAY && closest >= 60 / PER_DAY), `day ${first}, after ${closest} days`)
})
