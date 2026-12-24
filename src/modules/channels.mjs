import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { createHash } from 'node:crypto'
import { config } from '../config.mjs'
import { AppError, bad, notFound, v } from '../http.mjs'
import { encrypt, decrypt, sign, signedOk } from '../security.mjs'
import { adapters, catalog, checkCredentials, PLATFORMS } from '../channels/index.mjs'
import { ProviderError, privateAddress } from '../channels/net.mjs'
import { byteRange, fileLinks } from '../channels/image-link.mjs'
import { system, tenant } from '../db.mjs'
import { audit } from './audit.mjs'
import { queuePhoto } from './creative/intake.mjs'
import { rendererFrom, RendererAway, RendererRefused } from './creative/renderer.mjs'

export const providerBad = (e) => (e instanceof ProviderError ? bad(e.message) : e)

// Ask the platform when this token expires. Best effort: an unknown expiry is stored as null.
export async function readTokenExpiry(adapter, creds) {
  if (!adapter.tokenInfo) return { known: false }
  try {
    const info = await adapter.tokenInfo(creds)
    return info ? { known: true, expiresAt: info.expiresAt, dataAccessUntil: info.dataAccessExpiresAt ?? null } : { known: false }
  } catch (e) {
    if (e instanceof ProviderError) return { known: false, error: e }
    throw e
  }
}

// Download a user-supplied URL without letting it reach internal services.
export async function fetchRemote(url, max = 10_000_000) {
  const u = new URL(url)
  const addresses = await lookup(u.hostname, { all: true }).catch(() => [])
  if (!addresses.length || addresses.some((a) => privateAddress(a.address))) throw new ProviderError('That address is not reachable from Relay.')
  const r = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(30000) })
  if (!r.ok) throw new ProviderError(`Could not download the media (${r.status}).`)
  const len = Number(r.headers.get('content-length') || 0)
  if (len > max) throw new ProviderError('The media file is too large.')
  const buf = Buffer.from(await r.arrayBuffer())
  if (buf.length > max) throw new ProviderError('The media file is too large.')
  return buf
}

const isLocal = (h) => /^(localhost|127\.|\[::1\])/.test(h)

// Public addresses for the files of one post, in order: { urls, close }.
async function publicLinks(handles) {
  const direct = handles.map((h) => h.direct())
  if (direct.every(Boolean)) return { urls: direct, close() {} }
  if (config.tunnel && handles.every((h, i) => direct[i] || TUNNEL_TYPES.includes(h.mime))) {
    const own = handles.filter((_, i) => !direct[i])
    let t
    try {
      t = await fileLinks(await Promise.all(own.map(async (h) => ({ mime: h.mime, bytes: await h.bytes() }))))
    } catch (e) {
      if (e instanceof ProviderError) throw e
      // Nothing has been sent yet, so the post can simply be tried again.
      throw new ProviderError(e.message || 'Temporary file link unavailable.')
    }
    return { urls: handles.map((h, i) => direct[i] || t.urls[own.indexOf(h)]), close: t.close }
  }
  throw new ProviderError('This platform needs a public HTTPS link. Use a JPEG or MP4, a hosted media URL, or deploy Relay on HTTPS.')
}
const TUNNEL_TYPES = ['image/jpeg', 'video/mp4']

/** The media of a post: its first file, with `files` (all of them, in order) and `cover` beside it. */
export function mediaOf(sql, files, cover = null) {
  if (!files.length) return null
  const handles = files.map((f) => mediaFor(sql, f))
  const front = cover ? mediaFor(sql, cover) : null
  return {
    ...handles[0],
    files: handles,
    cover: front,
    async links() {
      const { urls, close } = await publicLinks(front ? [...handles, front] : handles)
      return { urls: urls.slice(0, handles.length), cover: front ? urls.at(-1) : null, close }
    },
  }
}

