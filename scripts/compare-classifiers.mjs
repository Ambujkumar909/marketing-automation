// Asks Jev about every post a person has labelled and compares it with Haiku's stored answers.
//
//   docker compose exec app node scripts/compare-classifiers.mjs          posts Jev has not answered yet
//   docker compose exec app node scripts/compare-classifiers.mjs --redo   every labelled post again
//
// Needs TYPESAFE_API_KEY in .env.relay. Each post costs one Jev request (about 350 input tokens, output is
// free). Haiku is not called: its answers were stored when each post was read.
import { config } from '../src/config.mjs'
import { connect, system, tenant } from '../src/db.mjs'
import { jev, loadComparison, runJevOnLabels } from '../src/modules/intel/purpose.mjs'

const classifier = jev(config.jev)
if (!classifier) {
  console.error('Add TYPESAFE_API_KEY to .env.relay, run "docker compose up -d app", then try again.')
  process.exit(1)
}
const pct = (x) => (x == null ? 'n/a' : (x * 100).toFixed(1) + '%')
const sql = connect(config.databaseUrl)
try {
  const orgs = await system(sql, (tx) => tx`select id, name from orgs where id in (select org_id from purpose_labels) order by name`)
  if (!orgs.length) console.log('No posts are labelled yet. Label some on the Intelligence page first.')
  for (const o of orgs) {
    const run = await runJevOnLabels(sql, o.id, classifier, { redo: process.argv.includes('--redo') })
    const c = await tenant(sql, o.id, loadComparison)
    console.log(`\n${o.name}: ${c.labelled} labelled, asked Jev about ${run.asked} (${run.tokens} tokens, about $${((run.tokens * 0.042) / 1e6).toFixed(5)})`)
    if (run.failed) console.log(`  ${run.failed} failed: ${run.error}`)
    if (!c.pair) continue
    console.log(`  Same ${c.pair.n} posts:   right     right when sure`)
    for (const k of ['haiku', 'jev']) console.log(`  ${k.padEnd(18)} ${pct(c.pair[k].accuracy).padStart(6)}    ${pct(c.pair[k].sureAccuracy).padStart(6)} (${c.pair[k].sure} posts)`)
    for (const p of c.pair.jev.per) if (p.n) console.log(`    ${p.purpose.padEnd(14)} ${p.n} posts: Haiku ${c.pair.haiku.per.find((x) => x.purpose === p.purpose).right}, Jev ${p.right}`)
    console.log(c.jevAllowed ? '  Jev matches or beats Haiku. You can switch to it on the Intelligence page.' : c.pair.n < c.needed ? `  Too few posts to decide: ${c.needed} are needed.` : '  Haiku stays: Jev got fewer right.')
  }
} finally {
  await sql.end()
}
