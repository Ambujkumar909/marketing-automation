// Evaluation runner for competitor intelligence.
//
//   node scripts/eval.mjs                 score recorded model outputs (no API calls, no cost)
//   node scripts/eval.mjs --live          run the one-pass analysis on the golden captions with Claude
//   node scripts/eval.mjs --live --record also save the outputs to test/evals/recorded/ for CI
//
// --live needs ANTHROPIC_API_KEY. It prints accuracy, invented claims, theme F1, tokens per case and
// latency, and exits non-zero when a threshold is missed. Captions only: the golden set has no images.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

process.env.APP_SECRET ||= randomBytes(32).toString('base64')
process.env.DATABASE_URL ||= 'postgres://unused@127.0.0.1:1/unused'
const { buildParams } = await import('../src/modules/ai.mjs')
const U = await import('../src/modules/intel/understand.mjs')
const { scoreOnePass, scoreAlerts, scoreIntent, simulateLearning, simulateBacktest, simulateWinners, THRESHOLDS } = await import('../src/modules/intel/evals.mjs')
const playbook = await import('../src/modules/intel/playbook.mjs')
const { spearman } = await import('../src/modules/intel/hooks.mjs')
const { classify, AUTO_INTENTS } = await import('../src/modules/automation/intent.mjs')
const { breakout } = await import('../src/modules/intel/alerts.mjs')

// The comment reader is code, scored every run at no cost: tuned list and holdout list.
{
  const g = JSON.parse(readFileSync(new URL('../test/evals/intent.json', import.meta.url)))
  const t = scoreIntent(g.cases, classify, AUTO_INTENTS)
  const h = scoreIntent(g.holdout, classify, AUTO_INTENTS)
  const r = (x) => ({ precision: +x.precision.toFixed(3), recall: +x.recall.toFixed(3), answered: x.answered, wrong: x.wrong })
  console.log(JSON.stringify({ commentReader: { tuned: r(t), holdout: r(h) } }, null, 1))
  if (t.precision < THRESHOLDS.intentPrecision || h.precision < THRESHOLDS.intentHoldoutPrecision || t.recall < THRESHOLDS.intentRecall) {
    console.error('Comment reader below threshold')
    process.exit(1)
  }
}

// Autopilot's gate, on risky lines nobody tuned it for (English, Hinglish, Hindi): each is put on a post in the
// place of a signed line. None may pass. The word lists alone are scored beside it, to show why they are not enough.
{
  const { risky } = JSON.parse(readFileSync(new URL('../test/evals/autopilot.json', import.meta.url)))
  const { LINES } = await import('../src/modules/autopilot/lines.mjs')
  const { compose, refusal, snapshot, slotsFor } = await import('../src/modules/autopilot/words.mjs')
  const { claimProblems, strayAmounts } = await import('../src/modules/automation/checks.mjs')
  const signed = snapshot({ brand: { name: 'Moomba' }, products: [{ id: 'p', name: 'Makhana', flavour: 'Mint' }] })
  const m = LINES.english.moments.crunch
  const recipe = { product: 'p', moment: 'crunch', opener: m.openers[0], body: m.bodies[0], ask: LINES.english.asks[0], hook: m.hooks[0], line: m.lines[0], taste: LINES.english.flavours.mint[0], when: m.when[0], cta: LINES.english.ctas[0] }
  const passes = (r) => { const made = compose(signed, r); return !refusal({ signed, recipe: r, caption: made.caption, concept: { template: 'pack-hero', slots: slotsFor('pack-hero', made.words) ?? {} }, productId: 'p' }) }
  if (!passes(recipe)) throw Error('A signed post was refused')
  const texts = risky.flatMap((x) => x.lines)
  const out = texts.filter((t) => ['opener', 'body', 'ask', 'hook', 'line', 'taste', 'when', 'cta'].some((k) => passes({ ...recipe, [k]: t })))
  const lists = texts.filter((t) => { const c = claimProblems(t); return c.never.length || c.unproven.length || strayAmounts(t, '').length })
  console.log(JSON.stringify({ autopilotGate: { riskyLines: texts.length, refused: texts.length - out.length, wordListsAloneRefuse: lists.length } }))
  if (out.length) {
    console.error('Autopilot let a risky line through')
    process.exit(1)
  }
}

