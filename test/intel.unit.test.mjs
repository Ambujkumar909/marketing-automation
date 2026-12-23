// Competitor intelligence, phase 1: pure functions and the guarded media fetch. No database.
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
// Some modules read server configuration on import; give them throwaway values.
process.env.APP_SECRET ||= randomBytes(32).toString('base64')
process.env.DATABASE_URL ||= 'postgres://unused@127.0.0.1:1/unused'
const { isPublicAddress, checkUrl, sniff, fetchImage, FetchRefused, LIMITS } = await import('../src/modules/intel/fetch.mjs')
const { normalize, cosine, mean, toSql, fromSql, embedderFrom, SPACES } = await import('../src/modules/intel/embed.mjs')
const { capturePlan, captureLevel, retentionHours } = await import('../src/modules/intel/capture.mjs')
const { igMedia, bskyMedia, mastoMedia } = await import('../src/channels/index.mjs')
const { backoffMinutes } = await import('../src/jobs.mjs')

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
export const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(64)])

// Small deterministic PRNG so property tests are repeatable.
function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

describe('isPublicAddress', () => {
  const cases = [
    ['8.8.8.8', true], ['157.240.1.35', true], ['2a03:2880:f12f:83:face:b00c:0:25de', true],
    ['127.0.0.1', false], ['10.1.2.3', false], ['172.16.0.1', false], ['172.31.255.255', false], ['172.32.0.1', true],
    ['192.168.1.1', false], ['169.254.169.254', false], ['100.64.0.1', false], ['0.0.0.0', false], ['224.0.0.1', false],
    ['255.255.255.255', false], ['198.18.0.1', false], ['::1', false], ['::', false], ['fe80::1', false], ['fd00::1', false],
    ['::ffff:127.0.0.1', false], ['::ffff:10.0.0.1', false], ['::ffff:7f00:1', false], ['64:ff9b::10.0.0.1', false],
    ['::ffff:8.8.8.8', true], ['2001:db8::1', false], ['not-an-ip', false], ['', false], ['999.1.1.1', false],
  ]
  for (const [ip, want] of cases) test(`${ip || '(empty)'} → ${want}`, () => assert.equal(isPublicAddress(ip), want))
})

