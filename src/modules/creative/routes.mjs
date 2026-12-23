// HTTP routes for making pictures: products, claims with proof, the brand's look, photos and cutouts, the
// picture of a post, and how each design does.
import { config } from '../../config.mjs'
import { AppError, bad, notFound, v } from '../../http.mjs'
import { mustExist } from '../inbox.mjs'
import { NEVER, norm } from '../automation/checks.mjs'
import { aiAvailable } from '../ai.mjs'
import { TEMPLATES, SHOTS } from './templates.mjs'
import { videoMaker } from './video.mjs'
import { queuePhoto } from './intake.mjs'
import { another, changeWords, OPEN, startCreative } from './flow.mjs'
import { usable, ENOUGH } from './pick.mjs'
import { packSpelling } from './words.mjs'

const HEX = /^#[0-9a-f]{6}$/
const colour = (b, k, { optional = false } = {}) => {
  const x = v.str(b, k, { max: 7, optional, label: 'Colour' })?.toLowerCase() ?? ''
  if (x && !HEX.test(x)) throw bad('Choose a colour like #1f7a3a.', { [k]: 'colour' })
  return x
}
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? +(s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2).toFixed(2) : null
}

export function routes(app) {
  // What is ready and what is still missing, so the page can lead someone through setting up.
  app.route('GET', '/api/v1/creative/setup', { perm: 'content.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const [o] = await tx`select creative_model, creative_auto, ai_creative_limit,
        (select count(*)::int from ai_usage where org_id = orgs.id and task in ('creative_words','creative_look','photo_read') and created_at > now() - interval '24 hours') used from orgs where id = ${ctx.org.id}`
      const [n] = await tx`select (select count(*)::int from products where active) products, (select count(*)::int from brand_facts) facts,
        (select count(*)::int from cutouts c join asset_details d on d.asset_id = c.asset_id where c.status = 'approved' and d.shot in ('pack_front','pack_angle') and d.problem is null) packs,
        (select count(*)::int from cutouts where status = 'waiting') waiting,
        (select count(*)::int from asset_details where status = 'ready' and problem is null and shot in ('closeup','use','occasion','festival')) scenes,
        (select logo_asset_id is not null from brands) logo`
      return { renderer: Boolean(config.renderer.url), ai: aiAvailable(), videoMaker: videoMaker()?.name ?? null, ...n, logo: !!n.logo, settings: { model: o.creative_model, auto: o.creative_auto, dailyLimit: o.ai_creative_limit, usedToday: o.used } }
    }),
  )
  app.route('PUT', '/api/v1/creative/settings', { perm: 'automation.manage' }, async (ctx) => {
    const model = v.oneOf(ctx.body, 'model', ['haiku', 'sonnet'], { label: 'model' })
    const auto = v.bool(ctx.body, 'auto')
    const limit = v.num(ctx.body, 'dailyLimit', { min: 0, max: 1000, int: true, label: 'Daily limit' })
    await ctx.tx((tx) => tx`update orgs set creative_model = ${model}, creative_auto = ${auto}, ai_creative_limit = ${limit} where id = ${ctx.org.id}`)
    await ctx.audit('creative.settings_updated', 'org', ctx.org.id, { model, auto, dailyLimit: limit })
    return { model, auto, dailyLimit: limit }
  })

  // ---------- Products ----------
  const productFields = (b) => ({ name: v.str(b, 'name', { max: 80, label: 'Product name' }), flavour: v.str(b, 'flavour', { max: 60, optional: true, label: 'Flavour' }) || '', colour: colour(b, 'colour'), mood: v.oneOf(b, 'mood', ['dark', 'light'], { optional: true, label: 'background' }) || 'dark', active: v.bool(b, 'active', { optional: true }) ?? true })
  app.route('GET', '/api/v1/products', { perm: 'content.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const rows = await tx`select id, name, flavour, colour, mood, active from products order by active desc, created_at`
      const assets = await tx`select d.product_id "productId", d.shot, d.status, d.problem, c.status cutout from asset_details d left join cutouts c on c.asset_id = d.asset_id where d.product_id is not null`
      return rows.map((p) => {
        const mine = assets.filter((a) => a.productId === p.id && usable(a))
        return { ...p, packs: mine.filter((a) => a.shot.startsWith('pack')).length, photos: mine.filter((a) => !a.shot.startsWith('pack')).length }
      })
    }),
  )
  app.route('POST', '/api/v1/products', { perm: 'brand.manage' }, async (ctx) => {
    const f = productFields(ctx.body)
    const [p] = await ctx.tx((tx) => tx`insert into products ${tx({ org_id: ctx.org.id, ...f })} returning id`)
    await ctx.audit('product.created', 'product', p.id, { name: f.name, flavour: f.flavour })
    ctx.res.statusCode = 201
    return { id: p.id, ...f }
  })
  app.route('PUT', '/api/v1/products/:id', { perm: 'brand.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'product')
    const f = productFields(ctx.body)
    const r = await ctx.tx((tx) => tx`update products set ${tx(f)} where id = ${id}`)
    if (!r.count) throw notFound('Product')
    await ctx.audit('product.updated', 'product', id, { name: f.name, flavour: f.flavour })
    return { id, ...f }
  })
  app.route('DELETE', '/api/v1/products/:id', { perm: 'brand.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'product')
    const [p] = await ctx.tx((tx) => tx`delete from products where id = ${id} returning name, flavour`)
    if (!p) throw notFound('Product')
    await ctx.audit('product.deleted', 'product', id, p)
  })

  // ---------- Claims ----------
  app.route('GET', '/api/v1/claims', { perm: 'content.view' }, (ctx) =>
    ctx.tx((tx) => tx`select f.id, f.claim, f.proof, f.product_id "productId", f.expires_on::text "expiresOn", f.approved_at "approvedAt", u.name "approvedBy", (f.expires_on is not null and f.expires_on < current_date) expired
      from brand_facts f left join users u on u.id = f.approved_by order by f.approved_at desc`),
  )
  app.route('POST', '/api/v1/claims', { perm: 'brand.manage' }, async (ctx) => {
    const claim = v.str(ctx.body, 'claim', { min: 2, max: 160, label: 'Claim' })
    const proof = v.str(ctx.body, 'proof', { min: 5, max: 600, label: 'Proof' })
    const productId = ctx.body.productId ? v.uuid(ctx.body.productId, 'product') : null
    const expires = v.str(ctx.body, 'expiresOn', { max: 10, optional: true, label: 'Valid until' })
    if (expires && (!/^\d{4}-\d{2}-\d{2}$/.test(expires) || isNaN(Date.parse(expires)))) throw bad('Choose a valid date.', { expiresOn: 'date' })
    const never = [...claim.normalize('NFC').matchAll(NEVER)].map((m) => norm(m[0]))
    if (never.length) throw bad(`A food may not claim this, with or without proof: ${never.join(', ')}.`, { claim: 'never' })
    const [f] = await ctx.tx(async (tx) => {
      if (productId) await mustExist(tx, 'products', productId, 'product')
      return tx`insert into brand_facts ${tx({ org_id: ctx.org.id, claim, proof, product_id: productId, expires_on: expires, approved_by: ctx.user.id })} returning id`
    })
    await ctx.audit('claim.approved', 'claim', f.id, { claim })
    ctx.res.statusCode = 201
    return { id: f.id, claim, proof, productId, expiresOn: expires }
  })
  app.route('DELETE', '/api/v1/claims/:id', { perm: 'brand.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'claim')
    const [f] = await ctx.tx((tx) => tx`delete from brand_facts where id = ${id} returning claim`)
    if (!f) throw notFound('Claim')
    await ctx.audit('claim.removed', 'claim', id, { claim: f.claim })
  })

  // ---------- Look ----------
  app.route('GET', '/api/v1/brand/look', { perm: 'content.view' }, (ctx) =>
    ctx.tx(async (tx) => (await tx`select logo_asset_id "logoAssetId", company_line "companyLine", colour, language from brands`)[0] || { logoAssetId: null, companyLine: '', colour: '', language: 'english' }),
  )
  app.route('PUT', '/api/v1/brand/look', { perm: 'brand.manage' }, async (ctx) => {
    const b = ctx.body
    const row = { logo_asset_id: b.logoAssetId ? v.uuid(b.logoAssetId, 'logo') : null, company_line: v.str(b, 'companyLine', { max: 60, optional: true, label: 'Company line' }) || '', colour: colour(b, 'colour', { optional: true }), language: v.oneOf(b, 'language', ['english', 'hinglish', 'hindi'], { label: 'language' }) }
    await ctx.tx(async (tx) => {
      if (row.logo_asset_id) {
        const [a] = await tx`select kind, bytes is not null stored from assets where id = ${row.logo_asset_id}`
        if (a?.kind !== 'image' || !a.stored) throw bad('Choose an uploaded picture for the logo.', { logoAssetId: 'type' })
      }
      await tx`insert into brands ${tx({ org_id: ctx.org.id, name: ctx.org.name, ...row })} on conflict (org_id) do update set ${tx({ ...row, updated_at: new Date() })}`
    })
    await ctx.audit('brand.look_updated', 'brand', ctx.org.id)
    return { logoAssetId: row.logo_asset_id, companyLine: row.company_line, colour: row.colour, language: row.language }
  })

  // ---------- Photos ----------
  app.route('GET', '/api/v1/creative/photos', { perm: 'content.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const rows = await tx`select a.id, a.title, d.status, d.shot, d.product_id "productId", d.problem, d.pack_words, d.width, d.height, c.status cutout, c.note, p.name, p.flavour
        from asset_details d join assets a on a.id = d.asset_id left join cutouts c on c.asset_id = a.id left join products p on p.id = d.product_id
        where a.kind = 'image' and a.origin = 'upload' order by (c.status = 'waiting') desc nulls last, a.created_at desc limit 300`
      return { shots: Object.entries(SHOTS).map(([id, s]) => ({ id, label: s.label, cutout: !!s.cutout })), photos: rows.map(({ pack_words, name, flavour, ...r }) => ({ ...r, usable: usable(r), spelling: r.cutout === 'waiting' ? packSpelling(pack_words, { name, flavour }) : [] })) }
    }),
  )
  app.route('PUT', '/api/v1/creative/photos/:id', { perm: 'content.create' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'photo')
    const shot = v.oneOf(ctx.body, 'shot', Object.keys(SHOTS), { label: 'kind of photo' })
    const productId = ctx.body.productId ? v.uuid(ctx.body.productId, 'product') : null
    if (shot.startsWith('pack') && !productId) throw bad('Choose which product this pack is.', { productId: 'required' })
    await ctx.tx(async (tx) => {
      if (productId) await mustExist(tx, 'products', productId, 'product')
      const [old] = await tx`select d.shot, d.product_id, d.problem, c.status cutout from asset_details d left join cutouts c on c.asset_id = d.asset_id where d.asset_id = ${id} for update of d`
      if (!old) throw notFound('Photo')
      await tx`update asset_details set shot = ${shot}, product_id = ${productId}, checked = true, updated_at = now() where asset_id = ${id}`
      // A shot that needs cutting out is read again; so is one whose product changed, to compare the spelling.
      const cut = SHOTS[shot].cutout
      if (!cut) await tx`delete from cutouts where asset_id = ${id}`
      if (old.problem || (cut && (!old.cutout || old.cutout === 'failed' || old.product_id !== productId))) await queuePhoto(tx, ctx.org.id, id)
    })
    await ctx.audit('photo.sorted', 'asset', id, { shot })
    return { shot, productId }
  })
  app.route('GET', '/api/v1/creative/photos/:id/cutout', { perm: 'content.view' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'photo')
    const [c] = await ctx.tx((tx) => tx`select png from cutouts where asset_id = ${id}`)
    if (!c?.png) throw notFound('Cutout')
    ctx.res.setHeader('Content-Type', 'image/png')
    ctx.res.setHeader('Cache-Control', 'private, no-cache')
    ctx.res.setHeader('Content-Length', c.png.length)
    ctx.res.end(c.png)
  })
  app.route('POST', '/api/v1/creative/photos/:id/cutout', { perm: 'content.approve' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'photo')
    const ok = v.bool(ctx.body, 'approve')
    await ctx.tx(async (tx) => {
      const [c] = await tx`select c.status, c.png is not null has, d.pack_words, p.name, p.flavour from cutouts c join asset_details d on d.asset_id = c.asset_id left join products p on p.id = d.product_id where c.asset_id = ${id} for update of c`
      if (!c?.has) throw notFound('Cutout')
      const wrong = ok ? packSpelling(c.pack_words, c) : []
      if (wrong.length && ctx.body.spellingIsRight !== true) throw bad(`The pack reads "${wrong[0].read.toUpperCase()}" where the product says "${wrong[0].expected}". Check the real pack, then confirm.`, { spellingIsRight: 'required' })
      await tx`update cutouts set status = ${ok ? 'approved' : 'rejected'}, decided_by = ${ctx.user.id}, updated_at = now() where asset_id = ${id}`
    })
    await ctx.audit(ok ? 'cutout.approved' : 'cutout.rejected', 'asset', id)
    return { status: ok ? 'approved' : 'rejected' }
  })

  // ---------- The picture of a post ----------
  const view = (tx, where) => tx`select k.id, k.post_id "postId", k.status, k.step, k.medium, k.product_id "productId", k.concepts, k.chosen, k.template, k.problems, k.notes, k.error, k.cost_usd::float "costUsd", k.ms, k.updated_at "updatedAt",
      p.status "postStatus", p.asset_id "assetId", p.caption, p.scheduled_at "scheduledAt", c.platform, c.handle, r.name, r.flavour,
      coalesce((select array_agg(x.asset_id order by x.position) from post_assets x where x.post_id = p.id), case when p.asset_id is null then '{}' else array[p.asset_id] end) "assetIds"
    from creatives k join posts p on p.id = k.post_id join channels c on c.id = p.channel_id left join products r on r.id = k.product_id ${where}`
  const shape = ({ concepts, chosen, name, flavour, ...k }) => {
    const now = concepts[chosen]
    return {
      ...k,
      product: [name, flavour].filter(Boolean).join(' ') || null,
      design: k.template ? TEMPLATES[k.template]?.name ?? null : null,
      left: Math.max(0, concepts.length - chosen - 1),
      canChange: OPEN.includes(k.postStatus),
      words: now ? Object.entries(TEMPLATES[now.template].slots).map(([slot, s]) => ({ slot, max: s.max, required: !!s.required, text: now.slots[slot] || '' })) : [],
    }
  }
  app.route('GET', '/api/v1/creatives', { perm: 'content.view' }, (ctx) => ctx.tx(async (tx) => (await view(tx, tx`order by k.updated_at desc limit 24`)).map(shape)))
  app.route('GET', '/api/v1/creatives/:id', { perm: 'content.view' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'picture')
    const [k] = await ctx.tx((tx) => view(tx, tx`where k.id = ${id}`))
    if (!k) throw notFound('Picture')
    return shape(k)
  })

  const ready = () => {
    if (!config.renderer.url) throw new AppError(503, 'renderer_off', 'The picture maker is not running on this server.')
  }
  const editable = async (tx, postId) => {
    const [p] = await tx`select status from posts where id = ${postId} for update`
    if (!p) throw notFound('Post')
    if (!OPEN.includes(p.status)) throw bad('This post is already approved. Move it back to drafts to change its picture.')
    // Whoever changes the picture of an autopilot post takes the post over.
    await tx`update posts set source = 'manual' where id = ${postId} and source = 'autopilot'`
    return p
  }
  app.route('POST', '/api/v1/posts/:id/creative', { perm: 'content.create', limit: ['ai', 12, 60_000] }, async (ctx) => {
    ready()
    if (!aiAvailable()) throw new AppError(503, 'ai_unavailable', 'AI features are turned off. Contact your administrator to turn them on.')
    const postId = v.uuid(ctx.params.id, 'post')
    const productId = ctx.body.productId ? v.uuid(ctx.body.productId, 'product') : null
    const medium = v.oneOf(ctx.body, 'medium', ['photo', 'carousel'], { optional: true, label: 'kind of post' }) || 'photo'
    const id = await ctx.tx(async (tx) => {
      await editable(tx, postId)
      if (productId) await mustExist(tx, 'products', productId, 'product')
      return startCreative(tx, ctx.org.id, postId, { productId, medium, userId: ctx.user.id })
    })
    await ctx.audit('creative.requested', 'post', postId, { medium })
    ctx.res.statusCode = 202
    return { id }
  })
  const change = (method, path, fn) =>
    app.route(method, path, { perm: 'content.create', limit: ['ai', 12, 60_000] }, async (ctx) => {
      ready()
      const id = v.uuid(ctx.params.id, 'picture')
      await ctx.tx(async (tx) => {
        const [c] = await tx`select * from creatives where id = ${id} for update`
        if (!c) throw notFound('Picture')
        await editable(tx, c.post_id)
        await fn(tx, c, ctx)
      })
      ctx.res.statusCode = 202
      return { id }
    })
  change('POST', '/api/v1/creatives/:id/another', (tx, c, ctx) => another(tx, ctx.org.id, c))
  change('PUT', '/api/v1/creatives/:id/words', (tx, c, ctx) => {
    if (!ctx.body.words || typeof ctx.body.words !== 'object' || Array.isArray(ctx.body.words)) throw bad('Send the words to put on the picture.')
    return changeWords(tx, ctx.org.id, c, ctx.body.words)
  })

  // ---------- What works ----------
  app.route('GET', '/api/v1/creative/results', { perm: 'analytics.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const rows = await tx`select k.template, pp.outcome, m.engagement, m.reach, m.saves from creatives k join posts p on p.id = k.post_id and p.status = 'published'
        left join post_plans pp on pp.post_id = p.id left join media m on m.post_id = p.id where k.template is not null and p.published_at > now() - interval '180 days'`
      const reels = await tx`select m.permalink, left(m.caption, 80) caption, m.avg_watch_ms, m.skip_rate, m.views, d.seconds from media m
        left join posts p on p.id = m.post_id left join asset_details d on d.asset_id = p.asset_id
        where m.account_kind = 'channel' and (m.avg_watch_ms is not null or m.skip_rate is not null) and m.published_at > now() - interval '90 days' order by m.published_at desc limit 30`
      return {
        enough: ENOUGH,
        designs: Object.entries(TEMPLATES).map(([id, t]) => {
          const mine = rows.filter((r) => r.template === id)
          const settled = mine.filter((r) => r.outcome != null)
          return { id, name: t.name, medium: t.medium, posts: mine.length, settled: settled.length, usual: median(settled.map((r) => r.outcome)) }
        }),
        reels: { count: reels.length, skipRate: median(reels.filter((r) => r.skip_rate != null).map((r) => r.skip_rate)), watchSeconds: median(reels.filter((r) => r.avg_watch_ms != null).map((r) => r.avg_watch_ms / 1000)), list: reels.map((r) => ({ caption: r.caption, permalink: r.permalink, views: r.views, skipRate: r.skip_rate, watchSeconds: r.avg_watch_ms == null ? null : +(r.avg_watch_ms / 1000).toFixed(1), watched: r.avg_watch_ms != null && r.seconds ? Math.round((r.avg_watch_ms / 10 / r.seconds)) : null })) },
      }
    }),
  )
}
