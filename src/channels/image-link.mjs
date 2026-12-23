// A short-lived public address for the files of one post, so Instagram can fetch them when Relay runs
// without HTTPS. One tunnel serves every file of the post, each under its own unguessable name.
import { createServer } from 'node:http'
import { get } from 'node:https'
import { isIPv4 } from 'node:net'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
const EXT = { 'image/jpeg': '.jpg', 'video/mp4': '.mp4' }
const PROBE = 256 * 1024 // a long clip is checked by its first part

/** The byte range asked for, or null for the whole file, or false when it cannot be met. */
export function byteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '')
  if (!m || (!m[1] && !m[2])) return null
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  return from <= to && from < size ? { from, to } : false
}

async function verifyBytes(url, { bytes, mime }) {
  const part = bytes.length > PROBE ? { range: `bytes=0-${PROBE - 1}` } : null
  const expected = part ? bytes.subarray(0, PROBE) : bytes
  const host = new URL(url).hostname
  if (!/^[a-z0-9-]+\.trycloudflare\.com$/.test(host))
    throw Error('Invalid file hostname')
  const answers = await Promise.any(
    ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve'].map(
      async (resolver) => {
        const response = await fetch(resolver + '?type=A&name=' + host, {
          headers: { accept: 'application/dns-json' },
          signal: AbortSignal.timeout(4000),
        })
        const a = (await response.json()).Answer?.find(
          (row) => row.type === 1 && isIPv4(row.data),
        )
        if (!a) throw Error('DNS pending')
        return a.data
      },
    ),
  )
  return new Promise((resolve) => {
    const req = get(
      url,
      {
        agent: false,
        headers: part || {},
        family: 4,
        servername: host,
        lookup: (_, options, cb) => cb(null, answers, 4),
        signal: AbortSignal.timeout(7000),
      },
      (res) => {
        if (
          res.statusCode !== (part ? 206 : 200) ||
          res.headers['content-type'] !== mime
        ) {
          res.destroy()
          return resolve(false)
        }
        let size = 0
        res.on('data', (chunk) => {
          if (!expected.subarray(size, size + chunk.length).equals(chunk)) {
            res.destroy()
            resolve(false)
          }
          size += chunk.length
        })
        res.on('end', () => resolve(size === expected.length))
        res.on('error', () => resolve(false))
      },
    )
    req.on('error', () => resolve(false))
  })
}
/** The local side of the tunnel: GET and HEAD, whole files or ranges, nothing else. */
export function fileServer(files) {
  const byPath = new Map(files.map((f) => ['/' + randomUUID() + (EXT[f.mime] || ''), f]))
  const server = createServer((req, res) => {
    const f = byPath.get(req.url)
    if (!f || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404)
      return res.end()
    }
    const size = f.bytes.length
    const r = byteRange(req.headers.range, size)
    if (r === false) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` })
      return res.end()
    }
    const body = r ? f.bytes.subarray(r.from, r.to + 1) : f.bytes
    res.writeHead(r ? 206 : 200, {
      'Content-Type': f.mime,
      'Content-Length': body.length,
      'Accept-Ranges': 'bytes',
      ...(r ? { 'Content-Range': `bytes ${r.from}-${r.to}/${size}` } : {}),
      'Cache-Control': 'no-store, no-transform',
    })
    res.end(req.method === 'HEAD' ? undefined : body)
  })
  return { server, paths: [...byPath.keys()] }
}

/** files: [{ mime, bytes }]. Returns { urls, close } in the same order, once every one can be fetched. */
export async function fileLinks(files) {
  if (files.some((f) => !EXT[f.mime])) throw Error('Only JPEG and MP4 files can be shared.')
  const { server, paths } = fileServer(files)
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  )
  const child = spawn(
    'cloudflared',
    [
      'tunnel',
      '--no-autoupdate',
      '--protocol',
      'http2',
      '--url',
      'http://127.0.0.1:' + server.address().port,
    ],
    {
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        SystemRoot: process.env.SystemRoot,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  )
  const close = () => {
    server.close()
    server.closeAllConnections()
    child.kill()
  }
  try {
    const host = await new Promise((resolve, reject) => {
      const fail = () => reject(Error('Temporary file link unavailable.'))
      const timer = setTimeout(fail, 25000)
      child.once('error', fail).once('exit', fail)
      child.stderr.on('data', (chunk) => {
        const match = String(chunk).match(
          /https:\/\/[a-z0-9-]+\.trycloudflare\.com/,
        )
        if (match) {
          clearTimeout(timer)
          resolve(match[0])
        }
      })
    })
    const until = Date.now() + 60000
    const urls = paths.map((p) => host + p)
    let left = files.map((f, i) => ({ f, url: urls[i] }))
    while (Date.now() < until) {
      await wait(2500)
      const ok = await Promise.all(left.map((x) => verifyBytes(x.url, x.f).catch(() => false)))
      left = left.filter((_, i) => !ok[i])
      if (!left.length) return { urls, close }
    }
    throw Error('The files could not be fetched. No post submitted.')
  } catch (e) {
    close()
    throw e
  }
}
