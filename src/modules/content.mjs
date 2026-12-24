import { randomUUID } from 'node:crypto'
import { AppError, bad, conflict, forbidden, notFound, v } from '../http.mjs'
import { adapters } from '../channels/index.mjs'
import { cadence, nextSlots } from './intelligence.mjs'
import { campaignCaptions } from './ai.mjs'
import { mustExist } from './inbox.mjs'
import { outside } from '../db.mjs'

const EDITABLE = ['draft', 'pending_approval', 'scheduled', 'failed']
const ANGLES = ['Introduction', 'Question', 'Use case', 'Social proof', 'Behind the scenes', 'Reminder', 'Community', 'Recap']

async function validateForChannel(tx, channel, caption, assetId, postId = null, assetIds = null) {
  const a = adapters[channel.platform]
  if (channel.status !== 'active') throw bad(`${a.label} · ${channel.handle} needs to be reconnected before scheduling.`)
  if (caption.length > a.limit) throw bad(`${a.label} allows ${a.limit} characters; this caption has ${caption.length}.`, { caption: 'length' })
  if (a.needsMedia && !assetId) throw bad(`${a.label} posts need an image or video.`, { assetId: 'required' })
  if (assetId) {
    const [asset] = await tx`select kind from assets where id = ${assetId}`
    if (!asset) throw bad('The selected media no longer exists.')
    if (!a.formats.includes(asset.kind)) throw bad(`${a.label} does not support ${asset.kind} posts here.`, { assetId: 'format' })
  }
  const n = assetIds ? assetIds.length : postId ? (await tx`select count(*)::int n from post_assets where post_id = ${postId}`)[0].n : 0
  if (n > 1 && n > (a.carousel || 1)) throw bad(a.carousel ? `${a.label} takes up to ${a.carousel} files in one post.` : `${a.label} posts take one file here. Choose one picture.`, { assetIds: 'count' })
  if (postId) {
    const [making] = await tx`select 1 from creatives where post_id = ${postId} and status = 'queued'`
    if (making) throw bad('The picture for this post is still being made. Wait for it, then approve.')
  }
}

// What goes with the files: an ordered list for a carousel, a reel's music, the AI label.
// A field that is not sent stays as it is.
function mediaFields(b) {
  const out = {}
  if (b.assetIds !== undefined) {
    if (!Array.isArray(b.assetIds) || b.assetIds.length > 10) throw bad('Choose up to 10 files.', { assetIds: 'count' })
    out.assetIds = [...new Set(b.assetIds.map((x) => v.uuid(x, 'media')))]
  }
  if (b.aiLabel !== undefined) out.ai_label = v.bool(b, 'aiLabel')
  if (b.audio !== undefined) {
    if (b.audio === null) out.audio = null
    else {
      if (typeof b.audio !== 'object') throw bad('Choose a track from the list.', { audio: 'type' })
      const id = v.str(b.audio, 'id', { max: 40, label: 'Track' })
      if (!/^\d+$/.test(id)) throw bad('Choose a track from the list.', { audio: 'id' })
      out.audio = { id, title: v.str(b.audio, 'title', { max: 200, optional: true }) || '', volume: v.num(b.audio, 'volume', { min: 1, max: 100, int: true, optional: true, label: 'Music volume' }) ?? 100, videoVolume: v.num(b.audio, 'videoVolume', { min: 1, max: 100, int: true, optional: true, label: 'Video volume' }) ?? 100 }
    }
  }
  return out
}

/** Stores the ordered files of a post; one file or none needs no rows. */
async function setFiles(tx, orgId, postId, ids) {
  await tx`delete from post_assets where post_id = ${postId}`
  if (ids.length > 1) await tx`insert into post_assets ${tx(ids.map((asset_id, position) => ({ post_id: postId, org_id: orgId, position, asset_id })))}`
}

function utm(link, platform, campaignId, i) {
  const u = new URL(link)
  for (const [k, val] of Object.entries({ source: platform, medium: 'social', campaign: campaignId, content: String(i + 1) })) u.searchParams.set('utm_' + k, val)
  return u.href
}

