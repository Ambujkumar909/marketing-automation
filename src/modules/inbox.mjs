import { tenant } from '../db.mjs'
import { AppError, bad, notFound, v } from '../http.mjs'
import { channelCreds, providerBad } from './channels.mjs'
import { ProviderError } from '../channels/net.mjs'

// Buying-intent keywords across common languages. Matches create a lead automatically.
const INTENT = /\b(price|pricing|cost|buy|order|purchase|quote|shipping|deliver|delivery|book|booking|demo|wholesale|bulk|available|stock|kitna|kimat|keemat|daam|rate|precio|comprar|pedido|preis|kaufen|prix|acheter|commande)\b/i
export const isLead = (text) => INTENT.test(text)

// Foreign keys are checked by Postgres without row-level security, so a reference to another
// workspace's row would be accepted. Look the row up inside the tenant context first.
export async function mustExist(tx, table, id, label) {
  const [r] = await tx`select 1 from ${tx(table)} where id = ${id}`
  if (!r) throw bad(`The selected ${label} no longer exists.`, { [label + 'Id']: 'missing' })
}

export async function captureLead(tx, orgId, m) {
  if (!isLead(m.body)) return false
  await tx`insert into leads ${tx({ org_id: orgId, contact: m.sender_name, channel_id: m.channel_id, message_id: m.id, notes: m.body.slice(0, 500) })}
    on conflict (org_id, contact) do update set notes = excluded.notes, message_id = excluded.message_id, updated_at = now()`
  return true
}

export async function sendReply(tx, m, text, userId) {
  if (m.reply_attempted) throw bad('A reply to this message was already attempted. Check the platform before replying again.')
  const { creds, adapter } = await channelCreds(tx, m.channel_id).catch((e) => {
    throw providerBad(e)
  })
  const fn = m.kind === 'comment' ? adapter.commentReply : adapter.reply
  if (!fn) throw bad(`${adapter.label} replies are not supported yet.`)
  await tx`update messages set reply_attempted = true where id = ${m.id}`
  try {
    await fn.call(adapter, creds, m, text)
  } catch (e) {
    if (e instanceof ProviderError && !e.uncertain) {
      await tx`update messages set reply_attempted = false where id = ${m.id}`
      throw bad(e.message)
    }
    throw e
  }
  await tx`update messages set reply = ${text}, replied_at = now(), replied_by = ${userId ?? null} where id = ${m.id}`
}

/**
 * For automatic replies: sends the answer to a message that was already marked as tried, in a transaction of
 * its own that has ended. So a crash at any moment can lose an answer but never send it twice.
 */
export async function sendMarked(sql, orgId, m, text) {
  let asked = false
  try {
    const { creds, adapter } = await tenant(sql, orgId, (tx) => channelCreds(tx, m.channel_id))
    const fn = m.kind === 'comment' ? adapter.commentReply : adapter.reply
    if (!fn) throw bad(`${adapter.label} replies are not supported yet.`)
    asked = true
    await fn.call(adapter, creds, m, text)
  } catch (e) {
    // Not sent for certain: a person may still answer it.
    if (!asked || (e instanceof ProviderError && !e.uncertain)) await tenant(sql, orgId, (tx) => tx`update messages set reply_attempted = false where id = ${m.id}`)
    throw e
  }
  await tenant(sql, orgId, (tx) => tx`update messages set reply = ${text}, replied_at = now(), replied_by = null where id = ${m.id}`)
}

