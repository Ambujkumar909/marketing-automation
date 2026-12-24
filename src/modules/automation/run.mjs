// The automatic acts: reading each new comment or message once, replying to simple comments from
// approved templates, a private reply to buying-intent commenters (off unless the owner turns it on),
// approving calendar posts that pass the review checks, and the circuit breaker. Each act passes the
// policy gate and is logged in automation_runs; each sent reply or approval is also an audit event.
import { tenant } from '../../db.mjs'
import { audit } from '../audit.mjs'
import { sendMarked, captureLead } from '../inbox.mjs'
import { channelCreds } from '../channels.mjs'
import { ProviderError } from '../../channels/net.mjs'
import { classify, acceptModel, intentSchema, INTENT_INSTRUCTIONS, AUTO_INTENTS } from './intent.mjs'
import { postChecks, provenFor } from './checks.mjs'
import { pictureKey, plainText } from '../autopilot/once.mjs'
import { loadPolicy, gate, breakerVerdict, AUTO_SOURCES, BREAKER, ACTIONS } from './policy.mjs'

const HOUR = 3600_000
const DAY = 24 * HOUR
const BUYING = ['price', 'where_to_buy', 'availability', 'shipping']

async function usedToday(tx, action, now) {
  const [{ n }] = await tx`select count(*)::int n from automation_runs where action = ${action} and outcome = 'done' and created_at > ${new Date(now - DAY)}`
  return n
}
const logRun = (tx, orgId, action, refId, outcome, reason, policy) =>
  tx`insert into automation_runs ${tx({ org_id: orgId, action, ref_id: refId, outcome, reason: String(reason || '').slice(0, 500), policy_hash: policy?.policy_hash ?? null })} returning id`

/** A comment's private reply (Instagram sends it as a DM to the commenter). At most one per comment. */
export async function sendPrivateReply(sql, orgId, m, text) {
  const { creds, adapter } = await tenant(sql, orgId, (tx) => channelCreds(tx, m.channel_id))
  if (!adapter.privateReply) throw new ProviderError(`${adapter.label} has no private replies.`)
  await adapter.privateReply(creds, m, text)
}

/**
 * Reads every new message once (code first; Haiku only for comments code cannot place, and only when
 * comment replies are automatic), then acts where the policies allow.
 * deps: { call(opts) → { out } } for the model, or null when AI is not configured.
 */
