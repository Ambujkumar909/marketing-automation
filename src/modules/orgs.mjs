import { bad, forbidden, notFound, v, validZone } from '../http.mjs'
import { ROLES, outranks } from './rbac.mjs'

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'))

export function routes(app, { sql }) {
  app.route('GET', '/api/v1/org', { perm: 'content.view' }, async (ctx) => {
    const { id, name, timezone, currency, locale, paused, weekly_report, ai_daily_limit, created_at } = ctx.org
    return { id, name, timezone, currency, locale, paused, weeklyReport: weekly_report, aiDailyLimit: ai_daily_limit, createdAt: created_at }
  })

  app.route('PUT', '/api/v1/org', { perm: 'org.manage' }, async (ctx) => {
    const b = ctx.body
    const name = v.str(b, 'name', { max: 120, label: 'Workspace name' })
    const timezone = v.str(b, 'timezone', { max: 64, label: 'Time zone' })
    if (!validZone(timezone)) throw bad('Choose a valid time zone.', { timezone: 'choice' })
    const currency = v.str(b, 'currency', { max: 3, label: 'Currency' }).toUpperCase()
    if (!CURRENCIES.has(currency)) throw bad('Choose a valid currency.', { currency: 'choice' })
    const locale = v.str(b, 'locale', { max: 35, label: 'Locale' })
    try {
      new Intl.Locale(locale)
    } catch {
      throw bad('Choose a valid locale.', { locale: 'choice' })
    }
    await sql`update orgs set name = ${name}, timezone = ${timezone}, currency = ${currency}, locale = ${locale} where id = ${ctx.org.id}`
    await ctx.audit('org.updated', 'org', ctx.org.id, { name, timezone, currency, locale })
    return { ok: true }
  })

  app.route('PUT', '/api/v1/org/automation', { perm: 'automation.manage' }, async (ctx) => {
    const paused = v.bool(ctx.body, 'paused', { optional: true })
    const weekly = v.bool(ctx.body, 'weeklyReport', { optional: true })
    if (paused != null) await sql`update orgs set paused = ${paused} where id = ${ctx.org.id}`
    if (weekly != null)
      await sql`update orgs set weekly_report = ${weekly},
        next_report_at = ${weekly ? sql`now() + interval '7 days'` : null} where id = ${ctx.org.id}`
    await ctx.audit('automation.updated', 'org', ctx.org.id, { paused, weeklyReport: weekly })
    return { ok: true }
  })

  app.route('DELETE', '/api/v1/org', { perm: 'org.delete', limit: ['org-delete', 3, 3600_000] }, async (ctx) => {
    if (ctx.body?.confirm !== ctx.org.name) throw bad('Type the workspace name exactly to confirm deletion.', { confirm: 'mismatch' })
    await ctx.audit('org.deleted', 'org', ctx.org.id, { name: ctx.org.name })
    await sql`delete from orgs where id = ${ctx.org.id}`
  })

  app.route('GET', '/api/v1/members', { perm: 'content.view' }, async (ctx) => {
    return sql`select u.id, u.name, u.email, m.role, m.created_at joined_at, u.last_login_at, u.totp_enabled mfa
      from memberships m join users u on u.id = m.user_id where m.org_id = ${ctx.org.id}
      order by array_position(array['owner','admin','manager','creator','analyst','viewer'], m.role::text), u.name`
  })

  async function target(ctx) {
    const id = v.uuid(ctx.params.id, 'member')
    const [m] = await sql`select m.role, u.email from memberships m join users u on u.id = m.user_id
      where m.org_id = ${ctx.org.id} and m.user_id = ${id}`
    if (!m) throw notFound('Member')
    return { id, ...m }
  }
  async function ownersLeft(orgId) {
    const [r] = await sql`select count(*)::int n from memberships where org_id = ${orgId} and role = 'owner'`
    return r.n
  }

  app.route('PUT', '/api/v1/members/:id', { perm: 'members.manage' }, async (ctx) => {
    const t = await target(ctx)
    const role = v.oneOf(ctx.body, 'role', ROLES, { label: 'role' })
    if (!outranks(ctx.org.role, t.role) || !outranks(ctx.org.role, role))
      throw forbidden('You cannot change a role above your own.')
    if (t.role === 'owner' && role !== 'owner' && (await ownersLeft(ctx.org.id)) < 2)
      throw bad('A workspace needs at least one owner. Promote someone else first.')
    await sql`update memberships set role = ${role} where org_id = ${ctx.org.id} and user_id = ${t.id}`
    await ctx.audit('member.role_changed', 'user', t.email, { from: t.role, to: role })
    return { ok: true }
  })

  app.route('DELETE', '/api/v1/members/:id', { perm: 'content.view' }, async (ctx) => {
    const t = await target(ctx)
    const self = t.id === ctx.user.id
    if (!self && (!ctx.can('members.manage') || !outranks(ctx.org.role, t.role))) throw forbidden()
    if (t.role === 'owner' && (await ownersLeft(ctx.org.id)) < 2)
      throw bad('A workspace needs at least one owner. Transfer ownership first.')
    await sql`delete from memberships where org_id = ${ctx.org.id} and user_id = ${t.id}`
    await sql`update sessions set org_id = null where user_id = ${t.id} and org_id = ${ctx.org.id}`
    await ctx.audit(self ? 'member.left' : 'member.removed', 'user', t.email)
  })
}
