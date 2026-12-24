// The gate for autopilot's words. A post is assembled from the signed copy of the lines, and checked again
// the same way before it is scheduled: whatever cannot be rebuilt word for word from that copy is refused.
// There is no list of forbidden words to get past, because there is no way to say anything that is not on
// the list of allowed ones.
import { createHash } from 'node:crypto'
import { claimProblems, brandHosts, hostOf, postChecks, strayAmounts, LINKS, PLACEHOLDER } from '../automation/checks.mjs'
import { flavourWords } from '../creative/words.mjs'
import { label, usable } from '../creative/pick.mjs'
import { TEMPLATES } from '../creative/templates.mjs'
import { LINES, MOMENTS } from './lines.mjs'

const tidy = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim()
const tag = (s) => {
  const t = tidy(s).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('')
  return t && !/^\p{N}+$/u.test(t) ? '#' + t : ''
}

/** Photos autopilot may use: ready ones of these products or of none. A festival setting fits no ordinary day, so it stays out. */
export const photosFor = (assets, products) =>
  assets.filter((a) => usable(a) && a.shot !== 'festival' && (a.productId ? products.some((p) => p.id === a.productId) : !a.shot.startsWith('pack')))
    .map((a) => ({ id: a.id, shot: a.shot, productId: a.productId ?? null })).sort((a, b) => a.id.localeCompare(b.id))

/**
 * What the owner signs: the account, the lines in their language, every name a post may hold, and every
 * picture that may be on it. Someone who may only upload, or only change the logo, changes nothing here.
 */
export function snapshot({ brand = {}, products = [], assets = [], account = null }) {
  const language = LINES[brand.language] ? brand.language : 'english'
  return { account: account && { handle: account.handle, externalId: account.external_id ?? null }, logo: brand.logo_asset_id ?? null, photos: photosFor(assets, products), language, brand: tidy(brand.name), company: tidy(brand.company_line), cta: tidy(brand.cta), products: products.map((p) => ({ id: p.id, name: tidy(p.name), flavour: tidy(p.flavour) })), lines: LINES[language] }
}
const canon = (x) => (Array.isArray(x) ? x.map(canon) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon(x[k])])) : x)
export const signedHash = (signed) => createHash('sha256').update(JSON.stringify(canon(signed))).digest('hex').slice(0, 16)

/**
 * Why these names cannot be signed, in words for the person. The lines were checked when they were
 * written; the names, the company line and the closing line are the workspace's own and go on every post.
 */
export function signProblems(signed) {
  const out = []
  if (!signed.brand) out.push('Add your brand name under Settings > Brand voice.')
  if (!signed.products.length) out.push('Choose at least one product.')
  const look = (what, text) => {
    const c = claimProblems(text)
    const words = [...c.never, ...c.unproven]
    if (words.length) out.push(`${what} says "${words.slice(0, 3).join('", "')}". On autopilot nobody checks a claim, so leave it out.`)
    // A pack size may be part of a name. A price, a percentage or a nutrition amount changes or needs proof.
    const amounts = strayAmounts(text, '').filter((x) => !/^[\d.]+(g|kg|ml)$/.test(x))
    if (amounts.length) out.push(`${what} says "${amounts.slice(0, 3).join('", "')}". Autopilot would repeat a price or an amount for months, so leave it out.`)
    if (PLACEHOLDER.test(text)) out.push(`${what} still has placeholder text.`)
  }
  look('The brand name', signed.brand)
  look('The company line', signed.company)
  look('The call to action', signed.cta)
  for (const p of signed.products) look(`The product "${label(p)}"`, label(p))
  if (signed.cta.length > 200) out.push('The call to action is longer than 200 characters.')
  for (const u of [signed.brand, signed.company, ...signed.products.map(label)].join('\n').match(LINKS) || []) out.push(`A name holds a web address (${u}).`)
  const own = brandHosts({ cta: signed.cta })
  if ([...(signed.cta.match(LINKS) || [])].some((u) => !own.has(hostOf(u.replace(/[.,;!?]+$/, ''))))) out.push('The call to action holds an address Relay cannot read.')
  if (!out.length) {
    // One real post for each product, through the same checks as every post: what can be signed can go out.
    const lines = allowed(signed)
    for (const p of signed.products) {
      const moment = Object.keys(lines.moments).find((m) => suits(m, p))
      const m = lines.moments[moment]
      const r = { product: p.id, moment, opener: m.openers[0], body: m.bodies[0], ask: lines.asks[0], hook: m.hooks[0], line: m.lines[0], taste: lines.flavours[flavourKey(p.flavour, lines.flavours)][0], when: m.when[0], cta: lines.ctas[0] }
      const k = postChecks({ caption: compose(signed, r).caption, limit: 2200, brand: signedFacts(signed) })
      if (!k.pass) out.push(`A post about ${label(p)} would not pass the checks. ${k.problems.join(' ')}`)
    }
  }
  return [...new Set(out)]
}

/** The workspace as the pictures are drawn from it, cut down to what was signed: names, photos and what they show, logo. */
export function signedStudio(s, signed) {
  return {
    ...s,
    brand: { ...s.brand, company_line: signed.company, logo_asset_id: signed.logo },
    products: s.products.flatMap((p) => { const x = signed.products.find((y) => y.id === p.id); return x && p.active !== false ? [{ ...p, name: x.name, flavour: x.flavour }] : [] }),
    assets: s.assets.flatMap((a) => { const x = signed.photos.find((y) => y.id === a.id); return x && usable(a) ? [{ ...a, shot: x.shot, productId: x.productId }] : [] }),
  }
}
/** The account that was signed for, among the workspace's Instagram channels. Never another one. */
export const signedChannel = (signed, channels) => {
  const a = signed?.account
  return (a && channels.filter((c) => (a.externalId && c.external_id ? a.externalId === c.external_id : a.handle === c.handle)).sort((x, y) => (y.status === 'active') - (x.status === 'active'))[0]) || null
}
/** The owner's own words, which the older checks take as known: a pack size in a product's name is no stray claim. */
export const signedFacts = (signed) => ({ cta: signed.cta, facts: [signed.brand, signed.company, signed.cta, ...signed.products.map(label)].join('\n') })

