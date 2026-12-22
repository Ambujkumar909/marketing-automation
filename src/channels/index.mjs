// Platform adapters. Each one maps a network's API onto the same small interface:
// connect, profile (own or public competitor), publish, insights and, where offered, inbox.
import { call, metaError, ProviderError } from './net.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const num = (x) => (Number.isFinite(x) ? x : null)
const tags = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()

// Meta's debug_token: when a token expires and whether it still works. expires_at 0 means it never
// expires (for example a Page token made from a long-lived user token). Returns null when Meta
// will not say (debug_token needs a token from a developer of the app), so callers treat it as unknown.
async function metaTokenInfo(label, version, token) {
  let r
  try {
    r = await call(label, `https://graph.facebook.com/${version}/debug_token?input_token=${encodeURIComponent(token)}`, {
      headers: { Authorization: 'Bearer ' + token },
    })
  } catch (e) {
    if (e instanceof ProviderError && e.auth && e.reason !== 'permission_missing') throw e
    return null
  }
  const d = r.data?.data
  if (!d) return null
  if (d.is_valid === false) throw metaError(label, d.error || { code: 190 }, 400) || new ProviderError(`${label} rejected the access token.`, { auth: true, reason: 'token_invalid' })
  const at = (s) => (Number(s) > 0 ? new Date(Number(s) * 1000) : null)
  return { expiresAt: at(d.expires_at), dataAccessExpiresAt: at(d.data_access_expires_at), scopes: Array.isArray(d.scopes) ? d.scopes : [] }
}

// ---------- Renewing access ----------
// An adapter that can renew has renews(creds), refreshToken(creds) → { creds, expiresAt } and renewBefore.
const DAY = 86400_000
const META_APP = [
  { key: 'appId', label: 'Meta app ID', optional: true, pattern: '^\\d+$' },
  { key: 'appSecret', label: 'Meta app secret', secret: true, optional: true },
]
const META_RENEWAL = 'Add the Meta app ID and app secret so Relay can renew access automatically.'
function renewed(label, c, data) {
  const secs = Number(data?.expires_in)
  if (typeof data?.access_token !== 'string' || !data.access_token) throw new ProviderError(`${label} did not return renewed access.`)
  return { creds: { ...c, token: data.access_token, ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}) }, expiresAt: secs > 0 ? new Date(Date.now() + secs * 1000) : null }
}
// https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived/
async function metaExchange(label, c) {
  const q = new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: c.appId, client_secret: c.appSecret, fb_exchange_token: c.token })
  return renewed(label, c, (await call(label, `https://graph.facebook.com/${c.version}/oauth/access_token?${q}`)).data)
}

// ---------- Instagram (Graph API, professional accounts) ----------
// Media file fields from an IG Media object. Strings only; anything else is dropped.
const str = (x) => (typeof x === 'string' && x ? x : null)
export function igMedia(m) {
  return {
    mediaUrl: str(m.media_url),
    thumbnailUrl: str(m.thumbnail_url),
    productType: str(m.media_product_type),
    children: (Array.isArray(m.children?.data) ? m.children.data : []).slice(0, 10).map((c) => ({
      mediaType: str(c?.media_type),
      mediaUrl: str(c?.media_url),
      thumbnailUrl: str(c?.thumbnail_url),
    })),
  }
}

