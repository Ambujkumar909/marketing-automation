// A stand-in Instagram account with a memory: uploads, processing, publishing, the list of posts, comments
// and numbers, on top of graphMock. It keeps the one record the tests trust: what really went out, and when.
// It also behaves badly on request, in every way the real one does.
import { META_ERRORS } from './graph-mock.mjs'

export function instagramMock(graph, { id = '1', username = 'snack', followers = 1000 } = {}) {
  const ig = {
    id, containers: new Map(), posts: [], comments: [], dms: [], replies: [], messages: [], uploads: [],
    // (step, info) => a [status, body] to answer instead, 'lost' (done, but no answer comes back), 'timeout'
    // (not done, no answer), or nothing. step: create, status, publish, list, profile, comments, reply, insights, permalink.
    fault: () => null,
    processing: 0, // how many times a new upload answers IN_PROGRESS first
    score: () => 20, // likes for a post, once it has settled
    checkFiles: true, // fetches every file, as Instagram does
    tokenInfo: { expires_at: 0, data_access_expires_at: 0 },
  }
  let n = 0
  const at = () => new Date()
  const answer = async (step, info, run) => {
    const f = await ig.fault(step, info)
    if (f === 'timeout') throw new TypeError('fetch failed')
    if (Array.isArray(f)) return f
    const r = await run()
    if (f === 'lost') throw new TypeError('fetch failed')
    return r
  }
  const read = (init) => JSON.parse(init.body)
  const v = `^/v[\\d.]+/${id}`
  graph.on('POST', new RegExp(`${v}/media$`), (_, init) => answer('create', read(init), async () => {
    const x = read(init)
    if (x.image_url && ig.checkFiles) {
      const r = await fetch(x.image_url)
      const type = r.headers.get('content-type')
      const size = (await r.arrayBuffer()).byteLength
      ig.uploads.push({ status: r.status, type, size })
      if (r.status !== 200 || type !== 'image/jpeg' || !size) return [400, { error: { message: 'Media download has failed.', type: 'OAuthException', code: 9004 } }]
    }
    if (x.media_type === 'CAROUSEL' && x.children.split(',').some((c) => !ig.containers.get(c))) return META_ERRORS.badParam
    const c = { id: 'c' + ++n, ...x, left: ig.processing, status: 'FINISHED', at: at() }
    ig.containers.set(c.id, c)
    return [200, { id: c.id }]
  }))
  graph.on('GET', /^\/v[\d.]+\/c\d+\?fields=status_code/, (url) => {
    const c = ig.containers.get(url.pathname.split('/').pop())
    return answer('status', c, () => {
      if (!c) return META_ERRORS.badParam
      if (at() - c.at > 24 * 3600_000 && c.status !== 'PUBLISHED') return [200, { status_code: 'EXPIRED' }]
      if (c.left > 0) return c.left--, [200, { status_code: 'IN_PROGRESS' }]
      return [200, { status_code: c.status }]
    })
  })
  graph.on('POST', new RegExp(`${v}/media_publish$`), (_, init) => {
    const c = ig.containers.get(read(init).creation_id)
    return answer('publish', c, () => {
      if (!c) return META_ERRORS.badParam
      // As the real one: asking twice for the same upload does not post it twice, but a second upload would.
      if (c.status === 'PUBLISHED') return [400, { error: { message: 'The media has already been published.', type: 'OAuthException', code: 100 } }]
      c.status = 'PUBLISHED'
      const p = { id: 'p' + ++n, caption: c.caption, at: at(), carousel: c.media_type === 'CAROUSEL' }
      ig.posts.push(p)
      return [200, { id: p.id }]
    })
  })
  const row = (p) => ({ id: p.id, caption: p.caption, permalink: 'https://www.instagram.com/p/' + p.id, timestamp: p.at.toISOString(), media_type: p.carousel ? 'CAROUSEL_ALBUM' : 'IMAGE', like_count: p.likes ?? 0, comments_count: ig.comments.filter((c) => c.post === p.id).length })
  graph.on('GET', new RegExp(`${v}/media\\?fields=id,caption`), () => answer('list', null, () => [200, { data: ig.posts.slice(-10).reverse().map(row) }]))
  graph.on('GET', /^\/v[\d.]+\/p\d+\?fields=permalink/, (url) => answer('permalink', null, () => [200, { permalink: 'https://www.instagram.com/p/' + url.pathname.split('/').pop() }]))
  graph.on('GET', new RegExp(`${v}\\?fields=username`), () => answer('profile', null, () => {
    for (const p of ig.posts) p.likes = Math.round(ig.score(p) * Math.min(1, (at() - p.at) / (72 * 3600_000)))
    return [200, { username, name: username, followers_count: followers, media: { data: ig.posts.slice(-25).reverse().map(row) } }]
  }))
  graph.on('GET', /^\/v[\d.]+\/p\d+\/insights/, () => answer('insights', null, () => [200, { data: [] }]))
  graph.on('GET', /^\/v[\d.]+\/p\d+\/comments/, (url) => answer('comments', null, () => [200, { data: ig.comments.filter((c) => c.post === url.pathname.split('/')[2]).map((c) => ({ id: c.id, text: c.text, username: c.from, timestamp: c.at.toISOString() })) }]))
  graph.on('POST', /^\/v[\d.]+\/k\d+\/replies$/, (url, init) => {
    const comment = url.pathname.split('/')[2]
    return answer('reply', comment, () => (ig.replies.push({ comment, text: read(init).message, at: at() }), [200, { id: 'r' + ++n }]))
  })
  graph.on('GET', new RegExp(`${v}/conversations`), () => [200, { data: ig.dms.map((d) => ({ messages: { data: [{ id: d.id, message: d.text, from: { id: d.from, username: d.from }, created_time: d.at.toISOString() }] } })) }])
  graph.on('POST', new RegExp(`${v}/messages$`), (_, init) => (ig.messages.push(read(init)), [200, { message_id: 'm' + ++n }]))
  graph.on('GET', /^\/v[\d.]+\/debug_token/, () => [200, { data: { is_valid: true, ...ig.tokenInfo } }])
  ig.dm = (from, text, when = at()) => ig.dms.push({ id: 'd' + ++n, from, text, at: when })
  ig.comment = (post, from, text, when = at()) => ig.comments.push({ id: 'k' + ++n, post: post.id, from, text, at: when })
  return ig
}
