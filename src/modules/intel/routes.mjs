// HTTP routes for captured competitor intelligence (phase 1: captured posts, files, retention
// settings). Every query runs inside the workspace's row-level-security context.
import { AppError, bad, notFound, v } from '../../http.mjs'
import { search, ask, parseFilters } from './retrieve.mjs'
import { embedderFrom } from './embed.mjs'
import { complete } from '../ai.mjs'
import { config } from '../../config.mjs'

const LEVELS = ['none', 'thumbnail', 'image', 'frames']

export function routes(app, { sql }) {
  const embedder = () => embedderFrom(config.ml)

  // Hybrid search over analysed posts (no model call).
  app.route('GET', '/api/v1/intel/search', { perm: 'analytics.view' }, async (ctx) => {
    const q = String(ctx.query.get('q') || '').slice(0, 300)
    const k = Math.min(25, Math.max(1, Number(ctx.query.get('k')) || 8))
    const filters = parseFilters(ctx.query)
    const rows = await ctx.tx((tx) => search(tx, { q, filters, k }, embedder()))
    return rows.map(({ computed, ...r }) => ({ ...r, engagement: computed?.engagement ?? null }))
  })

  // A grounded answer with citations to the posts it rests on.
  app.route('POST', '/api/v1/intel/ask', { perm: 'ai.use', limit: ['ai', 12, 60_000] }, async (ctx) => {
    const question = v.str(ctx.body, 'question', { max: 500, label: 'Question' })
    const deep = v.bool(ctx.body, 'deep', { optional: true }) ?? false
    const filters = parseFilters(ctx.body.filters && typeof ctx.body.filters === 'object' ? ctx.body.filters : {})
    try {
      return await ask(ctx.tx, { question, filters, deep }, { embedder: embedder(), call: (opts) => complete(sql, ctx.org.id, opts) })
    } catch (e) {
      if (e.ungrounded) throw new AppError(502, 'ungrounded', e.message)
      throw e
    }
  })

  app.route('GET', '/api/v1/intel/posts', { perm: 'analytics.view' }, async (ctx) => {
    const limit = Math.min(100, Math.max(1, Number(ctx.query.get('limit')) || 50))
    const offset = Math.max(0, Number(ctx.query.get('offset')) || 0)
    const account = ctx.query.get('account')
    const level = ctx.query.get('capture')
    if (account) v.uuid(account, 'account')
    if (level && !LEVELS.includes(level)) throw bad('Unknown capture level.', { capture: 'choice' })
    return ctx.tx((tx) => tx`
      select m.id, m.account_kind, m.account_id, m.platform, m.permalink, m.caption, m.format, m.product_type, m.published_at,
        m.likes, m.comments, m.shares, m.views, m.interactions, m.capture_level, m.captured_at,
        coalesce(k.handle, c.handle) handle,
        exists (select 1 from media_embeddings e where e.media_id = m.id) embedded,
        coalesce((select json_agg(json_build_object('id', a.id, 'role', a.role, 'position', a.position, 'expiresAt', a.expires_at) order by a.position)
          from media_assets a where a.media_id = m.id and a.expires_at > now()), '[]') files
      from media m
      left join competitors k on m.account_kind = 'competitor' and k.id = m.account_id
      left join channels c on m.account_kind = 'channel' and c.id = m.account_id
      where true ${account ? tx`and m.account_id = ${account}` : tx``} ${level ? tx`and m.capture_level = ${level}` : tx``}
      order by m.published_at desc limit ${limit} offset ${offset}`)
  })

  // A captured file, only while it is retained. After expiry it is gone even before the purge runs.
  app.route('GET', '/api/v1/intel/files/:id', { perm: 'analytics.view' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'file')
    const [row] = await ctx.tx((tx) => tx`select id, mime, bytes, expires_at from media_assets where id = ${id} and expires_at > now()`)
    if (!row) throw notFound('File')
    const maxAge = Math.max(0, Math.min(3600, Math.floor((row.expires_at - Date.now()) / 1000)))
    ctx.res.setHeader('Cache-Control', `private, max-age=${maxAge}`)
    ctx.res.setHeader('Content-Type', row.mime)
    ctx.res.setHeader('Content-Length', row.bytes.length)
    ctx.res.end(row.bytes)
  })

  app.route('GET', '/api/v1/org/retention', { perm: 'analytics.view' }, (ctx) => ({
    framesHours: ctx.org.retain_frames_hours,
    imagesHours: ctx.org.retain_images_hours,
    deleteAfterAnalysis: ctx.org.delete_after_analysis,
    maxFramesHours: 72,
    maxImagesHours: 168,
  }))

  app.route('PUT', '/api/v1/org/retention', { perm: 'automation.manage' }, async (ctx) => {
    const frames = v.num(ctx.body, 'framesHours', { min: 1, max: 72, int: true, label: 'Reel file retention' })
    const images = v.num(ctx.body, 'imagesHours', { min: 1, max: 168, int: true, label: 'Photo retention' })
    const afterAnalysis = v.bool(ctx.body, 'deleteAfterAnalysis', { optional: true }) ?? ctx.org.delete_after_analysis
    await ctx.tx(async (tx) => {
      await tx`update orgs set retain_frames_hours = ${frames}, retain_images_hours = ${images}, delete_after_analysis = ${afterAnalysis}
        where id = ${ctx.org.id}`
      // Shortening applies to files already held, not only to new ones.
      await tx`update media_assets set expires_at = least(expires_at, created_at + (case when role = 'image' then ${images}::int else ${frames}::int end) * interval '1 hour')`
    })
    await ctx.audit('intel.retention_updated', 'org', ctx.org.id, { framesHours: frames, imagesHours: images, deleteAfterAnalysis: afterAnalysis })
    return { framesHours: frames, imagesHours: images, deleteAfterAnalysis: afterAnalysis }
  })
}