const ig = {
  label: 'Instagram',
  limit: 2200,
  formats: ['image', 'video'],
  needsMedia: true,
  competitors: true,
  inbox: true,
  fields: [
    { key: 'id', label: 'Instagram professional account ID', pattern: '^\\d+$' },
    { key: 'token', label: 'Access token', secret: true },
    { key: 'version', label: 'Graph API version', placeholder: 'v24.0', pattern: '^v\\d+\\.\\d+$' },
    { key: 'pageId', label: 'Linked Facebook Page ID (for DMs)', optional: true, pattern: '^\\d+$' },
    ...META_APP,
  ],
  renewal: META_RENEWAL,
  renewWith: ['appId', 'appSecret'],
  renews: (c) => !!(c.appId && c.appSecret),
  renewBefore: 14 * DAY,
  refreshToken: (c) => metaExchange('Instagram', c),
  graph(c, path, opts = {}) {
    return call('Instagram', `https://graph.facebook.com/${c.version}/${path}`, {
      ...opts,
      headers: { Authorization: 'Bearer ' + (opts.token || c.token) },
    }).then((r) => r.data)
  },
  async connect(c) {
    const p = await ig.profile(c)
    return { handle: p.handle, externalId: c.id, followers: p.followers }
  },
  tokenInfo: (c) => metaTokenInfo('Instagram', c.version, c.token),
  // Older pages of a competitor's posts, for the one-time look back: business discovery pages with after().
  pagedCompetitors: true,
  async profile(c, handle, { after } = {}) {
    // Everything about another account's media must come through this one expansion: a direct GET
    // on a returned media id is refused. media_url may be absent (licensed audio, downloads off).
    if (after != null && !/^[\w=-]{1,400}$/.test(after)) throw new ProviderError('Instagram returned an unexpected page cursor.')
    const f =
      `username,name,followers_count,media${after ? `.after(${after})` : ''}.limit(25){id,caption,like_count,comments_count,media_type,media_product_type,permalink,timestamp,` +
      'media_url,thumbnail_url,children{media_type,media_url,thumbnail_url}}'
    const q = handle ? `business_discovery.username(${handle}){${f}}` : f
    const r = await ig.graph(c, `${c.id}?fields=${encodeURIComponent(q)}`)
    const p = handle ? r.business_discovery : r
    if (!p?.username) throw new ProviderError('Instagram profile unavailable. Check the handle is a public professional account.')
    return {
      handle: p.username,
      name: p.name || p.username,
      followers: num(p.followers_count),
      next: p.media?.paging?.next ? p.media?.paging?.cursors?.after || null : null,
      posts: (p.media?.data || []).map((m) => ({
        externalId: m.id,
        permalink: m.permalink,
        caption: m.caption || '',
        format: m.media_type === 'CAROUSEL_ALBUM' ? 'CAROUSEL' : m.media_type || 'IMAGE',
        publishedAt: new Date(m.timestamp),
        likes: num(m.like_count),
        comments: num(m.comments_count),
        ...igMedia(m),
      })),
    }
  },
  async insights(c, id) {
    const r = await ig.graph(c, `${id}/insights?metric=reach,saved,shares,views`)
    const out = {}
    for (const m of r.data || []) out[m.name === 'saved' ? 'saves' : m.name] = m.values?.[0]?.value ?? m.total_value?.value ?? null
    return out
  },
  async publish(c, post, media, checkpoint) {
    if (!media) throw new ProviderError('Instagram posts need an image or video.')
    let container = post.container_id
    let link
    try {
      if (!container) {
        link = await media.link()
        const body = media.kind === 'video' ? { media_type: 'REELS', video_url: link.url } : { image_url: link.url }
        container = (await ig.graph(c, `${c.id}/media`, { method: 'POST', json: { ...body, caption: post.caption } })).id
        if (!container) throw new ProviderError('Instagram did not return a media container.', { uncertain: true })
        await checkpoint({ container_id: container })
      }
      let status = 'IN_PROGRESS'
      for (let i = 0; i < 30 && status === 'IN_PROGRESS'; i++) {
        status = (await ig.graph(c, `${container}?fields=status_code`)).status_code
        if (status === 'IN_PROGRESS') await wait(3000)
      }
      if (status !== 'FINISHED') throw new ProviderError(`Instagram could not process the media (${status}).`)
    } finally {
      link?.close()
    }
    const r = await ig.graph(c, `${c.id}/media_publish`, { method: 'POST', json: { creation_id: container } })
    if (!r.id) throw new ProviderError('Instagram did not confirm publication.', { uncertain: true })
    const m = await ig.graph(c, `${r.id}?fields=permalink`).catch(() => ({}))
    return { externalId: r.id, permalink: m.permalink || null }
  },
  async messagingToken(c) {
    if (!c.pageId) return c.token
    const pages = await ig.graph(c, 'me/accounts?fields=id,access_token,instagram_business_account&limit=100')
    const t = pages.data?.find((p) => p.id === c.pageId)?.access_token
    if (!t) throw new ProviderError('Reconnect the Facebook Page linked to this Instagram account.', { auth: true })
    return t
  },
  async inbox(c) {
    const token = await ig.messagingToken(c)
    const r = await ig.graph(c, `${c.id}/conversations?platform=instagram&fields=messages.limit(10){id,message,from,created_time}&limit=20`, { token })
    return (r.data || []).flatMap((conv) =>
      (conv.messages?.data || [])
        .filter((m) => m.id && m.message && m.from?.id && String(m.from.id) !== String(c.id))
        .map((m) => ({
          externalId: m.id,
          senderId: m.from.id,
          senderName: m.from.username || m.from.id,
          body: m.message,
          receivedAt: new Date(m.created_time),
        })),
    )
  },
  async reply(c, msg, text) {
    const token = await ig.messagingToken(c)
    const r = await ig.graph(c, `${c.id}/messages`, { method: 'POST', token, json: { recipient: { id: msg.sender_id }, message: { text } } })
    if (!r.message_id) throw new ProviderError('Check delivery on Instagram.', { uncertain: true })
  },
  async comments(c, mediaId) {
    const r = await ig.graph(c, `${mediaId}/comments?fields=id,text,username,timestamp&limit=50`)
    return (r.data || [])
      .filter((x) => x.id && x.text)
      .map((x) => ({ externalId: x.id, senderName: x.username || 'instagram', body: x.text, receivedAt: new Date(x.timestamp) }))
  },
  async commentReply(c, msg, text) {
    const r = await ig.graph(c, `${msg.external_id}/replies`, { method: 'POST', json: { message: text } })
    if (!r.id) throw new ProviderError('Check the reply on Instagram.', { uncertain: true })
  },
  // Instagram's private reply: one direct message to the person who left a comment, within 7 days of it.
  async privateReply(c, msg, text) {
    const token = await ig.messagingToken(c)
    const r = await ig.graph(c, `${c.id}/messages`, { method: 'POST', token, json: { recipient: { comment_id: msg.external_id }, message: { text } } })
    if (!r.message_id) throw new ProviderError('Check delivery on Instagram.', { uncertain: true })
  },
}