/** The lines still allowed: the signed ones without those struck out. */
export function allowed(signed, off = []) {
  const no = new Set(off)
  const keep = (list) => (list || []).filter((x) => !no.has(x))
  const L = signed.lines
  const moments = {}
  for (const [id, m] of Object.entries(L.moments)) {
    if (!MOMENTS[id]) continue
    const k = Object.fromEntries(['hooks', 'openers', 'lines', 'when', 'bodies'].map((r) => [r, keep(m[r])]))
    if (Object.values(k).every((x) => x.length)) moments[id] = k
  }
  // A greeting needs its three fixed lines and at least one of its texts.
  const festivals = Object.fromEntries(Object.entries(L.festivals).map(([k, [hook, opener, texts, line]]) => [k, [hook, opener, keep(texts), line]]).filter(([, f]) => f[2].length && [f[0], f[1], f[3]].every((x) => !no.has(x))))
  return { moments, ctas: keep(L.ctas), asks: keep(L.asks), flavours: Object.fromEntries(Object.entries(L.flavours).map(([k, x]) => [k, keep(x)])), festivals }
}

export function flavourKey(flavour, flavours) {
  const words = flavourWords(flavour)
  return Object.keys(flavours).find((k) => k !== 'other' && words.includes(k)) || 'other'
}
export const suits = (moment, product) => !(MOMENTS[moment]?.not || []).some((w) => flavourWords(product.flavour).includes(w))

/**
 * The caption and the words for the picture. recipe: { product, moment, opener, body, ask, hook, line,
 * taste, when, cta } or { product, festival, body }, holding the lines themselves.
 */
export function compose(signed, recipe) {
  const product = signed.products.find((p) => p.id === recipe.product)
  if (!product) return null
  const fill = (t) => String(t).replaceAll('{p}', () => label(product)).replaceAll('{b}', () => signed.brand)
  const tags = [...new Set([tag(signed.brand), tag(product.name), tag(product.flavour), '#SnackTime'].filter(Boolean))].slice(0, 4).join(' ')
  if (recipe.festival) {
    const [hook, opener, , line] = signed.lines.festivals[recipe.festival] || []
    if (!hook) return null
    return { caption: [`${fill(opener)}\n${fill(recipe.body)}`, tags].join('\n\n'), words: { hook, line }, medium: 'photo' }
  }
  const r = recipe
  return {
    caption: [fill(r.opener), [fill(r.body), r.ask].filter(Boolean).join(' '), signed.cta, tags].filter(Boolean).join('\n\n'),
    words: { hook: r.hook, line: r.line, taste: r.taste, when: r.when, cta: r.cta },
  }
}

/** The words for one design, or null when this design cannot hold them. */
export function slotsFor(template, words) {
  const t = TEMPLATES[template]
  if (!t) return null
  const size = (x) => [...x].length
  const pick = {
    'pack-hero': { hook: words.hook, line: words.taste || words.line, cta: words.cta },
    'closeup-line': { hook: words.hook, line: words.line },
    'question-card': { hook: words.hook, line: words.cta },
    'carousel-4': { hook: words.hook, line: words.taste, line2: words.when, cta: words.cta },
  }[template]
  if (!pick || (t.question && !/[?？]$/.test(words.hook))) return null
  const out = {}
  for (const [k, s] of Object.entries(t.slots)) {
    const x = pick[k]
    if (x && size(x) <= s.max) out[k] = x
    else if (s.required) return null
  }
  return out
}

/** Whether every line of a recipe is on the signed list, in the part it is used for. */
export function onList(signed, off, recipe) {
  const a = allowed(signed, off)
  const product = signed.products.find((p) => p.id === recipe?.product)
  if (!product) return false
  if (recipe.festival) return Boolean(Object.hasOwn(a.festivals, recipe.festival) && a.festivals[recipe.festival][2].includes(recipe.body))
  const m = Object.hasOwn(a.moments, recipe.moment) ? a.moments[recipe.moment] : null
  return Boolean(m && suits(recipe.moment, product) && m.openers.includes(recipe.opener) && m.bodies.includes(recipe.body) && m.hooks.includes(recipe.hook) && m.lines.includes(recipe.line) && m.when.includes(recipe.when) &&
    a.flavours[flavourKey(product.flavour, a.flavours)]?.includes(recipe.taste) && a.ctas.includes(recipe.cta) && a.asks.includes(recipe.ask))
}

/**
 * The last word before a post may go out. Rebuilds caption and picture words from the signed copy and
 * compares them character for character. concept: the design that was drawn, with its words.
 * Returns null, or why the post is refused.
 */
export function refusal({ signed, off = [], recipe, caption, concept, productId }) {
  if (!signed) return 'Nothing is signed.'
  if (!onList(signed, off, recipe)) return 'It uses a line that is not on the signed list.'
  if (productId !== recipe.product) return 'The picture shows another product.'
  const made = compose(signed, recipe)
  if (!made || made.caption !== caption) return 'The caption is not the one built from the signed lines.'
  const slots = concept && slotsFor(concept.template, made.words)
  const same = slots && Object.keys(slots).length === Object.keys(concept.slots || {}).length && Object.entries(slots).every(([k, x]) => concept.slots[k] === x)
  return same ? null : 'The words on the picture are not the signed ones.'
}