// Media handle passed to adapters. link() yields a URL the platform can fetch.
export function mediaFor(sql, asset) {
  if (!asset) return null
  let cached
  const bytes = async () => {
    if (cached) return cached
    if (asset.bytes) return (cached = asset.bytes)
    const [row] = await system(sql, (tx) => tx`select bytes from assets where id = ${asset.id}`)
    return (cached = row?.bytes || (await fetchRemote(asset.url)))
  }
  const handle = {
    kind: asset.kind,
    alt: asset.alt_text || '',
    mime: asset.mime || (asset.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
    title: asset.title,
    bytes,
    /** An address that needs no tunnel: the file's own, or a signed one on this server. */
    direct() {
      if (asset.url) return asset.url
      if (!config.secureCookies || isLocal(config.publicUrl.host)) return null
      const exp = Date.now() + 30 * 60_000
      return new URL(`/media/public/${asset.id}?exp=${exp}&sig=${sign(`${asset.id}.${exp}`)}`, config.publicUrl).href
    },
    async link() {
      const { urls, close } = await publicLinks([handle])
      return { url: urls[0], close }
    },
  }
  return handle
}

const channelView = (c) => ({
  id: c.id,
  platform: c.platform,
  label: adapters[c.platform]?.label || c.platform,
  handle: c.handle,
  status: c.status,
  lastError: c.last_error,
  errorCode: c.error_code,
  // Whichever ends first: the token, or Meta's 90-day limit on reading the account's data.
  tokenExpiresAt: c.token_renews && adapters[c.platform]?.shortLived ? null : [c.token_expires_at, c.data_access_until].filter(Boolean).sort((a, b) => a - b)[0] ?? null,
  autoRenews: c.token_renews,
  tokenCheckedAt: c.token_checked_at,
  followers: c.followers,
  lastSyncedAt: c.last_synced_at,
  createdAt: c.created_at,
})

// A login saved under another APP_SECRET, or damaged, cannot be decrypted. Reported as a login problem
// on that one channel, so callers handle it like an expired token instead of stopping.
export function openCreds(ch) {
  try {
    return decrypt(ch.credentials)
  } catch {
    throw new ProviderError('The saved login can no longer be read. Reconnect this account.', { auth: true, reason: 'credentials_unreadable' })
  }
}

const RENEWABLE_ERRORS = ['token_expired', 'token_invalid', 'credentials_rejected']
function renewalDue(a, ch, creds, now) {
  if (!a.renews?.(creds) || now - ch.created_at < (a.renewMinAge || 0)) return false
  if (ch.status === 'error' && RENEWABLE_ERRORS.includes(ch.error_code)) return true
  return ch.token_expires_at ? ch.token_expires_at - now < a.renewBefore : !!a.renewMinAge || !ch.token_checked_at
}

/** The channel's credentials, renewed first when they are about to expire. Updates `ch` to match. */
export async function freshCreds(sql, ch, { now = new Date() } = {}) {
  const a = adapters[ch.platform]
  const saved = openCreds(ch)
  if (!renewalDue(a, ch, saved, now)) return saved
  let done = false
  const creds = await tenant(sql, ch.org_id, async (tx) => {
    // Locked: X refresh tokens work once, so two tasks must never renew the same channel together.
    const [cur] = await tx`select * from channels where id = ${ch.id} for update`
    if (!cur) throw new ProviderError('This channel was disconnected.')
    Object.assign(ch, cur)
    const old = openCreds(cur)
    if (!renewalDue(a, cur, old, now)) return old
    let r
    try {
      r = await a.refreshToken(old)
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e
      // Access that has not run out may still work: let the network decide.
      if (!cur.token_expires_at || cur.token_expires_at > now) return old
      const refused = e.status >= 400 && e.status < 500 && e.status !== 429 && e.reason !== 'rate_limited'
      throw refused ? new ProviderError(`${a.label} access has expired and could not be renewed. Reconnect this account.`, { status: e.status, auth: true, reason: 'renewal_failed' }) : new ProviderError(e.message, { status: e.status, reason: e.reason })
    }
    const extended = !r.expiresAt || r.expiresAt - now > a.renewBefore
    const [next] = await tx`update channels set credentials = ${encrypt(r.creds)}, token_expires_at = ${r.expiresAt}, token_checked_at = ${now},
      token_warned_at = ${extended ? null : cur.token_warned_at}, token_renews = true, status = 'active', last_error = null, error_code = null where id = ${ch.id} returning *`
    Object.assign(ch, next)
    done = true
    return r.creds
  })
  if (done && !a.shortLived) await audit(sql, { orgId: ch.org_id, action: 'channel.token_refreshed', targetType: 'channel', targetId: ch.id, meta: { platform: ch.platform } })
  return creds
}

export async function channelCreds(tx, id) {
  const [c] = await tx`select * from channels where id = ${id}`
  if (!c) throw notFound('Channel')
  return { channel: c, creds: openCreds(c), adapter: adapters[c.platform] }
}

const IMAGE_TYPES = { 'image/jpeg': 'image', 'image/png': 'image', 'image/webp': 'image', 'video/mp4': 'video' }
function sniff(buf, type) {
  const sig = {
    'image/jpeg': buf[0] === 0xff && buf[1] === 0xd8,
    'image/png': buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
    'image/webp': buf.subarray(8, 12).toString() === 'WEBP',
    'video/mp4': buf.subarray(4, 8).toString() === 'ftyp',
  }
  return sig[type] === true
}

export function routes(app, { sql }) {
  app.route('GET', '/api/v1/platforms', { perm: 'content.view' }, () => catalog())

  app.route('GET', '/api/v1/channels', { perm: 'content.view' }, (ctx) =>
    ctx.tx(async (tx) => (await tx`select * from channels order by created_at`).map(channelView)),
  )

  app.route('POST', '/api/v1/channels', { perm: 'channels.manage', limit: ['channel-connect', 10, 60_000] }, async (ctx) => {
    const platform = v.oneOf(ctx.body, 'platform', PLATFORMS, { label: 'platform' })
    const a = adapters[platform]
    let creds, info, renewal
    try {
      creds = checkCredentials(platform, ctx.body.credentials)
      // Renew at once: it proves the renewal details work and starts from the longest access available.
      if (a.renews?.(creds) && !a.renewMinAge) {
        renewal = await a.refreshToken(creds)
        creds = renewal.creds
      }
      info = await a.connect(creds)
    } catch (e) {
      throw providerBad(e)
    }
    const expiry = await readTokenExpiry(a, creds)
    if (expiry.error?.auth) throw bad(expiry.error.message)
    const row = await ctx.tx(async (tx) => {
      const [r] = await tx`insert into channels ${tx({
        org_id: ctx.org.id,
        platform,
        handle: String(info.handle || platform).slice(0, 120),
        external_id: info.externalId ? String(info.externalId) : null,
        credentials: encrypt(creds),
        followers: info.followers ?? null,
        created_by: ctx.user.id,
        token_expires_at: (expiry.known ? expiry : renewal)?.expiresAt ?? null,
        data_access_until: expiry.dataAccessUntil ?? null,
        token_checked_at: expiry.known || renewal ? new Date() : null,
        token_renews: !!a.renews?.(creds),
      })}
      on conflict (org_id, platform, handle) do update set credentials = excluded.credentials, status = 'active', last_error = null,
        error_code = null, token_expires_at = excluded.token_expires_at, token_checked_at = excluded.token_checked_at, token_warned_at = null,
        token_renews = excluded.token_renews, data_access_until = excluded.data_access_until
      returning *`
      // Competitors that failed while this network had no working channel are due again right away.
      await tx`update competitors set last_synced_at = null, sync_failures = 0 where platform = ${platform} and last_error is not null`
      return r
    })
    await sql`update orgs set next_sync_at = now() where id = ${ctx.org.id}`
    await ctx.audit('channel.connected', 'channel', row.id, { platform, handle: row.handle })
    ctx.res.statusCode = 201
    return channelView(row)
  })

  app.route('POST', '/api/v1/channels/:id/test', { perm: 'channels.manage', limit: ['channel-test', 10, 60_000] }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'channel')
    const [ch] = await ctx.tx((tx) => tx`select * from channels where id = ${id}`)
    if (!ch) throw notFound('Channel')
    const adapter = adapters[ch.platform]
    try {
      const creds = await freshCreds(sql, ch)
      const info = await adapter.connect(creds)
      const expiry = await readTokenExpiry(adapter, creds)
      if (expiry.error?.auth) throw expiry.error
      const [r] = await ctx.tx((tx) => tx`update channels set status = 'active', last_error = null, error_code = null, followers = ${info.followers ?? null},
        token_expires_at = ${expiry.known ? expiry.expiresAt ?? null : tx`token_expires_at`},
        token_checked_at = ${expiry.known ? new Date() : tx`token_checked_at`} where id = ${id} returning *`)
      return channelView(r)
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e
      const [r] = await ctx.tx((tx) => tx`update channels set status = ${e.auth ? 'error' : ch.status}, last_error = ${e.message}, error_code = ${e.reason ?? null} where id = ${id} returning *`)
      return channelView(r)
    }
  })

  app.route('DELETE', '/api/v1/channels/:id', { perm: 'channels.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'channel')
    const [c] = await ctx.tx((tx) => tx`delete from channels where id = ${id} returning platform, handle`)
    if (!c) throw notFound('Channel')
    await ctx.audit('channel.disconnected', 'channel', id, c)
  })

  // Brand profile
  app.route('GET', '/api/v1/brand', { perm: 'content.view' }, (ctx) =>
    ctx.tx(async (tx) => (await tx`select name, voice, audience, cta, facts, updated_at from brands`)[0] || {}),
  )
  app.route('PUT', '/api/v1/brand', { perm: 'brand.manage' }, async (ctx) => {
    const b = ctx.body
    const row = {
      name: v.str(b, 'name', { max: 120, label: 'Brand name' }),
      voice: v.str(b, 'voice', { max: 600, optional: true, label: 'Voice' }) || '',
      audience: v.str(b, 'audience', { max: 600, optional: true, label: 'Audience' }) || '',
      cta: v.str(b, 'cta', { max: 200, optional: true, label: 'Call to action' }) || '',
      facts: v.str(b, 'facts', { max: 3000, optional: true, label: 'Approved facts' }) || '',
    }
    await ctx.tx(
      (tx) => tx`insert into brands ${tx({ org_id: ctx.org.id, ...row })}
      on conflict (org_id) do update set name = excluded.name, voice = excluded.voice, audience = excluded.audience,
      cta = excluded.cta, facts = excluded.facts, updated_at = now()`,
    )
    await ctx.audit('brand.updated', 'brand', ctx.org.id)
    return row
  })

  // Media library
  const assetCols = (tx) => tx`id, title, kind, url, mime, size, sha256, origin, alt_text, created_at, (thumb is not null) has_thumb`
  app.route('GET', '/api/v1/assets', { perm: 'content.view' }, (ctx) =>
    ctx.tx((tx) => tx`select ${assetCols(tx)} from assets where origin = 'upload' order by created_at desc limit 500`),
  )

  app.route('POST', '/api/v1/assets', { perm: 'content.create' }, async (ctx) => {
    const title = v.str(ctx.body, 'title', { max: 150, label: 'Title' })
    const kind = v.oneOf(ctx.body, 'kind', ['image', 'video'], { label: 'media type' })
    const url = v.https(ctx.body, 'url', { label: 'Media URL' })
    const [a] = await ctx.tx(
      (tx) => tx`insert into assets ${tx({ org_id: ctx.org.id, title, kind, url, created_by: ctx.user.id })} returning ${assetCols(tx)}`,
    )
    await ctx.audit('asset.created', 'asset', a.id, { title })
    ctx.res.statusCode = 201
    return a
  })

  app.route('POST', '/api/v1/assets/upload', { perm: 'content.create', upload: 15_000_000 }, async (ctx) => {
    const kind = IMAGE_TYPES[ctx.contentType]
    if (!kind) throw new AppError(415, 'unsupported_media_type', 'Upload a JPEG, PNG, WebP or MP4 file.')
    if (!ctx.raw.length || !sniff(ctx.raw, ctx.contentType)) throw bad('The file does not match its type.')
    const title = v.str({ title: ctx.query.get('title') }, 'title', { max: 150, label: 'Title' })
    const sha = createHash('sha256').update(ctx.raw).digest('hex')
    const a = await ctx.tx(async (tx) => {
      const [a] = await tx`insert into assets ${tx({ org_id: ctx.org.id, title, kind, mime: ctx.contentType, bytes: ctx.raw, sha256: sha, size: ctx.raw.length, created_by: ctx.user.id })}
        returning ${assetCols(tx)}`
      if (kind === 'image' && config.renderer.url) await queuePhoto(tx, ctx.org.id, a.id)
      return a
    })
    await ctx.audit('asset.uploaded', 'asset', a.id, { title, size: ctx.raw.length })
    ctx.res.statusCode = 201
    return a
  })

  app.route('PUT', '/api/v1/assets/:id/thumb', { perm: 'content.create', upload: 300_000 }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'asset')
    if (ctx.contentType !== 'image/webp' && ctx.contentType !== 'image/jpeg') throw bad('Thumbnails must be WebP or JPEG.')
    if (!sniff(ctx.raw, ctx.contentType)) throw bad('The file does not match its type.')
    const r = await ctx.tx((tx) => tx`update assets set thumb = ${ctx.raw}, thumb_mime = ${ctx.contentType} where id = ${id}`)
    if (!r.count) throw notFound('Asset')
  })

  // What a picture shows, for people who cannot see it. Instagram gets it with the post.
  app.route('PUT', '/api/v1/assets/:id/alt', { perm: 'content.create' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'asset')
    const alt = v.str(ctx.body, 'alt', { max: 1000, optional: true, label: 'Description' }) || ''
    const r = await ctx.tx(async (tx) => {
      const [auto] = await tx`select 1 from posts p where p.source = 'autopilot' and p.status <> 'published' and (p.asset_id = ${id} or exists (select 1 from post_assets x where x.post_id = p.id and x.asset_id = ${id})) limit 1`
      if (auto) throw bad('This picture belongs to an autopilot post, which nobody reads before it goes out. Change the post first; then it is yours.')
      return tx`update assets set alt_text = ${alt} where id = ${id}`
    })
    if (!r.count) throw notFound('Asset')
    return { alt }
  })

  // The still people see before a video plays.
  app.route('PUT', '/api/v1/assets/:id/cover', { perm: 'content.create', upload: 8_000_000 }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'asset')
    if (ctx.contentType !== 'image/jpeg' || !sniff(ctx.raw, 'image/jpeg')) throw bad('The cover must be a JPEG.')
    await ctx.tx(async (tx) => {
      const [a] = await tx`select title, kind from assets where id = ${id}`
      if (a?.kind !== 'video') throw notFound('Video')
      const [c] = await tx`insert into assets ${tx({ org_id: ctx.org.id, title: ('Cover of ' + a.title).slice(0, 150), kind: 'image', mime: 'image/jpeg', bytes: ctx.raw, size: ctx.raw.length, origin: 'render', created_by: ctx.user.id })} returning id`
      await tx`insert into asset_details ${tx({ asset_id: id, org_id: ctx.org.id, status: 'ready', cover_asset_id: c.id })} on conflict (asset_id) do update set cover_asset_id = excluded.cover_asset_id`
      await tx`update assets set thumb = ${ctx.raw}, thumb_mime = 'image/jpeg' where id = ${id}`
    })
    return { ok: true }
  })

  // A finished reel or video of up to 200 MB: sent straight to the renderer, which makes it what Instagram
  // accepts; only that copy is kept. Comes back with stills to choose the cover from.
  let preparing = false
  app.route('POST', '/api/v1/assets/video', { perm: 'content.create', stream: 200_000_000, limit: ['video', 10, 60_000] }, async (ctx) => {
    if (!['video/mp4', 'video/quicktime'].includes(ctx.contentType)) throw new AppError(415, 'unsupported_media_type', 'Upload an MP4 or MOV video.')
    const title = v.str({ title: ctx.query.get('title') }, 'title', { max: 150, label: 'Title' })
    const renderer = rendererFrom()
    if (!renderer) throw new AppError(503, 'renderer_off', 'Larger videos need the picture maker, which is not running. Upload an MP4 of up to 15 MB instead.')
    if (preparing) throw new AppError(429, 'busy', 'Another video is being prepared. Try again in a minute.')
    preparing = true
    let r
    try {
      r = await renderer.video(ctx.stream())
    } catch (e) {
      if (e instanceof RendererRefused) throw bad(`This video cannot be used: ${e.message}.`)
      if (e instanceof RendererAway) throw new AppError(503, 'renderer_away', e.message + ' Try again in a minute.')
      throw e
    } finally {
      preparing = false
    }
    const a = await ctx.tx(async (tx) => {
      const thumb = r.covers[0]?.bytes ?? null
      const [a] = await tx`insert into assets ${tx({ org_id: ctx.org.id, title, kind: 'video', mime: 'video/mp4', bytes: r.video, sha256: createHash('sha256').update(r.video).digest('hex'), size: r.video.length, thumb, thumb_mime: thumb ? 'image/jpeg' : null, created_by: ctx.user.id })}
        returning ${assetCols(tx)}`
      await tx`insert into asset_details ${tx({ asset_id: a.id, org_id: ctx.org.id, status: 'ready', width: r.width, height: r.height, seconds: r.seconds, has_sound: r.hasSound, problem: r.notes.join(' ').slice(0, 300) || null })}`
      return a
    })
    await ctx.audit('asset.uploaded', 'asset', a.id, { title, size: r.video.length, seconds: r.seconds })
    ctx.res.statusCode = 201
    return { ...a, width: r.width, height: r.height, seconds: r.seconds, hasSound: r.hasSound, notes: r.notes, covers: r.covers.map((c) => ({ at: c.at, jpeg: c.bytes.toString('base64') })) }
  })

  // Music from the network's own library, for a reel.
  app.route('GET', '/api/v1/channels/:id/audio', { perm: 'content.create', limit: ['audio', 30, 60_000] }, async (ctx) => {
    const q = v.str({ q: ctx.query.get('q') }, 'q', { max: 80, label: 'Search' })
    const [ch] = await ctx.tx((tx) => tx`select * from channels where id = ${v.uuid(ctx.params.id, 'channel')}`)
    if (!ch) throw notFound('Channel')
    const a = adapters[ch.platform]
    if (!a.searchAudio) throw bad(`${a.label} has no music search here.`)
    try {
      return await a.searchAudio(await freshCreds(sql, ch), q)
    } catch (e) {
      throw providerBad(e)
    }
  })

  async function serveBytes(ctx, row, col, mimeCol) {
    if (!row?.[col]) throw notFound('File')
    const tag = `"${row.id}-${col}"`
    ctx.res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
    ctx.res.setHeader('ETag', tag)
    if (ctx.req.headers['if-none-match'] === tag) {
      ctx.res.statusCode = 304
      return ctx.res.end()
    }
    ctx.res.setHeader('Content-Type', row[mimeCol])
    ctx.res.setHeader('Accept-Ranges', 'bytes')
    const size = row[col].length
    // Players and networks ask for videos in parts.
    const r = byteRange(ctx.req.headers.range, size)
    if (r === false) {
      ctx.res.statusCode = 416
      ctx.res.setHeader('Content-Range', `bytes */${size}`)
      return ctx.res.end()
    }
    if (r) {
      ctx.res.statusCode = 206
      ctx.res.setHeader('Content-Range', `bytes ${r.from}-${r.to}/${size}`)
    }
    const body = r ? row[col].subarray(r.from, r.to + 1) : row[col]
    ctx.res.setHeader('Content-Length', body.length)
    ctx.res.end(body)
  }
  app.route('GET', '/api/v1/assets/:id/file', { perm: 'content.view' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'asset')
    const [row] = await ctx.tx((tx) => tx`select id, bytes, mime from assets where id = ${id}`)
    return serveBytes(ctx, row, 'bytes', 'mime')
  })
  app.route('GET', '/api/v1/assets/:id/thumb', { perm: 'content.view' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'asset')
    const [row] = await ctx.tx((tx) => tx`select id, coalesce(thumb, bytes) b, coalesce(thumb_mime, mime) m from assets where id = ${id}`)
    return serveBytes(ctx, row, 'b', 'm')
  })

  // Signed, expiring link so a platform can fetch one file during publishing.
  app.route('GET', '/media/public/:id', { auth: false }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'asset')
    const exp = Number(ctx.query.get('exp'))
    if (!(exp > Date.now()) || !signedOk(`${id}.${exp}`, ctx.query.get('sig'))) throw notFound('File')
    const [row] = await system(sql, (tx) => tx`select id, bytes, mime from assets where id = ${id}`)
    ctx.res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    return serveBytes(ctx, row, 'bytes', 'mime')
  })

  app.route('DELETE', '/api/v1/assets/:id', { perm: 'content.create' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'asset')
    await ctx.tx(async (tx) => {
      const [busy] = await tx`select 1 from posts p where p.status in ('draft','pending_approval','scheduled','publishing','failed','needs_review')
        and (p.asset_id = ${id} or exists (select 1 from post_assets x where x.post_id = p.id and x.asset_id = ${id})) limit 1`
      if (busy) throw bad('This media is used by a post that has not been published yet.')
      const r = await tx`delete from assets where id = ${id}`
      if (!r.count) throw notFound('Asset')
    })
    await ctx.audit('asset.deleted', 'asset', id)
  })
}
