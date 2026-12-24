// "No repeated post, no repeated caption": every way something could come back, one by one. What went out is
// read from the stand-in account, and compared the way a reader would: without capitals, marks and hashtags.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, DAY } from './autopilot-world.mjs'
import { mail } from './helpers.mjs'
import { captionKey, loadPast, pictureKey, plainText, takeKeys, textKey } from '../src/modules/autopilot/once.mjs'
let w
const db = (...x) => w.db(...x)
db.json = (x) => w.env.superDb.json(x)
before(async () => { w = await world({ start: '2027-01-26T19:00:00Z' }) })
after(() => w.close())

/** Only some lines left: the first moment's, cut down to these numbers. */
const only = async (a, { openers = 1, bodies = 1, asks = 12 } = {}) => {
  const L = (await db`select signed from autopilot where org_id = ${a.org}`)[0].signed.lines
  const off = Object.entries(L.moments).flatMap(([id, m]) => (id === 'crunch' ? [...m.openers.slice(openers), ...m.bodies.slice(bodies)] : m.openers)).concat(L.asks.slice(asks), Object.values(L.festivals).map((f) => f[0]))
  assert.equal((await a.c.put('/api/v1/autopilot/lines', { off })).status, 200)
  return L
}
const nothingTwice = (ig) => {
  assert.equal(new Set(ig.posts.map((p) => captionKey(p.caption))).size, ig.posts.length)
  assert.equal(new Set(ig.posts.map((p) => plainText(p.caption.split('\n\n').slice(0, 2).join(' ').replace(/ (Mint|Peri-Peri|Chocolate)/g, '').split(/[.?!] /).slice(0, 3).join(' ')))).size, ig.posts.length)
}

test('the same words posted by hand while the post waits: another one goes out, on time', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await a.run(2)
  const mine = (await a.posts())[0]
  const loud = mine.caption.toUpperCase().replace(/\n+/g, '  ').replace(/#\S+/g, '') + ' 🎉 #weekend'
  await w.ins('posts', { org_id: a.org, channel_id: a.channel.id, source: 'manual', caption: loud, status: 'published', scheduled_at: new Date(), published_at: new Date() })
  await a.run(8)
  assert.equal(a.ig.posts.length, 1)
  assert.notEqual(captionKey(a.ig.posts[0].caption), captionKey(loud))
})

test('a caption that is on the account from before Relay is never used, whoever posted it', async () => {
  await w.midnight()
  const a = await w.fresh({}, null)
  // Everything the first two lines of one moment can say, as old posts that only the sync has seen.
  await a.on({ perDay: 1, times: [9], products: [a.products[0].id] })
  const L = await only(a, { openers: 1, bodies: 2, asks: 2 })
  const signed = (await db`select signed from autopilot where org_id = ${a.org}`)[0].signed
  const m = L.moments.crunch
  for (const ask of L.asks.slice(0, 2)) {
    const caption = w.X.compose(signed, { product: a.products[0].id, moment: 'crunch', opener: m.openers[0], body: m.bodies[0], ask, hook: m.hooks[0], line: m.lines[0], taste: L.flavours.mint[0], when: m.when[0], cta: L.ctas[0] }).caption
    await w.ins('media', { org_id: a.org, account_kind: 'channel', account_id: a.channel.id, platform: 'instagram', external_id: 'old' + ask.length, caption: caption.toLowerCase() + '\n\n#old', published_at: new Date(Date.now() - 400 * DAY) })
  }
  await a.run(24 * 4, { step: 60 })
  assert.equal(a.ig.posts.length, 1, 'only the other text was left')
  assert.ok(a.ig.posts[0].caption.includes(m.bodies[1].split('{p}')[1]))
})

