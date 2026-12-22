// Cost vs accuracy study for competitor post analysis.
//
//   npm run study                       offline: exact image tokens, estimated text tokens, costs at
//                                       Moomba and 100-brand scale (no API calls, no cost)
//   npm run study -- --live             runs every arm on the 160 labelled posts with Claude, scores
//                                       each field, compares with today's production setup, prints the
//                                       winner and writes study/results/live-<time>/REPORT.md
//   npm run study -- --live --batch     also sends the winner's first pass through the Batch API
//   options: --arms a,b  --limit N  --concurrency 4  --margin 0.03  --mock (plumbing test, fake model)
//
// --live needs Anthropic credentials (ANTHROPIC_API_KEY or `ant auth login`). Expected spend for a
// full run is printed before the first call (about US$1-2; most of it is the Sonnet reference arm).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { parseArgs } from 'node:util'

process.env.APP_SECRET ||= randomBytes(32).toString('base64')
process.env.DATABASE_URL ||= 'postgres://unused@127.0.0.1:1/unused'
const { buildParams } = await import('../src/modules/ai.mjs')
const U = await import('../src/modules/intel/understand.mjs')
const { makeArms, loadImages, idealRecord, haikuOnly } = await import('./lib/arms.mjs')
const { billedImageTokens, estTextTokens, callCost, usageCost, PRICES, USD_INR } = await import('./lib/tokens.mjs')
const { scoreCase, aggregate, pairedDiff, DECISION_METRICS } = await import('./lib/score.mjs')
const { cacheScenarios, sharingScenarios } = await import('./lib/scale.mjs')

const { values: opt } = parseArgs({
  options: {
    live: { type: 'boolean', default: false },
    mock: { type: 'boolean', default: false },
    batch: { type: 'boolean', default: false },
    arms: { type: 'string' },
    limit: { type: 'string' },
    concurrency: { type: 'string', default: '4' },
    margin: { type: 'string', default: '0.03' },
    out: { type: 'string' },
  },
})
const MARGIN = Number(opt.margin)
const data = JSON.parse(readFileSync(new URL('./dataset/cases.json', import.meta.url)))
const cases = opt.limit ? data.cases.slice(0, Number(opt.limit)) : data.cases
const taxonomy = U.STARTER_THEMES.map(([slug, label, definition]) => ({ slug, label, definition }))
const ARMS = makeArms({ U, taxonomy })
const armNames = opt.arms ? opt.arms.split(',') : Object.keys(ARMS)
const scale = cacheScenarios()
const sharing = sharingScenarios()
const usd = (x, d = 5) => `$${x.toFixed(d)}`
const inr = (x) => `₹${(x * USD_INR).toFixed(x * USD_INR < 10 ? 2 : 0)}`
const pct = (x) => (x == null ? 'n/a' : `${(100 * x).toFixed(1)}%`)

// ---------- Offline: token anatomy of each arm ----------
const SIZE_EDGE = { full: null, 768: 768, 504: 504, 392: 392 }
function prefixOf(instructions, schema) {
  const stable = buildParams({ instructions, schema, text: '' }).system[0].text
  return { text: estTextTokens(stable), schema: estTextTokens(JSON.stringify(schema)) }
}
function offlineArm(name, { schema, size, maxImages = 2 }) {
  const themeSlugs = taxonomy.map((t) => t.slug)
  const pre = schema === 'lean' ? prefixOf((await_lean.instructions)(taxonomy), await_lean.schema(themeSlugs)) : prefixOf(U.instructionsFor(taxonomy), U.recordSchema(themeSlugs))
  let img = 0
  let txt = 0
  let out = 0
  for (const c of cases) {
    if (size !== undefined && size !== 'none') for (const im of c.images.slice(0, maxImages)) img += billedImageTokens(im.width, im.height, SIZE_EDGE[size])
    txt += estTextTokens(schema === 'lean' ? await_lean.text(c.caption, c.media_type, size !== 'none') : JSON.stringify({ caption: c.caption })) + 8
    out += Math.ceil(JSON.stringify(idealRecord(c, schema)).length / 3.2)
  }
  const n = cases.length
  const prefix = pre.text + pre.schema
  const per = { prefix, image: img / n, text: txt / n, output: out / n }
  const cost = (hit, batch = false) => callCost({ prefix, rest: per.image + per.text, output: per.output, hit, batch })
  return { name, per, costMoomba: cost(scale.moomba.hit), cost100: cost(scale.brands100PerWorkspacePrefix.hit), costMoombaBatch: cost(scale.moomba.hit, true) }
}
const await_lean = await import('./lib/lean.mjs').then((m) => ({ instructions: m.leanInstructions, schema: m.leanSchema, text: m.leanText }))

