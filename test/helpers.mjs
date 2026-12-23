// Boots Relay against a fresh, throwaway database. Needs a Postgres reachable at TEST_ADMIN_URL
// whose server also has a non-superuser role relay_app (see README "Tests").
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import postgres from 'postgres'

const ADMIN = process.env.TEST_ADMIN_URL || 'postgres://postgres:test@127.0.0.1:55432/postgres'
const APP = process.env.TEST_APP_URL || 'postgres://relay_app:apppw@127.0.0.1:55432/'

export const mail = []
const log = console.log
console.log = (line, ...rest) => {
  if (typeof line === 'string' && line.includes('"mail"')) mail.push(JSON.parse(line).mail)
  else if (process.env.TEST_LOGS) log(line, ...rest)
}

/**
 * clock: true gives the database a clock the test can set, with env.setClock(date): Relay's SQL calls now(),
 * and a function of that name in the app's own schema is found before Postgres's. Migrations run under it
 * too, so column defaults follow. Together with a mocked Date, weeks pass in seconds with nothing else changed.
 */
export async function boot({ clock = false } = {}) {
  const name = 'relay_test_' + randomBytes(4).toString('hex')
  const admin = postgres(ADMIN, { onnotice: () => {}, max: 1 })
  await admin.unsafe(`create database ${name} owner relay_app`)
  // pgvector is installed by a superuser, as deploy/initdb does in production.
  const ext = postgres(ADMIN.replace(/\/[^/]*$/, '/' + name), { onnotice: () => {}, max: 1 })
  await ext.unsafe('create extension if not exists vector')
  if (clock)
    await ext.unsafe(`create table public.test_clock (t timestamptz); insert into public.test_clock values (null); grant select on public.test_clock to public;
      create function public.now() returns timestamptz language sql stable as 'select coalesce((select t from public.test_clock), pg_catalog.now())';
      alter database ${name} set search_path = public, pg_catalog`)
  await ext.end()
  process.env.APP_SECRET ||= randomBytes(32).toString('base64')
  process.env.DATABASE_URL = APP + name
  const port = 43000 + Math.floor(Math.random() * 2000)
  process.env.PUBLIC_URL = 'http://127.0.0.1:' + port
  process.env.ANTHROPIC_API_KEY = process.env.TEST_AI_KEY || ''
  process.env.RATE_LIMIT_SCALE ||= '100'
  const { build } = await import('../src/server.mjs')
  const { connect } = await import('../src/db.mjs')
  const sql = connect(process.env.DATABASE_URL)
  const app = await build(sql)
  const server = createServer(app.handle)
  await new Promise((r) => server.listen(port, '127.0.0.1', r))
  const superDb = postgres(ADMIN.replace(/\/[^/]*$/, '/' + name), { onnotice: () => {}, max: 1 })
  return {
    sql,
    superDb,
    port,
    client: () => client(port),
    setClock: (t) => superDb`update public.test_clock set t = ${t}`,
    async close() {
      server.close()
      await sql.end()
      await superDb.end()
      await admin.unsafe(`drop database ${name} with (force)`)
      await admin.end()
    },
  }
}

// Minimal cookie-keeping API client.
export function client(port) {
  let cookie = ''
  async function req(method, path, body, headers = {}) {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: {
        origin: 'http://127.0.0.1:' + port,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
    })
    const set = res.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0]
    const text = await res.text()
    let data
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = text
    }
    return { status: res.status, data, headers: res.headers }
  }
  return {
    get: (p, h) => req('GET', p, undefined, h),
    post: (p, b = {}, h) => req('POST', p, b, h),
    put: (p, b = {}, h) => req('PUT', p, b, h),
    del: (p, b, h) => req('DELETE', p, b, h),
    raw: req,
    get cookie() {
      return cookie
    },
  }
}

export const PASSWORD = 'violet-anchor-meadow-42'
export async function signup(c, email, org = 'Acme') {
  const r = await c.post('/api/v1/auth/signup', { name: email.split('@')[0], email, password: PASSWORD, orgName: org })
  if (r.status !== 201) throw Error('signup failed ' + JSON.stringify(r.data))
  return r.data
}
