// Hook lab: how a draft's opening compares with past openings, in code, at zero tokens.
//  - Hook type, from the draft's text (question, number, offer, none), against how each type did
//    across analysed posts (median engagement relative to each post's own account).
//  - The 20 analysed posts whose opening is nearest to the draft's (each post's hook has its own
//    embedding, made locally when the post is analysed), and their median relative
//    engagement as a predicted lift. The prediction is shown only after it passes its own backtest on
//    the workspace's posts: Spearman correlation of 0.3 or more over at least 30 posts. Until then the
//    neighbours are shown as examples, never as a forecast.
import { cosine } from './embed.mjs'
import { median } from './features.mjs'

export const HOOK_RULES = { chars: 125, k: 20, minSpearman: 0.3, minPosts: 30, maxBacktest: 400 }

const OFFER = /(\d+\s?%|\bsale\b|\boff\b|\bfree\b|\bdiscount\b|\bdeal\b|\bbuy\s?1\b|\bbogo\b|\bgiveaway\b|\blaunch(ed|ing)?\b|\bnew\b(?!\s+year)|\bcode\b)/i
const QUESTION = /^(how|what|when|where|why|which|who|can|do|does|did|is|are|ever|kya|kaise|kab|kahan|kyu|kyun|क्या|कैसे|कब|कहाँ|क्यों)\b/iu
const NUMBER = /(\d|\b(one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|lakh|crore)\b)/i

export const opening = (caption, chars = HOOK_RULES.chars) => String(caption ?? '').trim().split(/\n/)[0].slice(0, chars).trim()

/** The kinds of hook that text alone can show. Visual hooks need the image, which a draft may not have yet. */
export function hookType(caption) {
  const h = opening(caption)
  if (!h) return 'none'
  if (h.includes('?') || QUESTION.test(h)) return 'question'
  if (OFFER.test(h)) return 'offer'
  if (NUMBER.test(h)) return 'number'
  return 'none'
}

function ranks(xs) {
  const idx = xs.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0])
  const r = new Array(xs.length)
  for (let i = 0; i < idx.length; ) {
    let j = i
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1
    i = j + 1
  }
  return r
}

/** Spearman's rank correlation, ties given their average rank. null when undefined. */
export function spearman(a, b) {
  if (a.length !== b.length || a.length < 3) return null
  const ra = ranks(a)
  const rb = ranks(b)
  const ma = ra.reduce((s, x) => s + x, 0) / ra.length
  const mb = rb.reduce((s, x) => s + x, 0) / rb.length
  let num = 0,
    da = 0,
    db = 0
  for (let i = 0; i < ra.length; i++) {
    num += (ra[i] - ma) * (rb[i] - mb)
    da += (ra[i] - ma) ** 2
    db += (rb[i] - mb) ** 2
  }
  return da && db ? +(num / Math.sqrt(da * db)).toFixed(3) : null
}

/** The k items nearest to vec, as [{ item, sim }]. */
export function nearest(vec, items, k = HOOK_RULES.k, skip = null) {
  return items
    .filter((x) => x !== skip)
    .map((item) => ({ item, sim: cosine(vec, item.vec) }))
    .sort((a, b) => b.sim - a.sim)
    .slice(0, k)
}

/** Leave-one-out backtest: predict each post's ratio from its k nearest others, then Spearman. */
export function backtest(items, rules = HOOK_RULES) {
  const pool = items.filter((x) => Number.isFinite(x.ratio) && x.vec?.length).slice(0, rules.maxBacktest)
  if (pool.length < rules.minPosts) return { spearman: null, n: pool.length, passes: false }
  const pred = pool.map((x) => median(nearest(x.vec, pool, rules.k, x).map((n) => n.item.ratio)))
  const rho = spearman(pred, pool.map((x) => x.ratio))
  return { spearman: rho, n: pool.length, passes: rho != null && rho >= rules.minSpearman }
}

/** Median relative engagement per hook type (all analysed posts with a ratio). */
export function typeStats(records) {
  const by = new Map()
  for (const r of records) if (Number.isFinite(r.ratio)) by.set(r.hookType || 'none', [...(by.get(r.hookType || 'none') || []), r.ratio])
  return [...by].map(([hookType, xs]) => ({ hookType, median: +median(xs).toFixed(2), n: xs.length })).sort((a, b) => b.median - a.median)
}

/**
 * Scores a draft inside the workspace transaction. embedder may be null (no embedding service):
 * then only the hook-type comparison is returned.
 */
export async function hookLab(tx, { caption }, embedder, rules = HOOK_RULES) {
  const hook = opening(caption, rules.chars)
  const type = hookType(caption)
  const rows = await tx`select m.id, m.account_kind, coalesce(k.handle, c.handle) handle, u.fields->>'hook' hook, u.fields->>'hook_type' hook_type,
      case when u.verdict is null then (u.computed->'engagement'->>'ratio')::float else u.ratio::float end ratio, e.vec::text v, e.model emb_model
    from media_understanding u join media m on m.id = u.media_id
    left join media_embeddings e on e.media_id = m.id and e.space = 'hook'
    left join competitors k on m.account_kind = 'competitor' and k.id = m.account_id
    left join channels c on m.account_kind = 'channel' and c.id = m.account_id
    where m.published_at > now() - interval '365 days' and u.verdict is distinct from 'casual'
    order by m.published_at desc limit ${rules.maxBacktest}`
  const records = rows.map((r) => ({ ...r, hookType: r.hook_type, vec: r.v ? r.v.slice(1, -1).split(',').map(Number) : null }))
  const out = { hook, hookType: type, typeStats: typeStats(records), neighbours: [], prediction: null, quality: null }
  if (!hook || !embedder) return out
  const e = await embedder.text(hook, { kind: 'passage' }).catch(() => null)
  if (!e) return out
  const usable = records.filter((r) => r.vec?.length === e.vec.length && (!r.emb_model || r.emb_model === e.model))
  const near = nearest(e.vec, usable.filter((r) => Number.isFinite(r.ratio)), rules.k)
  out.neighbours = near.slice(0, 8).map(({ item, sim }) => ({ id: item.id, handle: item.handle, kind: item.account_kind, hook: item.hook, ratio: item.ratio, similarity: +sim.toFixed(3) }))
  out.quality = backtest(usable, rules)
  if (out.quality.passes && near.length >= Math.min(rules.k, 10)) out.prediction = { lift: +median(near.map((n) => n.item.ratio)).toFixed(2), basedOn: near.length }
  return out
}
