import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { createHash } from 'node:crypto'
import { config } from '../config.mjs'
import { AppError, bad, notFound, v } from '../http.mjs'
import { encrypt, decrypt, sign, signedOk } from '../security.mjs'
import { adapters, catalog, checkCredentials, PLATFORMS } from '../channels/index.mjs'
import { ProviderError, privateAddress } from '../channels/net.mjs'
import { imageLink } from '../channels/image-link.mjs'
import { system, tenant } from '../db.mjs'
import { audit } from './audit.mjs'

export const providerBad = (e) => (e instanceof ProviderError ? bad(e.message) : e)

// Ask the platform when this token expires. Best effort: an unknown expiry is stored as null.
export async function readTokenExpiry(adapter, creds) {
  if (!adapter.tokenInfo) return { known: false }
  try {
    const info = await adapter.tokenInfo(creds)
    return info ? { known: true, expiresAt: info.expiresAt } : { known: false }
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
  return {
    kind: asset.kind,
    mime: asset.mime || (asset.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
    title: asset.title,
    bytes,
    async link() {
      if (asset.url) return { url: asset.url, close() {} }
      if (config.secureCookies && !isLocal(config.publicUrl.host)) {
        const exp = Date.now() + 30 * 60_000
        const sig = sign(`${asset.id}.${exp}`)
        return { url: new URL(`/media/public/${asset.id}?exp=${exp}&sig=${sig}`, config.publicUrl).href, close() {} }
      }
      if (config.tunnel && asset.mime === 'image/jpeg') return imageLink(await bytes())
      throw new ProviderError('This platform needs a public HTTPS link. Use a JPEG, a hosted media URL, or deploy Relay on HTTPS.')
    },
  }
}

const channelView = (c) => ({
  id: c.id,
  platform: c.platform,
  label: adapters[c.platform]?.label || c.platform,
  handle: c.handle,
  status: c.status,
  lastError: c.last_error,
  errorCode: c.error_code,
  tokenExpiresAt: c.token_renews && adapters[c.platform]?.shortLived ? null : c.token_expires_at,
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
        token_checked_at: expiry.known || renewal ? new Date() : null,
        token_renews: !!a.renews?.(creds),
      })}
      on conflict (org_id, platform, handle) do update set credentials = excluded.credentials, status = 'active', last_error = null,
        error_code = null, token_expires_at = excluded.token_expires_at, token_checked_at = excluded.token_checked_at, token_warned_at = null,
        token_renews = excluded.token_renews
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
  const assetCols = (tx) => tx`id, title, kind, url, mime, size, sha256, created_at, (thumb is not null) has_thumb`
  app.route('GET', '/api/v1/assets', { perm: 'content.view' }, (ctx) =>
    ctx.tx((tx) => tx`select ${assetCols(tx)} from assets order by created_at desc limit 500`),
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
    const [a] = await ctx.tx(
      (tx) => tx`insert into assets ${tx({ org_id: ctx.org.id, title, kind, mime: ctx.contentType, bytes: ctx.raw, sha256: sha, size: ctx.raw.length, created_by: ctx.user.id })}
      returning ${assetCols(tx)}`,
    )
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
    ctx.res.setHeader('Content-Length', row[col].length)
    ctx.res.end(row[col])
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
      const [busy] = await tx`select 1 from posts where asset_id = ${id} and status in ('draft','pending_approval','scheduled','publishing') limit 1`
      if (busy) throw bad('This media is used by a post that has not been published yet.')
      const r = await tx`delete from assets where id = ${id}`
      if (!r.count) throw notFound('Asset')
    })
    await ctx.audit('asset.deleted', 'asset', id)
  })
}