// ---------- Facebook Page ----------
const fb = {
  label: 'Facebook Page',
  limit: 63206,
  formats: ['text', 'image'],
  fields: [
    { key: 'id', label: 'Page ID', pattern: '^\\d+$' },
    { key: 'token', label: 'Page access token', secret: true },
    { key: 'version', label: 'Graph API version', placeholder: 'v24.0', pattern: '^v\\d+\\.\\d+$' },
    ...META_APP,
  ],
  renewal: META_RENEWAL,
  renewWith: ['appId', 'appSecret'],
  renews: (c) => !!(c.appId && c.appSecret),
  renewBefore: 14 * DAY,
  // A Page token taken from a long-lived token has no expiry date, so prefer it when Meta returns one.
  async refreshToken(c) {
    const r = await metaExchange('Facebook', c)
    const page = await fb.graph(r.creds, `${c.id}?fields=access_token`).catch(() => null)
    return page?.access_token ? { creds: { ...r.creds, token: page.access_token }, expiresAt: null } : r
  },
  graph: (c, path, opts = {}) =>
    call('Facebook', `https://graph.facebook.com/${c.version}/${path}`, { ...opts, headers: { Authorization: 'Bearer ' + c.token } }).then((r) => r.data),
  async connect(c) {
    const p = await fb.profile(c)
    return { handle: p.handle, externalId: c.id, followers: p.followers }
  },
  tokenInfo: (c) => metaTokenInfo('Facebook', c.version, c.token),
  async profile(c) {
    const p = await fb.graph(c, `${c.id}?fields=name,followers_count,posts.limit(25){id,message,permalink_url,created_time,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)}`)
    return {
      handle: p.name,
      name: p.name,
      followers: num(p.followers_count),
      posts: (p.posts?.data || []).map((m) => ({
        externalId: m.id,
        permalink: m.permalink_url,
        caption: m.message || '',
        format: 'POST',
        publishedAt: new Date(m.created_time),
        likes: num(m.reactions?.summary?.total_count),
        comments: num(m.comments?.summary?.total_count),
        shares: num(m.shares?.count ?? 0),
      })),
    }
  },
  async publish(c, post, media) {
    let link
    try {
      let r
      if (media?.kind === 'image') {
        link = await media.link()
        r = await fb.graph(c, `${c.id}/photos`, { method: 'POST', json: { url: link.url, caption: post.caption } })
      } else r = await fb.graph(c, `${c.id}/feed`, { method: 'POST', json: { message: post.caption } })
      const id = r.post_id || r.id
      if (!id) throw new ProviderError('Facebook did not confirm publication.', { uncertain: true })
      return { externalId: id, permalink: `https://www.facebook.com/${id}` }
    } finally {
      link?.close()
    }
  },
}