export async function processMessages(sql, orgId, { now = new Date(), deps = {}, limit = 100 } = {}) {
  const result = { read: 0, model: 0, replied: 0, held: 0, dms: 0, errors: 0 }
  let [org] = await tenant(sql, orgId, (tx) => tx`select paused, timezone from orgs where id = ${orgId}`)
  let reply = await tenant(sql, orgId, (tx) => loadPolicy(tx, 'comment_reply'))
  // Comments that came while the computer was off are still answered the next day when nobody reads the
  // inbox, but never ones from before the owner signed.
  const [unattended] = await tenant(sql, orgId, (tx) => tx`select 1 from automation_policies where action = 'autopilot' and mode = 'auto'`)
  const fresh24 = (m) => unattended && reply.signed_at && m.received_at >= reply.signed_at && now - m.received_at < DAY
  // With autopilot on, only comments that came after the signing: also the ones just before it are older than the yes.
  const early = (m) => unattended && reply.signed_at && m.received_at < reply.signed_at
  const fresh = await tenant(sql, orgId, (tx) => tx`select m.*, c.handle own from messages m left join channels c on c.id = m.channel_id where m.intent is null order by m.received_at limit ${limit}`)
  for (const m0 of fresh) {
    const young = now - m0.received_at < HOUR
    const answerable = (young && !early(m0)) || fresh24(m0)
    // The account's own comments are read by nobody and answered by nobody.
    const own = m0.kind === 'comment' && m0.own && String(m0.sender_name).toLowerCase() === m0.own.toLowerCase()
    let c = own ? { intent: 'other', sure: true } : classify(m0.body)
    let source = 'rule'
    let usable = c.sure && AUTO_INTENTS.includes(c.intent)
    // With autopilot on, the model also reads when replies are off: three complaints have to stop it.
    if (!c.sure && m0.kind === 'comment' && (answerable || unattended) && now - m0.received_at < DAY && (reply.mode === 'auto' || unattended) && deps.call) {
      try {
        const r = await deps.call({ task: 'comment_intent', tier: 'fast', instructions: INTENT_INSTRUCTIONS, text: String(m0.body).slice(0, 600), schema: intentSchema, maxTokens: 60, thinking: 'off' })
        const a = acceptModel(r.out ?? r)
        c = { intent: a.intent }
        usable = a.usable
        source = 'model'
        result.model++
      } catch {
        // Unread by the model means no automatic reply; the comment waits in the inbox as usual.
      }
    }
    result.read++
    // Decided and written down first, sent after. A process that dies in between leaves an act marked as tried,
    // so the worst case is a comment without an answer, never one answered twice.
    const act = await tenant(sql, orgId, async (tx) => {
      // One at a time per workspace, so two servers cannot both use the last of the day's cap.
      await tx`select pg_advisory_xact_lock(hashtext(${'replies:' + orgId}))`
      // Read again for each one, so a stop or a pause halfway through a batch holds for the rest of it.
      ;[org] = await tx`select paused, timezone from orgs where id = ${orgId}`
      reply = await loadPolicy(tx, 'comment_reply')
      const dm = await loadPolicy(tx, 'dm_intent')
      const [m] = await tx`update messages set intent = ${c.intent}, intent_source = ${source}, intent_at = ${now} where id = ${m0.id} and intent is null returning *`
      const out = { m, reply: null, dm: null, dmPolicy: dm }
      if (!m || m.kind !== 'comment' || !answerable || !usable || m.reply || m.reply_attempted) return out
      // One automatic reply per person per day, whatever they write.
      const [recent] = await tx`select 1 from messages where kind = 'comment' and sender_name = ${m.sender_name} and channel_id = ${m.channel_id}
        and reply_attempted and replied_by is null and received_at > ${new Date(now - DAY)} and id <> ${m.id} limit 1`
      if (!recent) {
        const [tpl] = await tx`select body from reply_templates where kind = 'comment' and intent = ${c.intent} and enabled`
        if (tpl) {
          const g = gate(reply, { paused: org.paused, now, timeZone: org.timezone, usedToday: await usedToday(tx, 'comment_reply', now) })
          if (!g.ok) {
            if (reply.mode === 'auto') (await logRun(tx, orgId, 'comment_reply', m.id, 'held', g.reason, reply), result.held++)
          } else {
            await tx`update messages set reply_attempted = true where id = ${m.id}`
            const [run] = await logRun(tx, orgId, 'comment_reply', m.id, 'done', c.intent, reply)
            out.reply = { text: tpl.body, run: run.id }
          }
        }
      }
      // A private reply to a buying-intent comment, only when the owner switched it on.
      if (young && BUYING.includes(c.intent) && dm.mode === 'auto') {
        const [done] = await tx`select 1 from automation_runs where action = 'dm_intent' and ref_id = ${m.id}`
        const [tpl] = await tx`select body from reply_templates where kind = 'dm' and intent = ${c.intent} and enabled`
        if (done || !tpl) return out
        const g = gate(dm, { paused: org.paused, now, timeZone: org.timezone, usedToday: await usedToday(tx, 'dm_intent', now) })
        if (!g.ok) await logRun(tx, orgId, 'dm_intent', m.id, 'held', g.reason, dm)
        else {
          const [run] = await logRun(tx, orgId, 'dm_intent', m.id, 'done', c.intent, dm)
          out.dm = { text: tpl.body, run: run.id }
        }
      }
      return out
    })
    const failed = (run, e) => tenant(sql, orgId, (tx) => tx`update automation_runs set outcome = 'error', reason = ${String(e.message || '').slice(0, 500)} where id = ${run}`)
    if (act.reply) {
      try {
        await sendMarked(sql, orgId, act.m, act.reply.text)
        result.replied++
        await audit(sql, { orgId, action: 'message.auto_replied', targetType: 'message', targetId: act.m.id, meta: { intent: c.intent, read_by: source, policy: reply.policy_hash } })
      } catch (e) {
        await failed(act.reply.run, e)
        result.errors++
      }
    }
    if (act.dm) {
      try {
        await sendPrivateReply(sql, orgId, act.m, act.dm.text)
        await tenant(sql, orgId, (tx) => captureLead(tx, orgId, act.m))
        result.dms++
        await audit(sql, { orgId, action: 'message.auto_dm', targetType: 'message', targetId: act.m.id, meta: { intent: c.intent, policy: act.dmPolicy.policy_hash } })
      } catch (e) {
        await failed(act.dm.run, e)
        result.errors++
      }
    }
  }
  return result
}