const offline = [
  offlineArm('current-full (no image service)', { schema: 'current', size: 'full' }),
  offlineArm('current-768', { schema: 'current', size: '768' }),
  offlineArm('lean-768', { schema: 'lean', size: '768' }),
  offlineArm('lean-504', { schema: 'lean', size: '504' }),
  offlineArm('lean-392', { schema: 'lean', size: '392' }),
  offlineArm('lean-text', { schema: 'lean', size: 'none' }),
]

function offlineReport() {
  const base = offline.find((a) => a.name === 'current-768')
  // What one post escalated to Sonnet costs: the Haiku retry plus one Sonnet call on the same request.
  const esc = callCost({ prefix: base.per.prefix, rest: base.per.image + base.per.text, output: base.per.output, hit: scale.moomba.hit }) +
    callCost({ model: 'claude-sonnet-5-5', prefix: base.per.prefix, rest: base.per.image + base.per.text, output: base.per.output * 1.3, hit: 0 })
  const rows = offline.map(
    (a) =>
      `| ${a.name} | ${Math.round(a.per.prefix)} | ${Math.round(a.per.image)} | ${Math.round(a.per.text)} | ${Math.round(a.per.output)} | ${usd(a.costMoomba, 6)} | ${pct(a.costMoomba / base.costMoomba - 1)} | ${inr(a.costMoomba * scale.moomba.postsPerMonth)} | ${usd(a.cost100 * scale.brands100PerWorkspacePrefix.postsPerMonth, 2)} |`,
  )
  return [
    '## Offline numbers (no API calls)',
    '',
    `Image tokens are exact (Anthropic's 28 x 28 patch rule, high-resolution tier). Prompt, caption and output tokens are estimates: Claude's tokenizer is not public and token counting needs a key. The live run replaces every estimate with the API's own usage numbers.`,
    '',
    `Cache reuse modelled from Relay's sync timing: Moomba ${pct(scale.moomba.hit)} of calls read the cached prefix (${scale.moomba.postsPerMonth} posts a month); 100 brands ${pct(scale.brands100PerWorkspacePrefix.hit)} with a prefix per workspace, ${pct(scale.brands100SharedPrefix.hit)} if every workspace shared one prefix (${scale.brands100PerWorkspacePrefix.postsPerMonth} posts a month).`,
    '',
    '| Arm | Prefix (cacheable) | Image | Caption + type | Output | $ per post (Moomba) | vs current-768 | Moomba a month | 100 brands a month |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...rows,
    '',
    `Prices: Haiku 5.5 $${PRICES['claude-haiku-5-5'].input} input, $${PRICES['claude-haiku-5-5'].write5m} cache write, $${PRICES['claude-haiku-5-5'].read} cache read, $${PRICES['claude-haiku-5-5'].output} output per million tokens; Batch API halves all of it. Source: ${PRICES.source}. Rupees at ₹${USD_INR} a dollar.`,
    '',
    `Escalation is the hidden cost: one post sent on to Sonnet 5.5 costs about ${usd(esc, 5)} more, ${Math.round(esc / base.costMoomba)} times a normal post, so every 1% of posts escalated adds about ${pct((0.01 * esc) / base.costMoomba)} to the bill. The live run measures how often each arm escalates.`,
    '',
    `Shared analysis across brands (each public post analysed once for every workspace that tracks it), 100 brands x 6 competitors: ${sharing.map((s) => `pool of ${s.pool} accounts saves ${pct(s.competitorCallsSaved)} of competitor calls`).join('; ')}.`,
    '',
  ].join('\n')
}

console.log(offlineReport())
if (!opt.out) writeFileSync(new URL('./results/offline.json', import.meta.url), JSON.stringify({ generatedAt: new Date().toISOString(), cases: cases.length, scale, sharing, offline }, null, 1))
if (!opt.live) {
  if (!opt.out) writeFileSync(new URL('./results/OFFLINE.md', import.meta.url), '# Post-analysis cost study: offline numbers\n\nGenerated by `npm run study`.\n\n' + offlineReport())
  process.exit(0)
}

// ---------- Live ----------
let client
if (opt.mock) client = (await import('./lib/mock.mjs')).mockClient(data.cases)
else {
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  client = new Anthropic({ maxRetries: 4, timeout: 120_000 })
}

