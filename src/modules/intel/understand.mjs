// One-pass analysis: each post is read once by Haiku 5.5 into a fixed record, checked in code,
// escalated to Sonnet 5.5 only when Haiku's answer fails the checks, then stored. The raw files are
// deleted right after (owner's decision). Everything code can compute is computed, not asked.
import { tenant } from '../../db.mjs'
import { captionFeatures, timing, relative } from './features.mjs'
import { toSql } from './embed.mjs'
import { PURPOSE_KEYS, purposeGuide, ClassifierError } from './purpose.mjs'

export const PROMPT_VERSION = 'onepass-2026-12-23'
export const MAX_IMAGES = 2
// Two set-ups, switchable with INTEL_ANALYSIS. "lean" (default, from the cost study): no colours or
// language fields (nothing reads them), images at 504 px, and one Haiku retry with no Sonnet step.
// "full": the original record, 768 px, Sonnet when Haiku fails twice or is unsure. The live study run
// (npm run study -- --live) decides which one stays.
export const MODES = {
  lean: { version: 'onepass-2026-12-23-lean', imageEdge: 504, drop: ['colours', 'language'], escalate: false },
  full: { version: PROMPT_VERSION, imageEdge: 768, drop: [], escalate: true },
}
export const modeOf = (name) => MODES[name] || MODES.lean

export const STARTER_THEMES = [
  ['taste', 'Taste and flavour', 'Flavour, crunch, cravings, taste tests'],
  ['health', 'Health and nutrition', 'Health, nutrition, ingredients, wellbeing'],
  ['protein', 'Protein and fitness', 'Protein, gym, sport, active lifestyle'],
  ['festival', 'Festivals and occasions', 'Diwali, Holi, Rakhi, Eid, Christmas, seasonal moments'],
  ['gifting', 'Gifting', 'Gift boxes, hampers, corporate and festive gifting'],
  ['behind-the-scenes', 'Behind the scenes', 'Making, sourcing, team, factory, founders'],
  ['offer', 'Offers and launches', 'Discounts, bundles, launches, giveaways'],
  ['education', 'Education and tips', 'How-to, facts, comparisons, myths'],
  ['collab', 'Collaborations', 'Creators, influencers, brand partnerships'],
  ['recipe', 'Recipes and usage', 'Recipes, serving ideas, pairings'],
]

const FORMAT = ['static', 'carousel', 'reel', 'ugc', 'recipe', 'meme', 'before-after', 'unboxing', 'talking-head', 'product-close-up']
const HOOK = ['question', 'bold-claim', 'number', 'visual-surprise', 'trend', 'offer', 'none']
const OFFER = ['none', 'discount', 'bundle', 'free-shipping', 'giveaway', 'launch']
const CTA = ['buy', 'link-in-bio', 'comment', 'dm', 'follow', 'save', 'share', 'none']
const PEOPLE = ['none', 'one', 'group']
const SETTING = ['studio', 'kitchen', 'outdoor', 'home', 'store', 'event', 'graphic', 'other']

const str = { type: 'string' }
const en = (values) => ({ type: 'string', enum: values })
const obj = (props) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false })

export function recordSchema(themeSlugs, mode = MODES.full) {
  const schema = obj({
    summary: str,
    format_detail: en(FORMAT),
    hook: str,
    hook_type: en(HOOK),
    themes: { type: 'array', items: obj({ slug: en([...themeSlugs, 'other']), confidence: { type: 'number' } }) },
    other_label: str,
    products: { type: 'array', items: str },
    offer: en(OFFER),
    offer_text: str,
    cta: en(CTA),
    on_screen_text: str,
    colours: { type: 'array', items: str },
    people: en(PEOPLE),
    setting: en(SETTING),
    festival_or_event: str,
    claims: { type: 'array', items: str },
    language: str,
    purpose: en(PURPOSE_KEYS),
    purpose_confidence: { type: 'number' },
    confidence: { type: 'number' },
  })
  for (const f of mode.drop) {
    delete schema.properties[f]
    schema.required = schema.required.filter((x) => x !== f)
  }
  return schema
}

