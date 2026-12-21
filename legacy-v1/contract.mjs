// Shared by the browser, HTTP adapter and request tests. Only declared fields cross the wire.
export const routes = [
  ['post', 'POST', 'posts', 'caption type channel url time draft immediate'],
  ['post', 'PUT', 'posts/:id', 'caption type channel url time draft immediate'],
  ['cancel', 'DELETE', 'posts/:id'],
  [
    'plan',
    'POST',
    'campaigns',
    'offer goal time count gap channel link writer assets',
  ],
  ['approve', 'POST', 'campaigns/:id/approvals'],
  ['hold', 'DELETE', 'campaigns/:id/approvals'],
  ['brand', 'PUT', 'brand', 'name voice audience cta'],
  ['track', 'POST', 'competitors', 'name'],
  ['remove', 'DELETE', 'competitors/:id'],
  ['asset', 'POST', 'assets', 'title type url'],
  ['forget', 'DELETE', 'assets/:id'],
  ['reply', 'POST', 'messages/:id/replies', 'body'],
  ['commentReply', 'POST', 'comments/:id/replies', 'body'],
  ['simulate', 'POST', 'demo/messages', 'body'],
  ['stage', 'PUT', 'leads/:id', 'stage value notes campaign'],
  ['rule', 'POST', 'rules', 'keyword body'],
  ['disable', 'DELETE', 'rules/:id'],
  ['sync', 'POST', 'syncs'],
  ['weekly', 'PUT', 'reports/schedule', 'enabled'],
  ['generate', 'POST', 'captions', 'assets facts goal'],
  ['editorial', 'PUT', 'editorial', 'assets facts goal mode time gap'],
  ['stopEditorial', 'DELETE', 'editorial'],
  ['analyze', 'POST', 'reports'],
  ['pause', 'PUT', 'automation', 'value'],
].map(([op, method, path, list = '']) => ({
  op,
  method,
  path,
  fields: list ? list.split(' ') : [],
}))
export const root = '/api/v1/'
export function requestFor(data) {
  const route = routes.find(
    (r) =>
      r.op === data.op &&
      (data.op !== 'post' || r.path.includes(':id') === Boolean(data.id)),
  )
  if (!route) throw Error('Unknown operation')
  const body = Object.fromEntries(route.fields.map((k) => [k, data[k]]))
  return {
    url: root + route.path.replace(':id', encodeURIComponent(data.id)),
    method: route.method,
    body: JSON.stringify(body),
  }
}
export function match(method, path, data) {
  for (const r of routes) {
    if (r.method !== method) continue
    const m = new RegExp('^' + r.path.replace(':id', '([^/]+)') + '$').exec(
      path,
    )
    if (!m) continue
    const id = m[1] ? decodeURIComponent(m[1]) : undefined
    if (id && id.length > 1024) throw Error('Invalid identifier')
    for (const [k, v] of Object.entries(data)) {
      if (!r.fields.includes(k)) throw Error('Unexpected field')
      if (k === 'assets') {
        if (
          !Array.isArray(v) ||
          v.length > 100 ||
          !v.every((x) => typeof x === 'string')
        )
          throw Error('Invalid media list')
      } else if (k === 'draft' || k === 'enabled' || k === 'immediate') {
        if (typeof v !== 'boolean') throw Error('Expected true or false')
      } else if (
        typeof v !== 'string' &&
        !(typeof v === 'number' && ['count', 'gap', 'value'].includes(k))
      )
        throw Error('Invalid input type')
    }
    if (r.op === 'weekly' && typeof data.enabled !== 'boolean')
      throw Error('Choose a report schedule')
    if (r.op === 'pause' && !['yes', 'no'].includes(data.value))
      throw Error('Choose an automation state')
    if (
      data.channel &&
      !['Instagram', 'Mastodon', 'Both'].includes(data.channel)
    )
      throw Error('Invalid channel')
    if (r.op === 'post' && data.channel === 'Both')
      throw Error('Choose one channel')
    if (data.writer && !['ai', 'template'].includes(data.writer))
      throw Error('Invalid writer')
    return { ...data, op: r.op, id, ...(r.op === 'remove' ? { name: id } : {}) }
  }
  return null
}
