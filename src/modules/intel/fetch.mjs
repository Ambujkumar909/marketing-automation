// Fetches one media file named by a platform API, defensively. The URL comes from a third party,
// so every hop is checked: https only, port 443, a host allow-list per platform, every resolved
// address public (checked inside the socket's own lookup, so DNS rebinding cannot swap it),
// at most 3 redirects (each re-checked), a size cap enforced while streaming, a content type
// that must match the file's magic bytes, and one overall timeout.
import { request as httpsRequest } from 'node:https'
import { request as httpRequest } from 'node:http'
import { lookup as dnsLookup } from 'node:dns'
import { BlockList, isIP } from 'node:net'

export class FetchRefused extends Error {
  constructor(reason) {
    super(reason)
    this.reason = reason
  }
}

// Hosts each platform serves media from. Mastodon media live on each instance (or its CDN), so
// any public host is accepted there; the address check still applies.
const HOSTS = {
  instagram: [/\.cdninstagram\.com$/, /\.fbcdn\.net$/],
  facebook: [/\.fbcdn\.net$/],
  threads: [/\.cdninstagram\.com$/, /\.fbcdn\.net$/],
  bluesky: [/^cdn\.bsky\.app$/, /^video\.(cdn\.)?bsky\.app$/],
  mastodon: [/^[a-z0-9.-]+\.[a-z]{2,}$/],
}

export const LIMITS = { image: 8 * 1024 * 1024, video: 50 * 1024 * 1024, redirects: 3, timeoutMs: 30_000, videoTimeoutMs: 90_000 }
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

const blocked = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
])
  blocked.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001:db8::', 32],
  ['100::', 64], ['2001::', 23],
])
  blocked.addSubnet(net, bits, 'ipv6')

// True only for globally routable unicast addresses. IPv4-mapped and NAT64 IPv6 forms are
// unwrapped so ::ffff:127.0.0.1 cannot slip through.
export function isPublicAddress(ip) {
  const family = isIP(ip)
  if (family === 4) return !blocked.check(ip, 'ipv4')
  if (family !== 6) return false
  const lower = ip.toLowerCase()
  const mapped = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
  if (mapped) return isPublicAddress(mapped[1])
  const hexMapped = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower)
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16)
    const lo = parseInt(hexMapped[2], 16)
    return isPublicAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)
  }
  return !blocked.check(ip, 'ipv6')
}

// Validates a URL against the rules before any connection. Throws FetchRefused.
export function checkUrl(raw, platform, { insecure = false } = {}) {
  let u
  try {
    u = new URL(String(raw))
  } catch {
    throw new FetchRefused('not a URL')
  }
  if (u.username || u.password) throw new FetchRefused('credentials in URL')
  if (insecure) {
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new FetchRefused('scheme not allowed')
    return u
  }
  if (u.protocol !== 'https:') throw new FetchRefused('only https is allowed')
  if (u.port && u.port !== '443') throw new FetchRefused('port not allowed')
  const host = u.hostname.toLowerCase()
  if (isIP(host.replace(/^\[|\]$/g, ''))) throw new FetchRefused('IP literal hosts are not allowed')
  const rules = HOSTS[platform]
  if (!rules) throw new FetchRefused('unknown platform')
  if (!rules.some((r) => r.test(host))) throw new FetchRefused('host not on the allow-list')
  return u
}

// Recognises the file from its first bytes; the server's Content-Type is not trusted alone.
export function sniff(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return 'image/gif'
  return null
}

// Video files by their first bytes. HEIC and AVIF pictures share MP4's box layout, so their brands are refused.
export function sniffVideo(buf) {
  if (buf.length >= 12 && buf.toString('latin1', 4, 8) === 'ftyp') {
    const brand = buf.toString('latin1', 8, 12)
    if (/^(hei|hev|mif|msf|avi)/.test(brand)) return null
    return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4'
  }
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return 'video/webm'
  return null
}

function guardedLookup(resolve, insecure) {
  return (hostname, options, cb) => {
    resolve(hostname, { all: true, verbatim: true }, (err, addresses) => {
      if (err) return cb(err)
      const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: options?.family || 4 }]
      if (!list.length) return cb(new FetchRefused('host did not resolve'))
      if (!insecure && !list.every((a) => isPublicAddress(a.address))) return cb(new FetchRefused('host resolves to a private address'))
      if (options?.all) return cb(null, list)
      cb(null, list[0].address, list[0].family)
    })
  }
}

function once(url, { resolve, insecure, max, signal, accept }) {
  return new Promise((done, fail) => {
    const req = (url.protocol === 'http:' ? httpRequest : httpsRequest)(
      url,
      { method: 'GET', lookup: guardedLookup(resolve, insecure), signal, headers: { 'User-Agent': 'Relay/2', Accept: accept } },
      (res) => {
        const status = res.statusCode || 0
        if (status >= 300 && status < 400) {
          res.resume()
          return done({ redirect: res.headers.location || '' })
        }
        if (status !== 200) {
          res.resume()
          return fail(new FetchRefused(`status ${status}`))
        }
        const declared = Number(res.headers['content-length'])
        if (declared > max) {
          res.destroy()
          return fail(new FetchRefused('file too large'))
        }
        const chunks = []
        let size = 0
        res.on('data', (c) => {
          size += c.length
          if (size > max) {
            res.destroy()
            fail(new FetchRefused('file too large'))
          } else chunks.push(c)
        })
        res.on('end', () => done({ bytes: Buffer.concat(chunks), type: String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase() }))
        res.on('error', (e) => fail(e instanceof FetchRefused ? e : new FetchRefused('connection failed')))
      },
    )
    req.on('error', (e) => fail(e instanceof FetchRefused ? e : e?.name === 'AbortError' ? new FetchRefused('timed out') : new FetchRefused(e?.message?.includes('private') ? e.message : 'connection failed')))
    req.end()
  })
}

/**
 * Downloads one file. Returns { bytes, mime } or throws FetchRefused with a short reason.
 * Options exist for tests only: `insecure` allows http and private addresses; `resolve` replaces DNS.
 */
async function download(rawUrl, platform, { insecure = false, resolve = dnsLookup, max, timeoutMs, recognise, what, accept }) {
  const signal = AbortSignal.timeout(timeoutMs)
  let url = checkUrl(rawUrl, platform, { insecure })
  for (let hop = 0; hop <= LIMITS.redirects; hop++) {
    const r = await once(url, { resolve, insecure, max, signal, accept })
    if (r.redirect === undefined) {
      const mime = recognise(r.bytes)
      if (!mime) throw new FetchRefused(`not a supported ${what}`)
      if (r.type && r.type !== mime && !(r.type === 'image/jpg' && mime === 'image/jpeg') && r.type !== 'application/octet-stream' && r.type !== 'binary/octet-stream')
        throw new FetchRefused('content type does not match the file')
      return { bytes: r.bytes, mime }
    }
    if (!r.redirect) throw new FetchRefused('redirect without a location')
    url = checkUrl(new URL(r.redirect, url).href, platform, { insecure })
  }
  throw new FetchRefused('too many redirects')
}

export const fetchImage = (url, platform, opts = {}) =>
  download(url, platform, { max: LIMITS.image, timeoutMs: LIMITS.timeoutMs, recognise: sniff, what: 'image', accept: IMAGE_TYPES.join(', '), ...opts })

export const fetchVideo = (url, platform, opts = {}) =>
  download(url, platform, { max: LIMITS.video, timeoutMs: LIMITS.videoTimeoutMs, recognise: sniffVideo, what: 'video', accept: 'video/mp4, video/quicktime, video/webm', ...opts })
