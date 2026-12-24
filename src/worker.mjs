// Background work: publishing due posts, syncing channels and competitors, inbox automation and
// weekly AI briefs. Every claim uses FOR UPDATE SKIP LOCKED, so several replicas can run safely.
import { system, tenant } from './db.mjs'
import { sendMail, link } from './mailer.mjs'
import { adapters } from './channels/index.mjs'
import { ProviderError } from './channels/net.mjs'
import { freshCreds, mediaOf, readTokenExpiry } from './modules/channels.mjs'
import { captureLead, sendMarked } from './modules/inbox.mjs'
import { audit } from './modules/audit.mjs'
import { runBrief } from './modules/ai.mjs'
import { aiAvailable } from './modules/ai.mjs'
import { enqueue, drain } from './jobs.mjs'
import { processCapture, purgeExpired } from './modules/intel/capture.mjs'
import { processUnderstand, modeOf } from './modules/intel/understand.mjs'
import { embedderFrom } from './modules/intel/embed.mjs'
import { scanAlerts } from './modules/intel/alerts.mjs'
import { discoverCategories } from './modules/intel/discover.mjs'
import { processMessages, autoPublish, checkBreakers } from './modules/automation/run.mjs'
import { runCalendar } from './modules/intel/calendar.mjs'
import { planAndWrite, settleOutcomes } from './modules/intel/learn.mjs'
import { DAYPARTS } from './modules/intel/playbook.mjs'
import { backfill } from './modules/intel/backfill.mjs'
import { scanWinners } from './modules/intel/winners.mjs'
import { processDeep, queueReads } from './modules/intel/deep.mjs'
import { sortOlder, orgsToSort } from './modules/intel/purpose.mjs'
import { writeCaption } from './modules/ai.mjs'
import { complete } from './modules/ai.mjs'
import { config } from './config.mjs'
import { rendererFrom } from './modules/creative/renderer.mjs'
import { processPhoto, queueOlderPhotos } from './modules/creative/intake.mjs'
import { processCreative, sweepCreatives, sweepRenders } from './modules/creative/flow.mjs'
import { creativeFor } from './modules/creative/start.mjs'
import { autopilotOrgs, lastWord, noteCaption, runAutopilot, settleUncertain, takeWords } from './modules/autopilot/run.mjs'

const hasFiles = (p) => Boolean(p.mediaUrl || p.thumbnailUrl || p.children?.some?.((c) => c?.mediaUrl || c?.thumbnailUrl))

const log = (o) => console.log(JSON.stringify({ t: new Date().toISOString(), worker: true, ...o }))
const SYNC_EVERY = '30 minutes'
const COMPETITOR_EVERY = 6 * 3600_000

// Record what we observed for one account; only store a new metrics row when numbers changed.
export async function recordProfile(tx, orgId, kind, accountId, platform, profile, postIdByExternal = new Map()) {
  const day = new Date().toISOString().slice(0, 10)
  if (profile.followers != null)
    await tx`insert into audience_daily ${tx({ org_id: orgId, account_kind: kind, account_id: accountId, day, followers: profile.followers })}
      on conflict (org_id, account_kind, account_id, day) do update set followers = excluded.followers`
  for (const p of profile.posts) {
    if (!p.externalId || isNaN(p.publishedAt)) continue
    const row = {
      org_id: orgId,
      account_kind: kind,
      account_id: accountId,
      platform,
      external_id: String(p.externalId),
      permalink: p.permalink || null,
      caption: (p.caption || '').slice(0, 5000),
      format: p.format || 'IMAGE',
      published_at: p.publishedAt,
      post_id: postIdByExternal.get(String(p.externalId)) || null,
      likes: p.likes ?? null,
      comments: p.comments ?? null,
      shares: p.shares ?? null,
      views: p.views ?? null,
      observed_at: new Date(),
      media_url: p.mediaUrl || null,
      thumbnail_url: p.thumbnailUrl || null,
      product_type: p.productType || null,
      children: tx.json(Array.isArray(p.children) ? p.children : []),
    }
    // File links are signed and expire, so each sync refreshes them.
    const [m] = await tx`insert into media ${tx(row)}
      on conflict (org_id, platform, account_id, external_id) do update set caption = excluded.caption, permalink = excluded.permalink,
        likes = coalesce(excluded.likes, media.likes), comments = coalesce(excluded.comments, media.comments),
        shares = coalesce(excluded.shares, media.shares), views = coalesce(excluded.views, media.views),
        post_id = coalesce(media.post_id, excluded.post_id), observed_at = excluded.observed_at,
        media_url = excluded.media_url, thumbnail_url = excluded.thumbnail_url, product_type = coalesce(excluded.product_type, media.product_type),
        children = excluded.children
      returning id, likes, comments, shares, saves, reach, views, capture_level`
    if (m.capture_level === 'none' && hasFiles(p)) await enqueue(tx, orgId, 'capture', m.id)
    else if (m.capture_level === 'none' && String(p.caption || '').trim()) await enqueue(tx, orgId, 'understand', m.id)
    const [last] = await tx`select likes, comments, shares, saves, reach, views from media_metrics where media_id = ${m.id} order by observed_at desc limit 1`
    const same = last && ['likes', 'comments', 'shares', 'saves', 'reach', 'views'].every((k) => last[k] === m[k])
    if (!same) await tx`insert into media_metrics ${tx({ media_id: m.id, org_id: orgId, likes: m.likes, comments: m.comments, shares: m.shares, saves: m.saves, reach: m.reach, views: m.views })} on conflict do nothing`
  }
}

