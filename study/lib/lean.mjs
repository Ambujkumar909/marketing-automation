// The "lean" one-pass record: the same analysis with every field that no Relay feature reads removed,
// shorter caps on free text, themes as a ranked list instead of per-theme decimals, and the post type
// passed in (code already knows it) instead of guessed. checkLean() maps the answer back to the exact
// record shape understand.mjs stores, so alerts, gaps, retrieval and the UI read it unchanged.
//
// Kept: products, because search reads it (searchText in understand.mjs puts product and flavour names
// into the search text; the raw caption is not there).
// Dropped: colours and language, which nothing reads (language is computable in code if ever needed),
// and claims. Claims feed only the record checks and the invented-claims test: no screen, alert or
// answer shows them. The cost of keeping them is a few output tokens plus the check most likely to
// fail (a claim must match the caption word for word), and every failed check is a retry and possibly
// a Sonnet call. The trade-off: Relay keeps no list of competitors' health claims. If a feature ever
// needs one (say, a claims watch), add the field back with that feature and its own test.

const FORMAT = ['static', 'carousel', 'reel', 'ugc', 'recipe', 'meme', 'before-after', 'unboxing', 'talking-head', 'product-close-up']
const HOOK = ['question', 'bold-claim', 'number', 'visual-surprise', 'trend', 'offer', 'none']
const OFFER = ['none', 'discount', 'bundle', 'free-shipping', 'giveaway', 'launch']
const CTA = ['buy', 'link-in-bio', 'comment', 'dm', 'follow', 'save', 'share', 'none']
const PEOPLE = ['none', 'one', 'group']
const SETTING = ['studio', 'kitchen', 'outdoor', 'home', 'store', 'event', 'graphic', 'other']

const str = { type: 'string' }
const en = (values) => ({ type: 'string', enum: values })
const obj = (props) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false })

export const LEAN_VERSION = 'lean-2026-12-21'

export function leanSchema(themeSlugs) {
  return obj({
    summary: str,
    format: en(FORMAT),
    hook: str,
    hook_type: en(HOOK),
    themes: { type: 'array', items: en([...themeSlugs, 'other']) },
    other_label: str,
    products: { type: 'array', items: str },
    offer: en(OFFER),
    offer_text: str,
    cta: en(CTA),
    screen_text: str,
    people: en(PEOPLE),
    setting: en(SETTING),
    festival: str,
    confidence: { type: 'integer' },
  })
}

export function leanInstructions(taxonomy) {
  return [
    'Analyse one social media post from its image(s), post type and caption. Describe only what is visible or written.',
    'summary: one sentence, at most 20 words, on what the post shows and its angle.',
    'hook: the opening words or visual, at most 10 words; hook_type: its kind, or none.',
    'themes: 1 to 3 workspace themes that clearly apply, most relevant first. If none fits, give only "other" and a label of at most 3 words in other_label; otherwise other_label is "".',
    'products: product or flavour names shown or written.',
    'offer: the commercial offer, with its exact words (amount, price, code, end date) in offer_text, else "".',
    'cta: the main call to action. screen_text: text visible in the image, at most 15 words, else "".',
    'people: how many people appear; never identify anyone. setting: where it takes place.',
    'festival: the festival, holiday or event named or shown, else "".',
    'confidence: 0 to 10, how sure you are of the whole record. If there is no image, fill visual fields from the caption alone and give at most 5.',
    'Workspace themes (slug: meaning):',
    ...taxonomy.map((t) => `- ${t.slug}: ${t.definition || t.label}`),
  ].join('\n')
}

const TYPE = { IMAGE: 'image post', CAROUSEL_ALBUM: 'carousel', VIDEO: 'reel (cover image)' }
export const leanText = (caption, mediaType, hasImage) =>
  JSON.stringify({ type: (TYPE[mediaType] || 'post') + (hasImage ? '' : ', image not supplied'), caption: String(caption ?? '').slice(0, 2200) })

const words = (s) => String(s ?? '').trim().split(/\s+/).filter(Boolean)
const capWords = (s, n) => words(s).slice(0, n).join(' ')
const RANK_CONFIDENCE = [0.9, 0.75, 0.6] // stored per theme; all above GAP_RULES.minConfidence (0.5)

/** Checks a lean answer and returns { record, errors } in understand.mjs's stored shape. */
export function checkLean(raw, { themeSlugs = [] } = {}) {
  const errors = []
  if (!raw || typeof raw !== 'object') return { record: null, errors: ['not an object'] }
  const pick = (v, list, name) => (list.includes(v) ? v : (errors.push(`${name} is not one of the allowed values`), list.at(-1)))
  const allowed = new Set([...themeSlugs, 'other'])
  const slugs = []
  for (const s of Array.isArray(raw.themes) ? raw.themes : []) {
    if (!allowed.has(s)) errors.push(`unknown theme ${JSON.stringify(s)}`)
    else if (!slugs.includes(s)) slugs.push(s)
  }
  if (!slugs.length) errors.push('no theme')
  if (slugs.length > 3) errors.push('more than 3 themes')
  if (slugs.includes('other') && slugs.length > 1) errors.push('"other" mixed with real themes')
  if (!Number.isInteger(raw.confidence) || raw.confidence < 0 || raw.confidence > 10) errors.push('confidence must be 0 to 10')
  const summary = capWords(raw.summary, 30)
  if (!summary) errors.push('empty summary')
  const themes = slugs.slice(0, 3).map((slug, i) => ({ slug, confidence: RANK_CONFIDENCE[i] }))
  return {
    record: {
      summary,
      format_detail: pick(raw.format, FORMAT, 'format'),
      hook: capWords(raw.hook, 12),
      hook_type: pick(raw.hook_type, HOOK, 'hook_type'),
      themes,
      other_label: slugs.includes('other') ? capWords(raw.other_label, 3).toLowerCase() : '',
      products: [...new Set((Array.isArray(raw.products) ? raw.products : []).map((p) => String(p).trim()).filter(Boolean))].slice(0, 10),
      offer: pick(raw.offer, OFFER, 'offer'),
      offer_text: capWords(raw.offer_text, 20),
      cta: pick(raw.cta, CTA, 'cta'),
      on_screen_text: capWords(raw.screen_text, 20),
      colours: [],
      people: pick(raw.people, PEOPLE, 'people'),
      setting: pick(raw.setting, SETTING, 'setting'),
      festival_or_event: capWords(raw.festival, 6),
      claims: [],
      language: '',
      confidence: Number.isInteger(raw.confidence) ? Math.min(10, Math.max(0, raw.confidence)) / 10 : 0,
    },
    errors,
  }
}
