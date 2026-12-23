// A small world for autopilot: a workspace with products, photos and a signed switch, a stand-in Instagram
// account with a memory, stand-ins for Claude and the picture maker, and one clock for the database and the
// code. The worker's own functions run unchanged; only time and the outside world are pretend.
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { boot, signup } from './helpers.mjs'
import { graphMock } from './graph-mock.mjs'
import { instagramMock } from './instagram-mock.mjs'
import { aiMock, rendererMock, JPEG, PNG } from './creator-mocks.mjs'

export const MIN = 60_000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR
const realFetch = globalThis.fetch

export async function world({ start = '2027-01-11T02:00:00Z', timeZone = 'Asia/Kolkata', language = 'english', flavours = ['Mint', 'Peri-Peri', 'Chocolate'], replies = true, clock = true, old = null } = {}) {
  const ai = await aiMock()
  const rr = await rendererMock()
  Object.assign(process.env, { TEST_AI_KEY: 'sk-mock', ANTHROPIC_BASE_URL: ai.url, RENDERER_URL: rr.url })
  if (clock) mock.timers.enable({ apis: ['Date'], now: new Date(start) })
  const env = await boot({ clock, old }).catch((e) => {
    mock.timers.reset()
    ai.close()
    rr.close()
    throw e
  })
  if (clock) await env.setClock(new Date(start))
  const graph = graphMock().install()
  // Instagram fetches files from Relay's public address; here that is the test server.
  const { config } = await import('../src/config.mjs')
  const pretend = globalThis.fetch
  globalThis.fetch = (input, init) => {
    const u = String(input?.url ?? input)
    return u.startsWith('https://relay.test/') ? realFetch(`http://127.0.0.1:${env.port}${u.slice(18)}`, { ...init, headers: { ...init?.headers, host: '127.0.0.1:' + env.port } }) : pretend(input, init)
  }
  const { encrypt } = await import('../src/security.mjs')
  const db = (...x) => env.superDb(...x)
  const ins = (table, row) => env.superDb`insert into ${env.superDb(table)} ${env.superDb(row)} returning *`.then((r) => r[0])
  const m = {
    J: await import('../src/jobs.mjs'), F: await import('../src/modules/creative/flow.mjs'), I: await import('../src/modules/creative/intake.mjs'),
    W: await import('../src/worker.mjs'), R: await import('../src/modules/autopilot/run.mjs'), P: await import('../src/modules/autopilot/plan.mjs'),
    X: await import('../src/modules/autopilot/words.mjs'), AI: await import('../src/modules/ai.mjs'), D: await import('../src/db.mjs'),
  }
  const renderer = (await import('../src/modules/creative/renderer.mjs')).rendererFrom()
  const w = { env, ai, rr, graph, db, ins, renderer, config, encrypt, ...m, timeZone }
  w.now = () => new Date()
  w.set = async (t) => { mock.timers.setTime(+new Date(t)); await env.setClock(new Date(t)) }
  w.skip = (ms) => w.set(Date.now() + ms)

  /** One workspace, ready to be switched on. */
  w.workspace = async (name, igId, { products = flavours, language: lang = language, scenes = 3 } = {}) => {
    const c = env.client()
    const org = (await signup(c, `owner@${name}.test`, name)).org.id
    await db`update orgs set timezone = ${timeZone}, weekly_report = false where id = ${org}`
    await c.put('/api/v1/brand/look', { companyLine: 'Test Foods', colour: '#2E7D32', language: lang })
    await db`update brands set name = 'Munchi', cta = 'Order at munchi.test' where org_id = ${org}`
    const made = []
    const photo = async (title, answer) => {
      ai.answers['Sort one photo'] = () => ({ packWords: '', x: 50, y: 40, product: 0, ...answer })
      const f = (await c.raw('POST', `/api/v1/assets/upload?title=${encodeURIComponent(title)}`, JPEG, { 'content-type': 'image/jpeg' })).data
      await m.J.drain(env.sql, { photo: (s, j) => m.I.processPhoto(s, j, { renderer, cutout: async () => ({ png: PNG, width: 800, height: 1300, note: null }), call: (o) => m.AI.complete(s, j.org_id, o) }) }, { limit: 20 })
      return f
    }
    for (const [i, flavour] of products.entries()) {
      const p = (await c.post('/api/v1/products', { name: 'Crunchy Makhana', flavour, colour: '#2E7D32' })).data
      const f = await photo(flavour, { shot: 'pack_front', product: i + 1, packWords: `CRUNCHY MAKHANA ${flavour}`.toUpperCase() })
      const ok = await c.post(`/api/v1/creative/photos/${f.id}/cutout`, { approve: true })
      if (ok.status !== 200) throw Error('cutout: ' + JSON.stringify(ok.data))
      made.push(p)
    }
    for (let i = 0; i < scenes; i++) await photo('Scene ' + i, { shot: ['use', 'bowl', 'occasion'][i % 3] })
    const channel = await ins('channels', { org_id: org, platform: 'instagram', handle: name, external_id: igId, credentials: encrypt({ id: igId, token: 'x', version: 'v24.0' }) })
    if (replies) for (const intent of ['price', 'where_to_buy', 'thanks']) await c.put(`/api/v1/automation/templates/comment/${intent}`, { body: `Thank you! (${intent})`, enabled: true })
    return { c, org, channel, products: made, ig: instagramMock(graph, { id: igId, username: name }), on: (o = {}) => c.put('/api/v1/autopilot', { confirm: true, perDay: 1, replies: true, ...o }) }
  }
  /** Runs something with Relay at a public address, as it has to be for Instagram to fetch files. */
  const local = { publicUrl: config.publicUrl, secureCookies: config.secureCookies }
  let online = 0
  w.online = async (fn) => {
    if (!online++) Object.assign(config, { publicUrl: new URL('https://relay.test/'), secureCookies: true })
    try { return await fn() } finally { if (!--online) Object.assign(config, local) }
  }
  w.draw = async (limit = 5, sql = env.sql) => { await m.F.sweepCreatives(sql); return m.J.drain(sql, { creative: (s, j) => m.F.processCreative(s, j, { renderer, call: (o) => m.AI.complete(s, j.org_id, o) }) }, { limit }) }
  w.publish = (sql = env.sql) => w.online(async () => { const due = await m.W.claimDue(sql); await Promise.all(due.map((p) => m.W.publishOne(sql, p))); return due.length })
  w.pilot = (sql = env.sql) => m.W.runAutopilots(sql)
  /** One turn of the worker's loops that matter here, in the order they usually fall. */
  w.round = async ({ sync = false, insights = false, automation = Boolean(sync) } = {}) => {
    const out = await w.pilot()
    for (let i = 0; i < 6 && (await w.draw(10)); i++);
    await w.pilot()
    await w.publish()
    if (sync) await m.W.syncOrg(env.sql, out[0]?.org ?? sync)
    if (automation) await m.W.runAutomation(env.sql)
    if (insights) await m.W.runInsights(env.sql)
    return out
  }
  w.places = (org) => db`select *, day::text as day from autopilot_posts where org_id = ${org} order by autopilot_posts.day, n`
  w.posts = (org) => db`select * from posts where org_id = ${org} order by scheduled_at`
  let next = 100
  /**
   * A workspace of its own for one test, signed unless sign is null. The others are switched off and emptied, so
   * a round is only about this one, and everything outside works again.
   */
  w.fresh = async (o = {}, sign = { perDay: 1 }) => {
    await db`update automation_policies set mode = 'off'`
    await db`delete from autopilot_posts`
    await db`delete from rate_buckets`
    await db`delete from posts where status <> 'published'`
    ai.status = rr.status = 200
    rr.problems = () => []
    ai.answers['Take a last look'] = () => ({ problems: [] })
    const a = await w.workspace('t' + ++next, String(next), o)
    if (sign) {
      const r = await a.on(sign)
      assert.equal(r.status, 200, JSON.stringify(r.data))
    }
    return Object.assign(a, {
      n: next,
      places: () => w.places(a.org),
      posts: () => w.posts(a.org),
      brief: async () => (await w.places(a.org)).map((x) => [x.day.slice(8), x.n, x.status, x.kind].join(' ')),
      page: async () => (await a.c.get('/api/v1/autopilot')).data,
      policy: async () => (await db`select p.*, a.trip_kind, a.resume_at from automation_policies p join autopilot a on a.org_id = p.org_id where p.org_id = ${a.org} and p.action = 'autopilot'`)[0],
      /** Lets hours pass, a round every `step` minutes. */
      run: async (hours, { step = 30, ...round } = {}) => {
        for (let t = 0; t < hours * 60; t += step) {
          await w.skip(step * MIN)
          for (const x of await w.round(round)) assert.equal(x.error, undefined)
        }
      },
    })
  }
  /** Half past midnight of the next day in Kolkata. */
  w.midnight = () => w.set(new Date(Math.ceil((Date.now() + 5.5 * HOUR) / DAY) * DAY - 5.5 * HOUR + 30 * MIN))
  w.close = async () => {
    if (clock) mock.timers.reset()
    globalThis.fetch = realFetch
    await env.close()
    ai.close()
    rr.close()
  }
  return w
}

/** A time as a clock in Kolkata shows it, and its date there. */
export const kolkata = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(d)
export const dayOf = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d)