// Fixed instructions: identical for every post of a workspace, so they form the cached prefix.
export function instructionsFor(taxonomy, mode = MODES.full) {
  const lean = mode.drop.includes('colours')
  return [
    'Analyse one social media post from the image(s) and caption supplied. Fill every field of the schema; describe only what is visible or written.',
    'summary: one sentence of at most 30 words saying what the post shows and its angle.',
    'hook: the first words of the caption or the opening visual, at most 12 words. hook_type: the kind of hook, or none.',
    'themes: up to 3 workspace themes that clearly apply, each with confidence 0 to 1. If none fits, use one theme "other" and put a label of at most 3 words in other_label; otherwise other_label is "".',
    'products: product or flavour names shown or written. offer: the commercial offer, if any, with its words in offer_text (else "").',
    'cta: the main call to action. on_screen_text: text visible in the image, at most 20 words, else "".',
    lean
      ? 'people: how many people appear; never identify or describe anyone. setting: where it takes place.'
      : 'colours: up to 3 dominant colours as plain names. people: how many people appear; never identify or describe anyone. setting: where it takes place.',
    'festival_or_event: the festival, holiday or event named or shown, else "".',
    `purpose: what the post is for. ${purposeGuide()} Consider whether the product is shown, whether it asks people to buy, whether a partner is tagged, and whether it looks designed or snapped. purpose_confidence: 0 to 1; go below 0.6 when two purposes fit.`,
    'claims: health, nutrition or benefit claims, copied word for word from the caption or on-screen text, at most 3; never paraphrase or infer one.',
    lean ? 'confidence: 0 to 1, how sure you are of the whole record.' : 'language: the caption language code, such as en, hi or hinglish. confidence: 0 to 1, how sure you are of the whole record.',
    'Workspace themes (slug: meaning):',
    ...taxonomy.map((t) => `- ${t.slug}: ${t.definition || t.label}`),
  ].join('\n')
}

const words = (s) => String(s ?? '').trim().split(/\s+/).filter(Boolean)
const capWords = (s, n) => words(s).slice(0, n).join(' ')
const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
const clamp01 = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0)

/**
 * Checks a model's record in code. Returns { record, errors }: soft problems (length) are fixed,
 * hard problems (unknown theme, a claim not found word for word, malformed values) are errors,
 * which send the post to one retry and then to the larger model.
 */
