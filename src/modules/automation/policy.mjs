// Automation policies: one per action, signed by an owner or admin. In "auto" mode the signed policy is
// the approver, so every automatic act records the policy's hash. Each act passes the same gate: the
// workspace is not paused, the circuit breaker has not tripped, it is not quiet hours, and the daily cap
// is not used up. The breaker drops an action back to review when it misbehaves.
import { createHash } from 'node:crypto'

export const ACTIONS = ['comment_reply', 'calendar_publish', 'dm_intent']
export const DEFAULTS = {
  comment_reply: { mode: 'review', daily_cap: 30 },
  calendar_publish: { mode: 'review', daily_cap: 3 },
  // DMs to people who showed buying intent: built, but off until the owner turns it on.
  dm_intent: { mode: 'off', daily_cap: 20 },
}
export const AUTO_SOURCES = ['ai', 'template', 'calendar']

export function policyHash(p) {
  const canon = JSON.stringify({
    action: p.action,
    mode: p.mode,
    daily_cap: p.daily_cap,
    quiet: p.quiet_start == null ? null : [p.quiet_start, p.quiet_end],
    signed_by: p.signed_by ?? null,
    signed_at: p.signed_at ? new Date(p.signed_at).toISOString() : null,
  })
  return createHash('sha256').update(canon).digest('hex').slice(0, 16)
}

export const withDefaults = (action, row) => ({ action, quiet_start: null, quiet_end: null, breaker_tripped_at: null, breaker_reason: null, signed_by: null, signed_at: null, policy_hash: null, ...DEFAULTS[action], ...(row || {}) })

export async function loadPolicy(tx, action) {
  const [row] = await tx`select * from automation_policies where action = ${action}`
  return withDefaults(action, row)
}

export function localHour(date, timeZone) {
  const h = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(date)
  return Number(h) % 24
}

/** Quiet from start (inclusive) to end (exclusive), across midnight when start > end. Equal means none. */
export function inQuiet(hour, start, end) {
  if (start == null || end == null || start === end) return false
  return start < end ? hour >= start && hour < end : hour >= start || hour < end
}

/** Whether an automatic act may happen now. Returns { ok, reason }. */
export function gate(policy, { paused, now, timeZone, usedToday, at }) {
  if (paused) return { ok: false, reason: 'The workspace is paused.' }
  if (policy.mode !== 'auto') return { ok: false, reason: policy.mode === 'off' ? 'This automation is off.' : 'This automation is set to review.' }
  if (policy.breaker_tripped_at) return { ok: false, reason: `Stopped by the safety switch: ${policy.breaker_reason || 'see the audit log'}` }
  if (inQuiet(localHour(at || now, timeZone), policy.quiet_start, policy.quiet_end)) return { ok: false, reason: 'Quiet hours.' }
  if (usedToday >= policy.daily_cap) return { ok: false, reason: `The daily limit of ${policy.daily_cap} is used up.` }
  return { ok: true, reason: '' }
}

export const BREAKER = { errorShare: 0.1, minAttempts: 10, complaints: 3, weakPosts: 3, weakRatio: 0.5, settleDays: 3 }

/**
 * Decides whether to trip the breaker. stats: { attempts, errors } over the last hour;
 * complaintsPerPost: [n] for recent automatic posts; recentAutoPosts: [{ ratio }] newest first (settled only).
 */
export function breakerVerdict({ attempts = 0, errors = 0, complaintsPerPost = [], recentAutoPosts = [] }, rules = BREAKER) {
  if (attempts >= rules.minAttempts && errors / attempts > rules.errorShare) return `${errors} of ${attempts} attempts failed in the last hour.`
  const worst = Math.max(0, ...complaintsPerPost)
  if (worst >= rules.complaints) return `An automatic post drew ${worst} complaints.`
  const last = recentAutoPosts.slice(0, rules.weakPosts)
  if (last.length === rules.weakPosts && last.every((p) => p.ratio != null && p.ratio < rules.weakRatio))
    return `The last ${rules.weakPosts} automatic posts each got under half the account's usual engagement.`
  return null
}
