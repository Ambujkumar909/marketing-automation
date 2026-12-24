// The renderer: draws posts, measures photos and makes videos ready for Instagram. Relay sends a request over
// the private network and gets files back. This container has no internet, no database, no keys and no browser. One job runs at a time; a few may wait.
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { pack, unpack, TEMPLATES } from './shared.mjs'
import { render } from './render.mjs'
import { BadFile, TooSlow, readPhoto, readVideo } from './media.mjs'

const MB = 1024 * 1024
const LIMIT = { '/render': 90 * MB, '/photo': 20 * MB, '/video': 210 * MB }
const WAITING = 6

const work = {
  '/render': async (body) => {
    const { spec, files } = unpack(body)
    if (files.some((f) => typeof f.name !== 'string' || !['image/jpeg', 'image/png', 'image/webp'].includes(f.mime))) throw new BadFile('a file has an unknown type')
    const r = await render({ spec, files })
    return pack({ report: r.report }, [...r.files, { role: 'sheet', mime: 'image/jpeg', bytes: r.sheet }])
  },
  '/photo': async (body) => {
    const { small, ...facts } = await readPhoto(body)
    return pack(facts, [{ name: 'small', mime: 'image/jpeg', bytes: small }])
  },
  '/video': async (body) => {
    const { video, covers, ...facts } = await readVideo(body)
    return pack(facts, [{ name: 'video', mime: 'video/mp4', bytes: video }, ...covers.map((f, i) => ({ name: `cover-${i}`, mime: 'image/jpeg', at: f.at, bytes: f.jpeg }))])
  },
}

async function read(req, max) {
  if (Number(req.headers['content-length']) > max) throw Object.assign(new BadFile('the file is too large'), { status: 413 })
  const chunks = []
  let size = 0
  for await (const c of req) {
    if ((size += c.length) > max) throw Object.assign(new BadFile('the file is too large'), { status: 413 })
    chunks.push(c)
  }
  if (!size) throw new BadFile('nothing was sent')
  return Buffer.concat(chunks)
}

export function serve({ handlers = work } = {}) {
  let last = Promise.resolve()
  let queued = 0
  const json = (res, status, body) => {
    const b = Buffer.from(JSON.stringify(body))
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': b.length })
    res.end(b)
  }
  const server = createServer({ requestTimeout: 300_000 }, async (req, res) => {
    const started = performance.now()
    let status = 200
    if (req.method === 'GET' && req.url === '/health') return json(res, 200, { ok: true, templates: Object.fromEntries(Object.entries(TEMPLATES).map(([k, t]) => [k, t.version])) })
    try {
      const job = req.method === 'POST' && Object.hasOwn(handlers, req.url) ? handlers[req.url] : null
      if (!job) throw Object.assign(new BadFile('not found'), { status: 404 })
      if (queued >= WAITING) throw Object.assign(new BadFile('busy'), { status: 503 })
      queued++
      try {
        // The body arrives while others are drawn, so a slow upload never holds up the queue.
        const body = await read(req, LIMIT[req.url] ?? 90 * MB)
        const mine = last.then(() => (res.destroyed ? null : job(body)))
        last = mine.catch(() => {})
        const out = await mine
        if (!out) return
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': out.length })
        res.end(out)
      } finally {
        queued--
      }
    } catch (e) {
      status = e.status || (e instanceof BadFile || e instanceof RangeError ? 400 : e instanceof TooSlow ? 504 : 500)
      if (status === 500 || e.detail) console.log(JSON.stringify({ renderer: true, level: 'error', path: req.url, error: e.message, detail: e.detail }))
      if (!res.headersSent) {
        if (status === 413 || status === 503) res.setHeader('Connection', 'close')
        json(res, status, { error: status === 500 ? 'the renderer failed' : e.message })
      } else res.destroy()
    } finally {
      console.log(JSON.stringify({ renderer: true, path: req.url?.slice(0, 40), status, ms: Math.round(performance.now() - started) }))
    }
  })
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = serve()
  server.listen(Number(process.env.PORT || 8091), '0.0.0.0', () => console.log(JSON.stringify({ renderer: true, listening: Number(process.env.PORT || 8091) })))
  for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => server.close(() => process.exit(0)) && setTimeout(() => process.exit(0), 5000).unref())
}