export function checkRecord(raw, { caption = '', themeSlugs = [], drop = [] } = {}) {
  const errors = []
  if (!raw || typeof raw !== 'object') return { record: null, errors: ['not an object'] }
  const pick = (v, list, name) => {
    if (list.includes(v)) return v
    errors.push(`${name} is not one of the allowed values`)
    return list.at(-1)
  }
  const allowed = new Set([...themeSlugs, 'other'])
  const seen = new Set()
  const themes = []
  for (const t of Array.isArray(raw.themes) ? raw.themes : []) {
    if (!t || !allowed.has(t.slug)) {
      errors.push(`unknown theme ${JSON.stringify(t?.slug)}`)
      continue
    }
    if (seen.has(t.slug)) continue
    seen.add(t.slug)
    if (!Number.isFinite(t.confidence) || t.confidence < 0 || t.confidence > 1) errors.push(`theme ${t.slug} has an invalid confidence`)
    themes.push({ slug: t.slug, confidence: clamp01(t.confidence) })
  }
  if (themes.length > 3) errors.push('more than 3 themes')
  if (!themes.length) errors.push('no theme')
  if (themes.some((t) => t.slug === 'other') && themes.length > 1) errors.push('"other" mixed with real themes')
  const onScreen = capWords(raw.on_screen_text, 20)
  const source = norm(caption + ' ' + onScreen)
  const claims = []
  for (const c of Array.isArray(raw.claims) ? raw.claims : []) {
    const n = norm(c)
    if (!n) continue
    if (!source.includes(n)) errors.push(`claim not found word for word: ${JSON.stringify(String(c).slice(0, 80))}`)
    else claims.push(String(c).trim())
  }
  if (claims.length > 3) errors.push('more than 3 claims')
  if (!Number.isFinite(raw.confidence) || raw.confidence < 0 || raw.confidence > 1) errors.push('confidence must be between 0 and 1')
  if (!Number.isFinite(raw.purpose_confidence) || raw.purpose_confidence < 0 || raw.purpose_confidence > 1) errors.push('purpose_confidence must be between 0 and 1')
  const summary = capWords(raw.summary, 30)
  if (!summary) errors.push('empty summary')
  const record = {
    summary,
    format_detail: pick(raw.format_detail, FORMAT, 'format_detail'),
    hook: capWords(raw.hook, 12),
    hook_type: pick(raw.hook_type, HOOK, 'hook_type'),
    themes: themes.slice(0, 3),
    other_label: themes.some((t) => t.slug === 'other') ? capWords(raw.other_label, 3).toLowerCase() : '',
    products: [...new Set((Array.isArray(raw.products) ? raw.products : []).map((p) => String(p).trim()).filter(Boolean))].slice(0, 10),
    offer: pick(raw.offer, OFFER, 'offer'),
    offer_text: capWords(raw.offer_text, 20),
    cta: pick(raw.cta, CTA, 'cta'),
    on_screen_text: onScreen,
    colours: (Array.isArray(raw.colours) ? raw.colours : []).map((c) => String(c).trim().toLowerCase()).filter(Boolean).slice(0, 3),
    people: pick(raw.people, PEOPLE, 'people'),
    setting: pick(raw.setting, SETTING, 'setting'),
    festival_or_event: capWords(raw.festival_or_event, 6),
    claims: claims.slice(0, 3),
    language: String(raw.language ?? '').trim().toLowerCase().slice(0, 12),
    purpose: pick(raw.purpose, PURPOSE_KEYS, 'purpose'),
    purpose_confidence: clamp01(raw.purpose_confidence),
    confidence: clamp01(raw.confidence),
  }
  for (const f of drop) delete record[f]
  return { record, errors }
}

// The compact text that full-text search and the embedding use. No raw caption.
export function searchText(record, computed, taxonomy) {
  const label = (slug) => taxonomy.find((t) => t.slug === slug)?.label || slug
  return [
    record.summary,
    record.hook && `hook: ${record.hook}`,
    record.themes.map((t) => (t.slug === 'other' ? record.other_label : label(t.slug))).join(', '),
    record.products.join(', '),
    record.offer !== 'none' && `${record.offer} ${record.offer_text}`,
    record.on_screen_text,
    record.festival_or_event,
    record.format_detail,
    computed?.caption?.hashtags?.map((h) => '#' + h).join(' '),
  ]
    .filter(Boolean)
    .join(' | ')
    .slice(0, 1200)
}

/**
 * Runs the routing: Haiku with thinking off; on failed checks one Haiku retry told what failed;
 * then Sonnet once if checks still fail or confidence is below 0.5. Throws if Sonnet also fails,
 * so the job retries later. `call` is ai.complete bound to the workspace (injected for tests).
 */