async function syncChannel(sql, orgId, ch, paused) {
  const a = adapters[ch.platform]
  try {
    const creds = await freshCreds(sql, ch)
    const profile = await a.profile(creds)
    await tenant(sql, orgId, async (tx) => {
      const ours = await tx`select id, external_id from posts where channel_id = ${ch.id} and external_id is not null`
      await recordProfile(tx, orgId, 'channel', ch.id, ch.platform, profile, new Map(ours.map((p) => [p.external_id, p.id])))
      await tx`update channels set followers = ${profile.followers ?? null}, last_synced_at = now(), status = 'active', last_error = null, error_code = null where id = ${ch.id}`
    })
    // Deeper metrics for recent posts only: older posts rarely change and cost API quota.
    if (a.insights) {
      const recent = await tenant(sql, orgId, (tx) => tx`select id, external_id, product_type from media where account_id = ${ch.id}
        and published_at > now() - interval '30 days' order by published_at desc limit 12`)
      for (const m of recent) {
        try {
          const x = await a.insights(creds, m.external_id)
          await tenant(sql, orgId, async (tx) => {
            await tx`update media set reach = coalesce(${x.reach ?? null}, reach), saves = coalesce(${x.saves ?? null}, saves),
              shares = coalesce(${x.shares ?? null}, shares), views = coalesce(${x.views ?? null}, views),
              likes = coalesce(${x.likes ?? null}, likes), comments = coalesce(${x.comments ?? null}, comments) where id = ${m.id}`
            const [cur] = await tx`select likes, comments, shares, saves, reach, views from media where id = ${m.id}`
            const [last] = await tx`select likes, comments, shares, saves, reach, views from media_metrics where media_id = ${m.id} order by observed_at desc limit 1`
            if (!last || Object.keys(cur).some((k) => cur[k] !== last[k])) await tx`insert into media_metrics ${tx({ media_id: m.id, org_id: orgId, ...cur })} on conflict do nothing`
          })
          if (a.reelInsights && m.product_type === 'REELS') {
            const w = await a.reelInsights(creds, m.external_id).catch((e) => {
              if (e instanceof ProviderError) return {}
              throw e
            })
            if (w.avgWatchMs != null || w.skipRate != null)
              await tenant(sql, orgId, (tx) => tx`update media set avg_watch_ms = coalesce(${w.avgWatchMs ?? null}, avg_watch_ms), skip_rate = coalesce(${w.skipRate ?? null}, skip_rate) where id = ${m.id}`)
          }
        } catch (e) {
          if (e instanceof ProviderError && e.auth) throw e
        }
      }
    }
    if (a.inbox) await syncInbox(sql, orgId, ch, a, creds, paused)
  } catch (e) {
    const message = e instanceof ProviderError ? e.message : 'Sync failed unexpectedly.'
    if (!(e instanceof ProviderError)) log({ level: 'error', task: 'sync', channel: ch.id, error: e.message })
    await tenant(sql, orgId, (tx) => tx`update channels set status = ${e.auth ? 'error' : ch.status}, last_error = ${message}, error_code = ${e.reason ?? null} where id = ${ch.id}`)
  }
}

async function syncInbox(sql, orgId, ch, a, creds, paused) {
  let incoming = []
  try {
    incoming = await a.inbox(creds)
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e
    return
  }
  const recentMedia = a.comments
    ? await tenant(sql, orgId, (tx) => tx`(select external_id from media where account_id = ${ch.id} order by published_at desc limit 5)
        union select p.external_id from posts p where p.channel_id = ${ch.id} and p.source = 'autopilot' and p.external_id is not null and p.published_at > now() - interval '7 days'`)
    : []
  for (const m of recentMedia) {
    try {
      incoming.push(...(await a.comments(creds, m.external_id)).map((c) => ({ ...c, kind: 'comment', mediaExternalId: m.external_id })))
    } catch {}
  }
  const answers = await tenant(sql, orgId, async (tx) => {
    const out = []
    const rules = await tx`select keyword, reply from rules where enabled order by created_at`
    for (const x of incoming) {
      const [m] = await tx`insert into messages ${tx({
        org_id: orgId,
        channel_id: ch.id,
        kind: x.kind || 'dm',
        external_id: String(x.externalId),
        sender_id: x.senderId || null,
        sender_name: String(x.senderName).slice(0, 120),
        body: String(x.body).slice(0, 5000),
        received_at: x.receivedAt,
        media_external_id: x.mediaExternalId ? String(x.mediaExternalId) : null,
      })} on conflict (org_id, kind, external_id) do nothing returning *`
      if (!m) continue
      await captureLead(tx, orgId, m)
      // Auto-reply only to fresh DMs, one per sender per day, when automation is running.
      const rule = m.kind === 'dm' && rules.find((r) => m.body.toLowerCase().includes(r.keyword))
      if (!rule || paused || Date.now() - m.received_at > 3600_000) continue
      const [recent] = await tx`select 1 from messages where sender_id = ${m.sender_id} and reply_attempted and received_at > now() - interval '24 hours' limit 1`
      if (recent) continue
      await tx`update messages set reply_attempted = true where id = ${m.id}`
      out.push({ m, rule })
    }
    return out
  })
  // Sent once the messages are stored as tried: a crash halfway may lose an answer, never repeat one.
  for (const { m, rule } of answers) {
    try {
      await sendMarked(sql, orgId, m, rule.reply)
      await audit(sql, { orgId, action: 'message.auto_replied', targetType: 'message', targetId: m.id, meta: { keyword: rule.keyword } })
    } catch (e) {
      log({ level: 'warn', task: 'auto_reply', error: e.message })
    }
  }
}