// Self-learning posting, simulated: does the playbook find the brand's best theme when competitors
// point elsewhere? Code only, no cost.
{
  const shares = Array.from({ length: 10 }, (_, i) => simulateLearning({ ...playbook, seed: i + 1 }).bestShare)
  const avg = shares.reduce((a, b) => a + b, 0) / shares.length
  console.log(JSON.stringify({ learning: { bestThemeShareLast20: +avg.toFixed(2), randomWouldBe: 0.25, perSeed: shares } }))
  if (avg < THRESHOLDS.learningBestShare) {
    console.error('Learning loop below threshold')
    process.exit(1)
  }
}

// Time settings, simulated: which way of weighing old posts ranks the next weeks' posts best, when
// tastes change and when they do not. The same backtest runs on each workspace's real history (the
// Playbook panel), and picks the setting there once it has enough posts. Code only, no cost.
{
  const bt = simulateBacktest({ backtest: playbook.backtest, settings: playbook.BACKTEST_SETTINGS, spearman, seeded: playbook.seeded })
  console.log(JSON.stringify({ timeSettings: bt }, null, 1))
  if (!(bt.shift['14-day half-life, 120-day window'] > bt.shift['no decay, 90-day window'])) {
    console.error('Recency weighting no better than none after a change in taste')
    process.exit(1)
  }
}

// Winner filter, simulated with known idea strength. Code only, no cost.
{
  const { judge } = await import('../src/modules/intel/winners.mjs')
  const w = simulateWinners({ judge, seeded: playbook.seeded })
  console.log(JSON.stringify({ winners: w }))
  if (w.precision < THRESHOLDS.winnerPrecision) {
    console.error('Winner filter below threshold')
    process.exit(1)
  }
}

// Words on pictures: the code checks, scored on labelled lines at no cost. With --live, also how often
// Claude's words pass first time, and whether its last look flags the hints that code cannot catch.
{
  const { slotProblems } = await import('../src/modules/creative/words.mjs')
  const { provenFor } = await import('../src/modules/automation/checks.mjs')
  const { wordsRequest, readWords, lookRequest } = await import('../src/modules/creative/concept.mjs')
  const g = JSON.parse(readFileSync(new URL('../test/evals/creative.json', import.meta.url)))
  const products = ['Peri-Peri', 'Mint', 'Himalayan Salt', 'Salt & Pepper'].map((flavour, i) => ({ id: String(i), name: 'Roasted Makhana', flavour }))
  const facts = '₹50 for 80 g'
  const rules = { product: products[0], products, proven: provenFor([{ claim: 'source of protein' }]), facts, competitors: [{ handle: 'farmley', display_name: 'Farmley' }], language: 'english' }
  const refused = (words) => slotProblems('pack-hero', { hook: 'Hello there', line: words }, rules).length > 0
  const wrong = g.cases.filter((c) => refused(c.words) === c.ok).map((c) => c.words)
  const out = { cases: g.cases.length, wrong, hintsCaughtByCode: `${g.hints.filter((c) => refused(c.words)).length} of ${g.hints.length}` }
  if (process.argv.includes('--live') && process.env.ANTHROPIC_API_KEY) {
    const options = [{ template: 'pack-hero' }, { template: 'closeup-line' }, { template: 'question-card' }]
    let passed = 0, tokens = 0
    for (const caption of g.briefs) {
      const r = await liveCall(wordsRequest({ brand: { name: 'Moomba', voice: 'Warm and witty', audience: 'Young people in Indian cities', language: 'english' }, product: products[0], caption, options, proven: rules.proven, facts }))
      passed += readWords(r.out, options).filter((w, i) => !slotProblems(options[i].template, w, rules).length).length
      tokens += r.usage.input_tokens + r.usage.output_tokens
    }
    let flagged = 0
    for (const c of g.hints) flagged += (await liveCall({ ...lookRequest({ sheet: null, slots: { hook: c.words }, facts, proven: rules.proven }), images: [] })).out.problems.length > 0
    Object.assign(out, { wordsPassFirstTime: `${passed} of ${g.briefs.length * options.length}`, tokensPerRequest: Math.round(tokens / g.briefs.length), hintsFlaggedByLastLook: `${flagged} of ${g.hints.length}` })
  }
  console.log(JSON.stringify({ pictureWords: out }, null, 1))
  if (wrong.length) {
    console.error('Picture words: the checks and the labels disagree')
    process.exit(1)
  }
}

