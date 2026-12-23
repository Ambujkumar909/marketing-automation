// Autopilot from the switch to the published post, against Postgres, with stand-ins for Instagram, Claude and
// the picture maker and one clock for everything. What it promises is checked against the stand-in account's own
// record of what went out, not against Relay's.
import { test, before, after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { world, MIN, HOUR, DAY, kolkata, dayOf } from './autopilot-world.mjs'
import { PASSWORD } from './helpers.mjs'

let w
const db = (...x) => w.db(...x)
before(async () => { w = await world({ start: '2027-01-17T19:00:00Z' }) }) // 00:30 on Monday 18 January in Kolkata
after(() => w.close())

describe('the switch', () => {
  test('off until signed: nothing is planned', async () => {
    const a = await w.fresh({}, null)
    await w.round()
    assert.equal((await a.places()).length, 0)
    const s = await a.page()
    assert.equal(s.on, false)
    assert.deepEqual(s.need.filter((n) => n.must).map((n) => [n.key, n.ok]), [['instagram', true], ['products', true], ['words', true], ['server', true]])
  })
  test('refuses settings that make no sense, and needs the owner to confirm', async () => {
    const a = await w.fresh({}, null)
    for (const [o, why] of [
      [{ confirm: false }, /Confirm/], [{ confirm: 'yes' }, /Confirm/], [{ perDay: 0 }, /Posts a day/], [{ perDay: 5 }, /Posts a day/], [{ perDay: 1.5 }, /Posts a day/], [{ perDay: null }, /Posts a day/],
      [{ times: [9, 12] }, /one time for each/], [{ perDay: 2, times: [9, 11] }, /3 hours/], [{ perDay: 2, times: [0, 23] }, /3 hours/], [{ times: [24] }, /whole hours/], [{ times: ['9'] }, /whole hours/], [{ times: 9 }, /whole hours/],
      [{ carouselShare: 101 }, /carousels/], [{ products: [] }, /product/], [{ products: ['x'] }, /product/i], [{ products: 'all' }, /product/],
    ]) {
      const r = await a.on(o)
      assert.equal(r.status, 400, JSON.stringify(o))
      assert.match(r.data.error.message, why, JSON.stringify(o))
    }
    assert.equal((await db`select 1 from automation_policies where org_id = ${a.org}`).length, 0)
  })
  test('names with a claim in them cannot be signed', async () => {
    const a = await w.fresh({}, null)
    for (const [col, text] of [['cta', 'Purest makhana, order now'], ['company_line', '100% natural foods'], ['name', 'Immunity Boost'], ['cta', 'Naturally good. Order today'], ['cta', 'Clinically proven']]) {
      const [old] = await db`select * from brands where org_id = ${a.org}`
      await db`update brands set ${w.env.superDb({ [col]: text })} where org_id = ${a.org}`
      const r = await a.on()
      assert.equal(r.status, 400, text)
      assert.equal((await a.page()).need.find((n) => n.key === 'words').ok, false)
      await db`update brands set ${w.env.superDb({ [col]: old[col] })} where org_id = ${a.org}`
    }
  })
  test('signs posting and comment replies together, and leaves private replies off', async () => {
    const a = await w.fresh()
    const p = await db`select action, mode, signed_by, policy_hash from automation_policies where org_id = ${a.org} order by action`
    assert.deepEqual(p.map((x) => [x.action, x.mode, Boolean(x.signed_by), Boolean(x.policy_hash)]), [['autopilot', 'auto', true, true], ['comment_reply', 'auto', true, true]])
    const log = (await a.c.get('/api/v1/automation')).data
    assert.equal(log.policies.find((x) => x.action === 'dm_intent').mode, 'off')
  })
  test('who may do what, and nobody across workspaces', async () => {
    const a = await w.fresh()
    const b = await w.fresh({}, null)
    const people = {}
    for (const role of ['viewer', 'editor', 'manager', 'admin']) {
      const inv = await a.c.post('/api/v1/invites', { email: `${role}${a.n}@team.test`, role })
      if (inv.status !== 201) { people[role] = null; continue }
      people[role] = w.env.client()
      await people[role].post('/api/v1/invites/accept', { token: new URL(inv.data.link).searchParams.get('token'), name: role, password: PASSWORD })
    }
    for (const [role, c] of Object.entries(people)) {
      if (!c) continue
      const can = (await c.get('/api/v1/me')).data
      const sign = (await c.put('/api/v1/autopilot', { confirm: true, perDay: 1 })).status
      assert.equal(sign, role === 'admin' ? 200 : 403, role + ' signing ' + JSON.stringify(can).slice(0, 80))
      assert.equal((await c.put('/api/v1/autopilot/lines', { off: [] })).status, role === 'admin' ? 200 : 403, role)
      assert.equal((await c.post('/api/v1/autopilot/stop')).status, ['admin', 'manager'].includes(role) ? 200 : 403, role + ' stopping')
    }
    await a.on()
    await w.round()
    assert.ok((await a.places()).length)
    assert.deepEqual((await b.page()).posts, [])
    await b.c.post('/api/v1/autopilot/stop')
    assert.equal((await a.page()).on, true)
    assert.equal((await b.on({ products: [a.products[0].id] })).status, 400, "another workspace's product")
    assert.equal((await w.env.client().get('/api/v1/autopilot')).status, 401)
  })
})

describe('a post, start to finish', () => {
  test('planned, drawn, checked, scheduled and published, on time, twice a day for four days', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 2, carouselShare: 50 })
    await w.round()
    assert.deepEqual(await a.brief(), await a.brief())
    assert.equal((await a.places()).length, 4)
    for (const p of await a.posts()) assert.equal(p.status, 'scheduled', p.review_note)
    await a.run(96, { sync: a.org })
    const rows = (await a.places()).filter((x) => x.status === 'published')
    assert.equal(rows.length, 8)
    assert.equal(a.ig.posts.length, 8)
    assert.equal(new Set(a.ig.posts.map((p) => p.caption)).size, 8, 'no caption twice')
    assert.ok(a.ig.posts.some((p) => p.carousel) && a.ig.posts.some((p) => !p.carousel), 'a mix')
    for (const [i, x] of (await db`select a.*, p.caption, p.published_at, p.source, c.concepts, c.chosen, c.product_id from autopilot_posts a join posts p on p.id = a.post_id join creatives c on c.post_id = p.id where a.org_id = ${a.org} and a.status = 'published' order by a.scheduled_at`).entries()) {
      assert.ok(x.published_at - x.scheduled_at >= 0 && x.published_at - x.scheduled_at <= 31 * MIN, 'on time')
      const [s] = await db`select signed from autopilot where org_id = ${a.org}`
      assert.equal(w.X.refusal({ signed: s.signed, recipe: x.recipe, caption: x.caption, concept: x.concepts[x.chosen], productId: x.product_id }), null)
      assert.equal(a.ig.posts[i].caption, x.caption)
    }
    // Every product had its turn.
    assert.equal(new Set(rows.map((x) => x.recipe.product)).size, 3)
    // Each act names the policy that allowed it.
    const runs = await db`select distinct policy_hash from automation_runs where org_id = ${a.org} and action = 'autopilot'`
    assert.deepEqual(runs.map((r) => r.policy_hash), [(await a.policy()).policy_hash])
    const said = (await db`select distinct action from audit_log where org_id = ${a.org} and action like 'autopilot%'`).map((x) => x.action).sort()
    assert.deepEqual(said, ['autopilot.scheduled', 'autopilot.signed'])
  })
  test('no model writes a word: the only calls are last looks', async () => {
    const a = await w.fresh({}, { perDay: 2 })
    const from = w.ai.calls.length
    await a.run(24)
    const kinds = new Set(w.ai.calls.slice(from).map((c) => c.kind))
    assert.deepEqual([...kinds], ['Take a last look'])
    assert.ok((await a.places()).length)
  })
  test('times the owner chose are kept', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 3, times: [18, 8, 13] })
    await a.run(47, { sync: a.org })
    assert.deepEqual(a.ig.posts.map((p) => kolkata(p.at).slice(0, 2)), ['08', '13', '18', '08', '13', '18'])
  })
  test('only the chosen products are shown, and a product switched off since is not', async () => {
    const a = await w.fresh({}, null)
    await a.on({ perDay: 1, products: [a.products[0].id, a.products[1].id] })
    await a.run(24 * 3)
    const used = new Set((await a.places()).map((x) => x.recipe.product))
    assert.deepEqual([...used].sort(), [a.products[0].id, a.products[1].id].sort())
    await a.c.put('/api/v1/products/' + a.products[0].id, { ...a.products[0], active: false })
    const from = Date.now()
    await a.run(24 * 3)
    const later = (await a.places()).filter((x) => x.created_at > from)
    assert.ok(later.length >= 2)
    assert.ok(later.every((x) => x.recipe.product === a.products[1].id))
  })
  test('renaming a product or the brand after signing changes nothing it says, and the page asks to sign again', async () => {
    const a = await w.fresh()
    await a.c.put('/api/v1/products/' + a.products[0].id, { ...a.products[0], name: 'Purest Immunity Makhana' })
    await db`update brands set name = 'Best Ever', cta = 'Cures colds' where org_id = ${a.org}`
    await a.run(72)
    assert.ok(a.ig.posts.length >= 2)
    for (const p of a.ig.posts) assert.doesNotMatch(p.caption, /purest|immunity|best ever|cures/i)
    for (const c of w.rr.calls.slice(-10)) assert.doesNotMatch(JSON.stringify(c.spec ?? ''), /purest|immunity|best ever|cures/i)
    assert.equal((await a.page()).changed, true)
  })
})