async function syncCompetitors(sql, orgId) {
  // After the nth failure in a row, retry in 2^n minutes (2, 4, 8, 16, then every 30), not after a full COMPETITOR_EVERY.
  // The exponent is capped first so a long outage cannot overflow it.
  const due = await tenant(sql, orgId, (tx) => tx`select * from competitors where last_synced_at is null or last_synced_at < ${new Date(Date.now() - COMPETITOR_EVERY)}
    or (sync_failures > 0 and last_synced_at <= now() - least(30, power(2, least(5, greatest(1, sync_failures)))) * interval '1 minute')`)
  for (const k of due) {
    const a = adapters[k.platform]
    try {
      let creds = {}
      if (!a.publicCompetitors) {
        const [ch] = await tenant(sql, orgId, (tx) => tx`select * from channels
          where platform = ${k.platform} and status <> 'disconnected' order by (status = 'active') desc, created_at limit 1`)
        if (!ch) throw new ProviderError(`Connect your own ${a.label} account in Channels to track this competitor.`)
        if (ch.status !== 'active')
          throw new ProviderError(`Competitor tracking goes through your ${a.label} channel @${ch.handle}, which needs reconnecting. ${ch.last_error || ''}`.trim())
        creds = await freshCreds(sql, ch)
      }
      const p = await a.profile(creds, k.handle)
      await tenant(sql, orgId, async (tx) => {
        await recordProfile(tx, orgId, 'competitor', k.id, k.platform, p)
        await tx`update competitors set followers = ${p.followers ?? null}, display_name = ${p.name || null}, last_synced_at = now(), last_error = null, sync_failures = 0 where id = ${k.id}`
      })
      // First sync only: look back up to 90 days, within the workspace's cap. Each page is its own call.
      if (!k.backfilled_at && a.pagedCompetitors) {
        const [o] = await tenant(sql, orgId, (tx) => tx`select backfill_cap from orgs where id = ${orgId}`)
        let older = 0
        if (o.backfill_cap > 0)
          older = await backfill({
            first: p,
            cap: o.backfill_cap,
            fetchPage: (after) => a.profile(creds, k.handle, { after }),
            record: (posts) => tenant(sql, orgId, (tx) => recordProfile(tx, orgId, 'competitor', k.id, k.platform, { ...p, followers: null, posts })),
          })
        await tenant(sql, orgId, (tx) => tx`update competitors set backfilled_at = now(), backfill_posts = ${older + p.posts.length} where id = ${k.id}`)
        await audit(sql, { orgId, action: 'competitor.backfilled', targetType: 'competitor', targetId: k.id, meta: { posts: older + p.posts.length, cap: o.backfill_cap } })
      }
    } catch (e) {
      const message = e instanceof ProviderError ? e.message : 'Sync failed unexpectedly.'
      await tenant(sql, orgId, (tx) => tx`update competitors set last_error = ${message}, last_synced_at = now(), sync_failures = sync_failures + 1 where id = ${k.id}`)
    }
  }
}

/**
 * Hourly: competitor move alerts for every workspace that tracks competitors (code only). Weekly, when
 * AI is configured: category discovery for a few workspaces at a time (one model call at most each).
 */
export async function runInsights(sql, { now = new Date(), call = (orgId, opts) => complete(sql, orgId, opts), ai = aiAvailable(), write, creative = Boolean(config.renderer.url) } = {}) {
  const orgs = await system(sql, (tx) => tx`select distinct org_id id from competitors`)
  let alerts = 0
  let reads = 0
  for (const o of orgs) {
    alerts += (await scanAlerts(sql, o.id, { now })).length
    reads += await pickWinners(sql, o.id, { now })
  }
  let discovered = 0
  if (ai) {
    const due = await system(sql, (tx) => tx`update orgs set categories_checked_at = ${now}
      where id in (select id from orgs where not paused and (categories_checked_at is null or categories_checked_at < ${new Date(now - 7 * 86400_000)})
        order by categories_checked_at nulls first limit 3 for update skip locked) returning id`)
    for (const o of due) {
      try {
        const r = await discoverCategories(sql, o.id, { call: (opts) => call(o.id, opts) }, { now })
        if (r.called) discovered++
      } catch (e) {
        log({ level: 'warn', task: 'discover', org: o.id, error: e.message })
      }
    }
  }
  // Festival and brand-date drafts, a week ahead (one caption each).
  let drafted = 0
  if (ai) {
    const limits = Object.fromEntries(Object.entries(adapters).map(([k, a]) => [k, a.limit]))
    const media = new Set(Object.entries(adapters).filter(([, a]) => a.needsMedia).map(([k]) => k))
    const orgs = await system(sql, (tx) => tx`select id from orgs where calendar_enabled and not paused and id in (select org_id from channels where status = 'active')`)
    for (const o of orgs) {
      try {
        const caption = write ? (tx, opts) => write(o.id, tx, opts) : (tx, opts) => writeCaption(sql, o.id, tx, opts)
        // With product photos to work from, Relay makes the picture for the draft too.
        const picture = creative ? await tenant(sql, o.id, (tx) => creativeFor(tx, { now })) : null
        // Each draft is planned from the playbook; a festival keeps its own theme and day.
        const w = (tx, opts) => {
          const dow = new Date(opts.day + 'T12:00:00Z').getUTCDay()
          const kind = dow === 0 || dow === 6 ? 'weekend' : 'weekday'
          return planAndWrite(tx, { ...opts, write: picture ? (db, x) => caption(db, { ...x, product: picture.about }) : caption, ...(picture ? { canMake: ['carousel', 'photo'] } : {}), fixed: opts.kind === 'festival' ? { theme: 'festival' } : {}, allowedSlots: DAYPARTS.map(([p]) => `${kind}-${p}`) })
        }
        drafted += (await runCalendar(sql, o.id, { now, write: w, limits, media, picture })).length
      } catch (e) {
        log({ level: 'warn', task: 'calendar', org: o.id, error: e.message })
      }
    }
  }
  // Close the loop: settled results of planned posts.
  let settled = 0
  const planned = await system(sql, (tx) => tx`select distinct org_id id from post_plans where outcome is null`)
  for (const o of planned) settled += await settleOutcomes(sql, o.id, { now })
  return { alerts, reads, discovered, drafted, settled }
}

