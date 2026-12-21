// Shared outbound HTTP for platform adapters: timeouts, no redirects, typed failures.
export class ProviderError extends Error {
  constructor(message, { status, uncertain = false, auth = false } = {}) {
    super(message)
    this.status = status
    // uncertain: a write may have reached the platform; never retry blindly.
    this.uncertain = uncertain
    this.auth = auth
  }
}

export async function call(platform, url, { method = 'GET', headers = {}, json, form, body, timeout = 20000 } = {}) {
  const write = method !== 'GET'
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
    const auth = res.status === 401 || res.status === 403
    const detail = data?.error?.message || data?.message || data?.detail || data?.error_description || data?.title
    throw new ProviderError(
      auth
        ? `${platform} rejected the credentials. Reconnect this channel.`
        : res.status === 429
          ? `${platform} rate limit reached. Relay will try again later.`
          : `${platform} request failed (${res.status})${detail ? ': ' + String(detail).slice(0, 160) : ''}.`,
      { status: res.status, uncertain: write && res.status >= 500, auth },
    )
  }
  return { data, headers: res.headers }
}
