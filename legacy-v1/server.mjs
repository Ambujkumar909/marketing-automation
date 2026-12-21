import { storage } from './modules/storage.mjs'
import { importPhotos } from './modules/photos.mjs'
import { http } from './modules/http.mjs'
import { automation } from './modules/automation.mjs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { instagram } from './modules/instagram.mjs'
import { prepare, record, capture, capabilities } from './modules/campaigns.mjs'
if (import.meta.main) {
  try {
    process.loadEnvFile(
      process.env.RELAY_CONFIG || new URL('./.env', import.meta.url),
    )
  } catch (e) {
    if (process.env.RELAY_CONFIG || e.code !== 'ENOENT') throw e
  }
}
const env = process.env,
  port = Number(env.PORT || 4173)
const live = env.MODE === 'live',
  id = env.IG_ID
if (
  live &&
  (!/^\d+$/.test(id) || !env.IG_TOKEN || !/^v\d+\.\d+$/.test(env.GRAPH_VERSION))
)
  throw Error('Configure IG_ID, IG_TOKEN and GRAPH_VERSION')
const provider = live
  ? instagram({
      id,
      token: env.IG_TOKEN,
      version: env.GRAPH_VERSION,
      dmToken: env.DM_TOKEN,
      pageId: env.FB_PAGE_ID,
    })
  : null
const key = live ? 'instagram:' + id : 'demo'
const hour = 3600000,
  now = Date.now()
function sample(name, n) {
  return {
    name,
    followers: 8430 + n * 1560,
    updated: now,
    posts: Array.from({ length: 14 }, (_, i) => ({
      caption: [
        'A morning in the roasting room',
        'Three ways to brew a sweeter cup',
        'Meet our growers in Coorg',
        'Which blend would you choose?',
      ][i % 4],
      likes:
        [214, 521, 321, 172, 445, 612, 303, 118, 420, 581, 320, 290, 460, 387][
          (i + n) % 14
        ] +
        n * 20,
      comments: 9 + i,
      type: i % 2 ? 'VIDEO' : 'IMAGE',
      time: now - (i * 2 + 1) * 24 * hour,
    })),
  }
}

const store = storage(
  env.DB_FILE || fileURLToPath(new URL('./studio.sqlite', import.meta.url)),
  key,
)
const state = store.read() || {
  live,
  paused: live,
  ...(live
    ? {
        brand: { name: env.BRAND_NAME || '', voice: '', cta: '', audience: '' },
      }
    : {}),
  profile: live ? null : sample('embercoffee', 0),
  rivals: live ? [] : [sample('dailygrind', 1), sample('slowbrew', 2)],
  queue: live
    ? []
    : [
        'New roast • Monsoon blend',
        'Behind the scenes at the café',
        'Sunday brew guide',
      ].map((caption, i) => ({
        caption,
        id: randomUUID(),
        type: i === 1 ? 'Reel' : 'Photo',
        time: now + (i * 24 + 3) * hour,
        status: 'Scheduled',
      })),
  messages: live
    ? []
    : [
        'Do you offer shipping?',
        'Can I order a gift box?',
        'What grind works for cold brew?',
      ].map((body, i) => ({
        body,
        id: randomUUID(),
        name: ['maya', 'alex', 'rhea'][i],
        time: now - (i + 1) * hour,
      })),
  rules: [],
  started: now,
}

const save = () => store.save(state)
prepare(state)
if (live) {
  importPhotos(state, env.PHOTO_DIR)
  if (!state.initializedHandles) {
    state.seedHandles = (env.TRACK_HANDLES || '')
      .split(',')
      .filter(
        (h) =>
          /^[a-zA-Z0-9._]{1,30}$/.test(h) &&
          !state.rivals.some((r) => r.name === h),
      )
      .slice(0, Math.max(0, 10 - state.rivals.length))
    state.initializedHandles = true
  }
}
if (!live)
  for (const p of state.queue) {
    if (p.caption === 'New roast â€¢ Monsoon blend')
      p.caption = 'New roast • Monsoon blend'
    if (p.caption === 'Behind the scenes at the cafÃ©')
      p.caption = 'Behind the scenes at the café'
  }
for (const p of state.queue)
  if (p.status === 'Publishing') p.status = 'Verify on platform'
if (!state.history.length) record(state)
for (const m of state.messages)
  if (!state.leads.some((l) => l.key === (m.user || m.name))) capture(state, m)
save()

const worker = automation({
  state,
  live,
  provider,
  save,
  sample,
  env,
  research: () => store.summaries(state).accounts,
})
export const handler = http({
  port,
  store,
  state,
  capabilities,
  submit: worker.submit,
  inbox: !live || env.INBOX === 'on',
})
if (import.meta.main) {
  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 10000 },
    handler,
  )
  server.listen(port, env.CONTAINER === '1' ? '0.0.0.0' : '127.0.0.1', () => {
    console.log('Relay listening on ' + port)
    const stop = worker.start()
    const shutdown = async () => {
      const closed = new Promise((resolve) => server.close(resolve))
      await Promise.all([closed, stop()])
      store.db.close()
    }
    process.once('SIGTERM', shutdown)
    process.once('SIGINT', shutdown)
  })
}
