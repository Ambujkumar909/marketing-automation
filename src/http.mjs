import { randomUUID, createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { brotliCompressSync, gzipSync, brotliCompress, gzip, constants as z } from 'node:zlib'
import { promisify } from 'node:util'

import { config } from './config.mjs'
import { limited, limitedShared } from './security.mjs'

const brAsync = promisify(brotliCompress)
const gzAsync = promisify(gzip)

export class AppError extends Error {
  constructor(status, code, message, fields) {
    super(message)
    this.status = status
    this.code = code
    this.fields = fields
  }
}
export const bad = (message, fields) => new AppError(400, 'invalid_request', message, fields)
export const notFound = (what = 'Resource') => new AppError(404, 'not_found', `${what} not found.`)
export const forbidden = (message = 'You do not have permission to do this.') =>
  new AppError(403, 'forbidden', message)
export const conflict = (message) => new AppError(409, 'conflict', message)

// Validation helpers for request bodies. Each throws a 400 naming the field.
// Any IANA name ICU resolves, including current aliases such as Asia/Kolkata and Europe/Kyiv.
export function validZone(z) {
  if (typeof z !== 'string' || z.length > 64) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: z })
    return true
  } catch {
    return false
  }
}

export const v = {
  str(body, k, { min = 1, max = 1000, optional = false, label = k } = {}) {
    const x = body[k]
    if (x == null || x === '') {
      if (optional) return null
      throw bad(`${label} is required.`, { [k]: 'required' })
    }
    if (typeof x !== 'string') throw bad(`${label} must be text.`, { [k]: 'type' })
    const s = x.trim()
    if (s.length < min || s.length > max)
      throw bad(`${label} must be ${min}–${max} characters.`, { [k]: 'length' })
    return s
  },
  oneOf(body, k, list, { optional = false, label = k } = {}) {
    const x = body[k]
    if (x == null && optional) return null
    if (!list.includes(x)) throw bad(`Choose a valid ${label}.`, { [k]: 'choice' })
    return x
  },
  num(body, k, { min = 0, max = 1e12, int = false, optional = false, label = k } = {}) {
    const x = body[k]
    if ((x == null || x === '') && optional) return null
    const n = typeof x === 'string' ? Number(x) : x
    if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n)))
      throw bad(`${label} must be a number between ${min} and ${max}.`, { [k]: 'number' })
    return n
  },
  bool(body, k, { optional = false } = {}) {
    const x = body[k]
    if (x == null && optional) return null
    if (typeof x !== 'boolean') throw bad(`${k} must be true or false.`, { [k]: 'type' })
    return x
  },
  uuid(x, label = 'id') {
    if (typeof x !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x))
      throw bad(`Invalid ${label}.`)
    return x.toLowerCase()
  },
  date(body, k, { optional = false, future = false, label = k } = {}) {
    const x = body[k]
    if ((x == null || x === '') && optional) return null
    const t = new Date(x)
    if (typeof x !== 'string' || Number.isNaN(t.getTime())) throw bad(`${label} must be a date.`, { [k]: 'date' })
    if (future && t.getTime() <= Date.now()) throw bad(`${label} must be in the future.`, { [k]: 'future' })
    return t
  },
  https(body, k, { optional = false, label = k } = {}) {
    const s = v.str(body, k, { max: 2048, optional, label })
    if (s == null) return null
    let u
    try {
      u = new URL(s)
    } catch {
      throw bad(`${label} must be a valid URL.`, { [k]: 'url' })
    }
    if (u.protocol !== 'https:' || u.username || u.password)
      throw bad(`${label} must be a public https:// address.`, { [k]: 'url' })
    return u.href
  },
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
}
// Static files are compressed once at startup. Fingerprinted URLs are cached for a year.
function loadStatic() {
  const dir = new URL('../web/', import.meta.url)
  const files = new Map()
  const build = createHash('sha256')
  for (const name of readdirSync(dir).sort()) {
    const ext = name.slice(name.lastIndexOf('.'))
    if (!MIME[ext]) continue
    const raw = readFileSync(new URL(name, dir))
    build.update(name).update(raw)
    files.set('/' + name, { raw, mime: MIME[ext] })
  }
  // One build id for every asset: a module and its importers always invalidate together, so
  // immutable caching can never pair a fresh file with a stale dependency.
  const v = build.digest('hex').slice(0, 12)
  for (const [name, f] of files)
    if (/\.(html|js|css)$/.test(name))
      f.raw = Buffer.from(f.raw.toString('utf8').replace(/(["'(]\.?\/[\w.-]+\.(?:js|css|woff2|svg|webmanifest|png))(?=["')])/g, (m, p) => (files.has(p.replace(/^["'(]\.?/, '')) ? `${p}?v=${v}` : m)))
  for (const f of files.values()) {
    f.etag = '"' + createHash('sha256').update(f.raw).digest('base64url').slice(0, 16) + '"'
    if (/text|javascript|svg|json/.test(f.mime)) {
      f.br = brotliCompressSync(f.raw, { params: { [z.BROTLI_PARAM_QUALITY]: 11 } })
      f.gz = gzipSync(f.raw, { level: 9 })
    }
  }
  return files
}

