import { randomBytes } from 'node:crypto'
import { config } from '../config.mjs'
import { AppError, bad, forbidden, notFound, conflict, v, validZone } from '../http.mjs'
import {
  hashPassword,
  verifyPassword,
  passwordProblem,
  DUMMY_HASH,
  token as newToken,
  sha256,
  base32,
  verifyTotp,
  limitedShared,
} from '../security.mjs'
import { tenant } from '../db.mjs'
import { can, permissionsFor, ROLES } from './rbac.mjs'
import { audit } from './audit.mjs'
import { sendMail, trySendMail, mailEnabled, link } from '../mailer.mjs'

// Every use extends a sign-in, so it lasts until the person signs out or stays away this long.
const SESSION_MS = 30 * 24 * 3600_000
// Browsers share cookies between ports, so two local copies need different names or they sign each other out.
const COOKIE = config.secureCookies ? '__Host-relay' : 'relay-' + (config.publicUrl.port || 80)
const unauthorized = (msg = 'Please sign in to continue.') => new AppError(401, 'unauthenticated', msg)

function setCookie(res, value, maxAgeSec) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${config.secureCookies ? '; Secure' : ''}`,
  )
}
function readCookie(req) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{43})(?:;|$)`))
  return m?.[1]
}
const email = (body) => {
  const e = v.str(body, 'email', { max: 254, label: 'Email' }).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad('Enter a valid email address.', { email: 'format' })
  return e
}
function password(body, k = 'password', mail = '') {
  const problem = passwordProblem(body[k], mail)
  if (problem) throw bad(problem, { [k]: 'weak' })
  return body[k]
}

