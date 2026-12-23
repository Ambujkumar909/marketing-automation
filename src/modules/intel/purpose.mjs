// What a post is for: a product push, planned brand content, a creator's or customer's post, or a casual
// moment. Haiku answers in the same read that analyses the post (understand.mjs). Posts analysed before this
// existed are sorted from their stored notes, many to one call. A person's own label always wins, and labels
// also show how far the sorting can be trusted.
import { system, tenant } from '../../db.mjs'

export const PURPOSES = {
  brand_push: 'Sells: a product, price, offer or launch is the point of the post, or it asks people to buy.',
  brand_content: 'Planned content by the brand with no direct selling: a recipe, tip, fact, festival post, meme or story.',
  creator: "Made with or by someone outside the brand: a creator collaboration, an influencer, or a customer's post shared again.",
  casual: 'Not marketing: team or office photos, plain greetings, hiring, notices, personal or everyday moments.',
}
export const PURPOSE_KEYS = Object.keys(PURPOSES)
export const PURPOSE_RULES = { batch: 20, captionChars: 280, trustAt: 0.9 }

export const purposeGuide = () => PURPOSE_KEYS.map((k) => `${k} = ${PURPOSES[k]}`).join(' ')

const GIVEAWAY = /\b(give\s?-?away|lucky (winners?|draw)|contest (alert|time|rules)|tag \d+ (friends|people))\b/i
/** A giveaway draws comments with its prize, so its numbers say nothing about the idea. */
export const isGiveaway = (record, caption) => record?.offer === 'giveaway' || GIVEAWAY.test(String(caption ?? ''))

/** The compact, text-only view of a post that the batch sorter judges. */
export function purposeInput({ caption, fields, format }) {
  const f = fields || {}
  const out = { caption: String(caption ?? '').slice(0, PURPOSE_RULES.captionChars), shows: f.summary, type: f.format_detail || String(format || '').toLowerCase() }
  if (f.offer && f.offer !== 'none') out.offer = f.offer
  if (f.cta && f.cta !== 'none') out.cta = f.cta
  if (f.products?.length) out.products = f.products.slice(0, 4)
  if (f.people && f.people !== 'none') out.people = f.people
  if (f.setting) out.setting = f.setting
  if (f.on_screen_text) out.text = f.on_screen_text
  return out
}

// ---------- Posts analysed before purposes existed ----------
const schemaFor = (refs) => ({
  type: 'object',
  properties: {
    posts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { ref: { type: 'string', enum: refs }, purpose: { type: 'string', enum: PURPOSE_KEYS }, confidence: { type: 'number' } },
        required: ['ref', 'purpose', 'confidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['posts'],
  additionalProperties: false,
})

/** Sorts up to PURPOSE_RULES.batch posts in one call. Returns a Map of id → { purpose, confidence, model }. */
export async function sortBatch(posts, call) {
  const refs = new Map(posts.map((p, i) => [`p${i + 1}`, p]))
  const r = await call({
    task: 'intel_purpose',
    tier: 'fast',
    thinking: 'off',
    instructions: `Say what each social post is for. ${purposeGuide()} Judge only from what is supplied. confidence: 0 to 1; go below 0.6 when two answers fit. Answer once for every ref.`,
    text: JSON.stringify([...refs].map(([ref, p]) => ({ ref, ...purposeInput(p) }))),
    schema: schemaFor([...refs.keys()]),
    maxTokens: 60 + posts.length * 40,
    withUsage: true,
  })
  const out = new Map()
  for (const a of Array.isArray(r.out?.posts) ? r.out.posts : []) {
    const p = refs.get(a?.ref)
    if (!p || out.has(p.id) || !PURPOSE_KEYS.includes(a.purpose)) continue
    out.set(p.id, { purpose: a.purpose, confidence: Number.isFinite(a.confidence) ? Math.min(1, Math.max(0, a.confidence)) : 0, model: r.model })
  }
  return out
}

/**
 * One workspace's next batch of unsorted posts. A post the model leaves out would be asked about for ever,
 * so it is stored as an unsure brand post (which is never an example).
 */
export async function sortOlder(sql, orgId, { call, limit = PURPOSE_RULES.batch } = {}) {
  const posts = await tenant(sql, orgId, (tx) => tx`select m.id, m.caption, m.format, u.fields from media_understanding u join media m on m.id = u.media_id
    where u.purpose is null order by m.published_at desc limit ${limit}`)
  if (!posts.length) return 0
  const got = await sortBatch(posts, call)
  if (!got.size) throw new Error('no post in the batch was sorted')
  await tenant(sql, orgId, async (tx) => {
    for (const p of posts) {
      const a = got.get(p.id) || { purpose: 'brand_content', confidence: 0, model: 'none' }
      await tx`update media_understanding set purpose = ${a.purpose}, purpose_confidence = ${a.confidence}, purpose_model = ${a.model} where media_id = ${p.id} and purpose is null`
    }
  })
  return posts.length
}

export const orgsToSort = (sql) => system(sql, (tx) => tx`select distinct u.org_id id from media_understanding u join orgs o on o.id = u.org_id where u.purpose is null and not o.paused`)

// ---------- How far the sorting can be trusted ----------
/**
 * How often the sorting gave the answer a person gave, with the range the true share most likely lies in
 * (Wilson, 95%). The range is what makes a handful of answers useful and stops them from being oversold:
 * 7 of 8 may still mean anything from 53% to 98%. doubtful: even the best case is under the bar.
 */
export function agreement(right, n, bar = PURPOSE_RULES.trustAt) {
  if (!n) return { n: 0, right: 0, low: null, high: null, bar, doubtful: false }
  const z = 1.96
  const p = right / n
  const mid = p + (z * z) / (2 * n)
  const half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  const share = (x) => +Math.min(1, Math.max(0, x / (1 + (z * z) / n))).toFixed(3)
  const high = share(mid + half)
  return { n, right, low: share(mid - half), high, bar, doubtful: high < bar }
}

/** Only posts Relay picked at random count: people correct a post because it is wrong, so corrections alone would make the sorting look worse than it is. */
export async function loadAgreement(tx) {
  const [r] = await tx`select count(*)::int n, count(*) filter (where u.purpose = l.purpose)::int "right"
    from purpose_labels l join media_understanding u on u.media_id = l.media_id where l.sampled and u.purpose is not null`
  return agreement(r.right, r.n)
}
