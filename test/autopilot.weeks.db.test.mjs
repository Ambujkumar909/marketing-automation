// Weeks of autopilot with nobody touching it, while Instagram, Claude, the picture maker and the computer
// itself come and go. Counts what went out by the stand-in account's own record, and what it cost.
// WEEKS, PER_DAY and LANGUAGE change the run; the numbers are printed.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { world, HOUR, DAY, dayOf } from './autopilot-world.mjs'
import { META_ERRORS } from './graph-mock.mjs'
import { seeded } from '../src/modules/intel/playbook.mjs'

const WEEKS = Number(process.env.WEEKS || 3)
const PER_DAY = Number(process.env.PER_DAY || 1)
let w
before(async () => { w = await world({ start: '2027-01-17T19:00:00Z', language: process.env.LANGUAGE_SET || 'hinglish' }) })
after(() => w.close())

test(`${WEEKS} weeks, ${PER_DAY} a day, with everything failing now and then`, async (t) => {
  const db = (...x) => w.db(...x)
  const a = await w.fresh({}, { perDay: PER_DAY, carouselShare: 40 })
  const normal = seeded(Number(process.env.SIM_SEED || 5))
  const roll = () => { const x = Math.abs(normal() * 997.13); return x - Math.floor(x) }
  a.ig.score = (p) => 15 + (p.id.charCodeAt(1) % 10)
  const start = Date.now()
  let synced = 0, off = 0, outage = { ig: 0, ai: 0, rr: 0 }, offHours = 0
  a.ig.fault = (step) => {
    if (Date.now() < outage.ig) return step === 'publish' ? 'timeout' : META_ERRORS.transient
    if (roll() < 0.02) return ['lost', 'timeout', META_ERRORS.transient, META_ERRORS.rateLimit][Math.floor(roll() * 4)]
    return null
  }
  while (Date.now() < start + WEEKS * 7 * DAY) {
    // An hour at a time, and ten minutes when a post is due or in trouble, as the real worker looks every few seconds.
    const [busy] = await db`select 1 from posts where org_id = ${a.org} and source = 'autopilot' and (status in ('failed','needs_review') or (status = 'scheduled' and scheduled_at < now() + interval '1 hour')) limit 1`
    const step = busy ? HOUR / 6 : HOUR
    await w.skip(step)
    const often = (perWeek) => roll() < (perWeek * step) / (7 * DAY)
    // Roughly: Instagram fails for some hours once a week, Claude and the picture maker twice, the computer is off a night in three.
    if (often(1)) outage.ig = Date.now() + (1 + roll() * 8) * HOUR
    if (often(2)) outage.ai = Date.now() + (1 + roll() * 6) * HOUR
    if (often(2)) outage.rr = Date.now() + (1 + roll() * 6) * HOUR
    if (!off && often(2.3)) { off = Date.now() + (3 + roll() * 9) * HOUR; offHours += (off - Date.now()) / HOUR }
    if (Date.now() < off) continue
    off = 0
    w.ai.status = Date.now() < outage.ai ? 529 : 200
    w.rr.status = Date.now() < outage.rr ? 500 : 200
    const third = Date.now() - synced >= 3 * HOUR
    if (third) synced = Date.now()
    for (const x of await w.round({ sync: third && a.org })) assert.equal(x.error, undefined)
    const last = a.ig.posts.at(-1)
    if (last && roll() < 0.06) a.ig.comment(last, 'fan' + a.ig.comments.length, roll() < 0.5 ? 'price?' : 'where can i buy')
  }
  const days = {}
  for (const p of a.ig.posts) (days[dayOf(p.at)] ||= []).push(p)
  const rows = await a.places()
  const ended = rows.filter((x) => x.scheduled_at < Date.now() - 3 * HOUR)
  const [u] = await db`select count(*)::int n, sum(input_tokens)::int i, sum(output_tokens)::int o from ai_usage where org_id = ${a.org} and task = 'autopilot_look'`
  const left = {}
  for (const x of ended.filter((x) => x.status === 'dropped')) left[x.kind] = (left[x.kind] || 0) + 1
  t.diagnostic(JSON.stringify({ planned: WEEKS * 7 * PER_DAY, published: a.ig.posts.length, daysWithout: WEEKS * 7 - Object.keys(days).length, leftOut: left, carousels: a.ig.posts.filter((p) => p.carousel).length, comments: a.ig.comments.length, answered: a.ig.replies.length, computerOffHours: Math.round(offHours), looks: u.n, looksPerPost: +(u.n / a.ig.posts.length).toFixed(2), otherCalls: (await db`select task, count(*)::int n from ai_usage where org_id = ${a.org} and created_at > ${new Date(start)} and task <> 'autopilot_look' group by task`).map((x) => `${x.task} ${x.n}`) }))
  // Never twice, never too often, never close together, nothing left hanging.
  const { captionKey, pictureKey, textKey } = await import('../src/modules/autopilot/once.mjs')
  assert.equal(new Set(a.ig.posts.map((p) => captionKey(p.caption))).size, a.ig.posts.length)
  const out = await db`select x.recipe, c.concepts->c.chosen concept from autopilot_posts x join posts p on p.id = x.post_id join creatives c on c.post_id = p.id where x.org_id = ${a.org} and p.status = 'published'`
  assert.equal(new Set(out.map((x) => textKey(x.recipe))).size, out.length)
  assert.equal(new Set(out.map((x) => pictureKey(x.concept))).size, out.length)
  for (const [d, list] of Object.entries(days)) assert.ok(list.length <= PER_DAY, `${list.length} on ${d}`)
  for (const [i, p] of a.ig.posts.entries()) if (i) assert.ok(p.at - a.ig.posts[i - 1].at >= HOUR)
  assert.deepEqual(ended.filter((x) => ['making', 'scheduled'].includes(x.status)), [])
  assert.equal(new Set(a.ig.replies.map((r) => r.comment)).size, a.ig.replies.length)
  assert.equal(ended.filter((x) => x.status === 'published').length, a.ig.posts.length)
  // And not too little: most days have their post although something fails every other day.
  assert.ok(a.ig.posts.length >= WEEKS * 7 * PER_DAY * 0.8, `${a.ig.posts.length} posts`)
  // Each caption is one the owner signed.
  const [{ signed }] = await db`select signed from autopilot where org_id = ${a.org}`
  const can = new Set(rows.filter((x) => x.recipe).map((x) => w.X.compose(signed, x.recipe)?.caption))
  for (const p of a.ig.posts) assert.ok(can.has(p.caption), p.caption)
})
