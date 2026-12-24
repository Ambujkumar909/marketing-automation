// The update as someone running Relay gets it: a database from an earlier version, with their posts, channels and
// signed automations in it, taken to this one. Nothing of theirs changes, nothing starts by itself, and
// autopilot can be switched on. One test file per version: the settings are read once per process.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { world, HOUR } from './autopilot-world.mjs'

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const fill = async (sql) => {
  await sql`insert into users ${sql({ id: id(1), email: 'old@snack.test', name: 'Old', password_hash: 'x' })}`
  await sql`insert into orgs ${sql({ id: id(2), name: 'Old snacks', timezone: 'Asia/Kolkata' })}`
  await sql`insert into memberships ${sql({ org_id: id(2), user_id: id(1), role: 'owner' })}`
  await sql`insert into brands ${sql({ org_id: id(2), name: 'Old snacks', cta: 'Order today' })} on conflict (org_id) do update set name = excluded.name, cta = excluded.cta`
  await sql`insert into channels ${sql({ id: id(3), org_id: id(2), platform: 'instagram', handle: 'old.snacks', credentials: Buffer.from('x'), token_expires_at: new Date('2027-03-01') })}`
  for (const [i, status] of ['draft', 'pending_approval', 'scheduled', 'published', 'failed', 'needs_review'].entries())
    await sql`insert into posts ${sql({ id: id(10 + i), org_id: id(2), channel_id: id(3), caption: 'Post ' + status, status, scheduled_at: new Date(Date.now() + (i + 1) * 24 * HOUR), source: i % 2 ? 'calendar' : 'manual' })}`
  await sql`insert into automation_policies ${sql([{ org_id: id(2), action: 'comment_reply', mode: 'auto', daily_cap: 12, signed_by: id(1), signed_at: new Date(), policy_hash: 'abc' }, { org_id: id(2), action: 'calendar_publish', mode: 'review', daily_cap: 3, signed_by: null, signed_at: null, policy_hash: null }])}`
  await sql`insert into automation_runs ${sql({ org_id: id(2), action: 'comment_reply', ref_id: id(3), outcome: 'done', reason: 'price', policy_hash: 'abc' })}`
  await sql`insert into messages ${sql({ org_id: id(2), channel_id: id(3), kind: 'comment', external_id: 'c1', sender_name: 'asha', body: 'price?', received_at: new Date() })}`
  await sql`insert into reply_templates ${sql({ org_id: id(2), kind: 'comment', intent: 'price', body: 'Hello', enabled: true })}`
}
const TABLES = ['users', 'orgs', 'memberships', 'brands', 'channels', 'posts', 'automation_policies', 'automation_runs', 'messages', 'reply_templates', 'audit_log']

export const upgrade = (upTo) =>
  test(`updating a database from version ${upTo}`, async () => {
    const before = {}
    const w = await world({ start: '2027-01-17T19:00:00Z', old: { upTo, fill: async (sql) => { await fill(sql); for (const t of TABLES) before[t] = await sql`select * from ${sql(t)} order by 1::text, 2::text` } } })
    try {
      for (const t of TABLES) {
        const now = await w.db`select * from ${w.env.superDb(t)} order by 1::text, 2::text`
        assert.equal(now.length, before[t].length, t)
        for (const [i, row] of before[t].entries()) for (const [k, x] of Object.entries(row)) assert.deepEqual(now[i][k], x, `${t}.${k}`)
      }
      assert.equal((await w.db`select 1 from automation_policies where action = 'autopilot'`).length, 0)
      assert.equal((await w.db`select 1 from autopilot`).length, 0)
      // A day of the worker changes none of their posts and makes none.
      for (let i = 0; i < 6; i++) { await w.skip(4 * HOUR); await w.pilot() }
      assert.equal((await w.db`select count(*)::int n from posts`)[0].n, 6)
      // Starting again on the updated database does nothing more.
      await w.D.migrate(w.env.sql)
      assert.equal((await w.db`select count(*)::int n from schema_migrations where name like '014%'`)[0].n, 1)
      // The two workspaces, old and new, are apart, and the new one can switch autopilot on.
      const a = await w.workspace('snack', '1')
      assert.equal((await a.on()).status, 200)
      await w.round()
      assert.equal((await w.places(a.org)).length, 2)
      assert.equal((await w.places(id(2))).length, 0)
    } finally { await w.close() }
  })