// ---------- Threads ----------
const threads = {
  label: 'Threads',
  limit: 500,
  formats: ['text', 'image'],
  fields: [
    { key: 'id', label: 'Threads user ID', pattern: '^\\d+$' },
    { key: 'token', label: 'Access token', secret: true },
  ],
  api: (c, path, opts = {}) =>
    call('Threads', `https://graph.threads.com/v1.0/${path}`, { ...opts, headers: { Authorization: 'Bearer ' + c.token } }).then((r) => r.data),
  async connect(c) {
    const p = await threads.profile(c)
    return { handle: p.handle, externalId: c.id, followers: p.followers }
  },
  // Threads long-lived tokens last 60 days and can be refreshed by their holder once they are a day
  // old, which also tells us the new expiry. https://developers.facebook.com/docs/threads/get-started/long-lived-tokens
  renews: () => true,
  renewBefore: 14 * DAY,
  renewMinAge: DAY,
  async refreshToken(c) {
    const r = await call('Threads', `https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(c.token)}`)
    return renewed('Threads', c, r.data)
  },
  async profile(c) {
    const [me, list, ins] = await Promise.all([
      threads.api(c, `${c.id}?fields=username,name`),
      threads.api(c, `${c.id}/threads?fields=id,text,permalink,timestamp,media_type&limit=25`),
      threads.api(c, `${c.id}/threads_insights?metric=followers_count`).catch(() => ({})),
    ])
    return {
      handle: me.username,
      name: me.name || me.username,
      followers: num(ins.data?.[0]?.total_value?.value),
      posts: (list.data || []).map((m) => ({
        externalId: m.id,
        permalink: m.permalink,
        caption: m.text || '',
        format: m.media_type === 'TEXT_POST' ? 'TEXT' : m.media_type || 'TEXT',
        publishedAt: new Date(m.timestamp),
      })),
    }
  },
  async insights(c, id) {
    const r = await threads.api(c, `${id}/insights?metric=views,likes,replies,reposts,quotes`)
    const o = {}
    for (const m of r.data || []) o[m.name] = m.values?.[0]?.value ?? m.total_value?.value ?? null
    return { views: o.views, likes: o.likes, comments: o.replies, shares: (o.reposts || 0) + (o.quotes || 0) }
  },
  async publish(c, post, media, checkpoint) {
    let container = post.container_id
    let link
    try {
      if (!container) {
        const body = { text: post.caption, media_type: 'TEXT' }
        if (media?.kind === 'image') {
          link = await media.link()
          Object.assign(body, { media_type: 'IMAGE', image_url: link.url })
        }
        container = (await threads.api(c, `${c.id}/threads`, { method: 'POST', form: body })).id
        await checkpoint({ container_id: container })
        if (media) await wait(30000) // Threads asks for ~30 s of processing before publishing media.
      }
      const r = await threads.api(c, `${c.id}/threads_publish`, { method: 'POST', form: { creation_id: container } })
      const m = await threads.api(c, `${r.id}?fields=permalink`).catch(() => ({}))
      return { externalId: r.id, permalink: m.permalink || null }
    } finally {
      link?.close()
    }
  },
}

