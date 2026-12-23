// The lean analysis set-up (default): no colours or language fields, 504 px images, one Haiku retry
// and no Sonnet step. The full set-up stays available behind INTEL_ANALYSIS=full.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

process.env.APP_SECRET ||= randomBytes(32).toString('base64')
process.env.DATABASE_URL ||= 'postgres://unused@127.0.0.1:1/unused'
const U = await import('../src/modules/intel/understand.mjs')
const { buildParams } = await import('../src/modules/ai.mjs')
const { estimateInputTokens, textTokens } = await import('../src/modules/intel/images.mjs')
const { config } = await import('../src/config.mjs')

const taxonomy = U.STARTER_THEMES.map(([slug, label, definition]) => ({ slug, label, definition }))
const slugs = taxonomy.map((t) => t.slug)
const caption = 'This Diwali, gift something healthy. Our makhana hamper has 4 flavours. High in protein! Link in bio.'
const rec = (over = {}) => ({
  summary: 'Diwali hamper of four makhana flavours on a festive table.',
  format_detail: 'product-close-up', hook: 'This Diwali, gift something healthy', hook_type: 'none',
  purpose: 'brand_content',
  purpose_confidence: 0.9,
  themes: [{ slug: 'festival', confidence: 0.9 }], other_label: '', products: ['makhana hamper'], offer: 'none', offer_text: '',
  cta: 'link-in-bio', on_screen_text: '', people: 'none', setting: 'studio', festival_or_event: 'Diwali', claims: ['High in protein'], confidence: 0.9,
  ...over,
})
function png(w, h) {
  const b = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
  b.writeUInt32BE(13, 8)
  b.write('IHDR', 12, 'latin1')
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(h, 20)
  return b
}
const fake = (outs) => {
  const calls = []
  return { calls, call: async (opts) => (calls.push(opts), { out: outs[calls.length - 1], usage: { input_tokens: 100, output_tokens: 20 }, model: opts.tier === 'smart' ? 'claude-sonnet-5-5' : 'claude-haiku-5-5' }) }
}
const lean = U.MODES.lean

describe('lean set-up', () => {
  test('is the default; the full one is a switch away', () => {
    assert.equal(config.intel.analysis, 'lean')
    assert.equal(U.modeOf('lean'), lean)
    assert.equal(U.modeOf('full'), U.MODES.full)
    assert.equal(U.modeOf('anything else'), lean)
    assert.notEqual(lean.version, U.MODES.full.version)
  })
  test('schema and instructions leave out colours and language, keep products and claims', () => {
    const s = U.recordSchema(slugs, lean)
    for (const f of ['colours', 'language']) {
      assert.equal(s.properties[f], undefined)
      assert.ok(!s.required.includes(f))
    }
    for (const f of ['products', 'claims', 'themes', 'hook_type', 'offer']) assert.ok(s.required.includes(f), f)
    const ins = U.instructionsFor(taxonomy, lean)
    assert.doesNotMatch(ins, /colours|language code/)
    assert.match(ins, /claims:/)
    assert.ok(U.recordSchema(slugs).properties.colours, 'the full schema is unchanged')
  })
  test('checked records drop the two fields even if the model sends them', () => {
    const r = U.checkRecord({ ...rec(), colours: ['red'], language: 'en' }, { caption, themeSlugs: slugs, drop: lean.drop })
    assert.deepEqual(r.errors, [])
    assert.equal('colours' in r.record, false)
    assert.equal('language' in r.record, false)
  })
  test('routing: one Haiku retry, never Sonnet', async () => {
    const bad = rec({ themes: [{ slug: 'crypto', confidence: 1 }] })
    const f = fake([bad, bad, rec()])
    await assert.rejects(U.analyse({ caption, images: [], taxonomy, mode: lean }, f.call), /failed checks after one retry/)
    assert.deepEqual(f.calls.map((c) => c.tier), ['fast', 'fast'])
    const g = fake([bad, rec()])
    const ok = await U.analyse({ caption, images: [], taxonomy, mode: lean }, g.call)
    assert.equal(ok.model, 'claude-haiku-5-5')
  })
  test('an unsure but well-formed record is kept with its low confidence (no Sonnet)', async () => {
    const f = fake([rec({ confidence: 0.3 })])
    const r = await U.analyse({ caption, images: [], taxonomy, mode: lean }, f.call)
    assert.equal(f.calls.length, 1)
    assert.equal(r.record.confidence, 0.3)
  })
  test('token budget: a 504 px image post stays under 1,900 input tokens', () => {
    const p = buildParams({ instructions: U.instructionsFor(taxonomy, lean), text: JSON.stringify({ caption }), images: [{ mime: 'image/png', bytes: png(504, 630) }], schema: U.recordSchema(slugs, lean), maxTokens: 400, thinking: 'off' })
    const n = estimateInputTokens(p)
    assert.ok(n <= 1900, `estimated ${n}`)
    assert.ok(textTokens(p.system[0].text) >= 512, 'the instructions are still long enough to cache')
  })
})