const postCols = (tx) => tx`p.id, p.caption, p.status, p.scheduled_at, p.published_at, p.permalink, p.error, p.review_note, p.version,
  p.campaign_id, p.channel_id, p.asset_id, p.group_id, p.source, p.created_at, p.updated_at,
  ch.platform, ch.handle, u.name created_by_name, a.title asset_title, a.kind asset_kind, (a.thumb is not null) asset_thumb,
  p.ai_label, p.audio, (p.retry_at is not null and p.status = 'scheduled') processing,
  coalesce((select array_agg(x.asset_id order by x.position) from post_assets x where x.post_id = p.id), case when p.asset_id is null then '{}' else array[p.asset_id] end) asset_ids,
  (select json_build_object('id', k.id, 'status', k.status, 'step', k.step, 'problems', k.problems, 'error', k.error) from creatives k where k.post_id = p.id) creative`

export function routes(app, { sql }) {
  app.route('GET', '/api/v1/posts', { perm: 'content.view' }, async (ctx) => {
    const q = ctx.query
    const status = q.get('status')
    const from = q.get('from') ? new Date(q.get('from')) : null
    const to = q.get('to') ? new Date(q.get('to')) : null
    if ((from && isNaN(from)) || (to && isNaN(to))) throw bad('Invalid date range.')
    const statuses = status === 'attention' ? ['failed', 'needs_review'] : status ? status.split(',') : null
    const campaign = q.get('campaign') ? v.uuid(q.get('campaign'), 'campaign') : null
    return ctx.tx((tx) => tx`select ${postCols(tx)} from posts p join channels ch on ch.id = p.channel_id
      left join users u on u.id = p.created_by left join assets a on a.id = p.asset_id
      where true
      ${statuses ? tx`and p.status::text = any(${statuses})` : tx``}
      ${from ? tx`and coalesce(p.scheduled_at, p.created_at) >= ${from}` : tx``}
      ${to ? tx`and coalesce(p.scheduled_at, p.created_at) < ${to}` : tx``}
      ${campaign ? tx`and p.campaign_id = ${campaign}` : tx``}
      order by coalesce(p.scheduled_at, p.created_at) desc limit 500`)
  })

  app.route('GET', '/api/v1/posts/:id', { perm: 'content.view' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'post')
    const [p] = await ctx.tx((tx) => tx`select ${postCols(tx)} from posts p join channels ch on ch.id = p.channel_id
      left join users u on u.id = p.created_by left join assets a on a.id = p.asset_id where p.id = ${id}`)
    if (!p) throw notFound('Post')
    return p
  })

  // Create one post per selected channel. action: draft | submit | schedule | publish_now
  app.route('POST', '/api/v1/posts', { perm: 'content.create' }, async (ctx) => {
    const b = ctx.body
    const action = v.oneOf(b, 'action', ['draft', 'submit', 'schedule', 'publish_now'], { label: 'action' })
    if ((action === 'schedule' || action === 'publish_now') && !ctx.can('content.approve'))
      throw forbidden('Your role can save drafts and submit them for approval. A manager schedules them.')
    const caption = v.str(b, 'caption', { max: 5000, label: 'Caption' })
    if (!Array.isArray(b.channelIds) || !b.channelIds.length || b.channelIds.length > 10) throw bad('Choose at least one channel.', { channelIds: 'required' })
    const channelIds = [...new Set(b.channelIds.map((x) => v.uuid(x, 'channel')))]
    const { assetIds = null, ...extra } = mediaFields(b)
    const assetId = assetIds?.length ? assetIds[0] : b.assetId ? v.uuid(b.assetId, 'media') : null
    const campaignId = b.campaignId ? v.uuid(b.campaignId, 'campaign') : null
    const when = action === 'publish_now' ? new Date() : v.date(b, 'scheduledAt', { optional: action === 'draft', future: action !== 'draft', label: 'Schedule time' })
    if (action === 'submit' && !when) throw bad('Choose a time before submitting for approval.', { scheduledAt: 'required' })
    if (action === 'publish_now' && ctx.org.paused) throw bad('Publishing is paused for this workspace. Resume it in Settings first.')
    const status = { draft: 'draft', submit: 'pending_approval', schedule: 'scheduled', publish_now: 'scheduled' }[action]
    const group = randomUUID()
    const rows = await ctx.tx(async (tx) => {
      for (const x of assetIds || (assetId ? [assetId] : [])) await mustExist(tx, 'assets', x, 'media')
      if (campaignId) await mustExist(tx, 'campaigns', campaignId, 'campaign')
      const out = []
      for (const id of channelIds) {
        const [ch] = await tx`select * from channels where id = ${id}`
        if (!ch) throw bad('A selected channel no longer exists.')
        if (status !== 'draft') await validateForChannel(tx, ch, caption, assetId, null, assetIds)
        const [p] = await tx`insert into posts ${tx({
          org_id: ctx.org.id,
          channel_id: id,
          group_id: group,
          caption,
          asset_id: assetId,
          campaign_id: campaignId,
          status,
          scheduled_at: when,
          created_by: ctx.user.id,
          approved_by: status === 'scheduled' ? ctx.user.id : null,
          ...extra,
          ...(extra.audio ? { audio: tx.json(extra.audio) } : {}),
        })} returning id`
        if (assetIds?.length > 1) await setFiles(tx, ctx.org.id, p.id, assetIds)
        out.push(p.id)
      }
      return out
    })
    await ctx.audit('post.' + action, 'post', group, { channels: channelIds.length, posts: rows })
    ctx.res.statusCode = 201
    return { ids: rows, status }
  })

  // A person who changes an autopilot post makes it theirs: it leaves autopilot's queue and its rules.
  async function load(tx, id) {
    const [p] = await tx`select p.*, ch.platform, ch.status channel_status, ch.handle from posts p join channels ch on ch.id = p.channel_id where p.id = ${id} for update of p`
    if (!p) throw notFound('Post')
    return p
  }
  const takeOver = (tx, p) => p.source === 'autopilot' && tx`update posts set source = 'manual' where id = ${p.id}`

  app.route('PUT', '/api/v1/posts/:id', { perm: 'content.create' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'post')
    const b = ctx.body
    const version = v.num(b, 'version', { min: 1, int: true })
    const caption = v.str(b, 'caption', { max: 5000, label: 'Caption' })
    const { assetIds = null, ...extra } = mediaFields(b)
    const assetId = assetIds ? (assetIds[0] ?? null) : b.assetId ? v.uuid(b.assetId, 'media') : null
    const when = v.date(b, 'scheduledAt', { optional: true, label: 'Schedule time' })
    await ctx.tx(async (tx) => {
      const p = await load(tx, id)
      for (const x of assetIds || (assetId && assetId !== p.asset_id ? [assetId] : [])) await mustExist(tx, 'assets', x, 'media')
      if (p.version !== version) throw conflict('Someone else changed this post. Reload to see the latest version.')
      if (!EDITABLE.includes(p.status)) throw bad('Published or in-flight posts cannot be edited.')
      if (p.status === 'scheduled' && !ctx.can('content.approve')) throw forbidden('Only managers can edit scheduled posts.')
      // Edits to an approved post go back through approval for non-approvers.
      let status = p.status === 'failed' ? 'draft' : p.status
      if (status === 'scheduled') {
        if (!when || when <= new Date()) throw bad('Choose a future time.', { scheduledAt: 'future' })
        await validateForChannel(tx, { platform: p.platform, status: p.channel_status, handle: p.handle }, caption, assetId, id, assetIds)
      }
      // The old set of files goes with its first file; without assetIds, an unchanged first file keeps it.
      await takeOver(tx, p)
      if (assetIds) await setFiles(tx, ctx.org.id, id, assetIds)
      else if (assetId !== p.asset_id) await setFiles(tx, ctx.org.id, id, [])
      if (Object.keys(extra).length) await tx`update posts set ${tx({ ...extra, ...(extra.audio ? { audio: tx.json(extra.audio) } : {}) })} where id = ${id}`
      // An upload made before this edit holds the old caption and files, so it is not used again.
      await tx`update posts set caption = ${caption}, asset_id = ${assetId}, scheduled_at = ${when}, status = ${status},
        container_id = null, container_at = null, retry_at = null, sent_at = null, error = null, version = version + 1, updated_at = now() where id = ${id}`
    })
    await ctx.audit('post.updated', 'post', id)
    return { ok: true }
  })

  const transition = (name, perm, fn) =>
    app.route('POST', `/api/v1/posts/:id/${name}`, { perm }, async (ctx) => {
      const id = v.uuid(ctx.params.id, 'post')
      const note = ctx.body.note == null ? null : v.str(ctx.body, 'note', { max: 500, label: 'Note' })
      await ctx.tx(async (tx) => {
        const p = await load(tx, id)
        await fn(tx, p, ctx, note)
        await takeOver(tx, p)
      })
      await ctx.audit('post.' + name, 'post', id, note ? { note } : undefined)
      return { ok: true }
    })

  transition('submit', 'content.create', async (tx, p) => {
    if (p.status !== 'draft') throw bad('Only drafts can be submitted.')
    if (!p.scheduled_at || p.scheduled_at <= new Date()) throw bad('Set a future time before submitting.')
    await validateForChannel(tx, { platform: p.platform, status: p.channel_status, handle: p.handle }, p.caption, p.asset_id, p.id)
    await tx`update posts set status = 'pending_approval', review_note = null, version = version + 1, updated_at = now() where id = ${p.id}`
  })
  transition('approve', 'content.approve', async (tx, p, ctx) => {
    if (!['pending_approval', 'draft'].includes(p.status)) throw bad('This post is not awaiting approval.')
    if (!p.scheduled_at || p.scheduled_at <= new Date()) throw bad('The scheduled time has passed. Edit the time, then approve.')
    await validateForChannel(tx, { platform: p.platform, status: p.channel_status, handle: p.handle }, p.caption, p.asset_id, p.id)
    await tx`update posts set status = 'scheduled', approved_by = ${ctx.user.id}, version = version + 1, updated_at = now() where id = ${p.id}`
  })
  transition('reject', 'content.approve', async (tx, p, ctx, note) => {
    if (p.status !== 'pending_approval') throw bad('This post is not awaiting approval.')
    if (!note) throw bad('Add a note so the author knows what to change.', { note: 'required' })
    await tx`update posts set status = 'draft', review_note = ${note}, version = version + 1, updated_at = now() where id = ${p.id}`
  })
  transition('unschedule', 'content.approve', async (tx, p) => {
    if (p.status !== 'scheduled') throw bad('Only scheduled posts can be moved back to drafts.')
    await tx`update posts set status = 'draft', version = version + 1, updated_at = now() where id = ${p.id}`
  })
  transition('retry', 'content.approve', async (tx, p, ctx) => {
    if (!['failed', 'needs_review'].includes(p.status)) throw bad('Only failed posts can be retried.')
    if (p.status === 'needs_review' && ctx.body.confirmNotPublished !== true)
      throw bad('Confirm you checked the platform and this post was not published, to avoid duplicates.', { confirmNotPublished: 'required' })
    if (ctx.org.paused) throw bad('Publishing is paused for this workspace.')
    await tx`update posts set status = 'scheduled', scheduled_at = now(), retry_at = null, error = null, version = version + 1, updated_at = now() where id = ${p.id}`
  })
  transition('mark-published', 'content.approve', async (tx, p, ctx) => {
    if (!['failed', 'needs_review', 'publishing'].includes(p.status)) throw bad('This post is not awaiting confirmation.')
    const link = ctx.body.permalink ? v.https(ctx.body, 'permalink', { label: 'Post link' }) : null
    await tx`update posts set status = 'published', published_at = coalesce(published_at, now()), permalink = ${link}, error = null,
      version = version + 1, updated_at = now() where id = ${p.id}`
  })

  app.route('DELETE', '/api/v1/posts/:id', { perm: 'content.create' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'post')
    await ctx.tx(async (tx) => {
      const p = await load(tx, id)
      if (['publishing', 'published'].includes(p.status)) throw bad('Published posts stay in the record. Delete them on the platform if needed.')
      if (p.status === 'scheduled' && !ctx.can('content.approve')) throw forbidden()
      if (!ctx.can('content.approve') && p.created_by !== ctx.user.id) throw forbidden('You can only delete your own drafts.')
      await tx`delete from posts where id = ${id}`
    })
    await ctx.audit('post.deleted', 'post', id)
  })

  // Campaigns
  app.route('GET', '/api/v1/campaigns', { perm: 'content.view' }, (ctx) =>
    ctx.tx((tx) => tx`select c.*, c.budget::float budget,
        count(p.id)::int posts,
        count(p.id) filter (where p.status = 'published')::int published,
        count(p.id) filter (where p.status in ('draft','pending_approval'))::int drafts,
        count(p.id) filter (where p.status = 'scheduled')::int scheduled,
        (select coalesce(sum(m.interactions), 0)::int from media m join posts x on x.id = m.post_id where x.campaign_id = c.id) interactions,
        (select count(*)::int from leads l where l.campaign_id = c.id) leads,
        (select coalesce(sum(value), 0)::float from leads l where l.campaign_id = c.id and stage = 'won') revenue
      from campaigns c left join posts p on p.campaign_id = c.id group by c.id order by c.created_at desc`),
  )

  function campaignFields(b) {
    const f = {
      name: v.str(b, 'name', { max: 150, label: 'Campaign name' }),
      goal: v.str(b, 'goal', { max: 300, optional: true, label: 'Goal' }) || '',
      offer: v.str(b, 'offer', { max: 300, optional: true, label: 'Offer' }) || '',
      link: v.https(b, 'link', { optional: true, label: 'Landing page' }),
      budget: v.num(b, 'budget', { optional: true, label: 'Budget' }) ?? 0,
      starts_at: v.date(b, 'startsAt', { optional: true, label: 'Start date' }),
      ends_at: v.date(b, 'endsAt', { optional: true, label: 'End date' }),
    }
    if (f.starts_at && f.ends_at && f.ends_at < f.starts_at) throw bad('The end date must be on or after the start date.', { endsAt: 'order' })
    return f
  }
  app.route('POST', '/api/v1/campaigns', { perm: 'campaigns.manage' }, async (ctx) => {
    const f = campaignFields(ctx.body)
    const [c] = await ctx.tx((tx) => tx`insert into campaigns ${tx({ org_id: ctx.org.id, ...f, created_by: ctx.user.id })} returning *`)
    await ctx.audit('campaign.created', 'campaign', c.id, { name: f.name })
    ctx.res.statusCode = 201
    return c
  })
  app.route('PUT', '/api/v1/campaigns/:id', { perm: 'campaigns.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'campaign')
    const f = campaignFields(ctx.body)
    const status = v.oneOf(ctx.body, 'status', ['active', 'paused', 'completed'], { optional: true }) || 'active'
    const r = await ctx.tx((tx) => tx`update campaigns set ${tx({ ...f, status })} where id = ${id}`)
    if (!r.count) throw notFound('Campaign')
    await ctx.audit('campaign.updated', 'campaign', id)
    return { ok: true }
  })
  app.route('DELETE', '/api/v1/campaigns/:id', { perm: 'campaigns.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'campaign')
    await ctx.tx(async (tx) => {
      await tx`delete from posts where campaign_id = ${id} and status in ('draft','pending_approval','scheduled','failed')`
      const r = await tx`delete from campaigns where id = ${id}`
      if (!r.count) throw notFound('Campaign')
    })
    await ctx.audit('campaign.deleted', 'campaign', id)
  })

  // Generate a sequence of drafts into the planner's recommended weekly slots.
  app.route('POST', '/api/v1/campaigns/:id/generate', { perm: 'campaigns.manage', limit: ['generate', 6, 60_000] }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'campaign')
    const b = ctx.body
    const count = v.num(b, 'count', { min: 1, max: 30, int: true, label: 'Number of posts' })
    const writer = v.oneOf(b, 'writer', ['ai', 'template'], { label: 'writer' })
    if (!Array.isArray(b.channelIds) || !b.channelIds.length) throw bad('Choose at least one channel.', { channelIds: 'required' })
    const channelIds = [...new Set(b.channelIds.map((x) => v.uuid(x, 'channel')))]
    const assetIds = Array.isArray(b.assetIds) ? b.assetIds.slice(0, 50).map((x) => v.uuid(x, 'media')) : []
    const start = v.date(b, 'startAt', { optional: true, label: 'Start' }) || new Date(Date.now() + 3600_000)
    const { c, brand, jobs } = await ctx.tx(async (tx) => {
      const [c] = await tx`select * from campaigns where id = ${id}`
      if (!c) throw notFound('Campaign')
      for (const a of new Set(assetIds)) await mustExist(tx, 'assets', a, 'media')
      const [brand] = await tx`select name, cta from brands`
      const plans = await cadence(tx, ctx.org)
      const jobs = []
      for (const chId of channelIds) {
        const [ch] = await tx`select id, platform from channels where id = ${chId}`
        if (!ch) throw bad('A selected channel no longer exists.')
        const plan = plans.find((p) => p.platform === ch.platform)
        const slots = plan?.slots?.length ? plan.slots : [{ dow: 2, hour: 18 }, { dow: 4, hour: 18 }, { dow: 6, hour: 12 }]
        jobs.push({ ch, times: nextSlots(slots, count, start, ctx.org.timezone) })
      }
      return { c, brand, jobs }
    })
    // Captions are written with no transaction open: a model can take half a minute per channel.
    const angles = Array.from({ length: count }, (_, i) => ANGLES[i % ANGLES.length] + (i >= ANGLES.length ? ' follow-up' : ''))
    const topic = c.offer || c.name
    for (const j of jobs) {
      const a = adapters[j.ch.platform]
      j.captions =
        writer === 'ai'
          ? await campaignCaptions(sql, ctx.org.id, outside(sql, ctx.org.id), { campaign: c, angles, platform: a.label, limit: a.limit - (c.link ? 120 : 0) })
          : angles.map((angle, i) =>
              [
                `Meet ${topic}.`,
                `What would you like to know about ${topic}?`,
                `Where does ${topic} fit into your day?`,
                `Why people keep coming back to ${topic}.`,
                `A look behind ${topic}.`,
                `Still thinking about ${topic}?`,
                `Who would you share ${topic} with?`,
                `Everything you need to know about ${topic}.`,
              ][i % 8] + (brand?.cta ? `\n\n${brand.cta}` : ''),
            )
    }
    const created = await ctx.tx(async (tx) => {
      const out = []
      for (const { ch, times, captions } of jobs)
        for (let i = 0; i < count; i++) {
          let caption = captions[i]
          if (c.link) caption += '\n' + utm(c.link, ch.platform, c.id, i)
          const [p] = await tx`insert into posts ${tx({
            org_id: ctx.org.id,
            channel_id: ch.id,
            campaign_id: id,
            caption: caption.slice(0, adapters[ch.platform].limit),
            asset_id: assetIds.length ? assetIds[i % assetIds.length] : null,
            status: 'draft',
            scheduled_at: times[i] || null,
            source: writer === 'ai' ? 'ai' : 'template',
            created_by: ctx.user.id,
          })} returning id`
          out.push(p.id)
        }
      return out
    })
    await ctx.audit('campaign.generated', 'campaign', id, { posts: created.length, writer })
    ctx.res.statusCode = 201
    return { ids: created }
  })

  // Approve every pending or draft post in a campaign that passes validation.
  app.route('POST', '/api/v1/campaigns/:id/approve', { perm: 'content.approve' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'campaign')
    const res = await ctx.tx(async (tx) => {
      const [c] = await tx`select 1 from campaigns where id = ${id}`
      if (!c) throw notFound('Campaign')
      const posts = await tx`select p.*, ch.platform, ch.status channel_status, ch.handle from posts p join channels ch on ch.id = p.channel_id
        where p.campaign_id = ${id} and p.status in ('draft','pending_approval') for update of p`
      let approved = 0
      const problems = []
      for (const p of posts) {
        try {
          if (!p.scheduled_at || p.scheduled_at <= new Date()) throw bad('Time has passed')
          await validateForChannel(tx, { platform: p.platform, status: p.channel_status, handle: p.handle }, p.caption, p.asset_id, p.id)
          await tx`update posts set status = 'scheduled', approved_by = ${ctx.user.id}, version = version + 1, updated_at = now() where id = ${p.id}`
          approved++
        } catch (e) {
          if (!(e instanceof AppError)) throw e
          problems.push({ id: p.id, error: e.message })
        }
      }
      return { approved, problems }
    })
    await ctx.audit('campaign.approved', 'campaign', id, { approved: res.approved })
    return res
  })
}