// Media file fields from Mastodon attachments. url may be null while the server processes it.
export function mastoMedia(list) {
  const a = Array.isArray(list) ? list : []
  if (!a.length) return {}
  const one = (x) => {
    const video = x?.type === 'video' || x?.type === 'gifv'
    return { mediaType: video ? 'VIDEO' : 'IMAGE', mediaUrl: video ? null : str(x?.url), thumbnailUrl: str(x?.preview_url) }
  }
  const first = one(a[0])
  return { mediaUrl: first.mediaUrl, thumbnailUrl: first.thumbnailUrl, children: a.length > 1 ? a.slice(0, 10).map(one) : [] }
}

// ---------- Mastodon ----------
function mastoAccount(handle) {
  const m = /^@?([\w.]+)@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(handle || '')
  if (!m) throw new ProviderError('Use the full Mastodon handle, like name@mastodon.social.')
  return { user: m[1], host: m[2].toLowerCase() }
}
const mastodon = {
  label: 'Mastodon',
  limit: 500,
  formats: ['text', 'image'],
  competitors: true,
  publicCompetitors: true,
  fields: [
    { key: 'server', label: 'Server URL', placeholder: 'https://mastodon.social' },
    { key: 'token', label: 'Access token', secret: true },
  ],
  origin(c) {
    const u = new URL(c.server)
    if (u.protocol !== 'https:') throw new ProviderError('Use an https:// Mastodon server.')
    return u.origin
  },
  api: (c, path, opts = {}) =>
    call('Mastodon', mastodon.origin(c) + path, { ...opts, publicOnly: true, headers: { Authorization: 'Bearer ' + c.token, ...opts.headers } }).then((r) => r.data),
  async connect(c) {
    const me = await mastodon.api(c, '/api/v1/accounts/verify_credentials')
    return { handle: `${me.acct}@${new URL(mastodon.origin(c)).host}`, externalId: me.id, followers: me.followers_count }
  },
  map(s) {
    return {
      externalId: s.id,
      permalink: s.url,
      caption: tags(s.content || ''),
      format: s.media_attachments?.length > 1 ? 'CAROUSEL' : s.media_attachments?.length ? s.media_attachments[0].type.toUpperCase() : 'TEXT',
      ...mastoMedia(s.media_attachments),
      publishedAt: new Date(s.created_at),
      likes: num(s.favourites_count),
      comments: num(s.replies_count),
      shares: num(s.reblogs_count),
    }
  },
  async profile(c, handle) {
    let acct, base
    if (handle) {
      const { user, host } = mastoAccount(handle)
      base = 'https://' + host
      acct = (await call('Mastodon', `${base}/api/v1/accounts/lookup?acct=${encodeURIComponent(user)}`, { publicOnly: true })).data
    } else {
      base = mastodon.origin(c)
      acct = await mastodon.api(c, '/api/v1/accounts/verify_credentials')
    }
    const statuses = (await call('Mastodon', `${base}/api/v1/accounts/${encodeURIComponent(acct.id)}/statuses?limit=25&exclude_reblogs=true&exclude_replies=true`, { publicOnly: true })).data
    return {
      handle: handle || `${acct.acct}@${new URL(base).host}`,
      name: acct.display_name || acct.acct,
      followers: num(acct.followers_count),
      posts: statuses.map(mastodon.map),
    }
  },
  async publish(c, post, media) {
    const body = { status: post.caption, visibility: 'public' }
    if (media?.kind === 'image') {
      const form = new FormData()
      form.append('file', new Blob([await media.bytes()], { type: media.mime }), 'image')
      const up = await mastodon.api(c, '/api/v2/media', { method: 'POST', body: form, timeout: 60000 })
      body.media_ids = [up.id]
    }
    const r = await mastodon.api(c, '/api/v1/statuses', { method: 'POST', json: body, headers: { 'Idempotency-Key': post.id } })
    return { externalId: r.id, permalink: r.url }
  },
}

