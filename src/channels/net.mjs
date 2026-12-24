// Shared outbound HTTP for platform adapters: timeouts, no redirects, typed failures.
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export class ProviderError extends Error {
  constructor(message, { status, uncertain = false, auth = false, reason = null, later = false } = {}) {
    super(message)
    this.status = status
    // uncertain: a write may have reached the platform; never retry blindly.
    this.uncertain = uncertain
    // auth: the stored credentials no longer work; the channel needs reconnecting.
    this.auth = auth
    // reason: a stable code for the UI and logs, such as 'token_expired' or 'permission_missing'.
    this.reason = reason
    // later: nothing went wrong, the platform is still working on it; carry on in a minute.
    this.later = later
  }
}

const META_HOSTS = /(^|\.)(facebook\.com|threads\.com|threads\.net|instagram\.com)$/

// Meta's Graph error body: { error: { message, type, code, error_subcode, fbtrace_id } }.
// Maps the codes people actually hit to a plain explanation and the step that fixes it.
// https://developers.facebook.com/docs/graph-api/guides/error-handling
export function metaError(platform, err, status) {
  if (!err || typeof err !== 'object') return null
  const code = Number(err.code)
  const sub = Number(err.error_subcode ?? err.subcode) // debug_token reports it as 'subcode'
  const said = typeof err.message === 'string' ? err.message.slice(0, 200) : ''
  const reconnect = `Create a new access token for the same account, then open Channels and reconnect ${platform}.`
  const make = (reason, message, extra = {}) => new ProviderError(message, { status, reason, ...extra })

  if (code === 190 || code === 102 || code === 2500) {
    switch (sub) {
      case 463:
        return make('token_expired', `${platform} access token has expired. ${reconnect}`, { auth: true })
      case 460:
        return make('password_changed', `${platform} access token stopped working because the Facebook password was changed. Sign in to Facebook with the new password, then create a new token and reconnect ${platform} in Channels.`, { auth: true })
      case 458:
        return make('app_removed', `${platform} access token stopped working because the app was removed from the Facebook account. Add the app again, create a new token and reconnect ${platform} in Channels.`, { auth: true })
      case 459:
        return make('checkpoint', `Facebook wants the account owner to sign in and complete a security check. Sign in at facebook.com, finish the check, then test the channel again.`, { auth: true })
      case 464:
        return make('unconfirmed_user', `The Facebook account behind ${platform} is not confirmed. Confirm it on facebook.com, then create a new token and reconnect.`, { auth: true })
      case 467:
        return make('token_invalid', `${platform} access token is no longer valid: it was revoked or the user signed out. ${reconnect}`, { auth: true })
      case 492:
        return make('page_role_changed', `${platform} access token lost access to the Facebook Page, usually because the person's role on the Page changed. Restore the Page role, then create a new token and reconnect.`, { auth: true })
      default:
        return make('token_invalid', `${platform} rejected the access token. ${reconnect}`, { auth: true })
    }
  }
  if (code === 10 || (code >= 200 && code <= 299))
    return make('permission_missing', `${platform} token is missing a permission this action needs${said ? ` (Meta says: ${said})` : ''}. Create a new token with that permission granted, then reconnect ${platform} in Channels.`, { auth: true })
  // "We restrict certain activity to protect our community": Instagram suspects spam. Also sent under code 4.
  if (sub === 2207051)
    return make('blocked', `Instagram has restricted this account's activity for a while. Wait before trying again and check the account's notifications.`)
  if (code === 4 || code === 17 || code === 32 || code === 613 || (code >= 80001 && code <= 80014))
    return make('rate_limited', `${platform} rate limit reached. Relay will try again later.`)
  if (code === 368)
    return make('blocked', `Meta has temporarily blocked this action on ${platform} for policy reasons. Wait before trying again and check the account's notifications.`)
  if (code === 1 || code === 2)
    return make('meta_unavailable', `${platform} had a temporary problem on Meta's side. Try again in a few minutes.`)
  return null
}

function privateAddress(ip) {
  if (isIP(ip) === 6) return /^(::1$|::$|fc|fd|fe80|::ffff:(0\.|10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.))/i.test(ip)
  return /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip)
}
export { privateAddress }

// For hosts a user typed (Mastodon servers, competitor handles): refuse loopback and private networks.
export async function assertPublicHost(platform, hostname) {
  const host = hostname.replace(/^\[|\]$/g, '')
  let addresses
  try {
    addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true })
  } catch {
    throw new ProviderError(`${platform} server ${hostname} could not be found.`)
  }
  if (!addresses.length || addresses.some((a) => privateAddress(a.address)))
    throw new ProviderError(`${platform} server ${hostname} is not reachable from Relay.`)
}

export async function call(platform, url, { method = 'GET', headers = {}, json, form, body, timeout = 20000, publicOnly = false } = {}) {
  const write = method !== 'GET'
  if (publicOnly) await assertPublicHost(platform, new URL(url).hostname)
  let res
  try {
    res = await fetch(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
      headers: {
        ...(json ? { 'Content-Type': 'application/json' } : {}),
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        'User-Agent': 'Relay/2',
        ...headers,
      },
      body: json ? JSON.stringify(json) : form ? new URLSearchParams(form) : body,
    })
  } catch {
    throw new ProviderError(`${platform} did not respond in time.`, { uncertain: write })
  }
  const text = await res.text()
  let data
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text.slice(0, 200) }
  }
  if (!res.ok) {
    const meta = META_HOSTS.test(new URL(url).hostname) ? metaError(platform, data?.error, res.status) : null
    if (meta) {
      // A Meta error code describes a request that was refused, so a write did not happen;
      // only server-side failures (5xx) stay uncertain.
      meta.uncertain = write && res.status >= 500
      throw meta
    }
    // 403 refuses one request (a duplicate post, a missing scope); the login itself still works.
    const auth = res.status === 401
    const detail = data?.error?.message || data?.message || data?.detail || data?.error_description || data?.title
    throw new ProviderError(
      auth
        ? `${platform} rejected the credentials. Reconnect this channel.`
        : res.status === 429
          ? `${platform} rate limit reached. Relay will try again later.`
          : `${platform} request failed (${res.status})${detail ? ': ' + String(detail).slice(0, 160) : ''}.`,
      { status: res.status, uncertain: write && res.status >= 500, auth, reason: auth ? 'credentials_rejected' : res.status === 429 ? 'rate_limited' : null },
    )
  }
  return { data, headers: res.headers }
}
