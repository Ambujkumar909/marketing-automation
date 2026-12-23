// Review checks a post must pass before the calendar policy may approve it on the owner's behalf.
// All code, no model: health, nutrition and purity claims only with an approved proof, no competitor names,
// not a near-copy of a competitor caption, links only to the brand's own sites, within the platform
// limit, and no placeholder text. A post that fails stays waiting for a person, with the reasons.

const L = '\\p{L}\\p{M}\\p{N}'
// A phrase ending in * also matches longer words: "digest*" finds digestion and digestive.
const phrases = (list) => new RegExp(`(?<![${L}])(?:${[...list].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s\\u2010-\\u2015-]+').replace(/'/g, "['\u2019]").replace(/\\\*$/, '[\\p{L}\\p{M}]*')).join('|')})(?![${L}])`, 'giu')

// Never allowed, whatever the proof: a food may not claim to treat, cure or prevent anything.
export const NEVER = phrases([
  'cure', 'cures', 'cured', 'prevents', 'prevent', 'heals', 'heal', 'cancer', 'disease*', 'reduces bp', 'lowers bp', 'controls bp', 'high bp', 'lose the kilos', 'lose kilos', 'shed kilos', 'slimming', 'slim down', 'treats disease', 'treatment', 'boosts immunity', 'boost immunity', 'immunity booster',
  'immunity', 'weight loss', 'lose weight', 'burns fat', 'fat burning', 'fat burner', 'diabetes', 'diabetic', 'cholesterol', 'blood pressure',
  'detox', 'guaranteed', 'guarantee', '100% safe', 'clinically', 'doctor*', 'sugar level*', 'blood sugar', 'medicine', 'heart healthy', 'good for heart', 'good for your heart', 'good for the heart',
  'ilaj', 'wajan ghatane', 'vajan ghatane', 'wajan kam', 'vajan kam', 'इलाज', 'दवा', 'वजन घटाने', 'वज़न घटाने', 'वजन कम', 'वज़न कम', 'इम्यूनिटी', 'रोग प्रतिरोधक',
])
// Allowed only when an approved claim with proof says so. Includes the words FSSAI restricts on food.
export const PROVE = phrases([
  'superfood', 'superfoods', 'gluten free', 'gluten-free', 'sugar free', 'sugar-free', 'no sugar', 'zero sugar', 'no added sugar', 'high protein', 'protein rich', 'protein-rich', 'protein packed', 'protein-packed', 'protein',
  'low calorie', 'low-calorie', 'calories', 'calorie', 'low fat', 'zero fat', 'fat free', 'rich in', 'source of', 'healthy', 'healthier', 'healthiest', 'health', 'guilt', 'guiltless',
  'nutritious', 'nutrition', 'nutritional', 'nutrient', 'nutrients', 'wholesome', 'digest*', 'gut', 'stomach', 'tummy', 'good for you', 'immun*', 'fit', 'fitness', 'gym', 'diet', 'dieting', 'wellness', 'energy', 'energetic', 'stamina', 'strength', 'metabolism', 'low gi', 'glycemic', 'clean eating', 'clean label', 'light on', 'trans fat', 'cholesterol free', 'vitamin', 'vitamins', 'antioxidant', 'antioxidants', 'fibre', 'fiber', 'calcium', 'iron', 'magnesium', 'omega', 'keto',
  'vegan', 'organic', 'natural', 'naturally', 'all natural', 'chemical*', 'artificial*', 'no added', 'ingredient*', 'additive*', 'adulterat*', 'maida', 'nature', "nature's", 'eco friendly', 'sustainabl*', 'ethical*', 'preservative free', 'no preservatives', 'no palm oil', 'pure', 'purest', 'purity', 'fresh', 'freshest', 'freshness',
  'authentic', 'genuine', 'home made', 'homemade', '100%', 'number one', 'number 1', 'no 1', 'no. 1', 'no.1', '#1', "india's best", 'best in india', "world's best", 'best in the world', 'best makhana', 'the best', 'award winning',
  'sehat', 'sehatmand', 'shudh', 'shuddh', 'taaza', 'poushtik', 'सेहत', 'सेहतमंद', 'शुद्ध', 'ताज़ा', 'ताजा', 'प्राकृतिक', 'पौष्टिक', 'प्रोटीन', 'हेल्दी',
])
export const PLACEHOLDER = /\[[^\]]{0,40}\]|\{\{|\}\}|\b(lorem ipsum|todo|tbd|xxx|insert (link|name|here))\b/i
export const LINKS = /\bhttps?:\/\/[^\s)]+|\bwww\.[^\s)]+|\b(?:[a-z0-9-]+\.)+(?:com|in|net|org|co|io|xyz|shop|store|link|ly|me|app|online|site)\b(?:\/[^\s)]*)?/gi

export const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}%]+/gu, ' ').trim()
const tokens = (s) => norm(s).split(' ').filter(Boolean)

export function shingles(text, n = 5) {
  const t = tokens(text)
  const out = new Set()
  for (let i = 0; i + n <= t.length; i++) out.add(t.slice(i, i + n).join(' '))
  return out
}

/** Share of the post's 5-word runs that also appear in the other caption (0 when the post is too short). */
export function containment(post, other, n = 5) {
  const a = shingles(post, n)
  if (!a.size) return 0
  const b = shingles(other, n)
  let common = 0
  for (const x of a) if (b.has(x)) common++
  return common / a.size
}