describe('stopping and changing', () => {
  test('stop: nothing more goes out, drafts are gone, replies are back to review; on again fills today at once', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 2 })
    await w.round()
    assert.equal((await a.posts()).length, 4)
    const r = await a.c.post('/api/v1/autopilot/stop')
    assert.deepEqual(r.data, { on: false, cleared: 4 })
    assert.equal((await a.posts()).length, 0)
    assert.equal((await db`select mode from automation_policies where org_id = ${a.org} and action = 'comment_reply'`)[0].mode, 'review')
    await a.run(26)
    assert.equal(a.ig.posts.length, 0)
    await w.midnight()
    await a.on({ perDay: 1 })
    await w.round()
    assert.deepEqual((await a.places()).map((x) => x.day), [dayOf(Date.now()), dayOf(Date.now() + DAY)])
    // Signing again, with other settings, makes the queue anew and loses no day.
    await a.on({ perDay: 1, times: [20] })
    await w.round()
    await w.skip(5 * HOUR) // tomorrow evening is planned once it is less than 40 hours away
    await w.round()
    assert.deepEqual((await a.places()).map((x) => [x.day, kolkata(x.scheduled_at)]), [[dayOf(Date.now()), '20:00'], [dayOf(Date.now() + DAY), '20:00']])
  })
  test('a post that is already out counts for its day after signing again', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 1, times: [8] })
    await a.run(10)
    assert.equal(a.ig.posts.length, 1)
    await a.on({ perDay: 1, times: [15] })
    await a.run(12)
    assert.equal(a.ig.posts.length, 1, 'one a day means one')
    await a.on({ perDay: 1 })
    await a.run(24)
    assert.equal(a.ig.posts.length, 2)
  })
  test('a struck line never shows again, and what was queued with it is made anew', async () => {
    const a = await w.fresh({}, { perDay: 2 })
    await w.round()
    const used = (await a.places()).map((x) => x.recipe.opener)
    assert.equal((await a.c.put('/api/v1/autopilot/lines', { off: [...used, 'a line that is not there'] })).data.off, used.length)
    await a.run(24 * 12, { step: 60 })
    assert.ok(a.ig.posts.length > 15)
    for (const p of a.ig.posts) for (const u of used) assert.ok(!p.caption.includes(u.replaceAll('{b}', 'Munchi')), u)
    // Everything struck out: nothing to say, so it says nothing, and tells why.
    const all = (await a.page()).lines.flatMap((g) => g.parts.flatMap((p) => p.lines.map((l) => l.text)))
    await a.c.put('/api/v1/autopilot/lines', { off: all })
    const n = a.ig.posts.length
    await a.run(30)
    assert.equal(a.ig.posts.length, n)
    assert.match((await a.page()).idle, /No signed line/)
  })
  test('pausing the workspace holds everything and picks up after, with no burst', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 2 })
    await w.round()
    await db`update orgs set paused = true where id = ${a.org}`
    await a.run(47)
    assert.equal(a.ig.posts.length, 0)
    await db`update orgs set paused = false where id = ${a.org}`
    const at = Date.now()
    await a.run(4)
    assert.ok(a.ig.posts.length <= 1)
    await a.run(24)
    assert.ok(a.ig.posts.length >= 2 && a.ig.posts.length <= 3)
    assert.ok(a.ig.posts.every((p) => p.at > at))
  })
  test('editing a post takes it over, deleting it leaves the place empty', async () => {
    await w.midnight()
    const a = await w.fresh({}, { perDay: 2, times: [9, 18] })
    await w.round()
    const [p1, p2] = await a.posts()
    assert.equal((await a.c.put('/api/v1/posts/' + p1.id, { version: p1.version, caption: 'My own words', assetId: p1.asset_id, scheduledAt: p1.scheduled_at })).status, 200)
    assert.equal((await a.c.del('/api/v1/posts/' + p2.id)).status, 204)
    await a.run(22)
    assert.deepEqual((await a.brief()).slice(0, 2).map((x) => x.split(' ').slice(1).join(' ')), ['1 taken ', '2 dropped person'])
    assert.deepEqual(a.ig.posts.map((p) => p.caption).filter((c) => c !== 'My own words'), [])
  })
  test('unscheduling or a new picture is a takeover too', async () => {
    const a = await w.fresh({}, { perDay: 2 })
    await w.round()
    const [p1, p2] = await a.posts()
    assert.equal((await a.c.post(`/api/v1/posts/${p1.id}/unschedule`)).status, 200)
    await w.pilot()
    assert.equal((await db`select source from posts where id = ${p1.id}`)[0].source, 'manual')
    assert.equal((await a.places()).filter((x) => x.status === 'taken').length, 1)
    assert.equal((await a.places()).find((x) => x.post_id === p2.id).status, 'scheduled')
  })
})