export function routes(app) {
  app.route('GET', '/api/v1/messages', { perm: 'inbox.view' }, (ctx) => {
    const filter = ctx.query.get('filter')
    return ctx.tx((tx) => tx`select m.id, m.kind, m.sender_name, m.body, m.received_at, m.reply, m.replied_at, m.reply_attempted,
        ch.platform, ch.handle, u.name replied_by_name
      from messages m left join channels ch on ch.id = m.channel_id left join users u on u.id = m.replied_by
      where true ${filter === 'open' ? tx`and m.reply is null` : tx``}
      order by m.received_at desc limit 300`)
  })

  app.route('POST', '/api/v1/messages/:id/reply', { perm: 'inbox.reply', limit: ['reply', 30, 60_000] }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'message')
    const text = v.str(ctx.body, 'text', { max: 1000, label: 'Reply' })
    const unconfirmed = await ctx.tx(async (tx) => {
      const [m] = await tx`select * from messages where id = ${id} for update`
      if (!m) throw notFound('Message')
      if (m.reply) throw bad('This message already has a reply.')
      if (m.kind === 'dm' && Date.now() - m.received_at > 7 * 86400_000) throw bad('Platforms only allow replies to recent messages.')
      try {
        await sendReply(tx, m, text, ctx.user.id)
      } catch (e) {
        if (e instanceof AppError) throw e
        // The reply may have been delivered. Commit the attempted flag so nobody sends it twice.
        if (!(e instanceof ProviderError)) console.error(JSON.stringify({ level: 'error', task: 'reply', error: e?.message }))
        return e
      }
    })
    if (unconfirmed) {
      await ctx.audit('message.reply_unconfirmed', 'message', id)
      throw new AppError(502, 'reply_unconfirmed', 'The platform did not confirm the reply, so it may or may not have been sent. Check the conversation there before replying again.')
    }
    await ctx.audit('message.replied', 'message', id)
    return { ok: true }
  })

  app.route('GET', '/api/v1/rules', { perm: 'inbox.view' }, (ctx) => ctx.tx((tx) => tx`select * from rules order by created_at`))
  app.route('POST', '/api/v1/rules', { perm: 'automation.manage' }, async (ctx) => {
    const keyword = v.str(ctx.body, 'keyword', { max: 80, label: 'Keyword' }).toLowerCase()
    const reply = v.str(ctx.body, 'reply', { max: 1000, label: 'Reply' })
    const [r] = await ctx.tx((tx) => tx`insert into rules ${tx({ org_id: ctx.org.id, keyword, reply })} returning *`)
    await ctx.audit('rule.created', 'rule', r.id, { keyword })
    ctx.res.statusCode = 201
    return r
  })
  app.route('PUT', '/api/v1/rules/:id', { perm: 'automation.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'rule')
    const enabled = v.bool(ctx.body, 'enabled')
    const r = await ctx.tx((tx) => tx`update rules set enabled = ${enabled} where id = ${id}`)
    if (!r.count) throw notFound('Rule')
    await ctx.audit(enabled ? 'rule.enabled' : 'rule.disabled', 'rule', id)
    return { ok: true }
  })
  app.route('DELETE', '/api/v1/rules/:id', { perm: 'automation.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'rule')
    const r = await ctx.tx((tx) => tx`delete from rules where id = ${id}`)
    if (!r.count) throw notFound('Rule')
    await ctx.audit('rule.deleted', 'rule', id)
  })

  app.route('GET', '/api/v1/leads', { perm: 'inbox.view' }, (ctx) =>
    ctx.tx((tx) => tx`select l.id, l.contact, l.stage, l.value::float value, l.notes, l.created_at, l.updated_at, l.campaign_id,
        c.name campaign, ch.platform from leads l left join campaigns c on c.id = l.campaign_id left join channels ch on ch.id = l.channel_id
      order by l.updated_at desc limit 500`),
  )
  app.route('POST', '/api/v1/leads', { perm: 'leads.manage' }, async (ctx) => {
    const contact = v.str(ctx.body, 'contact', { max: 120, label: 'Contact' })
    const value = v.num(ctx.body, 'value', { optional: true, label: 'Value' }) ?? 0
    const notes = v.str(ctx.body, 'notes', { max: 2000, optional: true, label: 'Notes' }) || ''
    const campaignId = ctx.body.campaignId ? v.uuid(ctx.body.campaignId, 'campaign') : null
    const [l] = await ctx.tx(async (tx) => {
      if (campaignId) await mustExist(tx, 'campaigns', campaignId, 'campaign')
      return tx`insert into leads ${tx({ org_id: ctx.org.id, contact, value, notes, campaign_id: campaignId })} returning id`
    })
    await ctx.audit('lead.created', 'lead', l.id)
    ctx.res.statusCode = 201
    return l
  })
  app.route('PUT', '/api/v1/leads/:id', { perm: 'leads.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'lead')
    const b = ctx.body
    const stage = v.oneOf(b, 'stage', ['new', 'qualified', 'proposal', 'won', 'lost'], { label: 'stage' })
    // Fields left out of the request keep their current values.
    const has = (k) => Object.hasOwn(b, k)
    const value = has('value') ? (v.num(b, 'value', { optional: true, label: 'Value' }) ?? 0) : undefined
    const notes = has('notes') ? v.str(b, 'notes', { max: 2000, optional: true, label: 'Notes' }) || '' : undefined
    const campaignId = has('campaignId') ? (b.campaignId ? v.uuid(b.campaignId, 'campaign') : null) : undefined
    const old = await ctx.tx(async (tx) => {
      const [l] = await tx`select stage, value::float value from leads where id = ${id} for update`
      if (!l) throw notFound('Lead')
      if (campaignId) await mustExist(tx, 'campaigns', campaignId, 'campaign')
      const set = { stage, updated_at: new Date() }
      if (value !== undefined) set.value = value
      if (notes !== undefined) set.notes = notes
      if (campaignId !== undefined) set.campaign_id = campaignId
      await tx`update leads set ${tx(set)} where id = ${id}`
      return l
    })
    await ctx.audit('lead.updated', 'lead', id, { from: old.stage, to: stage, value: value ?? old.value })
    return { ok: true }
  })
  app.route('DELETE', '/api/v1/leads/:id', { perm: 'leads.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'lead')
    const r = await ctx.tx((tx) => tx`delete from leads where id = ${id}`)
    if (!r.count) throw notFound('Lead')
    await ctx.audit('lead.deleted', 'lead', id)
  })
}