test('two servers want the same words at the same moment: one gets them, and the other post is made anew', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await a.run(2)
  const [post] = (await a.posts()).filter((p) => p.scheduled_at < Date.now() + 10 * HOUR)
  // Taken fifty times at once, for this post and for another: always exactly one owner.
  for (let i = 0; i < 25; i++) {
    const other = { ...post, id: '00000000-0000-4000-8000-0000000000' + String(10 + i) }
    const keys = [`caption:race${i}`, `text:race${i}`]
    const got = await Promise.all([post.id, other.id].map((id) => w.D.tenant(w.env.sql, a.org, async (tx) => { if (!(await takeKeys(tx, a.org, id, keys))) throw Error('taken'); return id }).catch((e) => e.message)))
    assert.equal(got.filter((x) => x === 'taken').length, 1, JSON.stringify(got))
    assert.equal((await db`select count(distinct post_id)::int n from posted_once where org_id = ${a.org} and key = any(${keys})`)[0].n, 1)
  }
  // Someone else takes the words while the picture is uploading, after every earlier check: it is not sent.
  await w.skip(6.5 * HOUR + 10_000)
  let once = false
  a.ig.fault = async (step) => {
    if (step !== 'status' || once) return null
    once = true
    await db`insert into posted_once (org_id, key, post_id) values (${a.org}, ${captionKey(post.caption)}, gen_random_uuid())`
    return null
  }
  await w.publish()
  assert.equal(a.ig.posts.length, 0)
  const [now] = await db`select status, sent_at from posts where id = ${post.id}`
  assert.deepEqual([now.status, now.sent_at], ['failed', null], 'the mark of being sent is undone with it')
  await a.run(1.5, { step: 5 })
  assert.equal(a.ig.posts.length, 1)
  assert.notEqual(captionKey(a.ig.posts[0].caption), captionKey(post.caption))
})

test('deleting posts, and even the channel, does not bring anything back', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await only(a, { openers: 1, bodies: 4 })
  await a.run(24 * 2, { step: 60 })
  assert.equal(a.ig.posts.length, 2)
  await db`delete from media where org_id = ${a.org}`
  await db`delete from posts where org_id = ${a.org}`
  await db`delete from autopilot_posts where org_id = ${a.org}`
  await db`delete from channels where org_id = ${a.org}`
  a.channel = await w.ins('channels', { org_id: a.org, platform: 'instagram', handle: 't' + a.n, external_id: String(a.n), credentials: w.encrypt({ id: String(a.n), token: 'x', version: 'v24.0' }) })
  await a.run(24 * 5, { step: 60 })
  assert.equal(a.ig.posts.length, 4, 'the four texts, once each')
  nothingTwice(a.ig)
  assert.match((await a.page()).idle, /never repeats one/)
})

test('a post deleted here right after it went out still counts: its first line waits its turn like any other', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await only(a, { openers: 3, bodies: 2 })
  await a.run(2)
  await w.skip(6.5 * HOUR + 10_000)
  await w.publish()
  assert.equal(a.ig.posts.length, 1)
  await db`delete from posts where org_id = ${a.org} and status = 'published'` // before a round has seen it
  await a.run(24 * 2 + 1, { step: 60 })
  assert.equal((await a.places())[0].kind, 'person')
  assert.equal(new Set(a.ig.posts.map((p) => p.caption.split('\n')[0])).size, 3)
})

test('the same picture, made with the creator and posted by a person meanwhile: another one is drawn', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await a.run(2)
  const [mine] = await db`select p.id, c.concepts->c.chosen concept, c.product_id from posts p join creatives c on c.post_id = p.id where p.org_id = ${a.org} order by p.scheduled_at limit 1`
  const theirs = await w.ins('posts', { org_id: a.org, channel_id: a.channel.id, source: 'manual', caption: 'By hand', status: 'published', scheduled_at: new Date(Date.now() - DAY), published_at: new Date(Date.now() - DAY) })
  const c = await w.ins('creatives', { org_id: a.org, post_id: theirs.id, product_id: mine.product_id, status: 'failed', chosen: 0, concepts: db.json([mine.concept]) })
  const concept = async () => (await db`select concepts->chosen concept from creatives where post_id = ${mine.id}`)[0].concept
  await w.skip(MIN)
  await w.round()
  assert.deepEqual(await concept(), mine.concept, 'a picture that was never finished is in nobody\'s way')
  await db`update creatives set status = 'ready' where id = ${c.id}`
  await a.run(8)
  assert.equal(a.ig.posts.length, 1)
  assert.notEqual(pictureKey(await concept()), pictureKey(mine.concept))
})