async function call(opts) {
  const params = buildParams(opts)
  const t0 = performance.now()
  try {
    const res = params.model.startsWith('claude-sonnet-5')
      ? await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
      : await client.messages.create(params)
    const ms = performance.now() - t0
    let out = null
    if (res.stop_reason === 'end_turn') {
      try {
        out = JSON.parse(res.content.find((b) => b.type === 'text')?.text ?? 'null')
      } catch {}
    }
    return { out, usage: res.usage || {}, model: res.model || params.model, ms, stop: res.stop_reason }
  } catch (e) {
    return { out: null, usage: {}, model: params.model, ms: performance.now() - t0, stop: 'error: ' + (e.status || e.message) }
  }
}

async function pool(items, n, fn) {
  const out = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++
      out[k] = await fn(items[k], k)
    }
  }))
  return out
}

const estSpend = armNames.reduce((s, a) => s + (a === 'sonnet-ref' ? 0.006 : 0.0004) * cases.length, 0)
console.log(`Running ${armNames.length} arms x ${cases.length} posts. Expected spend about $${estSpend.toFixed(2)}${opt.mock ? ' (mock: nothing is spent)' : ''}.`)

const results = {}
for (const name of armNames) {
  const arm = ARMS[name]
  const t0 = performance.now()
  // One warm-up call first, so the cache entry exists before parallel calls start.
  const runOne = async (c) => {
    const r = await arm.run(c, loadImages(c, arm.size), call)
    return { id: c.id, ...r, score: scoreCase(r.record, c.gold) }
  }
  const first = await runOne(cases[0])
  const rest = await pool(cases.slice(1), Number(opt.concurrency), runOne)
  results[name] = [first, ...rest]
  console.log(`${name}: done in ${((performance.now() - t0) / 1000).toFixed(0)} s`)
}

// Cost of one post's calls: as billed in this run, and re-priced at the modelled cache reuse.
function postCost(r, hit, batch = false) {
  return r.calls.reduce((s, c) => {
    const model = c.model.startsWith('claude-sonnet') ? 'claude-sonnet-5-5' : 'claude-haiku-5-5'
    const u = c.usage
    const prefix = (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)
    return s + (hit == null ? usageCost(u, model, batch) : callCost({ model, prefix, rest: u.input_tokens || 0, output: u.output_tokens || 0, hit, batch }))
  }, 0)
}
const q = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]
}
function summarise(name, rs) {
  const agg = aggregate(rs.map((r) => r.score))
  const sum = (k) => rs.reduce((s, r) => s + r.calls.reduce((t, c) => t + (c.usage[k] || 0), 0), 0) / rs.length
  const ms = rs.map((r) => r.calls.reduce((s, c) => s + c.ms, 0))
  return {
    name,
    ...agg,
    tokens: { input: sum('input_tokens'), cacheRead: sum('cache_read_input_tokens'), cacheWrite: sum('cache_creation_input_tokens'), output: sum('output_tokens') },
    callsPerPost: rs.reduce((s, r) => s + r.calls.length, 0) / rs.length,
    sonnetShare: rs.filter((r) => r.calls.some((c) => c.model.startsWith('claude-sonnet'))).length / rs.length,
    costBilled: rs.reduce((s, r) => s + postCost(r, null), 0) / rs.length,
    costMoomba: rs.reduce((s, r) => s + postCost(r, scale.moomba.hit), 0) / rs.length,
    cost100: rs.reduce((s, r) => s + postCost(r, scale.brands100PerWorkspacePrefix.hit), 0) / rs.length,
    p50ms: q(ms, 0.5),
    p95ms: q(ms, 0.95),
  }
}
// Derived policy: the routed arms without Sonnet escalation (no extra calls).
for (const n of armNames.filter((a) => ARMS[a].run.name.endsWith('Routed'))) {
  const name = `${n} haiku-only`
  results[name] = results[n].map((r) => {
    const h = haikuOnly(r)
    return { ...h, score: scoreCase(h.record, cases.find((c) => c.id === r.id).gold) }
  })
}
const allArms = Object.keys(results)
const summary = Object.fromEntries(allArms.map((n) => [n, summarise(n, results[n])]))

// Text-first cascade, simulated from the text-only arm and each image arm (no extra calls).
const cascades = []
if (results['lean-text'])
  for (const img of ['lean-768', 'lean-504', 'lean-392'].filter((a) => results[a]))
    for (let t = 0; t <= 11; t++) {
      const rs = results['lean-text'].map((tr, i) => {
        const ir = results[img][i]
        const useText = tr.record && (tr.rawConfidence ?? 0) >= t
        return { id: tr.id, record: useText ? tr.record : ir.record, calls: useText ? tr.calls : [...tr.calls, ...ir.calls], score: useText ? tr.score : ir.score }
      })
      cascades.push({ name: `cascade text>=${t}/10 then ${img}`, threshold: t, img, rs, s: summarise(`cascade-${t}-${img}`, rs), textShare: rs.filter((r) => r.calls.length === 1).length / rs.length })
    }