/**
 * Every minute: read new comments and messages, act where a policy is automatic, approve calendar
 * posts that pass the checks, and trip any breaker. Code first; the model only reads comments that
 * code cannot place, and only for workspaces whose comment replies are automatic.
 */
export async function runAutomation(sql, { now = new Date(), call = (orgId, opts) => complete(sql, orgId, opts), ai = aiAvailable() } = {}) {
  const orgs = await system(sql, (tx) => tx`select id from orgs where id in (select org_id from messages where intent is null)
    or id in (select org_id from automation_policies where mode = 'auto')`)
  const limits = Object.fromEntries(Object.entries(adapters).map(([k, a]) => [k, a.limit]))
  const out = []
  for (const o of orgs) {
    try {
      const m = await processMessages(sql, o.id, { now, deps: ai ? { call: (opts) => call(o.id, opts) } : {} })
      const p = await autoPublish(sql, o.id, { now, limits })
      const b = await checkBreakers(sql, o.id, { now, notify: (t) => notifyBreaker(sql, o.id, t) })
      out.push({ org: o.id, ...m, ...p, tripped: b.length })
    } catch (e) {
      log({ level: 'error', task: 'automation', org: o.id, error: e.message })
    }
  }
  return out
}

/** Every half minute: autopilot's round for each workspace that has it on, or has something of it left to end. */
export async function runAutopilots(sql, { now, seed, ai = aiAvailable(), renderer = Boolean(config.renderer.url) } = {}) {
  const out = []
  for (const o of await autopilotOrgs(sql)) {
    try {
      const at = now || new Date()
      const u = await settleUncertain(sql, o.id, { now: at, lookUp: async (ch, post) => adapters.instagram.lookUp(await freshCreds(sql, ch), post, +post.sent_at || +post.updated_at) })
      out.push({ org: o.id, ...u, ...(await runAutopilot(sql, o.id, { now: at, seed, ai, renderer, limit: adapters.instagram.limit, notify: (t) => notifyAutopilot(sql, o.id, t) })) })
    } catch (e) {
      log({ level: 'error', task: 'autopilot', org: o.id, error: e.message })
      out.push({ org: o.id, error: e.message })
    }
  }
  return out
}