test('what counts as posted: waiting posts too, newest first, and not this very post seen on the account', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await a.run(2)
  const past = () => w.D.tenant(w.env.sql, a.org, (tx) => loadPast(tx))
  const [today, tomorrow] = await a.places()
  let p = await past()
  // Nothing went out yet: both count for each other, neither for itself.
  for (const x of [today, tomorrow]) {
    assert.ok(p.has(textKey(x.recipe)))
    assert.ok(!p.has(textKey(x.recipe), { id: x.post_id, scheduled_at: x.scheduled_at }))
  }
  assert.ok(p.has(textKey(today.recipe), { id: tomorrow.post_id, scheduled_at: tomorrow.scheduled_at }))
  assert.deepEqual(p.recipes, [tomorrow.recipe, today.recipe])
  // On the account, unknown to Relay: from about this post's own time it is this post, from earlier it is another.
  const own = (await a.posts())[0]
  for (const [min, other] of [[-10, false], [0, false], [30, false], [-20, true], [-600, true]]) {
    const m = await w.ins('media', { org_id: a.org, account_kind: 'channel', account_id: a.channel.id, platform: 'instagram', external_id: 'x' + min, caption: own.caption, published_at: new Date(+own.scheduled_at + min * MIN) })
    p = await past()
    assert.equal(p.has(captionKey(own.caption), own), other, min + ' minutes')
    await db`delete from media where id = ${m.id}`
  }
})

test('words planned for a post that was left out are not lost', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await only(a, { openers: 1, bodies: 2 })
  await a.run(2)
  assert.deepEqual((await a.places()).map((x) => x.status), ['scheduled', 'scheduled'])
  await w.skip(3 * DAY) // the computer was off; both are too late
  await a.run(24 * 4, { step: 60 })
  assert.equal(a.ig.posts.length, 2)
  nothingTwice(a.ig)
})

test('a try that failed keeps its own caption: it never went out', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await a.run(2)
  const { caption } = (await a.posts())[0]
  let n = 0
  a.ig.fault = (step) => (step === 'publish' && n++ < 1 ? [400, { error: { message: 'Bad', type: 'OAuthException', code: 100 } }] : null)
  await a.run(8.5, { step: 10 })
  assert.equal(n, 2)
  assert.deepEqual(a.ig.posts.map((p) => p.caption), [caption])
})

test('when nothing unused is left: no post, a reason on the page, and an email long before', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await only(a, { openers: 1, bodies: 3 })
  mail.length = 0
  await a.run(24 * 6, { step: 60 })
  assert.equal(a.ig.posts.length, 3)
  nothingTwice(a.ig)
  assert.match((await a.page()).idle, /^Every line that fits has been posted once, and Relay never repeats one/)
  const told = mail.filter((m) => /days of new posts left/.test(m.subject))
  assert.equal(told.length, 1, JSON.stringify(mail.map((m) => m.subject)))
  assert.match(told[0].text, /stops, because Relay never posts a caption twice/)
  // More lines, signed again: it goes on.
  assert.equal((await a.c.put('/api/v1/autopilot/lines', { off: [] })).status, 200)
  await a.run(24 * 2, { step: 60 })
  assert.equal(a.ig.posts.length, 5)
  nothingTwice(a.ig)
})

test('a month before first lines start to come back, the owner hears it once', async () => {
  await w.midnight()
  const a = await w.fresh({}, { perDay: 1, times: [9] })
  await only(a, { openers: 20, bodies: 5 })
  mail.length = 0
  await a.run(24 * 3, { step: 60 })
  assert.deepEqual(mail.map((m) => m.subject), [`Autopilot will soon reuse first lines in t${a.n}`])
  assert.match(mail[0].text, /A whole caption is never posted twice/)
})