// Media file fields from a Bluesky embed view: images carry thumb/fullsize CDN links, video a
// playlist and a thumbnail. Only the stills are used; the playlist is never fetched.
export function bskyMedia(embed) {
  const imgs = Array.isArray(embed?.images) ? embed.images : []
  if (imgs.length)
    return {
      mediaUrl: str(imgs[0]?.fullsize),
      thumbnailUrl: str(imgs[0]?.thumb),
      children: imgs.length > 1 ? imgs.slice(0, 10).map((i) => ({ mediaType: 'IMAGE', mediaUrl: str(i?.fullsize), thumbnailUrl: str(i?.thumb) })) : [],
    }
  if (String(embed?.$type || '').includes('video')) return { thumbnailUrl: str(embed?.thumbnail), children: [] }
  return {}
}

// ---------- Bluesky ----------
const BSKY_PUBLIC = 'https://public.api.bsky.app/xrpc/'
const bluesky = {
  label: 'Bluesky',
  limit: 300,
  formats: ['text', 'image'],
  competitors: true,
  publicCompetitors: true,
  fields: [
    { key: 'handle', label: 'Handle', placeholder: 'brand.bsky.social' },
    { key: 'password', label: 'App password', secret: true },
  ],
  async session(c) {
    const r = await call('Bluesky', 'https://bsky.social/xrpc/com.atproto.server.createSession', {
      method: 'POST',
      json: { identifier: c.handle, password: c.password },
    })
    return r.data
  },
  async connect(c) {
    const s = await bluesky.session(c)
    const p = await bluesky.profile(c, s.handle)
    return { handle: s.handle, externalId: s.did, followers: p.followers }
  },
  async profile(c, handle) {
    const actor = encodeURIComponent(handle || c.handle)
    const [p, feed] = await Promise.all([
      call('Bluesky', `${BSKY_PUBLIC}app.bsky.actor.getProfile?actor=${actor}`).then((r) => r.data),
      call('Bluesky', `${BSKY_PUBLIC}app.bsky.feed.getAuthorFeed?actor=${actor}&limit=30&filter=posts_no_replies`).then((r) => r.data),
    ])
    return {
      handle: p.handle,
      name: p.displayName || p.handle,
      followers: num(p.followersCount),
      posts: (feed.feed || [])
        .filter((f) => !f.reason && f.post?.author?.did === p.did)
        .map(({ post }) => ({
          externalId: post.uri,
          permalink: `https://bsky.app/profile/${p.handle}/post/${post.uri.split('/').pop()}`,
          caption: post.record?.text || '',
          format: post.embed?.images ? (post.embed.images.length > 1 ? 'CAROUSEL' : 'IMAGE') : post.embed?.$type?.includes('video') ? 'VIDEO' : 'TEXT',
          ...bskyMedia(post.embed),
          publishedAt: new Date(post.record?.createdAt || post.indexedAt),
          likes: num(post.likeCount),
          comments: num(post.replyCount),
          shares: num((post.repostCount || 0) + (post.quoteCount || 0)),
        })),
    }
  },
  async publish(c, post, media) {
    const s = await bluesky.session(c)
    const auth = { Authorization: 'Bearer ' + s.accessJwt }
    const record = { $type: 'app.bsky.feed.post', text: post.caption, createdAt: new Date().toISOString() }
    const url = /https?:\/\/[^\s]+/.exec(post.caption)
    if (url) {
      const start = Buffer.byteLength(post.caption.slice(0, url.index))
      record.facets = [{ index: { byteStart: start, byteEnd: start + Buffer.byteLength(url[0]) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: url[0] }] }]
    }
    if (media?.kind === 'image') {
      const up = await call('Bluesky', 'https://bsky.social/xrpc/com.atproto.repo.uploadBlob', {
        method: 'POST',
        headers: { ...auth, 'Content-Type': media.mime },
        body: await media.bytes(),
        timeout: 60000,
      })
      record.embed = { $type: 'app.bsky.embed.images', images: [{ alt: media.title || '', image: up.data.blob }] }
    }
    const r = await call('Bluesky', 'https://bsky.social/xrpc/com.atproto.repo.createRecord', {
      method: 'POST',
      headers: auth,
      json: { repo: s.did, collection: 'app.bsky.feed.post', record },
    })
    return { externalId: r.data.uri, permalink: `https://bsky.app/profile/${s.handle}/post/${r.data.uri.split('/').pop()}` }
  },
}

