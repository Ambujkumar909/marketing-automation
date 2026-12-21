// Review checks a post must pass before the calendar policy may approve it on the owner's behalf.
// All code, no model: health or nutrition claims only from approved brand facts, no competitor names,
// not a near-copy of a competitor caption, links only to the brand's own sites, within the platform
// limit, and no placeholder text. A post that fails stays waiting for a person, with the reasons.

const L = '\\p{L}\\p{M}\\p{N}'
const phrases = (list) => new RegExp(`(?<![${L}])(?:${list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|')})(?![${L}])`, 'giu')

export const CLAIMS = phrases([
  'cure', 'cures', 'cured', 'prevents', 'prevent', 'heals', 'heal', 'treats', 'treatment', 'boosts immunity', 'boost immunity', 'immunity booster',
  'immunity', 'weight loss', 'lose weight', 'burns fat', 'fat burning', 'fat burner', 'diabetes', 'diabetic', 'cholesterol', 'blood pressure',
  'detox', 'guaranteed', 'guarantee', '100% safe', 'clinically', 'doctor recommended', 'doctors recommend', 'medicine', 'superfood', 'heart healthy',
  'good for heart', 'gluten free', 'gluten-free', 'sugar free', 'sugar-free', 'no sugar', 'zero sugar', 'no added sugar', 'high protein',
  'protein rich', 'protein-rich', 'low calorie', 'low-calorie', 'low fat', 'zero fat', 'fat free', 'rich in', 'source of', 'healthy', 'healthiest',
  'nutritious', 'vitamin', 'vitamins', 'antioxidant', 'antioxidants', 'fibre', 'fiber', 'calcium', 'iron', 'magnesium', 'omega', 'keto',
  'vegan', 'organic', 'natural', 'chemical free', 'preservative free', 'no preservatives',
])
const PLACEHOLDER = /\[[^\]]{0,40}\]|\{\{|\}\}|\b(lorem ipsum|todo|tbd|xxx|insert (link|name|here))\b/i
const LINKS = /\bhttps?:\/\/[^\s)]+|\bwww\.[^\s)]+|\b(?:[a-z0-9-]+\.)+(?:com|in|net|org|co|io|xyz|shop|store|link|ly|me|app|online|site)\b(?:\/[^\s)]*)?/gi

const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}%]+/gu, ' ').trim()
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

/**
 * caption, limit; brand { facts, cta }; competitors [{ handle, display_name }]; competitorCaptions [string].
 * Returns { pass, problems: [string], passed: [check names] }.
 */
export function postChecks({ caption, limit, brand = {}, competitors = [], competitorCaptions = [] }) {
  const problems = []
  const passed = []
  const text = String(caption ?? '')
  const check = (name, problem) => (problem ? problems.push(problem) : passed.push(name))

  check('length', text.length > limit ? `The caption is ${text.length} characters; the limit is ${limit}.` : !text.trim() ? 'The caption is empty.' : null)
  check('placeholder', PLACEHOLDER.test(text) ? 'The caption still has placeholder text.' : null)

  const facts = norm(brand.facts)
  const unapproved = [...new Set([...text.matchAll(CLAIMS)].map((m) => norm(m[0])))].filter((c) => !facts.includes(c))
  check('claims', unapproved.length ? `Health or nutrition wording that is not in the approved brand facts: ${unapproved.slice(0, 5).join(', ')}.` : null)

  const lower = norm(text)
  const named = []
  for (const k of competitors)
    for (const n of [k.handle, k.display_name].filter((x) => x && String(x).replace(/^@/, '').length >= 4)) {
      const w = norm(String(n).replace(/^@/, '').replace(/[._]/g, ' '))
      if (w && new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(lower)) named.push(String(n))
    }
  check('competitors', named.length ? `Names a competitor: ${[...new Set(named)].slice(0, 3).join(', ')}.` : null)

  const copied = Math.max(0, ...competitorCaptions.map((c) => containment(text, c)))
  check('original', copied >= 0.5 ? `Half or more of the caption matches a competitor's caption word for word (${Math.round(copied * 100)}%).` : null)

  const allowed = brandHosts(brand)
  const links = (text.match(LINKS) || []).map((u) => hostOf(u.replace(/[.,;!?]+$/, ''))).filter(Boolean)
  const foreign = [...new Set(links.filter((h) => ![...allowed].some((a) => h === a || h.endsWith('.' + a))))]
  check('links', foreign.length ? `Links to a site that is not in the brand's facts or call to action: ${foreign.slice(0, 3).join(', ')}.` : null)

  return { pass: !problems.length, problems, passed }
}
