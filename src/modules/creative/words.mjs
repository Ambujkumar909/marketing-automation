// The words on a picture, checked in code before anything is drawn. They come from a model that has read
// competitors' posts, so they are treated as untrusted text: length, claims, amounts, names, links, script.
import { claimProblems, competitorsIn, containment, norm, strayAmounts, LINKS, PLACEHOLDER } from '../automation/checks.mjs'
import { TEMPLATES } from './templates.mjs'

// One flavour, many spellings: a caption for the mint pack may say pudina, one for peri-peri may not.
const SAME = [['mint', 'pudina', 'पुदीना'], ['peri peri', 'periperi', 'piri piri', 'पेरी पेरी'], ['cream onion', 'cream and onion', 'creamy onion'], ['himalayan salt', 'pink salt', 'sendha namak'], ['salt pepper', 'salt and pepper', 'black pepper', 'kali mirch'], ['chocolate', 'choco', 'cocoa', 'चॉकलेट'], ['cheese', 'cheesy'], ['tomato', 'tangy tomato', 'tamatar'], ['caramel'], ['masala', 'मसाला']]
const has = (text, word) => word && new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{M}\\p{N}])`, 'u').test(text)
export function flavourWords(flavour) {
  const f = norm(flavour)
  if (!f) return []
  const group = SAME.find((g) => g.includes(f) || g.includes(f.replace(/ and /g, ' ')))
  return [...new Set([f, ...(group || [])])]
}

/** Other flavours of the brand that the words name although the post is for this product. */
export function wrongFlavours(text, product, products = []) {
  const t = norm(text)
  const own = flavourWords(product?.flavour)
  return products.filter((p) => p.id !== product?.id && p.flavour && !own.some((w) => flavourWords(p.flavour).includes(w)) && flavourWords(p.flavour).some((w) => has(t, w))).map((p) => p.flavour)
}

/**
 * Why these words cannot go on this template, as short reasons a model or a person can act on; empty when
 * they are fine. context: { product, products, proven, facts, competitors, competitorCaptions, language }.
 */
export function slotProblems(template, slots, { product = null, products = [], proven = [], facts = '', competitors = [], competitorCaptions = [], language = 'english' } = {}) {
  const t = TEMPLATES[template]
  const out = []
  for (const k of Object.keys(slots || {})) if (!t.slots[k]) out.push(`"${k}" is not a part of this design`)
  for (const [k, s] of Object.entries(t.slots)) {
    const x = String(slots?.[k] ?? '').trim()
    if (!x) {
      if (s.required) out.push(`the ${k} is missing`)
      continue
    }
    const n = [...x.normalize('NFC')].length
    if (n > s.max) out.push(`the ${k} has ${n} characters and may have ${s.max}`)
    if (/\p{Extended_Pictographic}/u.test(x)) out.push(`the ${k} has an emoji`)
    if (/[#@]\p{L}/u.test(x)) out.push(`the ${k} has a hashtag or a handle`)
    if (/(?:\d[\s-]?){8,}/.test(x)) out.push(`the ${k} has a phone number`)
    if (PLACEHOLDER.test(x)) out.push(`the ${k} has placeholder text`)
    if ((x.match(LINKS) || []).length) out.push(`the ${k} has a link`)
    if (language !== 'hindi' && /\p{Script=Devanagari}/u.test(x)) out.push(`the ${k} is in Hindi script; the brand writes in ${language}`)
  }
  const all = Object.values(slots || {}).join(' \n ')
  if (t.question && slots?.hook && !/[?？]\s*$/.test(String(slots.hook).trim())) out.push('the opening line must be a question ending with "?"')
  const c = claimProblems(all, proven)
  if (c.never.length) out.push(`medical or guarantee wording is not allowed: ${c.never.join(', ')}`)
  if (c.unproven.length) out.push(`claims without an approved proof: ${c.unproven.join(', ')}`)
  const stray = strayAmounts(all, [facts, ...proven].join('\n'))
  if (stray.length) out.push(`amounts that are not in the brand facts: ${stray.join(', ')}`)
  const named = competitorsIn(all, competitors)
  if (named.length) out.push(`names a competitor: ${named.join(', ')}`)
  const wrong = wrongFlavours(all, product, products)
  if (wrong.length) out.push(`names another flavour: ${wrong.join(', ')}`)
  const words = Object.values(slots || {}).map(norm).filter(Boolean)
  if (new Set(words).size < words.length) out.push('the same words appear twice')
  if (competitorCaptions.some((x) => containment(all, x) >= 0.5)) out.push("copies a competitor's words")
  return out
}

const near = (a, b) => {
  if (a === b) return 0
  const d = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let p = d[0]
    d[0] = i
    for (let j = 1; j <= b.length; j++) {
      const q = d[j]
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1))
      p = q
    }
  }
  return d[b.length]
}
/**
 * Compares the words read on a pack with the product's name and flavour. A word that is nearly right
 * ("PAPPER" for "Pepper") is most likely a spelling mistake on the pack picture. Returns [{ read, expected }].
 */
export function packSpelling(packWords, product) {
  const read = norm(packWords).split(' ').filter((w) => w.length >= 4)
  const out = []
  // Each word on the pack answers for one word of the product, so "Peri-Pari" does not pass on its first half.
  const left = norm(`${product?.name || ''} ${product?.flavour || ''}`).split(' ').filter((w) => w.length >= 4 && !(read.includes(w) && read.splice(read.indexOf(w), 1)))
  for (const w of left) {
    const hit = read.find((r) => Math.abs(r.length - w.length) <= 1 && near(r, w) <= (w.length >= 8 ? 2 : 1))
    if (hit) out.push({ read: hit, expected: w })
  }
  return out
}

const LOOKS = { bowl: 'a bowl of the snack', piece: 'loose pieces of the snack', closeup: 'a close-up of the snack', use: 'the snack being enjoyed', occasion: 'the snack in its setting', festival: 'a festive setting' }
/** A description for people who cannot see the picture: what is on it, then its words. */
export function altText({ product, shots = [], words = [] }) {
  const name = [product?.name, product?.flavour].filter(Boolean).join(' ')
  const seen = [...new Set(shots.map((s) => (s?.startsWith('pack') ? `the ${name} pack` : LOOKS[s])).filter(Boolean))]
  const list = seen.length > 1 ? seen.slice(0, -1).join(', ') + ' and ' + seen.at(-1) : seen[0] || name
  const said = words.filter(Boolean).join(' ')
  return `${list[0].toUpperCase()}${list.slice(1)}.${said ? ` Text on the picture: ${said}` : ''}`.slice(0, 1000)
}