export async function analyse({ caption, images, taxonomy, mode = MODES.full }, call) {
  const themeSlugs = taxonomy.map((t) => t.slug)
  const base = {
    task: 'intel_onepass',
    instructions: instructionsFor(taxonomy, mode),
    text: JSON.stringify({ caption: String(caption ?? '').slice(0, 2200) }),
    images,
    schema: recordSchema(themeSlugs, mode),
    maxTokens: 400,
    thinking: 'off',
    withUsage: true,
  }
  const usage = { input: 0, output: 0, cacheRead: 0 }
  const add = (u) => {
    usage.input += u?.input_tokens || 0
    usage.output += u?.output_tokens || 0
    usage.cacheRead += u?.cache_read_input_tokens || 0
  }
  const attempts = []
  const run = async (tier, problems) => {
    const text = problems ? JSON.stringify({ caption: String(caption ?? '').slice(0, 2200), previousProblems: problems.slice(0, 5) }) : base.text
    const r = await call({ ...base, text, tier, maxTokens: tier === 'smart' ? 600 : 400 })
    add(r.usage)
    const checked = checkRecord(r.out, { caption, themeSlugs, drop: mode.drop })
    attempts.push({ model: r.model, errors: checked.errors.length })
    return { ...checked, model: r.model }
  }
  const good = (x) => !x.errors.length && x.record.confidence >= 0.5
  let r = await run('fast')
  if (good(r)) return { record: r.record, model: r.model, usage, attempts }
  if (r.errors.length) {
    r = await run('fast', r.errors)
    if (good(r)) return { record: r.record, model: r.model, usage, attempts }
  }
  if (!mode.escalate) {
    // Lean: no Sonnet. An unsure but well-formed record is kept with its low confidence; one that
    // still fails the checks is not stored, and the job tries again later.
    if (!r.errors.length) return { record: r.record, model: r.model, usage, attempts }
    throw new Error(`analysis failed checks after one retry: ${r.errors.slice(0, 3).join('; ')}`)
  }
  r = await run('smart', r.errors.length ? r.errors : null)
  if (r.errors.length) throw new Error(`analysis failed checks after escalation: ${r.errors.slice(0, 3).join('; ')}`)
  return { record: r.record, model: r.model, usage, attempts }
}

export async function ensureTaxonomy(tx, orgId) {
  let rows = await tx`select slug, label, definition from categories where facet = 'theme' and status = 'active' order by created_at, slug`
  if (!rows.length) {
    for (const [slug, label, definition] of STARTER_THEMES)
      await tx`insert into categories ${tx({ org_id: orgId, slug, label, definition, facet: 'theme', source: 'starter' })} on conflict (org_id, slug) do nothing`
    rows = await tx`select slug, label, definition from categories where facet = 'theme' and status = 'active' order by created_at, slug`
  }
  return rows
}

/**
 * Job handler. deps: { call(opts) → { out, usage, model }, embedder, resize?(file, maxEdge), mode?, classifier? }.
 * Reads the post and its retained files, analyses once, stores the record, categories and
 * embedding, then deletes the raw files when the workspace says so.
 */
