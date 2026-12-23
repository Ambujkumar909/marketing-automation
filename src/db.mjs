import postgres from 'postgres'
import { readdirSync, readFileSync } from 'node:fs'

export function connect(url, options = {}) {
  return postgres(url, {
    max: 10,
    idle_timeout: 30,
    connect_timeout: 10,
    transform: { undefined: null },
    onnotice: () => {},
    ...options,
  })
}

// Applies numbered SQL files once, in order, under an advisory lock so replicas can start together.
export async function migrate(sql, dir = new URL('./migrations/', import.meta.url)) {
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(7311)`
    // System context: a migration that updates existing rows must see every workspace's rows. Without
    // it, forced row-level security silently filters the update down to nothing.
    await tx`select set_config('app.system', 'on', true)`
    await tx`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`
    const done = new Set((await tx`select name from schema_migrations`).map((r) => r.name))
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(file)) continue
      await tx.unsafe(readFileSync(new URL(file, dir), 'utf8'))
      await tx`insert into schema_migrations (name) values (${file})`
    }
  })
}

// Runs fn inside a transaction scoped to one org. Row-level security hides every other tenant.
export function tenant(sql, orgId, fn) {
  return sql.begin(async (tx) => {
    await tx`select set_config('app.org_id', ${orgId}, true)`
    return fn(tx)
  })
}

/**
 * For work that waits on something slow, such as a model: `read` opens a short transaction of its own, so
 * no database connection is held while waiting. Code that also runs inside a caller's transaction takes
 * either and asks reader() for the right one.
 */
export const outside = (sql, orgId) => ({ read: (fn) => tenant(sql, orgId, fn) })
export const reader = (db) => (typeof db !== 'function' && typeof db.read === 'function' ? db.read : (fn) => fn(db))

// Cross-tenant access for background workers only.
export function system(sql, fn) {
  return sql.begin(async (tx) => {
    await tx`select set_config('app.system', 'on', true)`
    return fn(tx)
  })
}