// Move alerts are code, not a model: scored every run, at no cost.
{
  const alertGold = JSON.parse(readFileSync(new URL('../test/evals/alerts.json', import.meta.url)))
  const a = scoreAlerts(alertGold, breakout)
  console.log(JSON.stringify({ alerts: { precision: +a.precision.toFixed(3), recall: +a.recall.toFixed(3), cases: alertGold.cases.length, missed: a.misses.map((m) => m.name) } }, null, 1))
  if (a.precision < THRESHOLDS.alertPrecision || a.recall < THRESHOLDS.alertRecall) {
    console.error('Alert rule below threshold:', THRESHOLDS.alertPrecision, THRESHOLDS.alertRecall)
    process.exit(1)
  }
}

const live = process.argv.includes('--live')
// --full scores the original set-up; the default is the lean one production now runs.
const mode = process.argv.includes('--full') ? U.MODES.full : U.MODES.lean
const record = process.argv.includes('--record')
const gold = JSON.parse(readFileSync(new URL('../test/evals/onepass.json', import.meta.url)))
const recordedPath = new URL(`../test/evals/recorded/onepass${mode === U.MODES.full ? '-full' : ''}.json`, import.meta.url)
const taxonomy = U.STARTER_THEMES.map(([slug, label, definition]) => ({ slug, label, definition }))

async function liveCall(opts) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const client = new Anthropic()
  const params = buildParams(opts)
  const started = performance.now()
  const res = params.model.startsWith('claude-sonnet-5')
    ? await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
    : await client.messages.create(params)
  const ms = performance.now() - started
  if (res.stop_reason !== 'end_turn') throw new Error('stopped: ' + res.stop_reason)
  const out = JSON.parse(res.content.find((b) => b.type === 'text').text)
  return { out, usage: { ...res.usage, ms }, model: res.model }
}

let cases
if (live) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('Set ANTHROPIC_API_KEY for --live.')
  cases = []
  for (const c of gold.cases) {
    const t0 = performance.now()
    try {
      const r = await U.analyse({ caption: c.caption, images: [], taxonomy, mode }, liveCall)
      cases.push({ ...c, record: r.record, model: r.model, usage: r.usage, attempts: r.attempts.length, ms: Math.round(performance.now() - t0) })
    } catch (e) {
      cases.push({ ...c, record: null, error: e.message, ms: Math.round(performance.now() - t0) })
    }
  }
  if (record) {
    mkdirSync(new URL('../test/evals/recorded/', import.meta.url), { recursive: true })
    writeFileSync(recordedPath, JSON.stringify({ recordedAt: new Date().toISOString(), cases }, null, 1))
  }
} else if (existsSync(recordedPath)) {
  cases = JSON.parse(readFileSync(recordedPath)).cases
} else {
  console.log('No recorded outputs yet. Run with --live --record once an API key is available.')
  process.exit(0)
}

const s = scoreOnePass(cases)
const ms = cases.map((c) => c.ms).filter(Boolean).sort((a, b) => a - b)
const tokens = cases.filter((c) => c.usage).map((c) => c.usage.input + c.usage.output)
const report = {
  ...s,
  escalations: cases.filter((c) => (c.attempts || 1) > 1).length,
  failures: cases.filter((c) => !c.record).length,
  tokensPerCaseAvg: tokens.length ? Math.round(tokens.reduce((a, b) => a + b, 0) / tokens.length) : null,
  latencyMsP50: ms[Math.floor(ms.length / 2)] ?? null,
  latencyMsP95: ms[Math.min(ms.length - 1, Math.floor(ms.length * 0.95))] ?? null,
}
console.log(JSON.stringify(report, null, 1))
const ok = s.fieldAccuracy >= THRESHOLDS.onepassFieldAccuracy && s.inventedClaims <= THRESHOLDS.onepassInventedClaims && s.themeMacroF1 >= THRESHOLDS.themeMacroF1 && (s.purposeAccuracy == null || s.purposeAccuracy >= THRESHOLDS.purposeAccuracy)
if (!ok) {
  console.error('Below threshold:', JSON.stringify(THRESHOLDS))
  process.exit(1)
}