// ---------- LinkedIn (organization pages) ----------
const linkedin = {
  label: 'LinkedIn Page',
  limit: 3000,
  formats: ['text'],
  fields: [
    { key: 'orgId', label: 'Organization ID', pattern: '^\\d+$' },
    { key: 'token', label: 'Access token (w_organization_social)', secret: true },
    { key: 'name', label: 'Page name' },
    { key: 'refreshToken', label: 'Refresh token', secret: true, optional: true },
    { key: 'clientId', label: 'Client ID', optional: true },
    { key: 'clientSecret', label: 'Client secret', secret: true, optional: true },
  ],
  renewal: 'Add the refresh token, client ID and client secret so Relay can renew access automatically.',
  renewWith: ['refreshToken', 'clientId', 'clientSecret'],
  renews: (c) => !!(c.refreshToken && c.clientId && c.clientSecret),
  renewBefore: 14 * DAY,
  // https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens
  async refreshToken(c) {
    const r = await call('LinkedIn', 'https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      form: { grant_type: 'refresh_token', refresh_token: c.refreshToken, client_id: c.clientId, client_secret: c.clientSecret },
    })
    return renewed('LinkedIn', c, r.data)
  },
  async connect(c) {
    return { handle: c.name, externalId: c.orgId, followers: null }
  },
  async profile(c) {
    return { handle: c.name, name: c.name, followers: null, posts: [] }
  },
  async publish(c, post) {
    const r = await call('LinkedIn', 'https://api.linkedin.com/v2/ugcPosts', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + c.token, 'X-Restli-Protocol-Version': '2.0.0' },
      json: {
        author: `urn:li:organization:${c.orgId}`,
        lifecycleState: 'PUBLISHED',
        specificContent: { 'com.linkedin.ugc.ShareContent': { shareCommentary: { text: post.caption }, shareMediaCategory: 'NONE' } },
        visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
      },
    })
    const id = r.headers.get('x-restli-id')
    if (!id) throw new ProviderError('LinkedIn did not confirm publication.', { uncertain: true })
    return { externalId: id, permalink: `https://www.linkedin.com/feed/update/${id}` }
  },
}

