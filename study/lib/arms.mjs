// The strategies compared. Each arm turns one case into one or more Claude calls through a `call`
// function, so the same code runs against the live API, the Batch API or the plumbing mock.
// "current" arms reuse the production code (understand.mjs, ai.mjs buildParams) unchanged.
import { readFileSync } from 'node:fs'
import { checkLean, leanInstructions, leanSchema, leanText } from './lean.mjs'

export const IMG_DIR = new URL('../dataset/img/', import.meta.url)

export function loadImages(c, size, max = 2) {
  if (size == null) return []
  return c.images.slice(0, max).map((im) => ({ mime: 'image/jpeg', bytes: readFileSync(new URL(`${size}/${im.name}`, IMG_DIR)), ...im }))
}

/**
 * call(opts) -> { out, usage, model, ms, stop } where opts are ai.buildParams options.
 * Every arm returns { record, calls: [{ model, usage, ms, tier }] }; record is null when checks fail
 * after every escalation (counted as a failure, as production would retry the job later).
 */
export function makeArms({ U, taxonomy }) {
  const themeSlugs = taxonomy.map((t) => t.slug)
  const leanBase = { task: 'study_lean', instructions: leanInstructions(taxonomy), schema: leanSchema(themeSlugs), maxTokens: 300, thinking: 'off' }

  // Production routing, written once for the lean record: Haiku; one retry told what failed; Sonnet
  // when checks still fail or confidence < 0.5.
  async function leanRouted(c, images, call) {
    const calls = []
    const attempts = []
    const text = leanText(c.caption, c.media_type, images.length > 0)
    const run = async (tier, problems) => {
      const t = problems ? JSON.stringify({ ...JSON.parse(text), previousProblems: problems.slice(0, 5) }) : text
      const r = await call({ ...leanBase, text: t, images, tier, maxTokens: tier === 'smart' ? 450 : 300 })
      calls.push({ model: r.model, usage: r.usage, ms: r.ms, tier })
      const checked = checkLean(r.out, { themeSlugs })
      attempts.push({ tier, errors: checked.errors, record: checked.record })
      return checked
    }
    const good = (x) => !x.errors.length && x.record.confidence >= 0.5
    let r = await run('fast')
    if (good(r)) return { record: r.record, calls, attempts }
    if (r.errors.length) {
      r = await run('fast', r.errors)
      if (good(r)) return { record: r.record, calls, attempts }
    }
    r = await run('smart', r.errors.length ? r.errors : null)
    return { record: r.errors.length ? null : r.record, calls, attempts }
  }

  async function currentRouted(c, images, call) {
    const calls = []
    const attempts = []
    const wrapped = async (opts) => {
      const r = await call(opts)
      calls.push({ model: r.model, usage: r.usage, ms: r.ms, tier: opts.tier })
      const checked = U.checkRecord(r.out, { caption: c.caption, themeSlugs })
      attempts.push({ tier: opts.tier, errors: checked.errors, record: checked.record })
      return r
    }
    try {
      const r = await U.analyse({ caption: c.caption, images, taxonomy }, wrapped)
      return { record: r.record, calls, attempts }
    } catch {
      return { record: null, calls, attempts }
    }
  }

  // One call, no routing: the first stage of a cascade, and the Sonnet reference.
  async function leanSingle(c, images, call) {
    const r = await call({ ...leanBase, text: leanText(c.caption, c.media_type, images.length > 0), images, tier: 'fast' })
    const checked = checkLean(r.out, { themeSlugs })
    return { record: checked.errors.length ? null : checked.record, rawConfidence: r.out?.confidence, calls: [{ model: r.model, usage: r.usage, ms: r.ms, tier: 'fast' }] }
  }
  async function sonnetSingle(c, images, call) {
    const r = await call({ task: 'study_ref', instructions: U.instructionsFor(taxonomy), text: JSON.stringify({ caption: c.caption }), images, schema: U.recordSchema(themeSlugs), maxTokens: 600, tier: 'smart' })
    const checked = U.checkRecord(r.out, { caption: c.caption, themeSlugs })
    return { record: checked.record, checkErrors: checked.errors.length, calls: [{ model: r.model, usage: r.usage, ms: r.ms, tier: 'smart' }] }
  }

  return {
    'current-768': { about: 'Production today with the image service on: full record, up to 2 images at 768 px, Haiku then Sonnet on failure', size: '768', run: currentRouted },
    'lean-768': { about: 'Lean record, up to 2 images at 768 px, same routing', size: '768', run: leanRouted },
    'lean-504': { about: 'Lean record, up to 2 images at 504 px, same routing', size: '504', run: leanRouted },
    'lean-392': { about: 'Lean record, up to 2 images at 392 px, same routing', size: '392', run: leanRouted },
    'lean-text': { about: 'Lean record from caption and post type only (first stage of a text-first cascade)', size: null, run: leanSingle },
    'sonnet-ref': { about: 'Reference ceiling: Sonnet 5.5, full record, 768 px, one call', size: '768', run: sonnetSingle },
  }
}

/**
 * The same run under a "Haiku only" policy: no Sonnet escalation, low confidence alone is accepted,
 * a post whose Haiku answers still fail the checks after the retry counts as failed. Derived from the
 * recorded attempts, so it costs no extra calls.
 */
export function haikuOnly(r) {
  if (!r.attempts) return null
  const fast = r.attempts.filter((a) => a.tier === 'fast')
  const last = fast.at(-1)
  return { ...r, record: last && !last.errors.length ? last.record : null, calls: r.calls.filter((c) => c.tier === 'fast') }
}

// Offline output estimate: the answer a perfect model would give for this case, serialised compactly.
const SUMMARY = 'A flat-design creative from a snack brand showing the product with bold headline text and a clear message for followers'
export function idealRecord(c, schema) {
  const g = c.gold
  const words = (n) => SUMMARY.split(' ').slice(0, n).join(' ')
  const hook = c.caption.split(/\s+/).slice(0, 8).join(' ')
  const offerText = g.offer === 'none' ? '' : g.screen.split(' ').slice(0, 8).join(' ')
  if (schema === 'lean')
    return {
      summary: words(18), format: g.format[0], hook, hook_type: g.hook_type?.[0] || 'none', themes: g.themes, other_label: g.themes.includes('other') ? 'availability' : '', products: ['Makhana', 'Peri Peri'],
      offer: g.offer, offer_text: offerText, cta: g.cta || 'none', screen_text: g.screen.split(' ').slice(0, 15).join(' '), people: g.people || 'none', setting: g.setting || 'graphic',
      festival: g.festival, confidence: 8,
    }
  return {
    summary: words(24), format_detail: g.format[0], hook, hook_type: g.hook_type?.[0] || 'none', themes: g.themes.map((slug) => ({ slug, confidence: 0.85 })),
    other_label: g.themes.includes('other') ? 'availability' : '', products: ['Makhana', 'Peri Peri'], offer: g.offer, offer_text: offerText, cta: g.cta || 'none',
    on_screen_text: g.screen.split(' ').slice(0, 20).join(' '), colours: ['yellow', 'white', 'orange'], people: g.people || 'none', setting: g.setting || 'graphic',
    festival_or_event: g.festival, claims: g.themes.includes('protein') ? ['Roasted, not fried'] : [], language: 'en', confidence: 0.85,
  }
}
