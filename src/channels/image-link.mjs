import { createServer } from 'node:http'
import { get } from 'node:https'
import { isIPv4 } from 'node:net'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
async function verifyBytes(url, expected) {
  const host = new URL(url).hostname
  if (!/^[a-z0-9-]+\.trycloudflare\.com$/.test(host))
    throw Error('Invalid image hostname')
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
        family: 4,
        servername: host,
        lookup: (_, options, cb) => cb(null, answers, 4),
        signal: AbortSignal.timeout(7000),
      },
      (res) => {
        if (
          res.statusCode !== 200 ||
          res.headers['content-type'] !== 'image/jpeg'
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
export async function imageLink(payload) {
  const path = '/' + randomUUID() + '.jpg'
  const server = createServer((req, res) => {
    if (req.url !== path || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404)
      return res.end()
    }
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': payload.length,
      'Cache-Control': 'no-store, no-transform',
    })
    res.end(payload)
  })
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
    child.kill()
  }
  try {
    const host = await new Promise((resolve, reject) => {
      const fail = () => reject(Error('Temporary image link unavailable.'))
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
    while (Date.now() < until) {
      await wait(2500)
      if (await verifyBytes(host + path, payload).catch(() => false))
        return { url: host + path, close }
    }
    throw Error('Image could not be fetched. No post submitted.')
  } catch (e) {
    close()
    throw e
  }
}
