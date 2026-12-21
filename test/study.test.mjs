// Tests for the post-analysis cost study (study/): token arithmetic against Anthropic's documented
// examples, the lean record's mapping back to the stored shape, scoring, and a full mock run.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { billedImageTokens, resizedSize, callCost, estTextTokens } from '../study/lib/tokens.mjs'
import { checkLean, leanSchema } from '../study/lib/lean.mjs'
import { scoreCase, aggregate, pairedDiff } from '../study/lib/score.mjs'
import { cacheScenarios } from '../study/lib/scale.mjs'

test('image tokens match the examples in Anthropic vision docs (high-resolution tier)', () => {
  assert.equal(billedImageTokens(200, 200), 64)
  assert.equal(billedImageTokens(1092, 1092), 1521)
  assert.equal(billedImageTokens(1920, 1080), 2691)
  assert.equal(billedImageTokens(3840, 2160), 4784)
  assert.deepEqual(resizedSize(1075, 1520, { maxEdge: 1568, maxTokens: 1568 }), [924, 1307])
  // An Instagram 4:5 post: as served, and shrunk by the image service.
  assert.equal(billedImageTokens(1080, 1350), 1911)
  assert.equal(billedImageTokens(1080, 1350, 768), 616)
  assert.equal(billedImageTokens(1080, 1350, 504), 270)
})

test('cache pricing: below the minimum nothing caches, a miss pays the write, a hit the read', () => {
  const plain = callCost({ prefix: 400, rest: 0, output: 0, hit: 1 })
  assert.equal(plain, (400 * 0.1) / 1e6)
  assert.equal(callCost({ prefix: 1000, hit: 0 }), (1000 * 0.125) / 1e6)
  assert.equal(callCost({ prefix: 1000, hit: 1 }), (1000 * 0.01) / 1e6)
  assert.equal(callCost({ prefix: 1000, hit: 1, batch: true }), (1000 * 0.01) / 2e6)
  assert.ok(estTextTokens('दिवाली की शुभकामनाएं') > estTextTokens('Happy Diwali'))
})

const slugs = ['taste', 'offer', 'festival', 'gifting']
const lean = { summary: 'A Diwali hamper offer', format: 'static', hook: 'Diwali hampers are live', hook_type: 'offer', themes: ['gifting', 'festival'], other_label: '', products: ['Peri Peri', 'Peri Peri'], offer: 'bundle', offer_text: 'Combo of 4 at ₹699', cta: 'buy', screen_text: 'Diwali Gift Hampers Combo of 4 at ₹699', people: 'none', setting: 'graphic', festival: 'Diwali', confidence: 8 }

test('lean answers map to the stored record shape', () => {
  const { record, errors } = checkLean(lean, { themeSlugs: slugs })
  assert.deepEqual(errors, [])
  assert.deepEqual(record.themes, [{ slug: 'gifting', confidence: 0.9 }, { slug: 'festival', confidence: 0.75 }])
  assert.equal(record.confidence, 0.8)
  assert.equal(record.on_screen_text, lean.screen_text)
  assert.equal(record.festival_or_event, 'Diwali')
  assert.deepEqual(Object.keys(leanSchema(slugs).properties).length, 15)
  assert.deepEqual(record.products, ['Peri Peri'])
  assert.ok(checkLean({ ...lean, themes: ['nope'] }, { themeSlugs: slugs }).errors.length)
  assert.ok(checkLean({ ...lean, themes: ['other', 'taste'] }, { themeSlugs: slugs }).errors.length)
  assert.ok(checkLean({ ...lean, confidence: 0.8 }, { themeSlugs: slugs }).errors.length)
})

test('scoring: right answers score 1, misses score 0, failures count', () => {
  const gold = { format: ['static'], hook_type: ['offer'], offer: 'bundle', offer_key: '699', cta: 'buy', people: 'none', setting: 'graphic', festival: 'Diwali', festival_alts: ['deepavali'], themes: ['gifting', 'festival', 'offer'], themes_core: ['gifting', 'festival'], screen: 'Diwali Gift Hampers Combo of 4 at ₹699', small: null }
  const good = scoreCase(checkLean(lean, { themeSlugs: slugs }).record, gold)
  assert.equal(Object.values(good.fields).every((x) => x === 1), true)
  assert.equal(good.themeF1, 1)
  assert.equal(good.screenRecall, 1)
  const bad = scoreCase(checkLean({ ...lean, offer: 'none', festival: '', themes: ['taste'] }, { themeSlugs: slugs }).record, gold)
  assert.equal(bad.fields.offer, 0)
  assert.equal(bad.fields.festival, 0)
  assert.equal(bad.themeF1, 0)
  const agg = aggregate([good, bad, scoreCase(null, gold)])
  assert.equal(agg.failures, 1)
  const d = pairedDiff([good, good, good], [good, bad, good], { iters: 200 })
  assert.ok(d.fieldAccuracy.diff > 0)
})

test('cache reuse model is stable and in range', () => {
  const s = cacheScenarios()
  assert.ok(s.moomba.hit > 0.1 && s.moomba.hit < 0.6, String(s.moomba.hit))
  assert.ok(s.brands100SharedPrefix.hit > s.brands100PerWorkspacePrefix.hit)
  assert.deepEqual(cacheScenarios(), s)
})

test('the study runs end to end against the mock model', () => {
  const out = mkdtempSync(join(tmpdir(), 'study-'))
  execFileSync(process.execPath, ['study/run.mjs', '--live', '--mock', '--limit', '24', '--arms', 'current-768,lean-504,lean-text', '--out', out], { stdio: 'pipe' })
  assert.ok(existsSync(join(out, 'REPORT.md')))
  const raw = JSON.parse(readFileSync(join(out, 'raw.json')))
  assert.equal(raw.summary['lean-504'].n, 24)
  assert.ok('lean-504 haiku-only' in raw.summary)
  assert.ok(raw.summary['current-768'].tokens.input > raw.summary['lean-504'].tokens.input)
})
