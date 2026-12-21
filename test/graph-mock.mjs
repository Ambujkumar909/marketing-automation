// A stand-in for Meta's Graph API, installed over global fetch. Requests to any other host
// (the test server on 127.0.0.1) pass through to the real fetch. No live token is ever used.
const realFetch = globalThis.fetch

export function graphMock() {
  const routes = []
  const calls = []
  const mock = {
    calls,
    // on('GET', /regex on path+query/, handler(url, init) => [status, body])
    on(method, re, handler) {
      routes.unshift({ method, re, handler })
      return mock
    },
    reset() {
      routes.length = 0
      calls.length = 0
    },
    install() {
      globalThis.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === 'string' ? input : input.url ?? String(input))
        if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(input, init)
        const method = init.method || 'GET'
        const path = url.pathname + url.search
        calls.push({ method, host: url.hostname, path, headers: init.headers || {}, body: init.body })
        const r = routes.find((x) => x.method === method && x.re.test(path))
        if (!r) return json(404, { error: { message: `No mock for ${method} ${url.hostname}${path}`, type: 'GraphMethodException', code: 100 } })
        const [status, body] = await r.handler(url, init)
        return json(status, body)
      }
      return mock
    },
    uninstall() {
      globalThis.fetch = realFetch
    },
  }
  return mock
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

// Error bodies exactly as Graph returns them.
export const META_ERRORS = {
  expired: [400, { error: { message: 'Error validating access token: Session has expired on Sunday, 21-Dec-26 00:00:00 PST. The current time is Sunday, 21-Dec-26 01:00:00 PST.', type: 'OAuthException', code: 190, error_subcode: 463, fbtrace_id: 'Axyz' } }],
  passwordChanged: [400, { error: { message: 'Error validating access token: The session has been invalidated because the user changed their password or Facebook has changed the session for security reasons.', type: 'OAuthException', code: 190, error_subcode: 460, fbtrace_id: 'Axyz' } }],
  invalid: [400, { error: { message: 'Invalid OAuth access token - Cannot parse access token', type: 'OAuthException', code: 190, fbtrace_id: 'Axyz' } }],
  permission: [403, { error: { message: '(#10) Application does not have permission for this action', type: 'OAuthException', code: 10, fbtrace_id: 'Axyz' } }],
  permission200: [400, { error: { message: '(#200) Requires instagram_content_publish permission', type: 'OAuthException', code: 200, fbtrace_id: 'Axyz' } }],
  rateLimit: [400, { error: { message: '(#4) Application request limit reached', type: 'OAuthException', code: 4, is_transient: true, fbtrace_id: 'Axyz' } }],
  userRateLimit: [400, { error: { message: '(#17) User request limit reached', type: 'OAuthException', code: 17, fbtrace_id: 'Axyz' } }],
  blocked: [400, { error: { message: 'It looks like you were misusing this feature by going too fast.', type: 'OAuthException', code: 368, fbtrace_id: 'Axyz' } }],
  transient: [500, { error: { message: 'An unexpected error has occurred. Please retry your request later.', type: 'OAuthException', code: 2, is_transient: true, fbtrace_id: 'Axyz' } }],
  badParam: [400, { error: { message: '(#100) The parameter image_url is required', type: 'OAuthException', code: 100, fbtrace_id: 'Axyz' } }],
}
