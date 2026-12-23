// Which product, design and photos a post gets. Code only: every option on the list can be drawn, uses only
// photos and cutouts a person has allowed, and is not a repeat of last week's picture.
import { TEMPLATES, SHOTS } from './templates.mjs'
import { flavourWords } from './words.mjs'
import { norm } from '../automation/checks.mjs'
import { choose, seeded } from '../intel/playbook.mjs'

const DAY = 86400_000
export const REST = { never: 7, avoid: 30 } // days before the same opening photo on the same design may return
export const ENOUGH = 20 // settled posts a design needs before results, not turns, decide

/** Photos Relay may use. A cutout shot needs its approved cutout; the rest need only a readable photo. */
export const usable = (a) => a.status === 'ready' && a.shot && !a.problem && (!SHOTS[a.shot].cutout || a.cutout === 'approved')

const forProduct = (assets, productId) => assets.filter((a) => usable(a) && (a.productId === productId || (a.productId == null && !a.shot.startsWith('pack'))))

/** The files a design would use for this product, or null when a needed one is missing. Newest first. */
function fill(t, pool, turn) {
  const files = {}
  for (const [role, f] of Object.entries(t.files)) {
    const fits = pool.filter((a) => f.shots.includes(a.shot))
    if (!fits.length) {
      if (f.optional) continue
      return null
    }
    // The product's own photo before a shared one; `turn` moves through them so options differ.
    const own = fits.filter((a) => a.productId != null)
    const list = [...own, ...fits.filter((a) => a.productId == null)]
    const n = Math.min(f.max ?? 1, list.length)
    files[role] = Array.from({ length: n }, (_, i) => list[(turn + i) % list.length].id)
  }
  if (t.needsOne && !t.needsOne.some((r) => files[r])) return null
  return files
}
/** The photo a post opens with: the one people would recognise as a repeat. */
export const heroOf = (files) => (files.scene && !files.bowl ? files.scene[0] : files.pack?.[0]) ?? null

/**
 * products: [{ id, name, flavour, active, lastUsed }]; assets: [{ id, productId, shot, status, problem, cutout }];
 * used: [{ template, hero, at, medium }] recent creatives; stats: [{ template, ratio }] settled results.
 * want: { medium, question, productId, caption }. Returns { product, options: [{ template, version, files,
 * hero }], notes: [string] } with up to `n` options, best first, or { reason } when nothing can be drawn.
 */
export function shortlist({ products, assets, used = [], stats = [], want = {}, n = 3, seed = 1, now = new Date() }) {
  const active = products.filter((p) => p.active !== false)
  if (!active.length) return { reason: 'Add your first product with its pack photo, and Relay can make the picture.' }
  const medium = want.medium === 'photo' ? 'photo' : 'carousel'
  const possible = (p, m) =>
    Object.entries(TEMPLATES).filter(([, t]) => t.medium === m && (!t.question || want.question)).flatMap(([id, t]) => {
      const pool = forProduct(assets, p.id)
      const seen = new Set()
      return Array.from({ length: Math.max(1, pool.length) }, (_, turn) => fill(t, pool, turn)).filter((f) => f && !seen.has(JSON.stringify(f)) && seen.add(JSON.stringify(f))).map((files) => ({ template: id, version: t.version, files, hero: heroOf(files) }))
    })
  const drawable = active.map((p) => ({ p, options: [...possible(p, medium), ...possible(p, medium === 'photo' ? 'carousel' : 'photo')] })).filter((x) => x.options.length)
  if (want.productId) {
    const p = active.find((x) => x.id === want.productId)
    if (!p) return { reason: 'That product is no longer active.' }
    if (!drawable.some((x) => x.p === p)) return { reason: `${label(p)} needs an approved pack cutout or a close-up photo first.` }
  }
  if (!drawable.length) return { reason: 'No product has an approved pack cutout or a close-up photo yet.' }
  const said = norm(want.caption || '')
  const named = drawable.filter((x) => x.p.flavour && flavourWords(x.p.flavour).some((w) => ` ${said} `.includes(` ${w} `)))
  const byRest = (list) => [...list].sort((a, b) => (+a.p.lastUsed || 0) - (+b.p.lastUsed || 0) || a.p.id.localeCompare(b.p.id))
  const pickP = want.productId ? drawable.find((x) => x.p.id === want.productId) : named[0] || byRest(drawable)[0]

  const notes = []
  const age = (o) => Math.min(Infinity, ...used.filter((u) => u.template === o.template && u.hero === o.hero).map((u) => (now - u.at) / DAY))
  let pool = pickP.options.filter((o) => age(o) >= REST.never)
  if (!pool.length) {
    pool = pickP.options
    notes.push(`Every ${label(pickP.p)} picture was used in the last ${REST.never} days. New photos will keep the page fresh.`)
  }
  // Designs take turns until each has enough settled posts; then the ones that did better come up more.
  const of = (id) => stats.filter((s) => s.template === id && s.ratio > 0).map((s) => Math.log(Math.max(0.05, s.ratio)))
  const ids = [...new Set(pool.map((o) => o.template))]
  const learned = ids.length > 1 && ids.every((id) => of(id).length >= ENOUGH)
  const normal = seeded(seed)
  const score = new Map()
  if (learned) {
    let left = ids.map((id) => {
      const xs = of(id)
      const mean = xs.reduce((a, b) => a + b, 0) / xs.length
      return { value: id, mean, sd: Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1) / xs.length) }
    })
    for (let i = 0; left.length; i++) {
      const best = choose(left, normal)
      score.set(best.value, i)
      left = left.filter((x) => x !== best)
    }
  } else {
    const turns = (id) => used.filter((u) => u.template === id).length
    ;[...ids].sort((a, b) => turns(a) - turns(b) || a.localeCompare(b)).forEach((id, i) => score.set(id, i))
  }
  const sameMedium = (o) => TEMPLATES[o.template].medium === medium
  const ranked = pool.sort((a, b) => sameMedium(b) - sameMedium(a) || (age(a) < REST.avoid) - (age(b) < REST.avoid) || score.get(a.template) - score.get(b.template))
  // Different designs first, then different photos of the same one.
  const options = []
  for (const pass of [0, 1, 2]) for (const o of ranked) {
    if (options.length >= n || options.includes(o)) continue
    if (pass === 0 && options.some((x) => x.template === o.template)) continue
    if (pass === 1 && options.some((x) => x.template === o.template && x.hero === o.hero)) continue
    options.push(o)
  }
  const got = TEMPLATES[options[0].template].medium
  if (want.medium === 'reel') notes.push(`The plan asked for a reel. Relay made a ${got} instead; you can upload your own reel for this post.`)
  else if (got !== medium) notes.push(`There were not enough photos for a ${medium}, so this is a ${got}.`)
  if (options.length < 2) notes.push(`Only one picture is possible with the ${label(pickP.p)} photos you have. A close-up or a bowl photo adds more.`)
  return { product: pickP.p, options, notes }
}
export const label = (p) => [p.name, p.flavour].filter(Boolean).join(' ')