/**
 * Approves calendar posts (made by campaigns, AI or the festival calendar) that pass the review checks,
 * up to the daily limit, for the next 48 hours. A post that fails a check is held, with the reasons,
 * until someone edits it; one waiting for the daily limit or quiet hours is tried again.
 */
export async function autoPublish(sql, orgId, { now = new Date(), limits = {} } = {}) {
  const out = { approved: 0, held: 0 }
  await tenant(sql, orgId, async (tx) => {
    const policy = await loadPolicy(tx, 'calendar_publish')
    if (policy.mode !== 'auto') return
    const [org] = await tx`select paused, timezone from orgs where id = ${orgId}`
    const posts = await tx`select p.*, c.platform from posts p join channels c on c.id = p.channel_id
      where p.status = 'pending_approval' and p.source = any(${AUTO_SOURCES}) and c.status = 'active'
        and p.scheduled_at > ${new Date(+now + 5 * 60_000)} and p.scheduled_at < ${new Date(+now + 2 * DAY)}
        and not exists (select 1 from automation_runs r where r.action = 'calendar_publish' and r.ref_id = p.id and r.outcome = 'held' and r.created_at >= p.updated_at)
      order by p.scheduled_at limit 10 for update of p`
    if (!posts.length) return
    const [brand = {}] = await tx`select facts, cta from brands`
    const [{ creative_auto }] = await tx`select creative_auto from orgs where id = ${orgId}`
    const claims = await tx`select f.claim, f.product_id, f.expires_on::text expires_on, p.flavour from brand_facts f left join products p on p.id = f.product_id`
    const competitors = await tx`select handle, display_name from competitors`
    const captions = (await tx`select caption from media where account_kind = 'competitor' and published_at > ${new Date(now - 90 * DAY)} and length(caption) > 40`).map((r) => r.caption)
    for (const p of posts) {
      const [made] = await tx`select status, problems, product_id, concepts->chosen->'slots' slots, concepts->chosen concept from creatives where post_id = ${p.id}`
      if (made?.status === 'queued') continue // its picture is still being made
      // A person approves every picture Relay made, until the owner says otherwise in Settings.
      const hold = made && !creative_auto ? 'Relay made this picture, so a person approves it.' : made?.status === 'held' ? 'The last look at the picture found something: ' + made.problems.join(' ') : null
      if (hold) {
        await logRun(tx, orgId, 'calendar_publish', p.id, 'held', hold, policy)
        out.held++
        continue
      }
      const g = gate(policy, { paused: org.paused, now, at: p.scheduled_at, timeZone: org.timezone, usedToday: await usedToday(tx, 'calendar_publish', now) })
      if (!g.ok) {
        // Waiting for the limit or quiet hours to pass: retried every minute, logged at most hourly.
        const [recent] = await tx`select 1 from automation_runs where action = 'calendar_publish' and ref_id = ${p.id} and outcome = 'skipped' and created_at > ${new Date(now - HOUR)}`
        if (!recent) await logRun(tx, orgId, 'calendar_publish', p.id, 'skipped', g.reason, policy)
        out.held++
        continue
      }
      const limit = limits[p.platform] ?? 2200
      const alts = await tx`select a.alt_text from assets a where a.id = ${p.asset_id} or a.id in (select asset_id from post_assets where post_id = ${p.id})`
      const picture = [...Object.values(made?.slots || {}), ...alts.map((x) => x.alt_text)].filter(Boolean).join('\n')
      const proven = provenFor(claims, { productId: made?.product_id ?? null, text: p.caption })
      const r = postChecks({ caption: p.caption, picture, proven, limit, brand, competitors, competitorCaptions: captions })
      // The same caption or picture again on one account is for a person to decide.
      const said = plainText(p.caption)
      const before = said && (await tx`select caption from posts where channel_id = ${p.channel_id} and id <> ${p.id} and status::text in ('scheduled', 'publishing', 'published', 'needs_review')
        union all select caption from media where account_kind = 'channel' and account_id = ${p.channel_id} and post_id is distinct from ${p.id}`).some((x) => plainText(x.caption) === said)
      if (before) r.problems.push('This caption was posted on this account before.')
      const drawn = made?.concept && (await tx`select c.concepts->c.chosen concept from creatives c join posts p on p.id = c.post_id where p.channel_id = ${p.channel_id} and p.id <> ${p.id} and c.status = 'ready' and p.status::text in ('scheduled', 'publishing', 'published', 'needs_review')`).some((x) => x.concept && pictureKey(x.concept) === pictureKey(made.concept))
      if (drawn) r.problems.push('This picture was posted on this account before.')
      if (!r.pass || before || drawn) {
        await logRun(tx, orgId, 'calendar_publish', p.id, 'held', r.problems.join(' '), policy)
        out.held++
        continue
      }
      await tx`update posts set status = 'scheduled', approved_by = null, review_note = null, version = version + 1, updated_at = now() where id = ${p.id}`
      await logRun(tx, orgId, 'calendar_publish', p.id, 'done', r.passed.join(','), policy)
      out.approved++
      await audit(sql, { orgId, action: 'post.auto_approved', targetType: 'post', targetId: p.id, meta: { policy: policy.policy_hash, checks: r.passed } })
    }
  })
  return out
}

