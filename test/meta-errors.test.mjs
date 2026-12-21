// Meta Graph error bodies map to distinct messages and recovery steps (HANDOFF product task 1).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { call, ProviderError, metaError } from '../src/channels/net.mjs'
import { adapters } from '../src/channels/index.mjs'
import { graphMock, META_ERRORS } from './graph-mock.mjs'

const graph = graphMock()
before(() => graph.install())
after(() => graph.uninstall())

async function failWith(key, { method = 'GET', host = 'graph.facebook.com' } = {}) {
  graph.reset()
  graph.on(method, /./, () => META_ERRORS[key])
  try {
    await call('Instagram', `https://${host}/v24.0/123?fields=username`, { method, json: method === 'GET' ? undefined : {} })
  } catch (e) {
    assert.ok(e instanceof ProviderError)
    return e
  }
  assert.fail('expected a ProviderError')
}

test('expired token (190/463) says it expired and how to reconnect', async () => {
  const e = await failWith('expired')
  assert.equal(e.reason, 'token_expired')
  assert.equal(e.auth, true)
  assert.match(e.message, /access token has expired/)
  assert.match(e.message, /reconnect Instagram/)
  assert.doesNotMatch(e.message, /rejected the credentials/)
})

test('password change (190/460), plain invalid token, and missing permissions are told apart', async () => {
  const pw = await failWith('passwordChanged')
  assert.equal(pw.reason, 'password_changed')
  assert.match(pw.message, /Facebook password was changed/)
  const bad = await failWith('invalid')
  assert.equal(bad.reason, 'token_invalid')
  assert.equal(bad.auth, true)
  for (const key of ['permission', 'permission200']) {
    const p = await failWith(key)
    assert.equal(p.reason, 'permission_missing')
    assert.equal(p.auth, true)
    assert.match(p.message, /missing a permission/)
    assert.match(p.message, /Meta says/)
  }
})

test('rate limits, policy blocks and transient errors do not ask for a reconnect', async () => {
  for (const key of ['rateLimit', 'userRateLimit']) {
    const e = await failWith(key)
    assert.equal(e.reason, 'rate_limited')
    assert.equal(e.auth, false)
  }
  const blocked = await failWith('blocked')
  assert.equal(blocked.reason, 'blocked')
  assert.equal(blocked.auth, false)
  const t = await failWith('transient')
  assert.equal(t.reason, 'meta_unavailable')
})

test('a refused Meta write is certain; a 5xx write stays uncertain', async () => {
  const refused = await failWith('expired', { method: 'POST' })
  assert.equal(refused.uncertain, false)
  const server = await failWith('transient', { method: 'POST' })
  assert.equal(server.uncertain, true)
})

test('unmapped Meta codes keep Meta detail; non-Meta hosts keep the generic message', async () => {
  const p = await failWith('badParam')
  assert.equal(p.reason, null)
  assert.match(p.message, /image_url is required/)
  graph.reset()
  graph.on('GET', /./, () => [401, { error: { code: 190, error_subcode: 463, message: 'look-alike' } }])
  await assert.rejects(call('X', 'https://api.x.com/2/users/me'), (e) => e.reason === 'credentials_rejected' && /rejected the credentials/.test(e.message))
})

test('Threads uses the same mapping', async () => {
  const e = await failWith('expired', { host: 'graph.threads.com' })
  assert.equal(e.reason, 'token_expired')
  assert.equal(metaError('Threads', null, 400), null)
})

test('debug_token: expiry, never-expiring tokens, invalid tokens and tokens Meta will not describe', async () => {
  const c = { id: '1784', token: 'test-token', version: 'v24.0' }
  const exp = Math.floor(Date.now() / 1000) + 5 * 86400
  graph.reset()
  graph.on('GET', /^\/v24\.0\/debug_token\?input_token=test-token$/, () => [200, { data: { app_id: '1', is_valid: true, expires_at: exp, data_access_expires_at: exp + 86400, scopes: ['instagram_basic'] } }])
  const info = await adapters.instagram.tokenInfo(c)
  assert.equal(info.expiresAt.getTime(), exp * 1000)
  assert.deepEqual(info.scopes, ['instagram_basic'])
  assert.equal(graph.calls[0].headers.Authorization, 'Bearer test-token')

  graph.reset()
  graph.on('GET', /debug_token/, () => [200, { data: { is_valid: true, expires_at: 0 } }])
  assert.equal((await adapters.facebook.tokenInfo(c)).expiresAt, null)

  graph.reset()
  // debug_token names the subcode 'subcode', unlike other Graph errors.
  graph.on('GET', /debug_token/, () => [200, { data: { is_valid: false, expires_at: 1, error: { code: 190, subcode: 463, message: 'expired' } } }])
  await assert.rejects(adapters.instagram.tokenInfo(c), (e) => e.auth === true && e.reason === 'token_expired')

  graph.reset()
  graph.on('GET', /debug_token/, () => [200, { data: { is_valid: false } }])
  await assert.rejects(adapters.instagram.tokenInfo(c), (e) => e.auth === true && e.reason === 'token_invalid')

  graph.reset()
  graph.on('GET', /debug_token/, () => [400, { error: { message: '(#100) You must provide an app access token, or a user access token that is an owner or developer of the app', code: 100 } }])
  assert.equal(await adapters.instagram.tokenInfo(c), null)
})