test('next year\'s greeting has another text; after the last one the day gets an ordinary post', async () => {
  const L = w.X.snapshot({ brand: { language: 'english' } }).lines.festivals.holi
  const [f] = await db`select day::text as day from festivals where key = 'holi' order by day limit 1`
  for (const used of [1, 2, 3]) {
    const eve = new Date(Date.parse(f.day + 'T00:00:00Z') - 5.5 * HOUR - 23 * HOUR)
    await w.set(eve)
    const a = await w.fresh({}, null)
    for (const body of L[2].slice(0, used)) await db`insert into posted_once (org_id, key, post_id) values (${a.org}, ${textKey({ festival: 'holi', body })}, gen_random_uuid())`
    await a.on({ perDay: 1, times: [9] })
    await a.run(24 * 2 + 12, { step: 60 })
    const greeting = a.ig.posts.filter((p) => p.caption.includes('Happy Holi'))
    if (used < 3) { assert.equal(greeting.length, 1); assert.ok(greeting[0].caption.includes(L[2][used])) }
    else { assert.equal(greeting.length, 0); assert.ok(a.ig.posts.length >= 2) }
  }
})

test('the calendar: a caption that was posted on this account before waits for a person', async () => {
  await w.midnight()
  const a = await w.fresh({}, null)
  const [{ user_id }] = await db`select user_id from memberships where org_id = ${a.org} limit 1`
  await db`insert into automation_policies ${db({ org_id: a.org, action: 'calendar_publish', mode: 'auto', daily_cap: 5, policy_hash: 'x', signed_at: new Date(), signed_by: user_id })}`
  const add = (caption, o = {}) => w.ins('posts', { org_id: a.org, channel_id: a.channel.id, source: 'ai', caption, status: 'pending_approval', scheduled_at: new Date(Date.now() + 20 * HOUR), ...o })
  await add('Evening crunch with friends at home.', { status: 'published', published_at: new Date(Date.now() - 90 * DAY), scheduled_at: new Date(Date.now() - 90 * DAY) })
  const again = await add('evening CRUNCH with friends, at home! 🎉 #again')
  const other = await add('Evening crunch with family at home.')
  // The same finished picture under other words waits too; the same photo with other words on it does not.
  await db`update orgs set creative_auto = true where id = ${a.org}`
  const drawn = async (p, hook) => w.ins('creatives', { org_id: a.org, post_id: p.id, product_id: a.products[0].id, status: 'ready', chosen: 0, concepts: db.json([{ template: 'pack-hero', files: { pack: 'p1' }, slots: { hook } }]) })
  await drawn(await add('Old words.', { status: 'published', published_at: new Date(Date.now() - 200 * DAY), scheduled_at: new Date(Date.now() - 200 * DAY) }), 'Hear that?')
  const samePicture = await add('New words for the evening at home.')
  await drawn(samePicture, 'Hear that?')
  const samePhoto = await add('Other words for the evening at home.')
  await drawn(samePhoto, 'Who said that?')
  const { autoPublish } = await import('../src/modules/automation/run.mjs')
  await autoPublish(w.env.sql, a.org, { now: new Date() })
  const [x, y, z, q] = await Promise.all([again, other, samePicture, samePhoto].map(async (p) => (await db`select status from posts where id = ${p.id}`)[0].status))
  const why = async (p) => (await db`select outcome, reason from automation_runs where ref_id = ${p.id}`).map((r) => r.outcome + ' ' + r.reason).join()
  assert.equal(x, 'pending_approval')
  assert.match(await why(again), /held .*posted on this account before/)
  assert.equal(y, 'scheduled', await why(other))
  assert.equal(z, 'pending_approval')
  assert.match(await why(samePicture), /held .*picture was posted on this account before/)
  assert.equal(q, 'scheduled', await why(samePhoto))
})

test('a person may repeat their own post by hand; autopilot takes note of what they said', async () => {
  await w.midnight()
  const a = await w.fresh({}, null)
  const send = async () => {
    const p = await w.ins('posts', { org_id: a.org, channel_id: a.channel.id, source: 'manual', caption: 'Our own words', status: 'publishing', attempts: 1, scheduled_at: new Date(), asset_id: (await db`select id from assets where org_id = ${a.org} and mime = 'image/jpeg' limit 1`)[0].id })
    await w.online(() => w.W.publishOne(w.env.sql, p))
    return (await db`select status, error from posts where id = ${p.id}`)[0]
  }
  assert.equal((await send()).status, 'published')
  await w.skip(MIN)
  assert.equal((await send()).status, 'published')
  assert.equal(a.ig.posts.length, 2)
  assert.equal((await db`select count(*)::int n from posted_once where org_id = ${a.org} and key = ${captionKey('our own words')}`)[0].n, 1)
})
