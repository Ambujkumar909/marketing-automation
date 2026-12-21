import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const run = (...args) =>
  execFileSync('docker', args, { windowsHide: true }).toString().trim()
const name = 'relay-test-' + randomUUID(),
  origin = 'http://127.0.0.1:4197'
const volume = run('volume', 'create', name)
let cookie = '',
  rev = '"1"'
const password = randomUUID()
async function api(path, method = 'GET', body, expected = 200, extra = {}) {
  const headers = {
    cookie,
    origin,
    'content-type': 'application/json',
    'if-match': rev,
    ...extra,
  }
  const res = await fetch(origin + '/api/v1/' + path, {
    method,
    headers,
    body: JSON.stringify(body),
  })
  const out = await res.text()
  assert.equal(res.status, expected, path + ' ' + res.status)
  const key = res.headers.get('set-cookie')
  if (key) {
    assert.ok(key.includes('HttpOnly') && key.includes('SameSite=Strict'))
    cookie = key.split(';')[0]
  }
  return out ? JSON.parse(out) : null
}
async function ready() {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(origin + '/health')).ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 200))
  }
  throw Error('Startup failed')
}
let container
try {
  container = run(
    'run',
    '--detach',
    '--name',
    name,
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '-e',
    'PORT=4197',
    '-p',
    '127.0.0.1:4197:4197',
    '-v',
    volume + ':/data',
    'relay-studio:local',
  )
  await ready()
  await api('workspace', 'GET', undefined, 401)
  await api('session', 'POST', { setup: true, password })
  const s = await api('workspace')
  rev = '"' + s.revision + '"'
  await api('workspace', 'GET', undefined, 304, { 'if-none-match': rev })
  await api('posts', 'POST', { draft: true, caption: 'test' }, 400, {
    origin: 'http://invalid.local',
  })
  await api(
    'posts',
    'POST',
    { draft: true, caption: 'test', unexpected: true },
    400,
  )
  await api('posts', 'POST', { draft: true, caption: 'x'.repeat(21000) }, 413)
  const a = await api('posts', 'POST', { draft: true, caption: 'isolated' })
  await api('posts', 'POST', { draft: true, caption: 'stale' }, 412)
  const draft = a.queue.at(-1)
  assert.equal(draft.caption, 'isolated')
  run('restart', container)
  await ready()
  await api('workspace', 'GET', undefined, 401)
  await api('session', 'POST', { setup: false, password })
  const b = await api('workspace')
  assert.equal(b.queue.at(-1).id, draft.id)
  assert.equal(b.archive.accounts.length, 3)
  assert.ok(b.revision > a.revision)
  rev = '"' + b.revision + '"'
  await api(
    'posts',
    'POST',
    { caption: 'Past time', time: new Date(Date.now() - 10000).toISOString() },
    400,
  )
  const due = Date.now() + 10000
  const scheduled = await api('posts', 'POST', {
    caption: 'Timer check',
    time: new Date(due).toISOString(),
    draft: false,
  })
  let delivered = scheduled.queue.at(-1)
  assert.equal(delivered.time, due)
  assert.equal(
    delivered.status,
    'Scheduled',
    JSON.stringify({ due, now: Date.now(), delivered }),
  )
  for (let i = 0; i < 32 && delivered.status === 'Scheduled'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    delivered = (await api('workspace')).queue.at(-1)
  }
  assert.equal(delivered.status, 'Published')
  assert.ok(delivered.published >= due)
  console.log(
    'Timed demo publication passed',
    delivered.published - due,
    'ms after scheduled time',
  )
  const times = []
  for (let i = 0; i < 60; i++) {
    const t = performance.now()
    await api('workspace')
    times.push(performance.now() - t)
  }
  times.sort((a, b) => a - b)
  console.log(
    '60 sequential local demo workspace GETs, median',
    times[29].toFixed(1),
    'ms, p95',
    times[56].toFixed(1),
    'ms',
  )
  await api('session', 'DELETE', {})
  await api('workspace', 'GET', undefined, 401)
  console.log(
    'Isolated Docker persistence, access controls and conflicting-write tests passed',
  )
} finally {
  if (container) run('rm', '-f', container)
  run('volume', 'rm', volume)
}
