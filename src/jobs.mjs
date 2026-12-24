// A small durable job queue on Postgres. One row per (org, kind, ref); enqueueing again while
// it is pending is a no-op. Claims use FOR UPDATE SKIP LOCKED, so replicas never run the same job.
// A claim that is not finished within its lease returns to the queue; after MAX_ATTEMPTS a job
// is parked as 'dead' with its last error, for a person or a later run to inspect.
import { system } from './db.mjs'

export const MAX_ATTEMPTS = 5
export const LEASE = '5 minutes'
// A deeper read downloads a clip, writes down its speech and calls the model, so it may hold its claim longer; so may a
// picture, which writes, draws and checks in one go.
export const LONG_LEASE = '15 minutes'
// Not the job's fault, so no attempt is used up: the AI allowance for today is spent, or the service is busy
// or switched off. Minutes to wait before asking again. Without this, every post past the daily limit was
// given up on for good after five quick tries.
export const WAIT_FOR = { ai_limit: 30, ai_busy: 2, ai_unavailable: 15, renderer_away: 1 }

// Backoff after the nth failed attempt: 1, 2, 4, 8 minutes.
export const backoffMinutes = (attempts) => Math.min(60, 2 ** Math.max(0, attempts - 1))

export async function enqueue(tx, orgId, kind, refId, { delaySeconds = 0, requeue = false } = {}) {
  // run_after uses the database clock, the same clock claim() compares against. An app-server
  // timestamp would delay every job by however far that server's clock runs ahead of the database.
  const values = tx`(${orgId}, ${kind}, ${refId}, now() + ${Number(delaySeconds) || 0} * interval '1 second')`
  const [row] = requeue
    ? await tx`insert into jobs (org_id, kind, ref_id, run_after) values ${values}
        on conflict (org_id, kind, ref_id) do update set status = 'pending', attempts = 0, run_after = excluded.run_after,
          last_error = null, locked_until = null, updated_at = now()
        where jobs.status in ('done','dead')
        returning id`
    : await tx`insert into jobs (org_id, kind, ref_id, run_after) values ${values}
        on conflict (org_id, kind, ref_id) do nothing returning id`
  return row?.id ?? null
}

export async function claim(sql, kinds, limit = 5) {
  return system(sql, async (tx) => {
    // Expired leases: back to pending, or dead if they have used every attempt.
    await tx`update jobs set status = case when attempts >= ${MAX_ATTEMPTS} then 'dead' else 'pending' end,
        last_error = coalesce(last_error, 'Lease expired before the job finished.'), locked_until = null, updated_at = now()
      where status = 'running' and locked_until < now()`
    // Materialized, so the limit is applied once: as a plain subquery Postgres may run it again per row.
    return tx`with due as materialized (select id from jobs where status = 'pending' and run_after <= now() and kind = any(${kinds})
        order by run_after, id limit ${limit} for update skip locked)
      update jobs set status = 'running', attempts = attempts + 1, locked_until = now() + (case when kind in ('deep','creative') then ${LONG_LEASE} else ${LEASE} end)::interval, updated_at = now()
      from due where jobs.id = due.id returning jobs.*`
  })
}

export function finish(sql, job) {
  return system(sql, (tx) => tx`update jobs set status = 'done', locked_until = null, last_error = null, updated_at = now()
    where id = ${job.id} and status = 'running'`)
}

export function fail(sql, job, error) {
  const message = String(error?.message || error || 'failed').slice(0, 500)
  const wait = WAIT_FOR[error?.code]
  if (wait)
    return system(sql, (tx) => tx`update jobs set status = 'pending', attempts = greatest(0, attempts - 1), locked_until = null, last_error = ${message},
        run_after = now() + ${wait} * interval '1 minute', updated_at = now()
      where id = ${job.id} and status = 'running'`)
  // final, or declined by the model: another try would pay for the same answer again.
  const dead = error?.final || error?.code === 'ai_declined' || job.attempts >= MAX_ATTEMPTS
  return system(sql, (tx) => tx`update jobs set status = ${dead ? 'dead' : 'pending'}, locked_until = null, last_error = ${message},
      run_after = now() + ${backoffMinutes(job.attempts) + ' minutes'}::interval, updated_at = now()
    where id = ${job.id} and status = 'running'`)
}

/**
 * Runs claimed jobs through their handlers. Handler errors are recorded, never thrown.
 *
 * warm: kinds whose model calls share long instructions within a workspace. Those can be stored after the
 * first call and read back by the next ones for a tenth of the price, but not by calls that start at the same
 * moment. So the first job of a workspace runs alone and the rest follow together. job.more says whether
 * others of its kind follow; for a lone job storing the instructions would only cost extra.
 */
export async function drain(sql, handlers, { limit = 5, warm = [] } = {}) {
  const jobs = await claim(sql, Object.keys(handlers), limit)
  const key = (j) => j.kind + j.org_id
  const kinds = warm.filter((k) => jobs.some((j) => j.kind === k))
  const waiting = kinds.length
    ? await system(sql, (tx) => tx`select distinct kind, org_id from jobs where status = 'pending' and kind = any(${kinds}) and run_after <= now() + interval '2 minutes'`)
    : []
  const queued = new Set(waiting.map(key))
  const first = new Map()
  const run = async (j) => handlers[j.kind](sql, j)
  const results = await Promise.allSettled(
    jobs.map((j) => {
      if (!kinds.includes(j.kind)) return run(j)
      j.more = queued.has(key(j)) || jobs.some((x) => x !== j && key(x) === key(j))
      if (first.has(key(j))) return first.get(key(j)).then(() => run(j), () => run(j))
      const p = run(j)
      first.set(key(j), p)
      return p
    }),
  )
  for (let i = 0; i < jobs.length; i++) {
    if (results[i].status === 'fulfilled') await finish(sql, jobs[i])
    else await fail(sql, jobs[i], results[i].reason)
  }
  return jobs.length
}