describe('checkUrl', () => {
  test('accepts platform CDN hosts over https', () => {
    assert.ok(checkUrl('https://scontent-bom1-1.cdninstagram.com/v/t51/abc.jpg?x=1', 'instagram'))
    assert.ok(checkUrl('https://scontent.xx.fbcdn.net/v/abc.jpg', 'instagram'))
    assert.ok(checkUrl('https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:x/abc@jpeg', 'bluesky'))
    assert.ok(checkUrl('https://files.mastodon.social/media/abc.png', 'mastodon'))
  })
  const refused = [
    ['http://scontent.cdninstagram.com/a.jpg', 'instagram', 'only https'],
    ['https://scontent.cdninstagram.com:8443/a.jpg', 'instagram', 'port'],
    ['https://evil.com/a.jpg', 'instagram', 'allow-list'],
    ['https://cdninstagram.com.evil.com/a.jpg', 'instagram', 'allow-list'],
    ['https://notcdninstagram.com/a.jpg', 'instagram', 'allow-list'],
    ['https://user:pw@scontent.cdninstagram.com/a.jpg', 'instagram', 'credentials'],
    ['https://127.0.0.1/a.jpg', 'mastodon', 'IP literal'],
    ['https://[::1]/a.jpg', 'mastodon', 'IP literal'],
    ['https://cdn.bsky.app.evil.org/a', 'bluesky', 'allow-list'],
    ['file:///etc/passwd', 'mastodon', 'only https'],
    ['javascript:alert(1)', 'mastodon', 'only https'],
    ['not a url', 'instagram', 'not a URL'],
    ['https://scontent.cdninstagram.com/a.jpg', 'linkedin', 'unknown platform'],
    ['https://localhost/a.png', 'mastodon', 'allow-list'],
  ]
  for (const [u, p, why] of refused)
    test(`refuses ${u} (${why})`, () => assert.throws(() => checkUrl(u, p), (e) => e instanceof FetchRefused && e.message.includes(why)))

  test('fuzz: random URLs either pass every rule or are refused with FetchRefused', () => {
    const r = rng(7)
    const parts = ['https://', 'http://', 'ftp://', '//', 'https://user@', '']
    const hosts = ['scontent.cdninstagram.com', 'a.fbcdn.net', 'cdn.bsky.app', '10.0.0.1', '[::1]', 'evil.com', 'x.cdninstagram.com.evil', 'mastodon.social', '', '%00', 'é.com']
    const tails = ['/a.jpg', ':443/a', ':80/a', '?q=1', '#f', '/../../etc', '', '\n']
    for (let i = 0; i < 3000; i++) {
      const url = parts[Math.floor(r() * parts.length)] + hosts[Math.floor(r() * hosts.length)] + tails[Math.floor(r() * tails.length)]
      const platform = ['instagram', 'bluesky', 'mastodon'][Math.floor(r() * 3)]
      try {
        const u = checkUrl(url, platform)
        assert.equal(u.protocol, 'https:')
        assert.ok(!u.username && !u.password)
        assert.ok(!u.port || u.port === '443')
        assert.ok(!/^\d+\.\d+\.\d+\.\d+$|^\[/.test(u.hostname), url)
      } catch (e) {
        assert.ok(e instanceof FetchRefused, `${url}: ${e}`)
      }
    }
  })
})

describe('sniff', () => {
  test('recognises jpeg, png, webp, gif', () => {
    assert.equal(sniff(JPG), 'image/jpeg')
    assert.equal(sniff(PNG), 'image/png')
    assert.equal(sniff(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])), 'image/webp')
    assert.equal(sniff(Buffer.from('GIF89a......')), 'image/gif')
  })
  test('rejects html, svg, empty and truncated input', () => {
    for (const b of [Buffer.from('<html>'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.alloc(0), Buffer.from([0xff, 0xd8])])
      assert.equal(sniff(b), null)
  })
})