// Decision: cheapest arm at Moomba's cache reuse whose 95% paired interval against production stays
// above -margin on field accuracy, theme F1 and on-screen text recall, with no more failed posts.
const BASE = 'current-768'
const candidates = []
if (results[BASE]) {
  const consider = [...allArms.filter((a) => a !== BASE && a !== 'sonnet-ref' && a !== 'lean-text').map((a) => ({ name: a, rs: results[a], s: summary[a] })), ...cascades]
  for (const c of consider) {
    const d = pairedDiff(c.rs.map((r) => r.score), results[BASE].map((r) => r.score))
    const pass = DECISION_METRICS.every((m) => d[m].lo >= -MARGIN || !Number.isFinite(d[m].lo)) && c.s.failures <= summary[BASE].failures + 1
    candidates.push({ name: c.name, diff: d, pass, cost: c.s.costMoomba, s: c.s })
  }
}
const passing = candidates.filter((c) => c.pass).sort((a, b) => a.cost - b.cost)
// Within 5% of the cheapest, prefer the simpler arm (no cascade, then the larger image).
const simplicity = (n) => (n.startsWith('cascade') ? 2 : 0) + (n.includes('392') ? 0.2 : n.includes('504') ? 0.1 : 0) - (n.includes('haiku-only') ? 0.05 : 0)
const winner = passing.length ? passing.filter((c) => c.cost <= passing[0].cost * 1.05).sort((a, b) => simplicity(a.name) - simplicity(b.name) || a.cost - b.cost)[0] : null

// ---------- Optional: winner's first pass through the Batch API ----------
let batchInfo = null
if (opt.batch && winner && !winner.name.startsWith('cascade') && !opt.mock) {
  const arm = ARMS[winner.name.replace(' haiku-only', '')]
  const { leanInstructions, leanSchema, leanText, checkLean } = await import('./lib/lean.mjs')
  const themeSlugs = taxonomy.map((t) => t.slug)
  const requests = cases.map((c) => {
    const images = loadImages(c, arm.size)
    return { custom_id: c.id, params: buildParams({ instructions: leanInstructions(taxonomy), schema: leanSchema(themeSlugs), text: leanText(c.caption, c.media_type, images.length > 0), images, maxTokens: 300, thinking: 'off', tier: 'fast' }) }
  })
  const t0 = Date.now()
  const b = await client.messages.batches.create({ requests })
  let st = b
  while (st.processing_status !== 'ended') {
    await new Promise((r) => setTimeout(r, 30_000))
    st = await client.messages.batches.retrieve(b.id)
  }
  const got = new Map()
  for await (const r of await client.messages.batches.results(b.id)) got.set(r.custom_id, r)
  const scored = cases.map((c) => {
    const r = got.get(c.id)
    const m = r?.result?.type === 'succeeded' ? r.result.message : null
    let out = null
    try {
      out = m ? JSON.parse(m.content.find((x) => x.type === 'text').text) : null
    } catch {}
    const rec = checkLean(out, { themeSlugs })
    return { score: scoreCase(rec.errors.length ? null : rec.record, c.gold), usage: m?.usage || {} }
  })
  batchInfo = { minutes: (Date.now() - t0) / 60000, ...aggregate(scored.map((x) => x.score)), costPerPost: scored.reduce((s, x) => s + usageCost(x.usage, 'claude-haiku-5-5', true), 0) / scored.length }
}

