import { sha256 } from '../security.mjs'
import { forbidden } from '../http.mjs'
import { tenant } from '../db.mjs'

const canonical = (r) =>
  JSON.stringify([r.org_id, r.actor_id, r.action, r.target_type, r.target_id, r.meta, r.created_at])

// Postgres stores jsonb object keys shorter-first, then in byte order, and hands them back that way.
// Hashing the same order on write and on verify keeps the chain stable for any meta shape.
export function jsonbOrder(x) {
  if (Array.isArray(x)) return x.map(jsonbOrder)
  if (!x || typeof x !== 'object' || x instanceof Date) return x
  const keys = Object.keys(x).filter((k) => x[k] !== undefined)
  keys.sort((a, b) => Buffer.byteLength(a) - Buffer.byteLength(b) || Buffer.compare(Buffer.from(a), Buffer.from(b)))
  return Object.fromEntries(keys.map((k) => [k, jsonbOrder(x[k])]))
}

// Entries written before jsonbOrder were hashed with the caller's key order, which jsonb does not keep.
// For those, accept any order of the top-level keys: the values themselves must still match exactly.
function* keyOrders(meta) {
  const keys = meta && typeof meta === 'object' && !Array.isArray(meta) ? Object.keys(meta) : []
  if (keys.length < 2 || keys.length > 6) return
  const perm = (rest, acc) => (rest.length ? rest.flatMap((k, i) => perm([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, k])) : [acc])
  for (const order of perm(keys, [])) yield Object.fromEntries(order.map((k) => [k, meta[k]]))
}

// Append one entry. Entries chain per org: hash = sha256(prev_hash || canonical row),
// so any edit or deletion done outside the app breaks verification.
export async function audit(sql, e) {
  await sql.begin(async (tx) => {
    const org = e.orgId ?? null
    // Row-level security: write inside the workspace's own context, or system context for global events.
    await (org ? tx`select set_config('app.org_id', ${org}, true)` : tx`select set_config('app.system', 'on', true)`)
    await tx`select pg_advisory_xact_lock(hashtext(${'audit:' + (org || 'global')}))`
    const [prev] = org
      ? await tx`select hash from audit_log where org_id = ${org} order by id desc limit 1`
      : await tx`select hash from audit_log where org_id is null order by id desc limit 1`
    const row = {
      org_id: org,
      actor_id: e.actorId ?? null,
      action: e.action,
      target_type: e.targetType ?? null,
      target_id: e.targetId == null ? null : String(e.targetId),
      meta: jsonbOrder(JSON.parse(JSON.stringify(e.meta ?? {}))),
      created_at: new Date().toISOString(),
    }
    const hash = sha256(Buffer.concat([prev?.hash || Buffer.alloc(0), Buffer.from(canonical(row))]))
    await tx`insert into audit_log ${tx({
      ...row,
      actor_email: e.actorEmail ?? null,
      ip: e.ip ?? null,
      user_agent: e.ua ?? null,
      meta: row.meta,
      prev_hash: prev?.hash || null,
      hash,
    })}`
  })
}

export function verifyChain(sql, orgId) {
  return tenant(sql, orgId, (tx) => verify(tx, orgId))
}

async function verify(sql, orgId) {
  let prev = null,
    count = 0
  const cursor = sql`select id, org_id, actor_id, action, target_type, target_id, meta, created_at, prev_hash, hash
    from audit_log where org_id = ${orgId} order by id`.cursor(500)
  for await (const rows of cursor) {
    for (const r of rows) {
      const row = { ...r, created_at: r.created_at.toISOString() }
      const hashOf = (x) => sha256(Buffer.concat([prev || Buffer.alloc(0), Buffer.from(canonical(x))]))
      let ok = hashOf(row).equals(r.hash)
      if (!ok) for (const meta of keyOrders(r.meta)) if ((ok = hashOf({ ...row, meta }).equals(r.hash))) break
      if (!ok || !(prev === null ? r.prev_hash === null : prev.equals(r.prev_hash)))
        return { ok: false, brokenAt: Number(r.id), checked: count }
      prev = r.hash
      count++
    }
  }
  return { ok: true, checked: count }
}

export function routes(app, { sql }) {
  app.route('GET', '/api/v1/audit', { perm: 'audit.view' }, async (ctx) => {
    const q = ctx.query
    const limit = Math.max(1, Math.min(Math.trunc(Number(q.get('limit'))) || 50, 200))
    const before = Math.trunc(Number(q.get('before'))) || null
    const action = q.get('action') || null
    const actor = q.get('actor') || null
    const rows = await tenant(sql, ctx.org.id, (sql) => sql`
      select id, actor_email, action, target_type, target_id, host(ip) as ip, user_agent, meta, created_at
      from audit_log where org_id = ${ctx.org.id}
      ${before ? sql`and id < ${before}` : sql``}
      ${action ? sql`and action like ${action.replace(/[%_]/g, '') + '%'}` : sql``}
      ${actor ? sql`and actor_email = ${actor}` : sql``}
      order by id desc limit ${limit}`)
    return { items: rows.map((r) => ({ ...r, id: Number(r.id) })), next: rows.length === limit ? Number(rows.at(-1).id) : null }
  })

  app.route('GET', '/api/v1/audit/verify', { perm: 'audit.view' }, (ctx) => verifyChain(sql, ctx.org.id))

  app.route('GET', '/api/v1/audit/export', { perm: 'audit.view' }, async (ctx) => {
    if (!ctx.can('audit.view')) throw forbidden()
    const esc = (x) => {
      const s = x == null ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x)
      // Neutralize spreadsheet formula injection.
      const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s
      return '"' + safe.replace(/"/g, '""') + '"'
    }
    ctx.res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    ctx.res.setHeader('Content-Disposition', 'attachment; filename="relay-audit.csv"')
    ctx.res.write('id,time,actor,action,target_type,target_id,ip,details\n')
    await tenant(sql, ctx.org.id, async (sql) => {
      const cursor = sql`select id, created_at, actor_email, action, target_type, target_id, host(ip) ip, meta
        from audit_log where org_id = ${ctx.org.id} order by id`.cursor(500)
      for await (const rows of cursor)
        ctx.res.write(rows.map((r) => [r.id, r.created_at.toISOString(), r.actor_email, r.action, r.target_type, r.target_id, r.ip, r.meta].map(esc).join(',')).join('\n') + '\n')
    })
    await ctx.audit('audit.export')
    ctx.res.end()
  })
}
