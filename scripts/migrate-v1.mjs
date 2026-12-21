// Import Relay v1 (SQLite) into a v2 workspace. Idempotent: safe to run again.
//
//   node scripts/migrate-v1.mjs --sqlite path/to/studio.sqlite --org <workspace id>
//        [--v1-env path/to/v1.env] [--library path/to/jpegs]
//
// Sign up in v2 first; the workspace id is shown in Settings → Workspace or returned by GET /api/v1/org.
// Needs the same DATABASE_URL and APP_SECRET as the v2 server (channel credentials are encrypted with it).
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, extname, basename } from 'node:path'
import { parseArgs } from 'node:util'
import { connect, tenant } from '../src/db.mjs'
import { encrypt } from '../src/security.mjs'
import { config } from '../src/config.mjs'

const stop = (e) => (console.error('Import failed: ' + (e?.message || e)), process.exit(1))
process.on('uncaughtException', stop).on('unhandledRejection', stop)

const { values: a } = parseArgs({ options: { sqlite: { type: 'string' }, org: { type: 'string' }, 'v1-env': { type: 'string' }, library: { type: 'string' } } })
if (!a.sqlite || !/^[0-9a-f-]{36}$/i.test(a.org || '')) {
  console.error('Usage: node scripts/migrate-v1.mjs --sqlite <file> --org <workspace uuid> [--v1-env <file>] [--library <dir>]')
  process.exit(2)
}
const env = a['v1-env'] ? Object.fromEntries(readFileSync(a['v1-env'], 'utf8').split(/\r?\n/).map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')])) : {}
const lite = new DatabaseSync(a.sqlite, { readOnly: true })
const sql = connect(config.databaseUrl)
const orgId = a.org
const log = (...x) => console.log(...x)

const ws = lite.prepare("select key, data from brands where key like 'instagram:%' order by key").all()
if (!ws.length) throw new Error('No Instagram workspace found in the v1 database.')
const { key, data } = ws[0]
const v1 = JSON.parse(data)
const ownHandle = v1.profile?.name
const igId = key.split(':')[1]

await tenant(sql, orgId, async (tx) => {
  const [org] = await tx`select id, name from orgs where id = ${orgId}`
  if (!org) throw new Error('Workspace not found: ' + orgId)
  log('Importing into', org.name)

  // Brand voice
  const b = v1.brand || {}
  await tx`insert into brands ${tx({ org_id: orgId, name: b.name || org.name, voice: b.voice || '', audience: b.audience || '', cta: b.cta || '', facts: b.facts || '' })}
    on conflict (org_id) do update set name = excluded.name, voice = case when brands.voice = '' then excluded.voice else brands.voice end,
      audience = case when brands.audience = '' then excluded.audience else brands.audience end, cta = case when brands.cta = '' then excluded.cta else brands.cta end`
  log('  brand', b.name)

  // Own Instagram channel (credentials from the v1 env file, encrypted at rest)
  let channelId
  if (env.IG_TOKEN && (env.IG_ID || igId)) {
    const creds = { id: env.IG_ID || igId, token: env.IG_TOKEN, version: env.GRAPH_VERSION || 'v24.0', ...(env.FB_PAGE_ID ? { pageId: env.FB_PAGE_ID } : {}) }
    const [c] = await tx`insert into channels ${tx({ org_id: orgId, platform: 'instagram', handle: ownHandle || 'instagram', external_id: creds.id, credentials: encrypt(creds), followers: v1.profile?.followers ?? null })}
      on conflict (org_id, platform, handle) do update set credentials = excluded.credentials, external_id = excluded.external_id returning id`
    channelId = c.id
    log('  channel @' + ownHandle)
  } else {
    const [c] = await tx`select id from channels where platform = 'instagram' and handle = ${ownHandle}`
    channelId = c?.id
    log(channelId ? '  channel exists' : '  no IG_TOKEN given: own channel not created, own posts skipped')
  }

  // Competitors
  const comp = new Map()
  for (const r of v1.rivals || []) {
    const [c] = await tx`insert into competitors ${tx({ org_id: orgId, platform: 'instagram', handle: r.name.toLowerCase(), followers: r.followers ?? null })}
      on conflict (org_id, platform, handle) do update set followers = coalesce(excluded.followers, competitors.followers) returning id`
    comp.set(r.name.toLowerCase(), c.id)
  }
  for (const h of lite.prepare('select distinct handle from media where workspace = ? and handle <> ?').all(key, ownHandle).map((r) => r.handle.toLowerCase()))
    if (!comp.has(h)) {
      const [c] = await tx`insert into competitors ${tx({ org_id: orgId, platform: 'instagram', handle: h })} on conflict (org_id, platform, handle) do update set handle = excluded.handle returning id`
      comp.set(h, c.id)
    }
  log('  competitors', [...comp.keys()].join(', '))
  const account = (handle) => (handle === ownHandle ? (channelId ? ['channel', channelId] : null) : ['competitor', comp.get(handle.toLowerCase())])

  // Audience history
  let aud = 0
  for (const r of lite.prepare('select handle, day, followers from audience where workspace = ?').all(key)) {
    const acc = account(r.handle)
    if (!acc) continue
    await tx`insert into audience_daily ${tx({ org_id: orgId, account_kind: acc[0], account_id: acc[1], day: r.day, followers: r.followers })}
      on conflict (org_id, account_kind, account_id, day) do update set followers = excluded.followers`
    aud++
    if (acc[0] === 'competitor' && r.followers != null) await tx`update competitors set followers = ${r.followers} where id = ${acc[1]} and (followers is null or followers < ${r.followers})`
  }
  log('  audience rows', aud)

  // Posts and their measurement history
  const latest = lite.prepare('select likes, comments, observed from measurements where workspace = ? and handle = ? and identity = ? order by observed desc')
  let n = 0
  for (const m of lite.prepare('select * from media where workspace = ?').all(key)) {
    const acc = account(m.handle)
    if (!acc) continue
    const hist = latest.all(key, m.handle, m.identity)
    const last = hist[0] || {}
    const [row] = await tx`insert into media ${tx({
      org_id: orgId,
      account_kind: acc[0],
      account_id: acc[1],
      platform: 'instagram',
      external_id: m.identity,
      permalink: m.url,
      caption: m.caption || '',
      format: m.format || 'IMAGE',
      published_at: new Date(m.published),
      likes: last.likes ?? null,
      comments: last.comments ?? null,
      observed_at: last.observed ? new Date(last.observed) : new Date(),
    })}
      on conflict (org_id, platform, account_id, external_id) do update set likes = excluded.likes, comments = excluded.comments, caption = excluded.caption, observed_at = excluded.observed_at
      returning id`
    for (const h of hist)
      await tx`insert into media_metrics ${tx({ media_id: row.id, org_id: orgId, observed_at: new Date(h.observed), likes: h.likes, comments: h.comments })} on conflict do nothing`
    n++
  }
  log('  posts', n)

  // Library images
  if (a.library) {
    let k = 0
    for (const f of readdirSync(a.library).filter((f) => /\.(jpe?g|png|webp)$/i.test(f))) {
      const bytes = readFileSync(join(a.library, f))
      const sha = createHash('sha256').update(bytes).digest('hex')
      const [dup] = await tx`select 1 from assets where sha256 = ${sha}`
      if (dup) continue
      const mime = { '.png': 'image/png', '.webp': 'image/webp' }[extname(f).toLowerCase()] || 'image/jpeg'
      await tx`insert into assets ${tx({ org_id: orgId, title: basename(f, extname(f)).replace(/[-_]+/g, ' ').slice(0, 150), kind: 'image', mime, bytes, sha256: sha, size: bytes.length })}`
      k++
    }
    log('  library images', k)
  }
  await tx`update orgs set next_sync_at = now() where id = ${orgId}`
})
await sql.end()
log('Done. The worker syncs fresh data from Instagram within a minute.')