export function auth({ sql }) {
  async function startSession(ctx, user, orgId, mfaPending = false) {
    const t = newToken()
    await sql`insert into sessions ${sql({
      token_hash: sha256(t),
      user_id: user.id,
      org_id: orgId,
      mfa_pending: mfaPending,
      ip: ctx.ip,
      user_agent: ctx.ua,
      expires_at: new Date(Date.now() + (mfaPending ? 10 * 60_000 : SESSION_MS)),
    })}`
    setCookie(ctx.res, t, mfaPending ? 600 : SESSION_MS / 1000)
    ctx.newToken = t
  }

  async function issue(purpose, fields, ttlMs) {
    const t = newToken()
    await sql`insert into auth_tokens ${sql({ token_hash: sha256(t), purpose, ...fields, expires_at: new Date(Date.now() + ttlMs) })}`
    return t
  }
  async function consume(purpose, t) {
    if (typeof t !== 'string' || t.length > 100) throw bad('This link is invalid or has expired.')
    const [row] = await sql`update auth_tokens set used_at = now()
      where token_hash = ${sha256(t)} and purpose = ${purpose} and used_at is null and expires_at > now()
      returning *`
    if (!row) throw bad('This link is invalid or has expired.')
    return row
  }

  async function sendVerification(user, send = trySendMail) {
    const t = await issue('verify', { user_id: user.id }, 24 * 3600_000)
    return send(user.email, 'Confirm your Relay email', `Confirm your email address:\n${link('/verify?token=' + t)}\n\nThe link expires in 24 hours.`)
  }

  // Attaches user, org and permission helpers to ctx. Throws 401/403.
  async function authenticate(ctx, opts) {
    const t = ctx.newToken || readCookie(ctx.req)
    if (!t) throw unauthorized()
    const hash = sha256(t)
    const [s] = await sql`
      select s.org_id, s.mfa_pending, s.last_seen_at, s.created_at, u.id, u.email, u.name, u.email_verified_at, u.totp_enabled
      from sessions s join users u on u.id = s.user_id
      where s.token_hash = ${hash} and s.expires_at > now()`
    if (!s) throw unauthorized('Your session has expired. Please sign in again.')
    if (s.mfa_pending && !opts.mfa) throw unauthorized('Enter your two-factor code to continue.')
    // Sliding refresh, written at most every five minutes to keep reads cheap.
    if (!s.mfa_pending && Date.now() - s.last_seen_at > 5 * 60_000) {
      await sql`update sessions set last_seen_at = now(), expires_at = ${new Date(Date.now() + SESSION_MS)} where token_hash = ${hash}`
      setCookie(ctx.res, t, SESSION_MS / 1000)
    }
    ctx.sessionHash = hash
    ctx.user = { id: s.id, email: s.email, name: s.name, verified: !!s.email_verified_at, totp: s.totp_enabled }
    ctx.mfaPending = s.mfa_pending
    let m
    if (s.org_id)
      [m] = await sql`select o.*, m.role from memberships m join orgs o on o.id = m.org_id
        where m.org_id = ${s.org_id} and m.user_id = ${s.id}`
    ctx.org = m ? { ...m } : null
    ctx.can = (p) => !!ctx.org && can(ctx.org.role, p)
    ctx.tx = (fn) => tenant(sql, ctx.org.id, fn)
    ctx.audit = (action, targetType, targetId, meta) =>
      audit(sql, {
        orgId: ctx.org?.id,
        actorId: ctx.user.id,
        actorEmail: ctx.user.email,
        action,
        targetType,
        targetId,
        meta,
        ip: ctx.ip,
        ua: ctx.ua,
      })
    if (opts.org !== false && !ctx.org) throw new AppError(409, 'no_org', 'Choose or create a workspace first.')
    if (opts.perm && !ctx.can(opts.perm)) throw forbidden()
    if (opts.verified && !ctx.user.verified) throw forbidden('Confirm your email address first.')
  }

  async function sessionView(ctx) {
    const orgs = await sql`select o.id, o.name, m.role from memberships m join orgs o on o.id = m.org_id
      where m.user_id = ${ctx.user.id} order by o.name`
    return {
      user: ctx.user,
      mfaPending: ctx.mfaPending,
      org: ctx.org && {
        id: ctx.org.id,
        name: ctx.org.name,
        role: ctx.org.role,
        timezone: ctx.org.timezone,
        currency: ctx.org.currency,
        locale: ctx.org.locale,
        paused: ctx.org.paused,
      },
      permissions: ctx.org ? permissionsFor(ctx.org.role) : [],
      orgs,
      ai: Boolean(config.ai.key),
      mail: mailEnabled,
    }
  }

  // Workspace defaults from the creator's browser; anything unrecognised falls back to the column default.
  const currencies = new Set(Intl.supportedValuesOf('currency'))
  function regional(b) {
    const out = {}
    if (validZone(b.timezone)) out.timezone = b.timezone
    if (currencies.has(b.currency)) out.currency = b.currency
    if (typeof b.locale === 'string' && b.locale.length <= 35 && Intl.NumberFormat.supportedLocalesOf(b.locale).length) out.locale = b.locale
    return out
  }

  async function createOrg(tx, userId, name, prefs = {}) {
    const [org] = await tx`insert into orgs ${tx({ name, ...prefs })} returning id`
    await tx`insert into memberships (org_id, user_id, role) values (${org.id}, ${userId}, 'owner')`
    await tx`select set_config('app.org_id', ${org.id}, true)`
    await tx`insert into brands (org_id, name) values (${org.id}, ${name})`
    return org.id
  }

  function routes(app) {
    const authLimit = ['auth', 10, 60_000]

    app.route('GET', '/api/v1/session', { auth: false }, async (ctx) => {
      try {
        await authenticate(ctx, { org: false, mfa: true })
      } catch (e) {
        if (e.status === 401) return { user: null, signup: config.signup, mail: mailEnabled }
        throw e
      }
      return sessionView(ctx)
    })

    app.route('POST', '/api/v1/auth/signup', { auth: false, limit: ['signup', 5, 3600_000] }, async (ctx) => {
      if (config.signup !== 'open') throw forbidden('Sign-up is by invitation only.')
      const b = ctx.body
      const mail = email(b)
      const name = v.str(b, 'name', { max: 120, label: 'Name' })
      const orgName = v.str(b, 'orgName', { max: 120, label: 'Workspace name' })
      const pw = password(b, 'password', mail)
      const hash = await hashPassword(pw)
      let user, orgId
      try {
        ;[user, orgId] = await sql.begin(async (tx) => {
          const [u] = await tx`insert into users (email, name, password_hash, email_verified_at)
            values (${mail}, ${name}, ${hash}, ${mailEnabled ? null : new Date()}) returning id, email`
          return [u, await createOrg(tx, u.id, orgName, regional(b))]
        })
      } catch (e) {
        // Same message whether or not the account exists, to avoid revealing registrations.
        if (e.code === '23505') throw conflict('We could not create this account. Try signing in instead.')
        throw e
      }
      if (mailEnabled) await sendVerification(user)
      await startSession(ctx, user, orgId)
      await audit(sql, { orgId, actorId: user.id, actorEmail: mail, action: 'auth.signup', ip: ctx.ip, ua: ctx.ua })
      await authenticate(ctx, { org: false })
      ctx.res.statusCode = 201
      return sessionView(ctx)
    })

    app.route('POST', '/api/v1/auth/signin', { auth: false, limit: authLimit }, async (ctx) => {
      const mail = email(ctx.body)
      const pw = typeof ctx.body.password === 'string' ? ctx.body.password.slice(0, 256) : ''
      const generic = new AppError(401, 'invalid_credentials', 'Email or password is incorrect.')
      if (await limitedShared(sql, 'signin-email:' + mail, 10, 15 * 60_000)) throw new AppError(429, 'rate_limited', 'Too many attempts for this account. Try again later.')
      const [u] = await sql`select * from users where email = ${mail}`
      const ok = await verifyPassword(pw, u?.password_hash || DUMMY_HASH)
      if (!u) throw generic
      if (u.locked_until && u.locked_until > new Date())
        throw new AppError(423, 'locked', 'This account is temporarily locked after repeated failed attempts. Try again in 15 minutes or reset your password.')
      if (!ok) {
        // A lock that has run out starts a fresh count, so one typo after it does not lock the account again.
        const [r] = await sql`update users set
          failed_logins = case when locked_until is not null and locked_until <= now() then 1 else failed_logins + 1 end,
          locked_until = case when locked_until is not null and locked_until <= now() then null
            when failed_logins + 1 >= 5 then now() + interval '15 minutes' else locked_until end
          where id = ${u.id} returning failed_logins`
        await audit(sql, { actorId: u.id, actorEmail: mail, action: 'auth.signin_failed', meta: { attempts: r.failed_logins }, ip: ctx.ip, ua: ctx.ua })
        throw generic
      }
      await sql`update users set failed_logins = 0, locked_until = null, last_login_at = now() where id = ${u.id}`
      const [m] = await sql`select org_id from memberships where user_id = ${u.id} order by created_at limit 1`
      await startSession(ctx, u, m?.org_id ?? null, u.totp_enabled)
      if (u.totp_enabled) return { mfaRequired: true }
      await audit(sql, { orgId: m?.org_id, actorId: u.id, actorEmail: mail, action: 'auth.signin', ip: ctx.ip, ua: ctx.ua })
      await authenticate(ctx, { org: false })
      return sessionView(ctx)
    })

    app.route('POST', '/api/v1/auth/mfa', { org: false, mfa: true, limit: authLimit }, async (ctx) => {
      if (!ctx.mfaPending) return sessionView(ctx)
      const code = String(ctx.body.code || '').replace(/\s/g, '')
      const [u] = await sql`select totp_secret, totp_last_step, recovery_codes from users where id = ${ctx.user.id}`
      const step = verifyTotp(u.totp_secret, code, Number(u.totp_last_step))
      let recovery = false
      if (step) await sql`update users set totp_last_step = ${step} where id = ${ctx.user.id}`
      else {
        const h = sha256(code.toLowerCase()).toString('hex')
        if (!u.recovery_codes.includes(h)) {
          await audit(sql, { orgId: ctx.org?.id, actorId: ctx.user.id, actorEmail: ctx.user.email, action: 'auth.mfa_failed', ip: ctx.ip, ua: ctx.ua })
          throw new AppError(401, 'invalid_code', 'That code is not valid. Check your authenticator app and try again.')
        }
        await sql`update users set recovery_codes = array_remove(recovery_codes, ${h}) where id = ${ctx.user.id}`
        recovery = true
      }
      // Rotate the session token after the second factor.
      await sql`delete from sessions where token_hash = ${ctx.sessionHash}`
      await startSession(ctx, ctx.user, ctx.org?.id ?? null)
      await audit(sql, { orgId: ctx.org?.id, actorId: ctx.user.id, actorEmail: ctx.user.email, action: 'auth.signin', meta: { mfa: recovery ? 'recovery_code' : 'totp' }, ip: ctx.ip, ua: ctx.ua })
      ctx.mfaPending = false
      return sessionView(ctx)
    })

    app.route('POST', '/api/v1/auth/signout', { org: false, mfa: true }, async (ctx) => {
      await sql`delete from sessions where token_hash = ${ctx.sessionHash}`
      setCookie(ctx.res, '', 0)
      await ctx.audit('auth.signout')
    })

    app.route('POST', '/api/v1/auth/verify', { auth: false, limit: authLimit }, async (ctx) => {
      const row = await consume('verify', ctx.body.token)
      await sql`update users set email_verified_at = now() where id = ${row.user_id}`
      await audit(sql, { actorId: row.user_id, action: 'auth.email_verified', ip: ctx.ip, ua: ctx.ua })
      return { ok: true }
    })

    app.route('POST', '/api/v1/auth/verify/resend', { org: false, limit: ['verify', 3, 3600_000] }, async (ctx) => {
      if (ctx.user.verified) return { ok: true }
      if (!(await sendVerification(ctx.user)))
        throw new AppError(502, 'mail_failed', 'The confirmation email could not be sent. Try again later or ask an owner to check the email settings.')
      return { ok: true }
    })

    app.route('POST', '/api/v1/auth/forgot', { auth: false, limit: ['forgot', 5, 3600_000] }, async (ctx) => {
      const mail = email(ctx.body)
      const [u] = await sql`select id, email from users where email = ${mail}`
      if (u) {
        const t = await issue('reset', { user_id: u.id }, 30 * 60_000)
        await trySendMail(u.email, 'Reset your Relay password', `Choose a new password:\n${link('/reset?token=' + t)}\n\nThe link expires in 30 minutes. If you did not ask for this, ignore this email.`)
        await audit(sql, { actorId: u.id, actorEmail: mail, action: 'auth.reset_requested', ip: ctx.ip, ua: ctx.ua })
      }
      ctx.res.statusCode = 202
      return { ok: true }
    })

    app.route('POST', '/api/v1/auth/reset', { auth: false, limit: authLimit }, async (ctx) => {
      const row = await consume('reset', ctx.body.token)
      const [u] = await sql`select email from users where id = ${row.user_id}`
      const pw = password(ctx.body, 'password', u.email)
      await sql`update users set password_hash = ${await hashPassword(pw)}, password_changed_at = now(),
        failed_logins = 0, locked_until = null, email_verified_at = coalesce(email_verified_at, now()) where id = ${row.user_id}`
      await sql`delete from sessions where user_id = ${row.user_id}`
      await audit(sql, { actorId: row.user_id, actorEmail: u.email, action: 'auth.password_reset', ip: ctx.ip, ua: ctx.ua })
      return { ok: true }
    })

    app.route('POST', '/api/v1/auth/password', { org: false, limit: authLimit }, async (ctx) => {
      const [u] = await sql`select password_hash from users where id = ${ctx.user.id}`
      if (!(await verifyPassword(String(ctx.body.current || ''), u.password_hash)))
        throw bad('Your current password is incorrect.', { current: 'invalid' })
      const pw = password(ctx.body, 'password', ctx.user.email)
      await sql`update users set password_hash = ${await hashPassword(pw)}, password_changed_at = now() where id = ${ctx.user.id}`
      await sql`delete from sessions where user_id = ${ctx.user.id} and token_hash <> ${ctx.sessionHash}`
      await ctx.audit('auth.password_changed')
      return { ok: true }
    })

    app.route('PUT', '/api/v1/me', { org: false }, async (ctx) => {
      const name = v.str(ctx.body, 'name', { max: 120, label: 'Name' })
      await sql`update users set name = ${name} where id = ${ctx.user.id}`
      await ctx.audit('user.updated')
      ctx.user.name = name
      return sessionView(ctx)
    })

    app.route('POST', '/api/v1/auth/totp/setup', { org: false }, async (ctx) => {
      if (ctx.user.totp) throw conflict('Two-factor authentication is already on.')
      const secret = randomBytes(20)
      await sql`update users set totp_secret = ${secret}, totp_last_step = 0 where id = ${ctx.user.id}`
      const key = base32(secret)
      return {
        secret: key.match(/.{1,4}/g).join(' '),
        uri: `otpauth://totp/Relay:${encodeURIComponent(ctx.user.email)}?secret=${key}&issuer=Relay&digits=6&period=30`,
      }
    })

    app.route('POST', '/api/v1/auth/totp/enable', { org: false, limit: authLimit }, async (ctx) => {
      const [u] = await sql`select totp_secret, totp_enabled, totp_last_step from users where id = ${ctx.user.id}`
      if (u.totp_enabled) throw conflict('Two-factor authentication is already on.')
      if (!u.totp_secret) throw bad('Start setup first.')
      const step = verifyTotp(u.totp_secret, String(ctx.body.code || ''), Number(u.totp_last_step))
      if (!step) throw bad('That code is not valid. Check the time on your phone and try again.', { code: 'invalid' })
      const codes = Array.from({ length: 10 }, () => randomBytes(5).toString('hex'))
      await sql`update users set totp_enabled = true, totp_last_step = ${step},
        recovery_codes = ${codes.map((c) => sha256(c).toString('hex'))} where id = ${ctx.user.id}`
      await sql`delete from sessions where user_id = ${ctx.user.id} and token_hash <> ${ctx.sessionHash}`
      await ctx.audit('auth.mfa_enabled')
      return { recoveryCodes: codes }
    })

    app.route('POST', '/api/v1/auth/totp/disable', { org: false, limit: authLimit }, async (ctx) => {
      const [u] = await sql`select password_hash from users where id = ${ctx.user.id}`
      if (!(await verifyPassword(String(ctx.body.password || ''), u.password_hash)))
        throw bad('Your password is incorrect.', { password: 'invalid' })
      await sql`update users set totp_enabled = false, totp_secret = null, recovery_codes = '{}' where id = ${ctx.user.id}`
      await ctx.audit('auth.mfa_disabled')
      return { ok: true }
    })

    app.route('GET', '/api/v1/auth/sessions', { org: false }, async (ctx) => {
      const rows = await sql`select encode(token_hash, 'hex') h, host(ip) ip, user_agent, created_at, last_seen_at
        from sessions where user_id = ${ctx.user.id} and expires_at > now() and not mfa_pending order by last_seen_at desc`
      return rows.map((r) => ({
        id: r.h.slice(0, 16),
        current: r.h === ctx.sessionHash.toString('hex'),
        ip: r.ip,
        userAgent: r.user_agent,
        createdAt: r.created_at,
        lastSeenAt: r.last_seen_at,
      }))
    })

    app.route('DELETE', '/api/v1/auth/sessions/:id', { org: false }, async (ctx) => {
      if (!/^[0-9a-f]{16}$/.test(ctx.params.id)) throw bad('Invalid session.')
      const r = await sql`delete from sessions where user_id = ${ctx.user.id}
        and encode(token_hash, 'hex') like ${ctx.params.id + '%'} and token_hash <> ${ctx.sessionHash}`
      if (!r.count) throw notFound('Session')
      await ctx.audit('auth.session_revoked')
    })

    app.route('PUT', '/api/v1/session/org', { org: false }, async (ctx) => {
      const id = v.uuid(ctx.body.orgId, 'workspace')
      const [m] = await sql`select 1 from memberships where org_id = ${id} and user_id = ${ctx.user.id}`
      if (!m) throw notFound('Workspace')
      await sql`update sessions set org_id = ${id} where token_hash = ${ctx.sessionHash}`
      await authenticate(ctx, { org: false })
      return sessionView(ctx)
    })

    app.route('POST', '/api/v1/orgs', { org: false, limit: ['orgs', 10, 3600_000] }, async (ctx) => {
      const name = v.str(ctx.body, 'name', { max: 120, label: 'Workspace name' })
      const id = await sql.begin((tx) => createOrg(tx, ctx.user.id, name, regional(ctx.body)))
      await sql`update sessions set org_id = ${id} where token_hash = ${ctx.sessionHash}`
      await authenticate(ctx, { org: false })
      await ctx.audit('org.created', 'org', id)
      ctx.res.statusCode = 201
      return sessionView(ctx)
    })

    // Lets an owner or admin confirm the SMTP settings work by sending themselves an email.
    app.route('POST', '/api/v1/mail/test', { perm: 'org.manage', limit: ['mail-test', 3, 600_000] }, async (ctx) => {
      if (!mailEnabled) throw new AppError(409, 'mail_off', 'Email is not set up yet. Contact your administrator.')
      try {
        await sendMail(ctx.user.email, 'Relay test email', `This is a test email from Relay for ${ctx.org.name}. Email delivery works.`)
      } catch (e) {
        throw new AppError(502, 'mail_failed', 'The mail server refused the test email: ' + String(e?.message || 'unknown error').slice(0, 200))
      }
      await ctx.audit('mail.tested')
      return { ok: true, to: ctx.user.email }
    })

    // Invitations
    app.route('POST', '/api/v1/invites', { perm: 'members.manage', verified: mailEnabled }, async (ctx) => {
      const mail = email(ctx.body)
      const role = v.oneOf(ctx.body, 'role', ROLES.slice(1), { label: 'role' })
      if (role === 'admin' && ctx.org.role !== 'owner') throw forbidden('Only owners can invite admins.')
      const [member] = await sql`select 1 from memberships m join users u on u.id = m.user_id
        where m.org_id = ${ctx.org.id} and u.email = ${mail}`
      if (member) throw conflict('This person is already a member.')
      await sql`delete from auth_tokens where purpose = 'invite' and org_id = ${ctx.org.id} and email = ${mail} and used_at is null`
      const t = await issue('invite', { org_id: ctx.org.id, email: mail, role, created_by: ctx.user.id }, 7 * 24 * 3600_000)
      const sent = await trySendMail(mail, `${ctx.user.name} invited you to ${ctx.org.name} on Relay`, `Join ${ctx.org.name} as ${role}:\n${link('/invite?token=' + t)}\n\nThe invitation expires in 7 days.`)
      await ctx.audit('member.invited', 'invite', mail, { role })
      ctx.res.statusCode = 201
      // When email is off or failed, hand the link to the inviter so they can pass it on themselves.
      return { ok: true, ...(mailEnabled && sent ? {} : { link: link('/invite?token=' + t) }), ...(mailEnabled && !sent ? { mailFailed: true } : {}) }
    })

    app.route('GET', '/api/v1/invites', { perm: 'members.manage' }, async (ctx) => {
      const rows = await sql`select encode(token_hash,'hex') id, email, role, expires_at, created_at from auth_tokens
        where purpose = 'invite' and org_id = ${ctx.org.id} and used_at is null and expires_at > now() order by created_at desc`
      return rows.map((r) => ({ ...r, id: r.id.slice(0, 16) }))
    })

    app.route('DELETE', '/api/v1/invites/:id', { perm: 'members.manage' }, async (ctx) => {
      if (!/^[0-9a-f]{16}$/.test(ctx.params.id)) throw bad('Invalid invitation.')
      const r = await sql`delete from auth_tokens where purpose = 'invite' and org_id = ${ctx.org.id}
        and encode(token_hash,'hex') like ${ctx.params.id + '%'} returning email`
      if (!r.count) throw notFound('Invitation')
      await ctx.audit('member.invite_revoked', 'invite', r[0].email)
    })

    app.route('POST', '/api/v1/invites/preview', { auth: false, limit: authLimit }, async (ctx) => {
      const t = ctx.body.token
      if (typeof t !== 'string' || t.length > 100) throw bad('This invitation is invalid or has expired.')
      const [row] = await sql`select a.email, a.role, o.name org, exists(select 1 from users u where u.email = a.email) existing
        from auth_tokens a join orgs o on o.id = a.org_id
        where a.token_hash = ${sha256(t)} and a.purpose = 'invite' and a.used_at is null and a.expires_at > now()`
      if (!row) throw bad('This invitation is invalid or has expired.')
      return row
    })

    app.route('POST', '/api/v1/invites/accept', { auth: false, limit: authLimit }, async (ctx) => {
      const row = await consume('invite', ctx.body.token)
      let [u] = await sql`select id, email, password_hash, totp_enabled from users where email = ${row.email}`
      if (u) {
        if (!(await verifyPassword(String(ctx.body.password || ''), u.password_hash))) {
          await sql`update auth_tokens set used_at = null where token_hash = ${row.token_hash}`
          throw bad('Enter the password for ' + row.email + '.', { password: 'invalid' })
        }
      } else {
        const name = v.str(ctx.body, 'name', { max: 120, label: 'Name' })
        const pw = password(ctx.body, 'password', row.email)
        ;[u] = await sql`insert into users (email, name, password_hash, email_verified_at)
          values (${row.email}, ${name}, ${await hashPassword(pw)}, now()) returning id, email, totp_enabled`
      }
      await sql`insert into memberships (org_id, user_id, role) values (${row.org_id}, ${u.id}, ${row.role})
        on conflict do nothing`
      await audit(sql, { orgId: row.org_id, actorId: u.id, actorEmail: u.email, action: 'member.joined', meta: { role: row.role }, ip: ctx.ip, ua: ctx.ua })
      await startSession(ctx, u, row.org_id, u.totp_enabled)
      if (u.totp_enabled) return { mfaRequired: true }
      await authenticate(ctx, { org: false })
      return sessionView(ctx)
    })
  }

  return { authenticate, routes }
}
