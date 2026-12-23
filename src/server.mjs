import { createServer } from 'node:http'
import { config } from './config.mjs'
import { connect, migrate } from './db.mjs'
import { createApp, AppError } from './http.mjs'
import { auth } from './modules/auth.mjs'
import * as orgs from './modules/orgs.mjs'
import * as auditLog from './modules/audit.mjs'
import * as channels from './modules/channels.mjs'
import * as content from './modules/content.mjs'
import * as intelligence from './modules/intelligence.mjs'
import * as analytics from './modules/analytics.mjs'
import * as ai from './modules/ai.mjs'
import * as inbox from './modules/inbox.mjs'
import * as intel from './modules/intel/routes.mjs'
import * as winners from './modules/intel/winner-routes.mjs'
import * as ads from './modules/intel/ads.mjs'
import * as automation from './modules/automation/routes.mjs'
import * as calendar from './modules/intel/calendar.mjs'
import * as creative from './modules/creative/routes.mjs'
import * as autopilot from './modules/autopilot/routes.mjs'
import { startWorker, syncOrg } from './worker.mjs'
import { verifyMail } from './mailer.mjs'

export async function build(sql) {
  await migrate(sql)
  const a = auth({ sql })
  const app = createApp({ authenticate: a.authenticate, sql })
  a.routes(app)
  for (const m of [orgs, auditLog, channels, content, intelligence, analytics, ai, inbox, intel, winners, ads, automation, calendar, creative, autopilot]) m.routes(app, { sql })

  const syncing = new Set()
  app.route('POST', '/api/v1/sync', { perm: 'content.view', limit: ['sync', 3, 60_000] }, async (ctx) => {
    if (syncing.has(ctx.org.id)) throw new AppError(409, 'busy', 'A sync is already running for this workspace.')
    syncing.add(ctx.org.id)
    try {
      return { ok: true, failed: await syncOrg(sql, ctx.org.id) }
    } finally {
      syncing.delete(ctx.org.id)
    }
  })
  // Navigation badges in one indexed round trip.
  app.route('GET', '/api/v1/counts', { perm: 'content.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const [c] = await tx`select
        (select count(*)::int from posts where status = 'pending_approval') approvals,
        (select count(*)::int from posts where status in ('failed','needs_review')) attention,
        (select count(*)::int from messages where reply is null and received_at > now() - interval '7 days') inbox`
      return { ...c, inbox: ctx.can('inbox.view') ? c.inbox : 0 }
    }),
  )
  app.route('GET', '/api/v1/ai/usage', { perm: 'analytics.view' }, (ctx) =>
    ctx.tx((tx) => tx`select task, model, count(*)::int calls, sum(input_tokens)::int input, sum(output_tokens)::int output,
      count(*) filter (where not ok)::int failed from ai_usage where created_at > now() - interval '30 days' group by 1, 2 order by 3 desc`),
  )
  return app
}

if (import.meta.main) {
  const sql = connect(config.databaseUrl)
  const app = await build(sql)
  const server = createServer({ requestTimeout: 300_000, headersTimeout: 15_000, keepAliveTimeout: 65_000 }, app.handle)
  const stopWorker = config.workers ? startWorker(sql) : async () => {}
  verifyMail()
  server.listen(config.port, config.host, () => console.log(JSON.stringify({ level: 'info', msg: 'Relay listening', port: config.port, origin: config.origin })))
  const shutdown = async () => {
    console.log(JSON.stringify({ level: 'info', msg: 'Shutting down' }))
    server.close()
    await stopWorker()
    await sql.end({ timeout: 10 })
    process.exit(0)
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}