// ---------- X ----------
const x = {
  label: 'X',
  limit: 280,
  formats: ['text'],
  fields: [
    { key: 'token', label: 'OAuth 2.0 user access token (tweet.write)', secret: true },
    { key: 'refreshToken', label: 'Refresh token (offline.access)', secret: true, optional: true },
    { key: 'clientId', label: 'Client ID', optional: true },
    { key: 'clientSecret', label: 'Client secret, for confidential apps', secret: true, optional: true },
  ],
  renewal: 'X access lasts two hours. Add the refresh token and client ID so Relay can renew it automatically.',
  renewWith: ['refreshToken', 'clientId'],
  renews: (c) => !!(c.refreshToken && c.clientId),
  renewBefore: 10 * 60_000,
  shortLived: true, // renewed around the clock, so its expiry is not worth a warning
  // https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code
  async refreshToken(c) {
    const r = await call('X', 'https://api.x.com/2/oauth2/token', {
      method: 'POST',
      form: { grant_type: 'refresh_token', refresh_token: c.refreshToken, client_id: c.clientId },
      headers: c.clientSecret ? { Authorization: 'Basic ' + Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64') } : {},
    })
    return renewed('X', c, r.data)
  },
  api: (c, path, opts = {}) => call('X', 'https://api.x.com/2/' + path, { ...opts, headers: { Authorization: 'Bearer ' + c.token } }).then((r) => r.data),
  async connect(c) {
    const r = await x.api(c, 'users/me?user.fields=public_metrics')
    return { handle: r.data.username, externalId: r.data.id, followers: r.data.public_metrics?.followers_count ?? null }
  },
  async profile(c) {
    const me = await x.api(c, 'users/me?user.fields=public_metrics')
    const t = await x.api(c, `users/${me.data.id}/tweets?max_results=25&exclude=replies,retweets&tweet.fields=created_at,public_metrics`)
    return {
      handle: me.data.username,
      name: me.data.name,
      followers: me.data.public_metrics?.followers_count ?? null,
      posts: (t.data || []).map((p) => ({
        externalId: p.id,
        permalink: `https://x.com/${me.data.username}/status/${p.id}`,
        caption: p.text,
        format: 'TEXT',
        publishedAt: new Date(p.created_at),
        likes: num(p.public_metrics?.like_count),
        comments: num(p.public_metrics?.reply_count),
        shares: num((p.public_metrics?.retweet_count || 0) + (p.public_metrics?.quote_count || 0)),
        views: num(p.public_metrics?.impression_count),
      })),
    }
  },
  async publish(c, post) {
    const r = await x.api(c, 'tweets', { method: 'POST', json: { text: post.caption } })
    return { externalId: r.data.id, permalink: `https://x.com/i/status/${r.data.id}` }
  },
}

export const adapters = { instagram: ig, facebook: fb, threads, mastodon, bluesky, linkedin, x }
export const PLATFORMS = Object.keys(adapters)

export function catalog() {
  return Object.entries(adapters).map(([id, a]) => ({
    id,
    label: a.label,
    limit: a.limit,
    formats: a.formats,
    needsMedia: !!a.needsMedia,
    competitors: !!a.competitors,
    inbox: !!a.inbox,
    renewal: a.renewal || null,
    fields: a.fields.map(({ key, label, secret, optional, placeholder }) => ({ key, label, secret: !!secret, optional: !!optional, placeholder })),
  }))
}

export function checkCredentials(platform, input) {
  const a = adapters[platform]
  const out = {}
  for (const f of a.fields) {
    const val = typeof input?.[f.key] === 'string' ? input[f.key].trim() : ''
    if (!val) {
      if (f.optional) continue
      throw new ProviderError(`${f.label} is required.`)
    }
    if (val.length > 4096 || (f.pattern && !new RegExp(f.pattern).test(val))) throw new ProviderError(`${f.label} is not in the expected format.`)
    out[f.key] = val
  }
  // Half of the renewal details would look saved but never renew anything.
  const extra = a.fields.filter((f) => f.optional && /^(app|client|refresh)/.test(f.key))
  if (extra.some((f) => out[f.key]) && a.renewWith?.some((k) => !out[k]))
    throw new ProviderError(`Automatic renewal needs all of these: ${a.fields.filter((f) => a.renewWith.includes(f.key)).map((f) => f.label).join(', ')}.`)
  return out
}
