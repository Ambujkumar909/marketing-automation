import { match, root } from '../contract.mjs'
import { readFileSync } from 'node:fs'
import { access } from './access.mjs'
import { checkInstagram } from './instagram.mjs'
import { readPhoto } from './photos.mjs'
const assets = new Map(
  [
    ['/', 'index.html', 'text/html; charset=utf-8'],
    ['/contract.mjs', 'contract.mjs', 'text/javascript; charset=utf-8'],
    ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
    ['/manrope.woff2', 'manrope.woff2', 'font/woff2'],
  ].map(([route, file, mime]) => [
    route,
    {
      mime,
      data: readFileSync(
        new URL(
          (file === 'contract.mjs' ? '../' : '../frontend/') + file,
          import.meta.url,
        ),
      ),
    },
  ]),
)
export function http({ port, store, state, capabilities, submit, inbox }) {
  const auth = access(store.db)
  let cached,
    revision = -1,
    queued = 0
  const windows = new Map()
  function limit(key, n) {
    const now = Date.now(),
      times = (windows.get(key) || []).filter((t) => t > now - 60000)
    if (times.length >= n) return true
    times.push(now)
    windows.set(key, times)
    return false
  }
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=()',
    )
    res.setHeader('Content-Type', 'application/json')
    const fail = (code, message) => {
      res.statusCode = code
      res.end(JSON.stringify({ error: message }))
    }
    try {
      if (
        !['127.0.0.1:' + port, 'localhost:' + port].includes(req.headers.host)
      )
        return fail(403, 'Local only')
      const path = req.url.startsWith(root) ? req.url.slice(root.length) : ''
      if (req.method === 'GET') {
        if (path === 'session')
          return res.end(
            JSON.stringify({
              authenticated: auth.allowed(req),
              setup: auth.setup(),
              requireCode: auth.setup() && !!process.env.SETUP_CODE,
            }),
          )
        if (req.url === '/health') {
          store.db.prepare('SELECT 1').get()
          return res.end('{"ok":true}')
        }
        const asset = assets.get(req.url)
        if (asset) {
          res.setHeader('Content-Type', asset.mime)
          return res.end(asset.data)
        }
      } else if (!['POST', 'PUT', 'DELETE'].includes(req.method))
        return fail(405, 'Invalid method')
      let body
      if (req.method !== 'GET') {
        if (
          req.headers.origin !== 'http://' + req.headers.host ||
          req.headers['content-type'] !== 'application/json'
        )
          return fail(400, 'Invalid origin or content type')
        if (path !== 'session' && !auth.allowed(req))
          return auth.deny(res, 401, 'Sign in')
        let raw = ''
        req.setEncoding('utf8')
        for await (const part of req) {
          raw += part
          if (Buffer.byteLength(raw) > 20000)
            return fail(413, 'Request too large')
        }
        try {
          body = JSON.parse(raw)
        } catch {
          return fail(400, 'Invalid JSON')
        }
        if (!body || typeof body !== 'object' || Array.isArray(body))
          return fail(400, 'Invalid request')
        if (path === 'session' && req.method === 'POST')
          return await auth.login(body, res)
        if (path === 'session' && req.method === 'DELETE' && auth.allowed(req))
          return auth.logout(req, res)
      }
      if (!auth.allowed(req)) return auth.deny(res, 401, 'Sign in')
      if (req.method === 'GET' && /^photos\/[a-f0-9]{64}$/.test(path)) {
        const bytes = readPhoto(path.slice(7))
        res.setHeader('Content-Type', 'image/jpeg')
        return res.end(bytes)
      }
      if (path === 'instagram/check' && req.method === 'POST') {
        if (limit('connection', 4)) return fail(429, 'Try again in one minute.')
        const result = await checkInstagram(body)
        return res.end(JSON.stringify(result))
      }
      if (req.method === 'GET' && path.startsWith('archive?')) {
        const q = new URL(req.url, 'http://localhost').searchParams
        if (q.has('brief'))
          return res.end(JSON.stringify(store.brief(Number(q.get('brief')))))
        return res.end(
          JSON.stringify(
            store.history(q.get('handle'), Number(q.get('offset'))),
          ),
        )
      }
      if (!body && path !== 'workspace') {
        const collections = {
          posts: 'queue',
          campaigns: 'campaigns',
          assets: 'assets',
          messages: 'messages',
          comments: 'comments',
          metrics: 'metrics',
          competitors: 'rivals',
          leads: 'leads',
          rules: 'rules',
          brand: 'brand',
        }
        if (!Object.hasOwn(collections, path)) return fail(404, 'Unknown route')
        return res.end(
          JSON.stringify(
            state[collections[path]] ?? (path === 'metrics' ? {} : []),
          ),
        )
      }
      if (body) {
        body = match(req.method, path, body)
        if (!body) return fail(404, 'Unknown route')
        const expected = req.headers['if-match']
        if (!expected) return fail(428, 'Refresh the workspace before saving')
        if (
          queued >= 8 ||
          limit('all', 100) ||
          ((['analyze', 'generate', 'editorial'].includes(body.op) ||
            body.writer === 'ai') &&
            limit('ai', 4)) ||
          (body.op === 'sync' && limit('sync', 2))
        )
          return fail(429, 'Busy. Retry in a minute.')
        queued++
        try {
          const applied = await submit(
            body,
            () => auth.allowed(req) && expected === '"' + store.version + '"',
          )
          if (!applied)
            return fail(
              412,
              'Workspace changed. Refresh and review before saving.',
            )
        } finally {
          queued--
        }
      }
      if (revision !== store.version) {
        cached = JSON.stringify({
          ...state,
          revision: store.version,
          ...capabilities(),
          inbox,
          archive: store.summaries(state),
        })
        revision = store.version
      }
      const tag = '"' + revision + '"'
      res.setHeader('ETag', tag)
      if (!body && req.headers['if-none-match'] === tag) {
        res.statusCode = 304
        return res.end()
      }
      res.end(cached)
    } catch (e) {
      const internal = e.code || e instanceof TypeError
      if (internal) console.error('Request failed', e.code || e.name)
      fail(
        internal ? 500 : 400,
        internal ? 'Operation failed. Check the server log.' : e.message,
      )
    }
  }
}