async function notifyAutopilot(sql, orgId, t) {
  const people = await system(sql, (tx) => tx`select u.email, o.name org, o.timezone from memberships m join users u on u.id = m.user_id
    join orgs o on o.id = m.org_id where m.org_id = ${orgId} and m.role in ('owner', 'admin')`)
  for (const p of people) {
    if (t.kind === 'quiet') {
      await sendMail(p.email, `Autopilot has not posted for two days in ${p.org}`, `${t.reason}\n\nIt keeps trying by itself. If this goes on, please take a look:\n${link('/autopilot')}`).catch((e) => log({ level: 'warn', task: 'autopilot', error: 'mail failed: ' + e.message }))
      continue
    }
    if (t.kind === 'lines') {
      const [subject, text] = t.low === 'all'
        ? [`Autopilot has about ${t.days} days of new posts left in ${p.org}`, 'After that it stops, because Relay never posts a caption twice.']
        : [`Autopilot will soon reuse first lines in ${p.org}`, `In about ${t.days} days every first line has been used once. Then they start to come back, each time with another text and picture. A whole caption is never posted twice.`]
      await sendMail(p.email, subject, `${text}\n\nUpdate Relay to a version with more lines, then look at them and save the settings again:\n${link('/autopilot')}`).catch((e) => log({ level: 'warn', task: 'autopilot', error: 'mail failed: ' + e.message }))
      continue
    }
    const when = t.resume && new Intl.DateTimeFormat('en-GB', { timeZone: p.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(t.resume)
    await sendMail(p.email, `Autopilot ${when ? 'paused' : 'stopped'} in ${p.org}`,
      `${t.reason}\n\n${when ? `It starts again by itself on ${when}. You do not have to do anything.` : 'It will not start again by itself: please look first, then turn it back on.'}\n${link('/autopilot')}`,
    ).catch((e) => log({ level: 'warn', task: 'autopilot', error: 'mail failed: ' + e.message }))
  }
}

const ACTION_NAMES = { comment_reply: 'Automatic comment replies', calendar_publish: 'Automatic calendar publishing', dm_intent: 'Automatic private replies' }
async function notifyBreaker(sql, orgId, t) {
  const people = await system(sql, (tx) => tx`select u.email, o.name org from memberships m join users u on u.id = m.user_id
    join orgs o on o.id = m.org_id where m.org_id = ${orgId} and m.role in ('owner', 'admin')`)
  for (const p of people)
    await sendMail(p.email, `${ACTION_NAMES[t.action]} stopped in ${p.org}`,
      `Relay's safety switch moved ${ACTION_NAMES[t.action].toLowerCase()} back to review. ${t.reason}\n\nNothing more goes out automatically until an owner or admin turns it back on:\n${link('/settings?tab=automation')}`,
    ).catch((e) => log({ level: 'warn', task: 'automation', error: 'mail failed: ' + e.message }))
}

/**
 * New file links for one competitor post. The networks sign them for a few days only, and each sync renews
 * just the newest page, so an older winner's link may have run out. Pages back until the post turns up,
 * renewing the links of every known post on the way (the next read may need one). No numbers change here.
 */
export async function refreshLinks(sql, orgId, mediaId, { maxPages = 12 } = {}) {
  const [m] = await tenant(sql, orgId, (tx) => tx`select m.external_id, k.id, k.platform, k.handle from media m
    join competitors k on k.id = m.account_id where m.id = ${mediaId} and m.account_kind = 'competitor'`)
  if (!m) return false
  const a = adapters[m.platform]
  let creds = {}
  if (!a.publicCompetitors) {
    const [ch] = await tenant(sql, orgId, (tx) => tx`select * from channels where platform = ${m.platform} and status = 'active' order by created_at limit 1`)
    if (!ch) return false
    creds = await freshCreds(sql, ch)
  }
  let after
  for (let page = 0; page < maxPages; page++) {
    let p
    try {
      p = await a.profile(creds, m.handle, after ? { after } : {})
    } catch (e) {
      if (e instanceof ProviderError) return false
      throw e
    }
    await tenant(sql, orgId, async (tx) => {
      for (const x of p.posts)
        await tx`update media set media_url = ${x.mediaUrl || null}, thumbnail_url = ${x.thumbnailUrl || null}, children = ${tx.json(Array.isArray(x.children) ? x.children : [])}
          where account_id = ${m.id} and platform = ${m.platform} and external_id = ${String(x.externalId)}`
    })
    if (p.posts.some((x) => String(x.externalId) === m.external_id)) return true
    if (!a.pagedCompetitors || !p.next) return false
    after = p.next
  }
  return false
}

/** Judges one workspace's posts and queues a deeper read for each new winner. */
export async function pickWinners(sql, orgId, { now = new Date(), reader = Boolean(embedderFrom(config.ml).video) } = {}) {
  return queueReads(sql, orgId, await scanWinners(sql, orgId, { now }), { now, reader })
}

/** Syncs every channel and due competitor; returns what could not be updated. */
export async function syncOrg(sql, orgId) {
  const [org] = await system(sql, (tx) => tx`select paused from orgs where id = ${orgId}`)
  const channels = await tenant(sql, orgId, (tx) => tx`select * from channels where status <> 'disconnected'`)
  for (const ch of channels) await syncChannel(sql, orgId, ch, org.paused)
  await syncCompetitors(sql, orgId)
  return tenant(sql, orgId, async (tx) => ({
    channels: (await tx`select platform, handle from channels where status <> 'disconnected' and last_error is not null order by created_at`).map((c) => `${adapters[c.platform]?.label || c.platform} @${c.handle}`),
    competitors: (await tx`select count(*)::int n from competitors where last_error is not null`)[0].n,
  }))
}

const DAY = 86400_000
export const WARN_DAYS = 7

/**
 * Daily token health check for channels whose platform reports token expiry (Meta) or that Relay can
 * renew by itself. Stores the expiry, renews access before the warning window, marks
 * dead tokens as needing reconnection, and emails owners and admins 7 days and 1 day before expiry.
 */
export async function checkTokens(sql, { now = new Date(), limit = 20 } = {}) {
  const due = await system(sql, (tx) => tx`select * from channels
    where status <> 'disconnected' and (token_renews or platform in ('instagram', 'facebook', 'threads'))
      and (token_checked_at is null or token_checked_at < ${new Date(now - DAY + 60_000)})
    order by token_checked_at nulls first limit ${limit}`)
  for (const ch of due) {
    const a = adapters[ch.platform]
    try {
      const creds = await freshCreds(sql, ch, { now })
      let expiresAt = ch.token_expires_at
      const info = await readTokenExpiry(a, creds)
      if (info.error) throw info.error
      if (info.known) expiresAt = info.expiresAt ?? null
      const until = info.known ? info.dataAccessUntil ?? null : ch.data_access_until
      await tenant(sql, ch.org_id, (tx) => tx`update channels set token_expires_at = ${expiresAt}, data_access_until = ${until}, token_checked_at = ${now} where id = ${ch.id}`)
      // Meta's 90-day limit on data access ends the connection just the same, and renewing the token does not move it.
      if (until && (!expiresAt || until < expiresAt)) expiresAt = until
      const left = expiresAt && !a.shortLived ? expiresAt - now : Infinity
      const warned = ch.token_warned_at
      const firstWarning = left <= WARN_DAYS * DAY && !warned
      const lastWarning = left <= DAY && (!warned || expiresAt - warned > 2 * DAY)
      if (left > 0 && (firstWarning || lastWarning)) {
        await warnOwners(sql, ch, expiresAt, now)
        await tenant(sql, ch.org_id, (tx) => tx`update channels set token_warned_at = ${now} where id = ${ch.id}`)
      }
    } catch (e) {
      if (!(e instanceof ProviderError)) {
        log({ level: 'error', task: 'tokens', channel: ch.id, error: e.message })
        continue
      }
      await tenant(sql, ch.org_id, (tx) => tx`update channels set token_checked_at = ${now},
        status = ${e.auth ? 'error' : ch.status}, last_error = ${e.auth ? e.message : ch.last_error}, error_code = ${e.auth ? e.reason ?? null : ch.error_code}
        where id = ${ch.id}`)
    }
  }
  return due.length
}

async function warnOwners(sql, ch, expiresAt, now) {
  const people = await system(sql, (tx) => tx`select u.email, o.name org, o.timezone from memberships m join users u on u.id = m.user_id
    join orgs o on o.id = m.org_id where m.org_id = ${ch.org_id} and m.role in ('owner', 'admin')`)
  const label = adapters[ch.platform]?.label || ch.platform
  const days = Math.max(1, Math.ceil((expiresAt - now) / DAY))
  for (const p of people) {
    const when = new Intl.DateTimeFormat('en-GB', { timeZone: p.timezone, dateStyle: 'medium', timeStyle: 'short' }).format(expiresAt)
    await sendMail(
      p.email,
      `${label} @${ch.handle} disconnects in ${days} day${days === 1 ? '' : 's'}`,
      `The ${label} access token for @${ch.handle} in ${p.org} expires on ${when}. After that Relay cannot publish, sync or track competitors through it.\n\n` +
        `Create a new long-lived token for the same account, then reconnect it in Channels:\n${link('/channels')}`,
    ).catch((e) => log({ level: 'warn', task: 'tokens', error: 'mail failed: ' + e.message }))
  }
  await audit(sql, { orgId: ch.org_id, action: 'channel.token_expiry_warned', targetType: 'channel', targetId: ch.id, meta: { days, platform: ch.platform } })
}

/** This claim was lost (its time ran out and another took over) or the post may no longer go out. */
class NotNow extends Error {}

export async function publishOne(sql, post, { now = () => new Date() } = {}) {
  const orgId = post.org_id
  const result = await tenant(sql, orgId, async (tx) => {
    const [ch] = await tx`select * from channels where id = ${post.channel_id}`
    const cols = tx`a.id, a.title, a.kind, a.url, a.mime, a.alt_text`
    const slides = await tx`select ${cols} from post_assets x join assets a on a.id = x.asset_id where x.post_id = ${post.id} order by x.position`
    const files = slides.length ? slides : post.asset_id ? await tx`select ${cols} from assets a where a.id = ${post.asset_id}` : []
    const [cover] = files.length === 1 && files[0].kind === 'video' ? await tx`select ${cols} from asset_details d join assets a on a.id = d.cover_asset_id where d.asset_id = ${files[0].id}` : []
    return { ch, files: [...files], cover }
  })
  const a = adapters[result.ch.platform]
  // Every step is written only while this claim still holds the post (each claim has its own attempt number).
  // So when a slow upload outlives its claim and another worker starts over, only one of them can ever ask
  // for the post to be published. The same line stops an autopilot post up to the last moment.
  const checkpoint = async (fields) => {
    const auto = fields.sent_at && post.source === 'autopilot'
    // The signature it was made under still has to be the one in force.
    await tenant(sql, orgId, async (tx) => {
      const kept = await tx`update posts set ${tx(fields)} where id = ${post.id} and status = 'publishing' and attempts = ${post.attempts}
      ${auto ? tx`and exists (select 1 from automation_policies a join orgs o on o.id = a.org_id join autopilot_posts x on x.post_id = posts.id and x.policy_hash = a.policy_hash
        where a.action = 'autopilot' and a.mode = 'auto' and a.breaker_tripped_at is null and not o.paused)` : tx``} returning id`
      if (!kept.length) throw new NotNow()
      // In the same step the caption and the picture become this post's, for good. Undone together if they are not free.
      if (auto && !(await takeWords(tx, post))) throw new NotNow('The same caption or picture was posted before.')
      if (fields.sent_at && !auto) await noteCaption(tx, post)
    })
  }
  try {
    const creds = await freshCreds(sql, result.ch)
    let out = null
    if (post.source === 'autopilot') {
      // Already on the account, as after restoring a backup from before it went out: noted, not sent again.
      if (!post.container_id) out = await a.lookUp?.(creds, post, +post.scheduled_at).catch(() => null)
      const why = out ? null : await tenant(sql, orgId, (tx) => lastWord(tx, post, a.limit, now()))
      if (why) throw new NotNow(why)
    }
    out ||= await a.publish(creds, post, mediaOf(sql, result.files, result.cover), checkpoint, { now: () => +now() })
    await tenant(sql, orgId, async (tx) => {
      await tx`update posts set status = 'published', published_at = ${now()}, external_id = ${out.externalId}, permalink = ${out.permalink},
        error = null, retry_at = null, locked_until = null, version = version + 1, updated_at = now() where id = ${post.id}`
      await tx`insert into media ${tx({
        org_id: orgId,
        account_kind: 'channel',
        account_id: result.ch.id,
        platform: result.ch.platform,
        external_id: String(out.externalId),
        permalink: out.permalink,
        caption: post.caption,
        format: result.files.length > 1 ? 'CAROUSEL' : result.files[0]?.kind.toUpperCase() || 'TEXT',
        published_at: now(),
        post_id: post.id,
      })} on conflict do nothing`
    })
    await audit(sql, { orgId, action: 'post.published', targetType: 'post', targetId: post.id, meta: { platform: result.ch.platform } })
    log({ task: 'publish', post: post.id, ok: true })
  } catch (e) {
    if (e instanceof NotNow) {
      // Nothing was asked of the network. If the claim is still this one, the post was stopped, not taken over.
      await tenant(sql, orgId, (tx) => tx`update posts set status = 'failed', error = 'Publishing was stopped before it was sent.', locked_until = null, version = version + 1, updated_at = now() where id = ${post.id} and status = 'publishing' and attempts = ${post.attempts}`)
      return log({ task: 'publish', post: post.id, stopped: true })
    }
    const known = e instanceof ProviderError
    // Still being processed: back in the queue for another look in a minute, with the same upload.
    if (known && e.later) {
      await tenant(sql, orgId, (tx) => tx`update posts set status = 'scheduled', retry_at = now() + interval '1 minute', locked_until = null, updated_at = now() where id = ${post.id} and status = 'publishing' and attempts = ${post.attempts}`)
      return log({ task: 'publish', post: post.id, later: true })
    }
    const [cur] = await tenant(sql, orgId, (tx) => tx`select container_id, sent_at from posts where id = ${post.id}`)
    // Anything that may have reached the platform goes to review, never to an automatic retry. An adapter
    // that records the moment it asks to publish leaves nothing in doubt before that moment.
    const doubt = !known || e.uncertain
    const status = (a.marksSent ? doubt && cur.sent_at : doubt || cur.container_id) ? 'needs_review' : 'failed'
    const message = known ? e.message : status === 'failed' ? 'Publishing stopped unexpectedly. Nothing was posted, so you can try again.' : 'Publishing stopped unexpectedly. Check the platform before retrying.'
    // Only while this claim still holds the post: a slow try that lost it may not undo what the next one did.
    const mine = await tenant(sql, orgId, (tx) => tx`update posts set status = ${status}, error = ${message}, locked_until = null, version = version + 1, updated_at = now() where id = ${post.id} and status = 'publishing' and attempts = ${post.attempts} returning id`)
    if (!mine.length) return log({ level: 'warn', task: 'publish', post: post.id, lost: true, error: e.message })
    if (e.auth) await tenant(sql, orgId, (tx) => tx`update channels set status = 'error', last_error = ${message}, error_code = ${e.reason ?? null} where id = ${post.channel_id}`)
    if (post.source === 'autopilot')
      await tenant(sql, orgId, (tx) => tx`insert into automation_runs ${tx({ org_id: orgId, action: 'autopilot', ref_id: post.id, outcome: 'error', reason: `${e.reason || 'failed'}: ${message}`.slice(0, 500), created_at: now() })}`)
    await audit(sql, { orgId, action: 'post.publish_failed', targetType: 'post', targetId: post.id, meta: { status, error: message } })
    log({ level: 'warn', task: 'publish', post: post.id, status, error: e.message })
  }
}

const PUBLISH_AT_ONCE = 5
const MARKS_SENT = Object.entries(adapters).filter(([, a]) => a.marksSent).map(([k]) => k)

/** Takes up to `limit` due posts for publishing, after settling what a crash left behind. */
export async function claimDue(sql, limit = PUBLISH_AT_ONCE, { now = null } = {}) {
  // Left mid-publish by a crash: where the network was not asked to publish yet, carry on with the same
  // upload; anywhere else the outcome cannot be confirmed, so a person checks.
  await system(sql, (tx) => tx`update posts p set
      status = (case when c.platform = any(${MARKS_SENT}) and p.sent_at is null then 'scheduled' else 'needs_review' end)::post_status,
      error = case when c.platform = any(${MARKS_SENT}) and p.sent_at is null then null else 'Publishing was interrupted. Check the platform before retrying.' end, locked_until = null
    from channels c where c.id = p.channel_id and p.status = 'publishing' and p.locked_until < now()`)
  if (limit < 1) return []
  // Materialized, so the limit is applied once: as a plain subquery Postgres may run it again per row.
  // An autopilot post has nobody watching it, so it goes only while the switch is on and nothing has tripped, at
  // most two hours late and on its own day, an hour clear of the channel's other posts and within the day's number.
  const at = now ? sql`${now}::timestamptz` : sql`now()`
  return system(sql, (tx) => tx`with due as materialized (select p.id from posts p join orgs o on o.id = p.org_id join channels c on c.id = p.channel_id
      where p.status = 'scheduled' and p.scheduled_at <= ${at} and (p.retry_at is null or p.retry_at <= ${at}) and not o.paused and c.status = 'active'
        and (p.source <> 'autopilot' or (p.scheduled_at > ${at} - interval '2 hours'
          and (p.scheduled_at at time zone o.timezone)::date = (${at} at time zone o.timezone)::date
          and exists (select 1 from automation_policies a join autopilot_posts x on x.post_id = p.id and x.policy_hash = a.policy_hash where a.org_id = p.org_id and a.action = 'autopilot' and a.mode = 'auto' and a.breaker_tripped_at is null)
          and not exists (select 1 from posts x where x.channel_id = p.channel_id and x.id <> p.id and (x.status = 'publishing' or (x.status = 'published' and x.published_at > ${at} - interval '1 hour')
            or (x.status = 'scheduled' and x.scheduled_at <= ${at} and x.scheduled_at > ${at} - interval '2 hours' and (x.source <> 'autopilot' or (x.scheduled_at, x.id) < (p.scheduled_at, p.id)))))
          and (select count(*) from posts x where x.channel_id = p.channel_id and x.id <> p.id and x.source = 'autopilot' and x.status in ('publishing','published','needs_review')
            and (x.scheduled_at at time zone o.timezone)::date = (p.scheduled_at at time zone o.timezone)::date) < coalesce((select per_day from autopilot s where s.org_id = p.org_id), 0)))
      order by p.scheduled_at limit ${limit} for update of p skip locked)
    update posts set status = 'publishing', attempts = attempts + 1, locked_until = now() + interval '12 minutes'
    from due where posts.id = due.id returning posts.*`)
}

const giveUp = (what) => {
  log({ level: 'error', task: what, error: 'stuck; starting again' })
  process.exit(1)
}

/**
 * stuckAfter: a task still running after this long will never end. A database connection cut in the middle of a
 * transaction (a restarted container, a computer that slept) can leave the driver waiting for ever, and the task
 * with it, while everything looks healthy. Then the process ends and Docker starts it again, which is safe at
 * any moment: every task picks up from what is stored.
 */
export function startWorker(sql, { stuckAfter = 30 * 60_000, checkEvery = 60_000, onStuck = giveUp } = {}) {
  let stopped = false
  const running = new Map()
  const flying = new Map()
  const loop = (name, ms, fn) => {
    const tick = async () => {
      if (stopped || running.has(name)) return
      running.set(name, performance.now())
      try {
        await fn()
      } catch (e) {
        log({ level: 'error', task: name, error: e.message })
      } finally {
        running.delete(name)
      }
    }
    const t = setInterval(tick, ms)
    setTimeout(tick, 1000)
    return t
  }

  const timers = [
    // A reel can take minutes to be processed, so each post publishes on its own and the round never waits.
    loop('publish', 5000, async () => {
      for (const p of await claimDue(sql, PUBLISH_AT_ONCE - flying.size)) {
        const run = publishOne(sql, p).catch((e) => log({ level: 'error', task: 'publish', post: p.id, error: e.message })).finally(() => flying.delete(run))
        flying.set(run, performance.now())
      }
    }),
    loop('sync', 60_000, async () => {
      const orgs = await system(sql, (tx) => tx`update orgs set next_sync_at = now() + ${SYNC_EVERY}::interval
        where id in (select id from orgs where next_sync_at <= now() order by next_sync_at limit 3 for update skip locked) returning id`)
      for (const o of orgs) await syncOrg(sql, o.id)
    }),
    loop('reports', 300_000, async () => {
      if (!aiAvailable()) return
      // Reports stuck from a crash are marked failed so the UI does not spin forever.
      await system(sql, (tx) => tx`update reports set data = ${tx.json({ status: 'failed', error: 'Generation was interrupted. Try again.' })}
        where data->>'status' = 'running' and created_at < now() - interval '15 minutes'`)
      const orgs = await system(sql, (tx) => tx`update orgs set next_report_at = now() + interval '7 days'
        where id in (select id from orgs where weekly_report and not paused and next_report_at <= now() limit 2 for update skip locked) returning id`)
      for (const o of orgs) {
        const [r] = await tenant(sql, o.id, (tx) => tx`insert into reports ${tx({ org_id: o.id, kind: 'weekly', data: { status: 'running' } })} returning id`)
        await runBrief(sql, o.id, r.id)
      }
    }),
    loop('tokens', 3600_000, () => checkTokens(sql)),
    // Competitor intelligence: capture files, then one-pass analysis (which deletes the files after).
    loop('intel', 10_000, () => {
      const embedder = embedderFrom(config.ml)
      const handlers = { capture: (s, j) => processCapture(s, j) }
      // Analysis waits in the queue until an API key is configured, instead of failing.
      if (aiAvailable())
        handlers.understand = (s, j) =>
          processUnderstand(s, j, { call: (opts) => complete(s, j.org_id, { ...opts, cache: j.more && opts.tier !== 'smart' }), embedder, resize: embedder.resize, mode: modeOf(config.intel.analysis) })
      return drain(sql, handlers, { warm: ['understand'] })
    }),
    // Deeper reads of winners and picked ads, one at a time: a clip can take a minute of the server's processor.
    loop('deep', 10_000, () => {
      if (!aiAvailable()) return
      const { resize, video } = embedderFrom(config.ml)
      return drain(sql, { deep: (s, j) => processDeep(s, j, { call: (opts) => complete(s, j.org_id, opts), resize, video, refresh: (id) => refreshLinks(s, j.org_id, id) }) }, { limit: 1 })
    }),
    // Posts analysed before Relay sorted by purpose: twenty to a call, from their stored notes.
    loop('sort', 60_000, async () => {
      if (!aiAvailable()) return
      for (const o of await orgsToSort(sql))
        await sortOlder(sql, o.id, { call: (opts) => complete(sql, o.id, opts) }).catch((e) => log({ level: 'warn', task: 'sort', org: o.id, error: e.message }))
    }),
    // New photos for designs, then pictures for posts: a person is waiting, so this looks often.
    loop('photos', 5000, () => {
      const renderer = rendererFrom()
      if (!renderer) return
      const { cutout } = embedderFrom(config.ml)
      return drain(sql, { photo: (s, j) => processPhoto(s, j, { renderer, cutout, call: aiAvailable() ? (opts) => complete(s, j.org_id, opts) : null }) }, { limit: 2 })
    }),
    loop('creative', 2000, async () => {
      const renderer = rendererFrom()
      if (!renderer || !aiAvailable()) return
      await sweepCreatives(sql)
      await drain(sql, { creative: (s, j) => processCreative(s, j, { renderer, call: (opts) => complete(s, j.org_id, opts) }) }, { limit: 2 })
    }),
    loop('library', 600_000, async () => {
      await sweepRenders(sql)
      if (config.renderer.url) await queueOlderPhotos(sql)
    }),
    setInterval(() => {
      for (const [name, at] of [...running, ...[...flying.values()].map((at) => ['publish', at])]) if (performance.now() - at > stuckAfter) return onStuck(name)
    }, checkEvery),
    loop('retention', 3600_000, () => purgeExpired(sql)),
    loop('insights', 3600_000, () => runInsights(sql)),
    loop('automation', 60_000, () => runAutomation(sql)),
    loop('autopilot', 30_000, () => runAutopilots(sql)),
    loop('cleanup', 3600_000, () =>
      system(sql, async (tx) => {
        await tx`delete from sessions where expires_at < now()`
        await tx`delete from auth_tokens where expires_at < now() - interval '7 days'`
        await tx`delete from rate_buckets where at < now() - interval '1 day'`
      }),
    ),
  ]
  return async () => {
    stopped = true
    timers.forEach(clearInterval)
    while (running.size || flying.size) await new Promise((r) => setTimeout(r, 200))
  }
}