export function hostOf(u) {
  try {
    return new URL(/^https?:/i.test(u) ? u : 'https://' + u).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

/** Hosts the brand itself names in its call to action and approved facts. */
export function brandHosts(brand) {
  const out = new Set()
  for (const u of String((brand?.cta || '') + ' ' + (brand?.facts || '')).match(LINKS) || []) {
    const h = hostOf(u.replace(/[.,;!?]+$/, ''))
    if (h) out.add(h)
  }
  return out
}

/** Approved claims that hold for this post: not run out, and for its product (or, unknown, one it names). */
export function provenFor(claims, { productId = null, text = '', today = new Date().toISOString().slice(0, 10) } = {}) {
  const t = norm(text)
  return claims.filter((c) => (!c.expires_on || String(c.expires_on).slice(0, 10) >= today) && (!c.product_id || (productId ? c.product_id === productId : c.flavour && t.includes(norm(c.flavour))))).map((c) => c.claim)
}

/** Claim wording in the text that may not be used: { never, unproven }. proven: approved claim texts. */
export function claimProblems(text, proven = []) {
  const found = (re) => [...new Set([...String(text ?? '').normalize('NFC').matchAll(re)].map((m) => norm(m[0])))]
  const ok = proven.map((p) => ` ${norm(p)} `)
  return { never: found(NEVER), unproven: found(PROVE).filter((c) => !ok.some((p) => p.includes(` ${c} `))) }
}

// Amounts and prices in one spelling: "7 g", "7gm" and "7g" are one thing, and so are "Rs 99" and "₹99".
const UNIT = { gm: 'g', gms: 'g', gram: 'g', grams: 'g', calories: 'kcal', calorie: 'kcal', cal: 'kcal', percent: '%', rs: '₹', inr: '₹', rupees: '₹' }
const AMOUNT = /(?:(₹|(?<!\p{L})rs\.?|(?<!\p{L})inr)\s?)?(?<![\d.])(\d+(?:\.\d+)?)\s?(%|(?:percent|rupees|kg|gms|gm|grams|gram|g|mg|ml|kcal|calories|calorie|cal)(?!\p{L}))?/gu
// "Buy 2 get 1" is a price too, and so is "B1G1".
const DEAL = /(?<!\p{L})(?:buy\s+\S{1,5}\s+get\s+\S{1,5}|b\d\s?g\d|bogo|half\s+price)(?!\p{L})/gu
const deals = (s) => (norm(s).match(DEAL) || [])
const amounts = (s) =>
  [...deals(s), ...[...String(s ?? '').toLowerCase().replace(/(\d),(?=\d)/g, '$1').matchAll(AMOUNT)]
    .map(([, money, n, unit]) => (money || UNIT[unit] === '₹' ? '₹' + Number(n) : unit ? Number(n) + (UNIT[unit] || unit) : null))
    .filter(Boolean)]
/** Prices, percentages, weights and nutrition amounts in the text that the facts do not state. */
export function strayAmounts(text, facts, { nutritionOnly = false } = {}) {
  const known = new Set(amounts(facts))
  return [...new Set(amounts(text))].filter((x) => !known.has(x) && (!nutritionOnly || /\d(g|mg|kcal)$/.test(x)))
}

/** Competitors the text names, by handle or by name. */
export function competitorsIn(text, competitors = []) {
  const lower = norm(text)
  const named = []
  for (const k of competitors)
    for (const n of [k.handle, k.display_name].filter((x) => x && String(x).replace(/^@/, '').length >= 4)) {
      const w = norm(String(n).replace(/^@/, '').replace(/[._]/g, ' '))
      if (w && new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(lower)) named.push(String(n))
    }
  return [...new Set(named)]
}

/**
 * caption, limit; picture: the words on the picture and its description, checked like the caption;
 * proven: approved claims (provenFor); brand { facts, cta }; competitors [{ handle, display_name }]; competitorCaptions [string].
 * Returns { pass, problems: [string], passed: [check names] }.
 */
export function postChecks({ caption, picture = '', limit, brand = {}, proven = [], competitors = [], competitorCaptions = [] }) {
  const problems = []
  const passed = []
  const text = String(caption ?? '')
  const check = (name, problem) => (problem ? problems.push(problem) : passed.push(name))

  check('length', text.length > limit ? `The caption is ${text.length} characters; the limit is ${limit}.` : !text.trim() ? 'The caption is empty.' : null)
  check('placeholder', PLACEHOLDER.test(text) ? 'The caption still has placeholder text.' : null)

  const all = picture ? text + '\n' + picture : text
  const c = claimProblems(all, proven)
  const stray = strayAmounts(all, [brand.facts, ...proven].join('\n'), { nutritionOnly: true })
  check('claims', c.never.length || c.unproven.length || stray.length
    ? [c.never.length ? `Medical or guarantee wording that a food may not use: ${c.never.slice(0, 5).join(', ')}.` : '', c.unproven.length ? `Claims without an approved proof: ${c.unproven.slice(0, 5).join(', ')}.` : '', stray.length ? `Amounts that are not in the brand facts: ${stray.slice(0, 5).join(', ')}.` : ''].filter(Boolean).join(' ')
    : null)

  const named = competitorsIn(all, competitors)
  check('competitors', named.length ? `Names a competitor: ${named.slice(0, 3).join(', ')}.` : null)

  const copied = Math.max(0, ...competitorCaptions.map((c) => Math.max(containment(text, c), picture ? containment(picture, c) : 0)))
  check('original', copied >= 0.5 ? `Half or more of the caption matches a competitor's caption word for word (${Math.round(copied * 100)}%).` : null)

  const allowed = brandHosts(brand)
  const links = (all.match(LINKS) || []).map((u) => hostOf(u.replace(/[.,;!?]+$/, ''))).filter(Boolean)
  const foreign = [...new Set(links.filter((h) => ![...allowed].some((a) => h === a || h.endsWith('.' + a))))]
  check('links', foreign.length ? `Links to a site that is not in the brand's facts or call to action: ${foreign.slice(0, 3).join(', ')}.` : null)

  return { pass: !problems.length, problems, passed }
}