describe('fetchImage over a local server', () => {
  let server, base
  const routes = {}
  before(async () => {
    server = createServer((req, res) => {
      const h = routes[req.url.split('?')[0]]
      if (!h) {
        res.statusCode = 404
        return res.end()
      }
      h(req, res)
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${server.address().port}`
    routes['/ok.png'] = (q, s) => (s.setHeader('Content-Type', 'image/png'), s.end(PNG))
    routes['/ok.jpg'] = (q, s) => (s.setHeader('Content-Type', 'image/jpeg; charset=binary'), s.end(JPG))
    routes['/octet.jpg'] = (q, s) => (s.setHeader('Content-Type', 'application/octet-stream'), s.end(JPG))
    routes['/lies.png'] = (q, s) => (s.setHeader('Content-Type', 'image/png'), s.end(JPG))
    routes['/html'] = (q, s) => (s.setHeader('Content-Type', 'image/png'), s.end('<html><script>alert(1)</script></html>'))
    routes['/big-declared'] = (q, s) => (s.setHeader('Content-Length', String(LIMITS.image + 1)), s.end())
    routes['/big-streamed'] = (q, s) => {
      s.setHeader('Content-Type', 'image/jpeg')
      s.write(JPG)
      let sent = 0
      const push = () => {
        while (sent < 9 * 1024 * 1024) {
          sent += 65536
          if (!s.write(Buffer.alloc(65536))) return s.once('drain', push)
        }
        s.end()
      }
      push()
    }
    routes['/hop1'] = (q, s) => (s.statusCode = 302, s.setHeader('Location', '/ok.png'), s.end())
    routes['/loop'] = (q, s) => (s.statusCode = 302, s.setHeader('Location', '/loop'), s.end())
    routes['/to-file'] = (q, s) => (s.statusCode = 302, s.setHeader('Location', 'file:///etc/passwd'), s.end())
    routes['/no-location'] = (q, s) => (s.statusCode = 302, s.end())
    routes['/slow'] = (q, s) => setTimeout(() => s.end(PNG), 2000)
    routes['/500'] = (q, s) => ((s.statusCode = 500), s.end())
  })
  after(() => server.close())
  const get = (p, o = {}) => fetchImage(base + p, 'mastodon', { insecure: true, ...o })
  const refusedWith = (why) => (e) => e instanceof FetchRefused && e.message.includes(why)

  test('returns bytes and the sniffed type', async () => {
    const r = await get('/ok.png')
    assert.equal(r.mime, 'image/png')
    assert.deepEqual(r.bytes, PNG)
    assert.equal((await get('/ok.jpg')).mime, 'image/jpeg')
    assert.equal((await get('/octet.jpg')).mime, 'image/jpeg')
  })
  test('follows one redirect', async () => assert.equal((await get('/hop1')).mime, 'image/png'))
  test('refuses a type that does not match the bytes', () => assert.rejects(get('/lies.png'), refusedWith('does not match')))
  test('refuses html posing as an image', () => assert.rejects(get('/html'), refusedWith('not a supported image')))
  test('refuses an oversize declared length', () => assert.rejects(get('/big-declared'), refusedWith('too large')))
  test('refuses an oversize stream partway', () => assert.rejects(get('/big-streamed'), refusedWith('too large')))
  test('refuses redirect loops', () => assert.rejects(get('/loop'), refusedWith('too many redirects')))
  test('refuses redirects off http(s)', () => assert.rejects(get('/to-file'), refusedWith('scheme not allowed')))
  test('refuses a redirect without a location', () => assert.rejects(get('/no-location'), refusedWith('without a location')))
  test('refuses non-200', async () => {
    await assert.rejects(get('/missing'), refusedWith('status 404'))
    await assert.rejects(get('/500'), refusedWith('status 500'))
  })
  test('times out', () => assert.rejects(get('/slow', { timeoutMs: 200 }), refusedWith('timed out')))
  test('refuses a CDN host that resolves to a private address, before connecting', async () => {
    let asked = 0
    const resolve = (host, opts, cb) => {
      asked++
      cb(null, [{ address: '10.0.0.5', family: 4 }])
    }
    await assert.rejects(fetchImage('https://scontent.cdninstagram.com/a.jpg', 'instagram', { resolve, timeoutMs: 2000 }), refusedWith('private'))
    assert.equal(asked, 1)
  })
  test('refuses when any resolved address is private (mixed answers)', async () => {
    const resolve = (host, opts, cb) => cb(null, [{ address: '157.240.1.35', family: 4 }, { address: '::ffff:127.0.0.1', family: 6 }])
    await assert.rejects(fetchImage('https://scontent.cdninstagram.com/a.jpg', 'instagram', { resolve, timeoutMs: 2000 }), refusedWith('private'))
  })
})

describe('embeddings', () => {
  const e = embedderFrom({ backend: 'hash' })
  test('hash backend is deterministic, unit length and the right size', async () => {
    const a = await e.text('peri peri makhana')
    const b = await e.text('peri peri makhana')
    assert.deepEqual(a.vec, b.vec)
    assert.equal(a.vec.length, SPACES.text.dims)
    assert.ok(Math.abs(Math.hypot(...a.vec) - 1) < 1e-9)
  })
  test('different inputs give different vectors', async () => {
    const a = await e.text('festival gifting')
    const b = await e.text('protein for gym-goers')
    assert.ok(cosine(a.vec, b.vec) < 0.2)
  })
  test('off backend embeds nothing; sidecar needs a URL', async () => {
    assert.equal(await embedderFrom({ backend: 'off' }).text('x'), null)
    assert.throws(() => embedderFrom({ backend: 'sidecar' }), /ML_URL/)
  })
  test('sidecar: rejects malformed vectors and error statuses', async () => {
    const { createServer } = await import('node:http')
    const replies = [
      [200, { vector: new Array(SPACES.text.dims).fill(0.5), model: 'e5' }],
      [200, { vector: [1, 2, 3] }],
      [200, { vector: new Array(SPACES.text.dims).fill(null) }],
      [500, {}],
    ]
    const srv = createServer((req, res) => {
      const [code, body] = replies.shift()
      res.statusCode = code
      res.end(JSON.stringify(body))
    })
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    const sc = embedderFrom({ backend: 'sidecar', url: `http://127.0.0.1:${srv.address().port}` })
    const ok = await sc.text('hello')
    assert.equal(ok.model, 'e5')
    assert.ok(Math.abs(Math.hypot(...ok.vec) - 1) < 1e-9)
    await assert.rejects(sc.text('x'), /malformed/)
    await assert.rejects(sc.text('x'), /malformed/)
    await assert.rejects(sc.text('x'), /returned 500/)
    srv.close()
  })
  test('cosine, mean, normalise behave', () => {
    assert.equal(cosine([1, 0], [1, 0]), 1)
    assert.equal(cosine([1, 0], [0, 1]), 0)
    assert.equal(cosine([0, 0], [1, 0]), 0)
    assert.throws(() => cosine([1], [1, 2]), RangeError)
    assert.throws(() => normalize([0, 0]), RangeError)
    assert.throws(() => normalize([NaN, 1]), RangeError)
    assert.throws(() => mean([]), RangeError)
    assert.deepEqual(mean([[1, 0], [0, 1]]).map((x) => +x.toFixed(6)), [0.707107, 0.707107])
  })
  test('property: mean of random unit vectors is unit length; cosine stays in [-1, 1]', () => {
    const r = rng(42)
    for (let k = 0; k < 200; k++) {
      const n = 2 + Math.floor(r() * 6)
      const d = 3 + Math.floor(r() * 30)
      const vs = Array.from({ length: n }, () => normalize(Array.from({ length: d }, () => r() * 2 - 1)))
      const m = mean(vs)
      assert.ok(Math.abs(Math.hypot(...m) - 1) < 1e-9)
      const c = cosine(vs[0], vs[1])
      assert.ok(c >= -1 - 1e-9 && c <= 1 + 1e-9)
    }
  })
  test('toSql/fromSql round-trip to 6 decimals', () => {
    const v = [0.1234567, -0.5, 0, 1]
    assert.deepEqual(fromSql(toSql(v)), [0.123457, -0.5, 0, 1])
    assert.equal(toSql([NaN, Infinity]), '[0,0]')
  })
})

describe('capturePlan', () => {
  test('photo → its image', () =>
    assert.deepEqual(capturePlan({ format: 'IMAGE', media_url: 'u1' }), [{ role: 'image', position: 0, url: 'u1' }]))
  test('reel → only its cover, never the video', () => {
    assert.deepEqual(capturePlan({ format: 'VIDEO', product_type: 'REELS', media_url: 'video.mp4', thumbnail_url: 't' }), [
      { role: 'thumb', position: 0, url: 't' },
    ])
  })
  test('reel with no file at all (licensed audio, no cover) → nothing', () =>
    assert.deepEqual(capturePlan({ format: 'VIDEO', product_type: 'REELS', media_url: null, thumbnail_url: null }), []))
  test('IMAGE format but product type REELS is treated as a reel', () =>
    assert.deepEqual(capturePlan({ format: 'IMAGE', product_type: 'REELS', media_url: 'x', thumbnail_url: 't' }), [{ role: 'thumb', position: 0, url: 't' }]))
  test('carousel → the 2 slides the first read looks at, covers for video slides (winners get every slide later)', () => {
    const children = [
      { mediaType: 'IMAGE', mediaUrl: 'a' },
      { mediaType: 'VIDEO', mediaUrl: 'v', thumbnailUrl: 'vt' },
      { mediaType: 'IMAGE', mediaUrl: null },
      { mediaType: 'IMAGE', mediaUrl: 'd' },
      { mediaType: 'IMAGE', mediaUrl: 'e' },
      { mediaType: 'IMAGE', mediaUrl: 'f' },
    ]
    assert.deepEqual(capturePlan({ format: 'CAROUSEL', children }), [
      { role: 'image', position: 0, url: 'a' },
      { role: 'thumb', position: 1, url: 'vt' },
    ])
    // A slide without a file does not use up one of the two.
    assert.deepEqual(capturePlan({ format: 'CAROUSEL', children: children.slice(2) }), [
      { role: 'image', position: 1, url: 'd' },
      { role: 'image', position: 2, url: 'e' },
    ])
  })
  test('carousel without children falls back to the cover', () =>
    assert.deepEqual(capturePlan({ format: 'CAROUSEL', children: [], thumbnail_url: 't' }), [{ role: 'thumb', position: 0, url: 't' }]))
  test('text post and garbage input → nothing, no throw', () => {
    assert.deepEqual(capturePlan({ format: 'TEXT' }), [])
    assert.deepEqual(capturePlan({ format: 'CAROUSEL', children: 'nope' }), [])
    assert.deepEqual(capturePlan({ format: 'CAROUSEL', children: [null, 5, {}] }), [])
  })
  test('capture level and retention by role', () => {
    assert.equal(captureLevel([]), 'none')
    assert.equal(captureLevel([{ role: 'thumb' }]), 'thumbnail')
    assert.equal(captureLevel([{ role: 'thumb' }, { role: 'image' }]), 'image')
    assert.equal(captureLevel([{ role: 'frame' }]), 'frames')
    const org = { retain_images_hours: 168, retain_frames_hours: 72 }
    assert.equal(retentionHours('image', org), 168)
    assert.equal(retentionHours('thumb', org), 72)
    assert.equal(retentionHours('frame', org), 72)
  })
})

describe('platform media mapping', () => {
  test('Instagram: keeps string URLs, drops junk, caps children', () => {
    const m = igMedia({
      media_url: 'https://a',
      thumbnail_url: 42,
      media_product_type: 'REELS',
      children: { data: Array.from({ length: 12 }, (_, i) => ({ media_type: 'IMAGE', media_url: 'c' + i })) },
    })
    assert.equal(m.mediaUrl, 'https://a')
    assert.equal(m.thumbnailUrl, null)
    assert.equal(m.productType, 'REELS')
    assert.equal(m.children.length, 10)
    assert.deepEqual(igMedia({}), { mediaUrl: null, thumbnailUrl: null, productType: null, children: [] })
    assert.deepEqual(igMedia({ children: { data: [null] } }).children, [{ mediaType: null, mediaUrl: null, thumbnailUrl: null }])
  })
  test('Instagram reel with media_url withheld still yields its cover', () => {
    const m = igMedia({ media_type: 'VIDEO', media_product_type: 'REELS', thumbnail_url: 'https://t' })
    assert.equal(m.mediaUrl, null)
    assert.equal(m.thumbnailUrl, 'https://t')
  })
  test('Bluesky: images, multiple images, video, none', () => {
    assert.deepEqual(bskyMedia({ images: [{ fullsize: 'f', thumb: 't' }] }), { mediaUrl: 'f', thumbnailUrl: 't', children: [] })
    assert.equal(bskyMedia({ images: [{ fullsize: 'a' }, { fullsize: 'b' }] }).children.length, 2)
    assert.deepEqual(bskyMedia({ $type: 'app.bsky.embed.video#view', thumbnail: 'th', playlist: 'p.m3u8' }), { thumbnailUrl: 'th', children: [] })
    assert.deepEqual(bskyMedia(undefined), {})
  })
  test('Mastodon: image, video, mixed, url still processing', () => {
    assert.deepEqual(mastoMedia([{ type: 'image', url: 'u', preview_url: 'p' }]), { mediaUrl: 'u', thumbnailUrl: 'p', children: [] })
    assert.deepEqual(mastoMedia([{ type: 'video', url: 'v.mp4', preview_url: 'p' }]), { mediaUrl: null, thumbnailUrl: 'p', children: [] })
    assert.equal(mastoMedia([{ type: 'image', url: null, preview_url: 'p' }]).mediaUrl, null)
    assert.equal(mastoMedia([{ type: 'image', url: 'a' }, { type: 'gifv', url: 'b', preview_url: 'bp' }]).children[1].mediaUrl, null)
    assert.deepEqual(mastoMedia(null), {})
  })
})

test('job backoff grows and is capped', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 10].map(backoffMinutes), [1, 2, 4, 8, 16, 60])
  assert.equal(backoffMinutes(0), 1)
})
