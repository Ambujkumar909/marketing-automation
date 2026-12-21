// Token and price arithmetic for the study.
//
// Image tokens are exact: Anthropic's vision docs (read 21 Dec 2026) bill one token per 28 x 28 patch,
// ceil(w/28) x ceil(h/28), after resizing to the model's limits. Haiku 5.5 and Sonnet 5.5 are in the
// high-resolution tier (Claude 4.7 and later): long edge 2,576 px, 4,784 tokens. The repository's
// images.mjs still uses the old width x height / 750 formula with a 1,568 px cap, so its budgets are off.
//
// Text tokens can only be estimated offline: Claude's tokenizer is not public, and the token-counting
// endpoint needs an API key. The live run (--live) records the API's own usage numbers instead.

export const PRICES = {
  source: 'https://platform.claude.com/docs/en/about-claude/pricing (read 21 Dec 2026), prompts under 100K tokens',
  'claude-haiku-5-5': { input: 0.1, write5m: 0.125, write1h: 0.2, read: 0.01, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, write5m: 2.5, write1h: 4, read: 0.1, output: 10 },
  batchDiscount: 0.5,
  minCacheable: { 'claude-haiku-5-5': 512, 'claude-sonnet-5-5': 512 },
}
export const USD_INR = 85 // only used to print rupees; change if it moves

export const HIGH_RES = { maxEdge: 2576, maxTokens: 4784 }
export const imageTokensExact = (w, h) => Math.ceil(w / 28) * Math.ceil(h / 28)

function roundTiesToEven(v) {
  const f = Math.floor(v)
  return v - f !== 0.5 ? Math.round(v) : f % 2 === 0 ? f : f + 1
}

/** Anthropic's reference resize (vision-coordinates docs): the size the API scales an image to. */
export function resizedSize(width, height, { maxEdge, maxTokens } = HIGH_RES) {
  const fits = (w, h) => Math.ceil(w / 28) * 28 <= maxEdge && Math.ceil(h / 28) * 28 <= maxEdge && imageTokensExact(w, h) <= maxTokens
  if (fits(width, height)) return [width, height]
  if (height > width) {
    const [h, w] = resizedSize(height, width, { maxEdge, maxTokens })
    return [w, h]
  }
  const ar = width / height
  let lo = 1
  let hi = width
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (fits(mid, Math.max(roundTiesToEven(mid / ar), 1))) lo = mid
    else hi = mid
  }
  return [lo, Math.max(roundTiesToEven(lo / ar), 1)]
}

/** Billed tokens for an image of w x h after the client shrinks it to longEdge (Pillow thumbnail rounding). */
export function billedImageTokens(w, h, longEdge = null) {
  let W = w
  let H = h
  if (longEdge && Math.max(w, h) > longEdge) {
    const s = longEdge / Math.max(w, h)
    W = Math.max(1, Math.round(w * s))
    H = Math.max(1, Math.round(h * s))
  }
  const [rw, rh] = resizedSize(W, H)
  return imageTokensExact(rw, rh)
}

/** Rough text estimate: ~3.8 Latin characters a token, Devanagari ~1.8, emoji ~1.5 tokens each. */
export function estTextTokens(s) {
  let latin = 0
  let deva = 0
  let emoji = 0
  for (const ch of String(s ?? '')) {
    if (/\p{Extended_Pictographic}/u.test(ch)) emoji++
    else if (/[\u0900-\u097F]/.test(ch)) deva++
    else latin++
  }
  return Math.ceil(latin / 3.8 + deva / 1.8 + emoji * 1.5)
}

/**
 * Dollars for one call from its token parts. prefix = cacheable system-prompt tokens; hit = share of
 * calls that read the prefix from cache (0 to 1). With cache_control a miss is a 1.25x write when the
 * prefix reaches the model's minimum; below it nothing caches and the prefix is plain input.
 */
export function callCost({ model = 'claude-haiku-5-5', prefix = 0, rest = 0, output = 0, hit = 0, cacheControl = true, batch = false }) {
  const p = PRICES[model]
  const cacheable = cacheControl && prefix >= PRICES.minCacheable[model]
  const prefixCost = cacheable ? prefix * (hit * p.read + (1 - hit) * p.write5m) : prefix * p.input
  const usd = (prefixCost + rest * p.input + output * p.output) / 1e6
  return batch ? usd * PRICES.batchDiscount : usd
}

/** Dollars for a call from the API's own usage object. */
export function usageCost(u, model = 'claude-haiku-5-5', batch = false) {
  const p = PRICES[model.startsWith('claude-sonnet') ? 'claude-sonnet-5-5' : 'claude-haiku-5-5']
  const usd = ((u.input_tokens || 0) * p.input + (u.cache_creation_input_tokens || 0) * p.write5m + (u.cache_read_input_tokens || 0) * p.read + (u.output_tokens || 0) * p.output) / 1e6
  return batch ? usd * PRICES.batchDiscount : usd
}
