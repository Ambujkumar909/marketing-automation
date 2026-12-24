// HTTP routes for captured competitor intelligence (phase 1: captured posts, files, retention
// settings). Every query runs inside the workspace's row-level-security context.
import { AppError, bad, notFound, forbidden, v } from '../../http.mjs'
import { search, ask, parseFilters } from './retrieve.mjs'
import { embedderFrom } from './embed.mjs'
import { complete, writeCaption } from '../ai.mjs'
import { loadGaps } from './gaps.mjs'
import { loadTrends } from './trends.mjs'
import { BACKFILL, backfillEstimate } from './backfill.mjs'
import { assignAnchors } from './discover.mjs'
import { hookLab } from './hooks.mjs'
import { loadPlaybook, planAndWrite, savePlan, nextSlotTime, calibration, backtestHistory } from './learn.mjs'
import { slotHour } from './playbook.mjs'
import { zonedTime, localDay, goalFor } from './calendar.mjs'
import { config } from '../../config.mjs'
import { outside } from '../../db.mjs'
import { creativeFor, MAKING } from '../creative/start.mjs'

const LEVELS = ['none', 'thumbnail', 'image', 'frames']
const ALERT_STATUS = ['open', 'dismissed', 'all']
const CATEGORY_MOVES = { candidate: ['active', 'retired'], active: ['retired'], retired: ['active'] }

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

  // Competitor moves, newest first. Computed in code by the worker; reading them costs nothing.
  app.route('GET', '/api/v1/intel/alerts', { perm: 'analytics.view' }, async (ctx) => {
    const status = ctx.query.get('status') || 'open'
    if (!ALERT_STATUS.includes(status)) throw bad('Unknown alert status.', { status: 'choice' })
    const limit = Math.min(100, Math.max(1, Number(ctx.query.get('limit')) || 30))
    return ctx.tx((tx) => tx`
      select a.id, a.kind, a.account_id, k.handle, a.media_id, m.permalink, m.published_at, a.score, a.facts, a.explanation, a.status, a.created_at
      from intel_alerts a join competitors k on k.id = a.account_id left join media m on m.id = a.media_id
      where ${status === 'all' ? tx`true` : tx`a.status = ${status}`}
      order by a.created_at desc limit ${limit}`)
  })

  app.route('POST', '/api/v1/intel/alerts/:id/dismiss', { perm: 'competitors.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'alert')
    const [a] = await ctx.tx((tx) => tx`update intel_alerts set status = 'dismissed', updated_at = now() where id = ${id} returning id, kind`)
    if (!a) throw notFound('Alert')
    await ctx.audit('intel.alert_dismissed', 'alert', id, { kind: a.kind })
    return { id, status: 'dismissed' }
  })

  // A counter-post caption, only when someone asks: planned from the playbook (keeping the move's theme),
  // then the normal write-and-review caption pipeline. It returns a draft to edit; nothing is scheduled.
  app.route('POST', '/api/v1/intel/alerts/:id/draft', { perm: 'ai.use', limit: ['ai', 12, 60_000] }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'alert')
    const { adapters } = await import('../../channels/index.mjs')
    return ctx.tx(async (tx) => {
      const [a] = await tx`select a.kind, a.explanation, a.media_id from intel_alerts a where a.id = ${id}`
      if (!a) throw notFound('Alert')
      const [theme] = a.media_id
        ? await tx`select x.slug from media_categories mc join categories x on x.id = mc.category_id and x.status = 'active' where mc.media_id = ${a.media_id} order by mc.confidence desc limit 1`
        : []
      const [ch] = await tx`select platform from channels where status = 'active' order by created_at limit 1`
      const platform = ctx.body.platform && adapters[ctx.body.platform] ? ctx.body.platform : ch?.platform || 'instagram'
      const goal = `Respond to a competitor move with our own original post (never copy it). The move: ${a.explanation}`.slice(0, 300)
      const r = await planAndWrite(tx, {
        goal, platform, limit: adapters[platform].limit, timeZone: ctx.org.timezone, fixed: theme ? { theme: theme.slug } : {},
        write: (t, o) => writeCaption(sql, ctx.org.id, t, o),
      })
      return { platform, caption: r.caption, angle: r.angle, review: r.review, plan: r.plan, problems: r.problems }
    })
  })

  // The playbook: what lifts engagement, from competitors first and the brand's own posts more and more.
  // Also how well it would have ranked recent weeks (backtest) under each time setting. No model call.
  app.route('GET', '/api/v1/intel/playbook', { perm: 'analytics.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const { posts, playbook, rules } = await loadPlaybook(tx, { timeZone: ctx.org.timezone })
      return {
        playbook,
        labels: Object.fromEntries((await tx`select slug, label from categories where facet = 'theme'`).map((c) => [c.slug, c.label])),
        settings: { halfLife: rules.halfLife, days: rules.days, chosen: rules.chosen ? { name: rules.chosen.name, by: rules.chosen.chosenBy } : null, configured: rules.configured?.name ?? null },
        own: posts.filter((p) => p.kind === 'channel').length,
        competitor: posts.filter((p) => p.kind === 'competitor').length,
        backtest: (rules.backtest?.length ? rules.backtest : await backtestHistory(tx, { timeZone: ctx.org.timezone, configured: rules.configured || { name: 'configured', halfLife: rules.halfLife, days: rules.days } })).map(({ setting, ...r }) => r),
        calibration: await calibration(tx),
      }
    }),
  )

  // How the playbook weighs time, the trend period and the one-time look back for new competitors.
  app.route('GET', '/api/v1/intel/learning', { perm: 'analytics.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const [o] = await tx`select learn_half_life_days, learn_window_days, learn_auto, trend_days, backfill_cap from orgs where id = ${ctx.org.id}`
      const [{ n }] = await tx`select count(*)::int n from competitors`
      return { halfLife: o.learn_half_life_days, days: o.learn_window_days, auto: o.learn_auto, trendDays: o.trend_days, backfillCap: o.backfill_cap, backfillDays: BACKFILL.days, perCompetitor: backfillEstimate(o.backfill_cap), competitors: n, forAll: backfillEstimate(o.backfill_cap, n) }
    }),
  )

  app.route('PUT', '/api/v1/intel/learning', { perm: 'automation.manage' }, async (ctx) => {
    const halfLife = v.num(ctx.body, 'halfLife', { min: 3, max: 90, int: true, label: 'Half-life (days)' })
    const days = v.num(ctx.body, 'days', { min: 14, max: 365, int: true, label: 'Window (days)' })
    const trendDays = v.num(ctx.body, 'trendDays', { min: 7, max: 30, int: true, label: 'Trend period (days)' })
    const backfillCap = v.num(ctx.body, 'backfillCap', { min: 0, max: 300, int: true, label: 'Look-back posts per competitor' })
    const auto = ctx.body?.auto === undefined ? true : v.bool(ctx.body, 'auto')
    if (days < halfLife) throw bad('The window must be at least as long as the half-life.', { days: 'range' })
    await ctx.tx((tx) => tx`update orgs set learn_half_life_days = ${halfLife}, learn_window_days = ${days}, learn_auto = ${auto}, trend_days = ${trendDays}, backfill_cap = ${backfillCap} where id = ${ctx.org.id}`)
    await ctx.audit('intel.learning_updated', 'org', ctx.org.id, { halfLife, days, auto, trendDays, backfillCap })
    return { halfLife, days, auto, trendDays, backfillCap }
  })

  // Suggest a post for a day (default: the next good time), with its creative brief and the reasons,
  // saved as a draft. With product photos to work from, Relay also makes the picture and sends the post for
  // approval when it is ready; otherwise a person makes the photo or reel from the brief.
  app.route('POST', '/api/v1/intel/next-post', { perm: 'ai.use', limit: ['ai', 12, 60_000] }, async (ctx) => {
    if (!ctx.can('content.create')) throw forbidden('Your role cannot create posts.')
    const day = ctx.body?.day == null || ctx.body.day === '' ? null : String(ctx.body.day)
    if (day != null) {
      const t = Date.parse(day + 'T00:00:00Z')
      const today = Date.parse(localDay(new Date(), ctx.org.timezone) + 'T00:00:00Z')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(t) || new Date(t).toISOString().slice(0, 10) !== day) throw bad('Pick a valid date.', { day: 'date' })
      if (t < today || t > today + 30 * 86400_000) throw bad('Pick a date from today to 30 days ahead.', { day: 'range' })
    }
    const { adapters } = await import('../../channels/index.mjs')
    const productId = ctx.body?.productId ? v.uuid(ctx.body.productId, 'product') : null
    const { ch, a, fest, picture } = await ctx.tx(async (tx) => {
      const [ch] = await tx`select id, platform from channels where status = 'active' order by (platform = 'instagram') desc, created_at limit 1`
      if (!ch) throw bad('Connect a channel first.')
      const a = adapters[ch.platform]
      // A festival the workspace posts for on that day sets the theme and the goal.
      const [fest] = day ? await tx`select f.name from festivals f left join org_festivals o on o.festival_key = f.key where coalesce(o.enabled, f.default_on) and f.day = ${day}::date limit 1` : []
      return { ch, a, fest, picture: a.formats.includes('image') ? await creativeFor(tx, { productId }) : null }
    })
    // Written with no transaction open.
    const goal = fest ? goalFor({ kind: 'festival', name: fest.name, day }) : `The brand's next regular post${day ? ' for ' + day : ''}, following the plan.`
    const r = await planAndWrite(outside(sql, ctx.org.id), {
      goal, platform: ch.platform, limit: a.limit, timeZone: ctx.org.timezone, day, fixed: fest ? { theme: 'festival' } : {},
      write: (db, o) => writeCaption(sql, ctx.org.id, db, { ...o, ...(picture ? { product: picture.about } : {}) }),
      ...(picture ? { canMake: ['carousel', 'photo'] } : {}),
    })
    if (!r.caption.trim()) throw new AppError(502, 'ai_incomplete', 'The AI returned an empty caption. Try again.')
    const claim = picture?.captionProblem(r.caption)
    const ok = r.review?.pass !== false && !r.problems.length && !claim
    const status = picture || a.needsMedia || !ok ? 'draft' : 'pending_approval'
    const note = r.review?.pass === false ? 'Review flagged: ' + r.review.reason : claim ? claim : r.problems.length ? 'Plan check: ' + r.problems.join(' ') : picture ? MAKING : a.needsMedia ? 'Add the photo or reel from the brief, then submit for approval.' : null
    const at = day ? zonedTime(day, slotHour(r.plan.slot || 'weekday-evening'), ctx.org.timezone) : nextSlotTime(r.plan.slot || 'weekday-evening', new Date(), ctx.org.timezone)
    const post = await ctx.tx(async (tx) => {
      const [post] = await tx`insert into posts ${tx({ org_id: ctx.org.id, channel_id: ch.id, caption: r.caption, status, source: 'ai', scheduled_at: at, review_note: note?.slice(0, 500) ?? null, created_by: ctx.user.id })} returning id, status, scheduled_at`
      await savePlan(tx, ctx.org.id, post.id, r)
      const creativeId = picture ? await picture.start(tx, ctx.org.id, post.id, { medium: r.plan.medium, submit: ok, userId: ctx.user.id }) : null
      return { ...post, creativeId }
    })
    const out = { post, plan: r.plan, problems: r.problems, review: r.review, caption: r.caption, product: picture?.label ?? null }
    await ctx.audit('post.planned', 'post', out.post.id, { predicted: out.plan.predicted, theme: out.plan.theme, hook: out.plan.hook, slot: out.plan.slot })
    ctx.res.statusCode = 201
    return out
  })

  // The posts behind a number on the dashboard.
  app.route('GET', '/api/v1/intel/evidence', { perm: 'analytics.view' }, async (ctx) => {
    const ids = String(ctx.query.get('ids') || '').split(',').filter(Boolean).slice(0, 20)
    for (const i of ids) v.uuid(i, 'post')
    if (!ids.length) return []
    return ctx.tx((tx) => tx`select m.id, m.account_kind, coalesce(k.handle, c.handle) handle, m.permalink, m.published_at, m.interactions, m.format, u.summary, u.fields->>'hook' hook
      from media m left join media_understanding u on u.media_id = m.id
      left join competitors k on m.account_kind = 'competitor' and k.id = m.account_id
      left join channels c on m.account_kind = 'channel' and c.id = m.account_id
      where m.id = any(${ids}::uuid[]) order by m.interactions desc nulls last`)
  })

  // Which themes lift competitor engagement and how little of our posting covers them. No model call.
  // What is trending: the last 14 days (a setting) against the 14 before, competitors against the brand,
  // with weekly charts. Every number carries its posts. No model call.
  app.route('GET', '/api/v1/intel/trends', { perm: 'analytics.view' }, (ctx) => ctx.tx((tx) => loadTrends(tx, { timeZone: ctx.org.timezone })))

  app.route('GET', '/api/v1/intel/gaps', { perm: 'analytics.view' }, (ctx) => ctx.tx((tx) => loadGaps(tx)))

  app.route('GET', '/api/v1/intel/categories', { perm: 'analytics.view' }, (ctx) =>
    ctx.tx((tx) => tx`select c.id, c.slug, c.label, c.definition, c.source, c.status, c.seen_runs, c.last_seen_at, c.anchor,
        (select count(*)::int from media_categories mc where mc.category_id = c.id) posts
      from categories c where c.facet = 'theme' order by c.status, c.created_at, c.slug`),
  )

  // Approve a proposed theme early, retire one, or bring a retired one back.
  app.route('PUT', '/api/v1/intel/categories/:id', { perm: 'competitors.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'category')
    const status = v.str(ctx.body, 'status', { max: 20, label: 'Status' })
    const res = await ctx.tx(async (tx) => {
      const [c] = await tx`select id, slug, status from categories where id = ${id} and facet = 'theme'`
      if (!c) throw notFound('Theme')
      if (!CATEGORY_MOVES[c.status]?.includes(status)) throw bad(`A ${c.status} theme cannot become ${status}.`, { status: 'choice' })
      if (status === 'active') {
        const [{ n }] = await tx`select count(*)::int n from categories where facet = 'theme' and status = 'active'`
        if (n >= 32) throw bad('A workspace can have at most 32 active themes. Retire one first.', { status: 'limit' })
      }
      await tx`update categories set status = ${status} where id = ${id}`
      if (status === 'active') await assignAnchors(tx)
      return { from: c.status, slug: c.slug }
    })
    await ctx.audit('intel.category_status', 'category', id, { slug: res.slug, from: res.from, to: status })
    return { id, status }
  })

  // Data for the category view: themes with fixed anchors, and recent analysed posts with their best theme.
  app.route('GET', '/api/v1/intel/map', { perm: 'analytics.view' }, async (ctx) => {
    const days = Math.min(90, Math.max(1, Number(ctx.query.get('days')) || 30))
    return ctx.tx(async (tx) => {
      await assignAnchors(tx)
      const themes = await tx`select id, slug, label, anchor, source from categories where facet = 'theme' and status = 'active' order by created_at, slug`
      const posts = await tx`select m.id, m.account_kind, coalesce(k.handle, c.handle) handle, m.format, m.published_at, m.interactions,
          (u.computed->'engagement'->>'ratio')::float ratio, u.summary, best.category_id, best.confidence
        from media m join media_understanding u on u.media_id = m.id
        left join competitors k on m.account_kind = 'competitor' and k.id = m.account_id
        left join channels c on m.account_kind = 'channel' and c.id = m.account_id
        left join lateral (select mc.category_id, mc.confidence from media_categories mc join categories x on x.id = mc.category_id and x.status = 'active'
          where mc.media_id = m.id order by mc.confidence desc limit 1) best on true
        where m.published_at > now() - make_interval(days => ${days})
        order by m.published_at desc limit 400`
      return { themes, posts }
    })
  })

  // How a draft's opening compares with past openings. Code and a local embedding only; no model call.
  app.route('POST', '/api/v1/intel/hooks', { perm: 'analytics.view', limit: ['hooks', 30, 60_000] }, async (ctx) => {
    const caption = v.str(ctx.body, 'caption', { max: 5000, label: 'Caption' })
    const e = config.ml.backend === 'off' ? null : embedder()
    return ctx.tx((tx) => hookLab(tx, { caption }, e))
  })
}