function encoding(req) {
  const a = req.headers['accept-encoding'] || ''
  return /\bbr\b/.test(a) ? 'br' : /\bgzip\b/.test(a) ? 'gzip' : null
}

function securityHeaders(res) {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  )
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
  if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains')
}

export function clientIp(req) {
  // Only trust the proxy header when explicitly configured.
  if (process.env.TRUST_PROXY === '1') {
    const f = req.headers['x-forwarded-for']
    if (f) return f.split(',')[0].trim()
  }
  return req.socket.remoteAddress?.replace(/^::ffff:/, '') || null
}

function tooMany(res, wait, message) {
  res.setHeader('Retry-After', wait)
  return new AppError(429, 'rate_limited', message.replace('{s}', wait === 1 ? '1 second' : wait + ' seconds'))
}

export function createApp({ authenticate, sql }) {
  const routes = []
  const files = loadStatic()

  function route(method, path, opts, handler) {
    if (typeof opts === 'function') [handler, opts] = [opts, {}]
    const keys = []
    const re = new RegExp(
      '^' +
        path.replace(/:(\w+)/g, (_, k) => {
          keys.push(k)
          return '([^/]+)'
        }) +
        '$',
    )
    routes.push({ method, re, keys, opts, handler })
  }

  async function readBody(req, max) {
    // Refuse a declared oversize body before reading any of it.
    if (Number(req.headers['content-length']) > max) throw new AppError(413, 'too_large', 'Request body is too large.')
    const chunks = []
    let size = 0
    for await (const c of req) {
      size += c.length
      if (size > max) throw new AppError(413, 'too_large', 'Request body is too large.')
      chunks.push(c)
    }
    return Buffer.concat(chunks)
  }

  async function* metered(req, max) {
    if (Number(req.headers['content-length']) > max) throw new AppError(413, 'too_large', 'The file is too large.')
    let size = 0
    for await (const c of req) {
      if ((size += c.length) > max) throw new AppError(413, 'too_large', 'The file is too large.')
      yield c
    }
  }

  async function send(req, res, status, payload, { etag = false } = {}) {
    let body = Buffer.from(JSON.stringify(payload))
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Vary', 'Accept-Encoding, Cookie')
    // Workspace data: never stored by shared caches (proxies, tunnels, CDNs); browsers revalidate by ETag.
    if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control', 'private, no-cache')
    if (etag && status === 200) {
      const tag = 'W/"' + createHash('sha1').update(body).digest('base64url') + '"'
      res.setHeader('ETag', tag)
      if (req.headers['if-none-match'] === tag) {
        res.statusCode = 304
        return res.end()
      }
    }
    const enc = body.length > 1024 ? encoding(req) : null
    if (enc) {
      body = enc === 'br' ? await brAsync(body, { params: { [z.BROTLI_PARAM_QUALITY]: 5 } }) : await gzAsync(body)
      res.setHeader('Content-Encoding', enc)
    }
    res.statusCode = status
    res.setHeader('Content-Length', body.length)
    res.end(body)
  }

  function serveStatic(req, res, url) {
    let f = files.get(url.pathname)
    const spa = !f && !url.pathname.startsWith('/api/') && !url.pathname.includes('.')
    if (spa) f = files.get('/index.html')
    if (!f) return false
    res.setHeader('Content-Type', f.mime)
    res.setHeader(
      'Cache-Control',
      url.searchParams.has('v') && f !== files.get('/index.html') ? 'public, max-age=31536000, immutable' : 'no-cache',
    )
    res.setHeader('ETag', f.etag)
    res.setHeader('Vary', 'Accept-Encoding')
    if (req.headers['if-none-match'] === f.etag) {
      res.statusCode = 304
      res.end()
      return true
    }
    const enc = f.br && encoding(req)
    const body = enc === 'br' ? f.br : enc === 'gzip' ? f.gz : f.raw
    if (enc) res.setHeader('Content-Encoding', enc)
    res.setHeader('Content-Length', body.length)
    res.end(req.method === 'HEAD' ? undefined : body)
    return true
  }

  async function handle(req, res) {
    const started = performance.now()
    const requestId = randomUUID()
    res.setHeader('X-Request-Id', requestId)
    securityHeaders(res)
    let ctx = { requestId }
    try {
      if (!config.allowedHosts.has(req.headers.host))
        throw new AppError(421, 'bad_host', 'Relay is not available at this address.')
      const url = new URL(req.url, config.origin)
      if (url.pathname === '/health') {
        // Readiness: the process is up and the database answers within two seconds.
        const ok = !sql || (await Promise.race([sql`select 1`.then(() => true), new Promise((r) => setTimeout(r, 2000, false))]).catch(() => false))
        return await send(req, res, ok ? 200 : 503, { ok })
      }
      if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/media/')) {
        if ((req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, url)) return
        throw notFound('Page')
      }
      const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname))
      if (!r) {
        const any = routes.some((x) => x.re.test(url.pathname))
        throw any ? new AppError(405, 'method_not_allowed', 'Method not allowed.') : notFound('Endpoint')
      }
      const m = r.re.exec(url.pathname)
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]))
      const ip = clientIp(req)
      ctx = {
        req,
        res,
        requestId,
        params,
        query: url.searchParams,
        ip,
        ua: (req.headers['user-agent'] || '').slice(0, 300),
      }
      let wait = limited('ip:' + ip, 600, 60_000)
      if (wait) throw tooMany(res, wait, 'Too many requests from this network. Try again in {s}.')
      if (r.opts.limit) {
        const [name, max, win] = r.opts.limit
        wait = sql ? await limitedShared(sql, name + ':' + ip, max, win) : limited(name + ':' + ip, max, win)
        if (wait) throw tooMany(res, wait, 'Too many attempts. Try again in {s}.')
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        // CSRF: state changes must come from our own origin with a JSON (or explicit upload) body.
        if (!r.opts.public && !config.origins.has(req.headers.origin))
          throw new AppError(403, 'bad_origin', 'This request was blocked for security. Reload the page and try again.')
        const type = (req.headers['content-type'] || '').split(';')[0]
        if (r.opts.stream) {
          // Large files are handed on as they arrive, after sign-in is checked, and never held here.
          ctx.contentType = type
          ctx.stream = () => metered(req, r.opts.stream)
        } else if (r.opts.upload) {
          ctx.raw = await readBody(req, r.opts.upload)
          ctx.contentType = type
        } else {
          const raw = await readBody(req, r.opts.maxBody || 64 * 1024)
          if (raw.length && type !== 'application/json')
            throw new AppError(415, 'unsupported_media_type', 'Send JSON with Content-Type application/json.')
          try {
            ctx.body = raw.length ? JSON.parse(raw) : {}
          } catch {
            throw bad('Request body is not valid JSON.')
          }
          if (!ctx.body || typeof ctx.body !== 'object' || Array.isArray(ctx.body))
            throw bad('Request body must be a JSON object.')
        }
      }
      if (r.opts.auth !== false) await authenticate(ctx, r.opts)
      if (!r.opts.limit && ctx.user) {
        wait = limited('user:' + ctx.user.id, 600, 60_000)
        if (wait) throw tooMany(res, wait, 'Slow down. Try again in {s}.')
      }
      const result = await r.handler(ctx)
      if (res.writableEnded) return
      if (result === undefined) {
        res.statusCode = 204
        return res.end()
      }
      await send(req, res, res.statusCode || 200, result, { etag: req.method === "GET" })
    } catch (e) {
      let err = e
      if (e?.code === '23505') err = conflict('This already exists.')
      else if (e?.code === '22P02' || e?.code === '23514') err = bad('Some values are not valid.')
      else if (e?.code === '23503') err = bad('A referenced item no longer exists.')
      // Text Postgres cannot store (a NUL character, say) is the client's input, not our failure.
      else if (e?.code === '22021' || e?.code === '22P05') err = bad('Some text contains characters that cannot be saved.')
      if (!(err instanceof AppError)) {
        console.error(JSON.stringify({ level: 'error', requestId, error: e?.message, stack: e?.stack?.split('\n')[1]?.trim() }))
        // Database unreachable or restarting: temporary, so say so and let clients retry.
        err = ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ETIMEDOUT', 'CONNECT_TIMEOUT', 'CONNECTION_CLOSED', 'CONNECTION_ENDED', '57P01', '57P03'].includes(e?.code)
          ? new AppError(503, 'unavailable', 'The service is briefly unavailable. Try again in a moment.')
          : new AppError(500, 'internal', 'Something went wrong on our side. Reference ' + requestId.slice(0, 8) + '.')
      }
      // The rest of an oversize body is never read, so this connection cannot be reused.
      if ((err.status === 413 || (ctx.stream && !req.readableEnded)) && !res.headersSent) res.setHeader('Connection', 'close')
      if (!res.headersSent)
        await send(req, res, err.status, {
          error: { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}) },
          requestId,
        })
      else res.end()
    } finally {
      if (!req.url.startsWith('/health'))
        console.log(
          JSON.stringify({
            t: new Date().toISOString(),
            id: requestId,
            m: req.method,
            p: req.url.split('?')[0],
            s: res.statusCode,
            ms: Math.round(performance.now() - started),
            u: ctx.user?.id,
          }),
        )
    }
  }

  return { route, handle, send }
}