export async function processUnderstand(sql, job, deps) {
  const ctx = await tenant(sql, job.org_id, async (tx) => {
    const [m] = await tx`select m.id, m.account_id, m.caption, m.format, m.product_type, m.published_at, m.engagement,
        o.timezone, o.delete_after_analysis, o.purpose_classifier,
        exists (select 1 from media_understanding u where u.media_id = m.id) done
      from media m join orgs o on o.id = m.org_id where m.id = ${job.ref_id}`
    if (!m) return null
    const files = await tx`select role, position, mime, bytes from media_assets where media_id = ${m.id} and expires_at > now()
      order by (role = 'image') desc, position limit ${MAX_IMAGES}`
    const baseline = await tx`select engagement from media where account_id = ${m.account_id} and id <> ${m.id}
      and engagement is not null order by published_at desc limit 30`
    const taxonomy = await ensureTaxonomy(tx, job.org_id)
    return { m, files, baseline: baseline.map((b) => b.engagement), taxonomy }
  })
  if (!ctx) return { skipped: 'gone' }
  if (ctx.m.done) return { skipped: 'already analysed' }
  const { m, taxonomy } = ctx
  if (!ctx.files.length && !String(m.caption || '').trim()) return { skipped: 'nothing to analyse' }

  const images = []
  const mode = deps.mode || MODES.full
  for (const f of ctx.files) images.push(deps.resize ? await deps.resize(f, mode.imageEdge) : { mime: f.mime, bytes: f.bytes })
  const computed = {
    caption: captionFeatures(m.caption),
    timing: timing(m.published_at, m.timezone),
    engagement: relative(m.engagement, ctx.baseline),
    format: m.format,
    productType: m.product_type,
    images: images.length,
  }
  const result = await analyse({ caption: m.caption, images, taxonomy, mode }, deps.call)
  // Haiku's purpose, unless this workspace has switched to Jev; if Jev cannot answer, Haiku's stands.
  let purpose = { purpose: result.record.purpose, confidence: result.record.purpose_confidence, model: result.model }
  if (m.purpose_classifier === 'jev' && deps.classifier)
    purpose = await deps.classifier.purpose({ caption: m.caption, format: m.format, fields: result.record }).catch((e) => {
      if (!(e instanceof ClassifierError)) throw e
      return purpose
    })
  const text = searchText(result.record, computed, taxonomy)
  const emb = deps.embedder ? await deps.embedder.text(text, { kind: 'passage' }).catch(() => null) : null
  // The opening gets its own small embedding for the hook lab (local model, no tokens).
  const hookEmb = deps.embedder && result.record.hook ? await deps.embedder.text(result.record.hook, { kind: 'passage' }).catch(() => null) : null

  await tenant(sql, job.org_id, async (tx) => {
    await tx`insert into media_understanding ${tx({
      media_id: m.id,
      org_id: job.org_id,
      summary: result.record.summary,
      fields: tx.json(result.record),
      computed: tx.json(computed),
      search_text: text,
      confidence: result.record.confidence,
      purpose: purpose.purpose,
      purpose_confidence: purpose.confidence,
      purpose_model: purpose.model,
      model: result.model,
      prompt_version: mode.version,
      input_tokens: result.usage.input,
      output_tokens: result.usage.output,
      attempts: result.attempts.length,
    })} on conflict (media_id) do update set summary = excluded.summary, fields = excluded.fields, computed = excluded.computed,
        search_text = excluded.search_text, confidence = excluded.confidence, model = excluded.model, prompt_version = excluded.prompt_version,
        input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens, attempts = excluded.attempts, created_at = now(),
        purpose = excluded.purpose, purpose_confidence = excluded.purpose_confidence, purpose_model = excluded.purpose_model`
    await tx`delete from media_categories where media_id = ${m.id} and method = 'model'`
    for (const t of result.record.themes.filter((t) => t.slug !== 'other')) {
      const [c] = await tx`select id from categories where slug = ${t.slug}`
      if (c) await tx`insert into media_categories ${tx({ media_id: m.id, category_id: c.id, org_id: job.org_id, confidence: t.confidence, method: 'model' })}
        on conflict (media_id, category_id) do update set confidence = excluded.confidence, method = 'model', assigned_at = now()`
    }
    if (emb)
      await tx`insert into media_embeddings (media_id, org_id, space, model, dims, vec)
        values (${m.id}, ${job.org_id}, 'text', ${emb.model}, ${emb.vec.length}, ${toSql(emb.vec)}::halfvec)
        on conflict (media_id, space) do update set model = excluded.model, dims = excluded.dims, vec = excluded.vec, created_at = now()`
    if (hookEmb)
      await tx`insert into media_embeddings (media_id, org_id, space, model, dims, vec)
        values (${m.id}, ${job.org_id}, 'hook', ${hookEmb.model}, ${hookEmb.vec.length}, ${toSql(hookEmb.vec)}::halfvec)
        on conflict (media_id, space) do update set model = excluded.model, dims = excluded.dims, vec = excluded.vec, created_at = now()`
    if (m.delete_after_analysis) await tx`delete from media_assets where media_id = ${m.id}`
  })
  return { model: result.model, attempts: result.attempts, usage: result.usage, embedded: Boolean(emb), deletedFiles: m.delete_after_analysis ? ctx.files.length : 0 }
}
