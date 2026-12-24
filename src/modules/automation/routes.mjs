// HTTP routes for automation policies, reply templates and the log of automatic acts.
// Only owners and admins (automation.manage) change a policy; switching one to automatic records them
// as its signer, with a hash of the settings that every automatic act then names.
import { bad, v } from '../../http.mjs'
import { ACTIONS, DEFAULTS, withDefaults, policyHash } from './policy.mjs'
import { AUTO_INTENTS } from './intent.mjs'

const MODES = ['off', 'review', 'auto']
const KINDS = ['comment', 'dm']

export function routes(app) {
  app.route('GET', '/api/v1/automation', { perm: 'inbox.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const rows = await tx`select p.*, u.name signed_by_name from automation_policies p left join users u on u.id = p.signed_by`
      const policies = ACTIONS.map((a) => withDefaults(a, rows.find((r) => r.action === a)))
      const templates = await tx`select kind, intent, body, enabled, updated_at from reply_templates order by kind, intent`
      const runs = await tx`select r.id, r.action, r.ref_id, r.outcome, r.reason, r.policy_hash, r.created_at from automation_runs r order by r.id desc limit 50`
      const [today] = await tx`select count(*) filter (where action = 'comment_reply' and outcome = 'done')::int replies,
          count(*) filter (where action in ('calendar_publish','autopilot') and outcome = 'done')::int posts,
          count(*) filter (where action = 'dm_intent' and outcome = 'done')::int dms,
          count(*) filter (where outcome = 'held')::int held
        from automation_runs where created_at > now() - interval '24 hours'`
      return { policies, templates, runs, today, intents: AUTO_INTENTS }
    }),
  )

  app.route('PUT', '/api/v1/automation/policies/:action', { perm: 'automation.manage' }, async (ctx) => {
    const action = ctx.params.action
    if (!ACTIONS.includes(action)) throw bad('Unknown automation.')
    const b = ctx.body
    const mode = v.str(b, 'mode', { max: 10, label: 'Mode' })
    if (!MODES.includes(mode)) throw bad('Choose off, review or automatic.', { mode: 'choice' })
    const dailyCap = v.num(b, 'dailyCap', { min: 1, max: 500, int: true, optional: true, label: 'Daily limit' }) ?? DEFAULTS[action].daily_cap
    const quietStart = v.num(b, 'quietStart', { min: 0, max: 23, int: true, optional: true, label: 'Quiet hours start' })
    const quietEnd = v.num(b, 'quietEnd', { min: 0, max: 23, int: true, optional: true, label: 'Quiet hours end' })
    if ((quietStart == null) !== (quietEnd == null)) throw bad('Give both ends of the quiet hours, or neither.', { quietEnd: 'required' })
    // Turning automation on is the owner's or admin's signature on these exact settings.
    if (mode === 'auto' && b.confirm !== true) throw bad('Confirm that Relay may act on its own under these settings.', { confirm: 'required' })
    const row = { org_id: ctx.org.id, action, mode, daily_cap: dailyCap, quiet_start: quietStart, quiet_end: quietEnd, updated_at: new Date() }
    if (mode === 'auto') Object.assign(row, { signed_by: ctx.user.id, signed_at: new Date() })
    else Object.assign(row, { signed_by: null, signed_at: null })
    row.policy_hash = mode === 'auto' ? policyHash({ action, ...row }) : null
    // A new signature clears a tripped safety switch: the signer has looked at it.
    row.breaker_tripped_at = null
    row.breaker_reason = null
    await ctx.tx((tx) => tx`insert into automation_policies ${tx(row)} on conflict (org_id, action) do update set
      mode = excluded.mode, daily_cap = excluded.daily_cap, quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end,
      signed_by = excluded.signed_by, signed_at = excluded.signed_at, policy_hash = excluded.policy_hash,
      breaker_tripped_at = excluded.breaker_tripped_at, breaker_reason = excluded.breaker_reason, updated_at = excluded.updated_at`)
    await ctx.audit(mode === 'auto' ? 'automation.policy_signed' : 'automation.policy_changed', 'automation', null, {
      action, mode, dailyCap, quiet: quietStart == null ? null : [quietStart, quietEnd], policy: row.policy_hash,
    })
    return { action, mode, daily_cap: dailyCap, quiet_start: quietStart, quiet_end: quietEnd, policy_hash: row.policy_hash }
  })

  app.route('PUT', '/api/v1/automation/templates/:kind/:intent', { perm: 'automation.manage' }, async (ctx) => {
    const { kind, intent } = ctx.params
    if (!KINDS.includes(kind) || !AUTO_INTENTS.includes(intent)) throw bad('Unknown template.')
    const body = v.str(ctx.body, 'body', { max: 1000, label: 'Reply' }).trim()
    const enabled = v.bool(ctx.body, 'enabled', { optional: true }) ?? true
    await ctx.tx((tx) => tx`insert into reply_templates ${tx({ org_id: ctx.org.id, kind, intent, body, enabled, updated_by: ctx.user.id })}
      on conflict (org_id, kind, intent) do update set body = excluded.body, enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now()`)
    await ctx.audit('automation.template_saved', 'automation', null, { kind, intent, enabled, length: body.length })
    return { kind, intent, body, enabled }
  })

  app.route('DELETE', '/api/v1/automation/templates/:kind/:intent', { perm: 'automation.manage' }, async (ctx) => {
    const { kind, intent } = ctx.params
    const [r] = await ctx.tx((tx) => tx`delete from reply_templates where kind = ${kind} and intent = ${intent} returning id`)
    if (r) await ctx.audit('automation.template_deleted', 'automation', null, { kind, intent })
    return { deleted: Boolean(r) }
  })
}