// ---------- Report ----------
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
// pathToFileURL handles Windows drive letters; hand-built file:// URLs drop them.
const dir = opt.out ? pathToFileURL(resolve(opt.out) + sep) : new URL(`./results/live-${opt.mock ? 'MOCK-' : ''}${stamp}/`, import.meta.url)
mkdirSync(dir, { recursive: true })
const line = (s) => `| ${s.name} | ${pct(s.fieldAccuracy)} | ${pct(s.themeF1)} | ${pct(s.screenRecall)} | ${pct(s.smallPrint)} | ${s.failures} | ${Math.round(s.tokens.input + s.tokens.cacheRead + s.tokens.cacheWrite)} | ${Math.round(s.tokens.output)} | ${pct(s.sonnetShare)} | ${usd(s.costMoomba, 6)} | ${inr(s.costMoomba * scale.moomba.postsPerMonth)} | ${usd(s.cost100 * scale.brands100PerWorkspacePrefix.postsPerMonth, 2)} | ${Math.round(s.p50ms)} / ${Math.round(s.p95ms)} |`
const head = '| Arm | Field accuracy | Theme F1 | On-screen text | Small print | Failed posts | Input tokens | Output tokens | Posts sent to Sonnet | $ per post (Moomba) | Moomba a month | 100 brands a month | ms p50 / p95 |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
const bestCascade = cascades.length ? candidates.filter((c) => c.name.startsWith('cascade') && c.pass).sort((a, b) => a.cost - b.cost)[0] : null
const report = [
  `# Post-analysis cost study: live run${opt.mock ? ' (MOCK: fake model, plumbing test only, numbers mean nothing)' : ''}`,
  '',
  `${new Date().toISOString()} · ${cases.length} labelled posts · margin ${MARGIN * 100} points · baseline ${BASE}`,
  '',
  winner
    ? `**Winner: ${winner.name}.** ${usd(winner.cost, 6)} a post at Moomba's cache reuse, ${pct(winner.cost / summary[BASE].costMoomba - 1)} against today's setup, with every decision metric's 95% interval inside ${MARGIN * 100} points of it.`
    : `**No arm passed.** Nothing cheaper held accuracy within ${MARGIN * 100} points of today's setup on this set; keep ${BASE}.`,
  '',
  '## Arms',
  '',
  head,
  ...Object.values(summary).map(line),
  ...(bestCascade ? [line({ ...bestCascade.s, name: bestCascade.name })] : []),
  '',
  '## Against today\'s setup (paired bootstrap, 95% interval of the difference)',
  '',
  '| Candidate | Field accuracy | Theme F1 | On-screen text | Passes |',
  '|---|---|---|---|---|',
  ...candidates.filter((c) => !c.name.startsWith('cascade') || c === bestCascade).map((c) => `| ${c.name} | ${DECISION_METRICS.map((m) => `${(100 * c.diff[m].diff).toFixed(1)} (${(100 * c.diff[m].lo).toFixed(1)} to ${(100 * c.diff[m].hi).toFixed(1)})`).join(' | ')} | ${c.pass ? 'yes' : 'no'} |`),
  '',
  '## Per field (accuracy, number of scored posts)',
  '',
  `| Arm | ${Object.keys(summary[armNames[0]].perField).join(' | ')} |`,
  `|---|${Object.keys(summary[armNames[0]].perField).map(() => '---:').join('|')}|`,
  ...Object.values(summary).map((s) => `| ${s.name} | ${Object.values(s.perField).map((f) => (f ? `${pct(f.acc)} (${f.n})` : 'n/a')).join(' | ')} |`),
  '',
  '## Text-first cascade: accuracy against cost by threshold',
  '',
  '| Cascade | Posts answered from text | Field accuracy | Theme F1 | On-screen text | $ per post (Moomba) |',
  '|---|---:|---:|---:|---:|---:|',
  ...cascades.map((c) => `| ${c.name} | ${pct(c.textShare)} | ${pct(c.s.fieldAccuracy)} | ${pct(c.s.themeF1)} | ${pct(c.s.screenRecall)} | ${usd(c.s.costMoomba, 6)} |`),
  '',
  ...(batchInfo ? ['## Batch API check', '', `Winner's first pass through the Batch API: ${batchInfo.minutes.toFixed(1)} minutes to finish, ${usd(batchInfo.costPerPost, 6)} a post as billed, field accuracy ${pct(batchInfo.fieldAccuracy)}, theme F1 ${pct(batchInfo.themeF1)}.`, ''] : []),
  `Costs: "Moomba" re-prices every call's cacheable prefix at the modelled cache reuse (${pct(scale.moomba.hit)}); the run itself hits the cache far more often because calls are back to back. Billed in this run, per post: ${Object.values(summary).map((s) => `${s.name} ${usd(s.costBilled, 6)}`).join(', ')}.`,
  '',
]
writeFileSync(new URL('REPORT.md', dir), report.join('\n'))
writeFileSync(new URL('raw.json', dir), JSON.stringify({ cases: cases.length, margin: MARGIN, summary, candidates: candidates.map(({ s, ...c }) => c), winner: winner?.name ?? null, batchInfo, results }, null, 1))
console.log('\n' + report.join('\n'))
console.log(`\nWritten to ${dir.pathname}`)