/** Trips any action's breaker that misbehaved. Returns the actions tripped. */
export async function checkBreakers(sql, orgId, { now = new Date(), notify } = {}) {
  const tripped = []
  await tenant(sql, orgId, async (tx) => {
    for (const action of ACTIONS) {
      const policy = await loadPolicy(tx, action)
      if (policy.mode !== 'auto' || policy.breaker_tripped_at) continue
      const [s] = await tx`select count(*)::int attempts, count(*) filter (where outcome = 'error')::int errors from automation_runs
        where action = ${action} and outcome in ('done','error') and created_at > ${new Date(now - HOUR)}`
      let complaintsPerPost = []
      let recentAutoPosts = []
      if (action === 'calendar_publish') {
        const auto = await tx`select p.id, p.channel_id, p.external_id, p.published_at, m.interactions from automation_runs r
          join posts p on p.id = r.ref_id left join media m on m.post_id = p.id
          where r.action = 'calendar_publish' and r.outcome = 'done' and p.status = 'published' and p.published_at > ${new Date(now - 30 * DAY)}
          order by p.published_at desc limit 10`
        for (const p of auto.filter((x) => now - x.published_at < 7 * DAY && x.external_id)) {
          const [{ n }] = await tx`select count(*)::int n from messages where kind = 'comment' and media_external_id = ${p.external_id} and intent = 'complaint'`
          complaintsPerPost.push(n)
        }
        for (const p of auto.filter((x) => now - x.published_at >= BREAKER.settleDays * DAY)) {
          const [{ med }] = await tx`select percentile_cont(0.5) within group (order by interactions) med from media
            where account_kind = 'channel' and account_id = ${p.channel_id} and interactions is not null and published_at < ${p.published_at}
              and published_at > ${new Date(p.published_at - 90 * DAY)}`
          recentAutoPosts.push({ ratio: med > 0 && p.interactions != null ? p.interactions / med : null })
        }
      }
      const reason = breakerVerdict({ ...s, complaintsPerPost, recentAutoPosts })
      if (!reason) continue
      await tx`update automation_policies set breaker_tripped_at = ${now}, breaker_reason = ${reason}, updated_at = now() where action = ${action}`
      tripped.push({ action, reason })
    }
  })
  for (const t of tripped) {
    await audit(sql, { orgId, action: 'automation.breaker_tripped', targetType: 'automation', targetId: null, meta: t })
    await notify?.(t)
  }
  return tripped
}
