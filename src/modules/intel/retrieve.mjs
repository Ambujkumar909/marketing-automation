// Hybrid retrieval over one-pass records, and grounded answers on top of it.
// Full-text rank and vector similarity are merged by reciprocal rank fusion after structured
// filters. With no embedding service, full-text alone answers. Answers cite records by short
// references (r1…r8) to save tokens; a citation outside the context is rejected.
import { bad } from '../../http.mjs'
import { toSql } from './embed.mjs'

const STOP = new Set(
  ('a an the and or of to in on for with by at from about as is are was were be been it its this that these those what which who whom how why when where ' +
    'did do does done can could should would will shall may might must our their they them we you your my me i us his her he she rivals rival competitors competitor ' +
    'post posts posted posting last month week year show tell give any all some most more best top ' +
    'kya hai hain ka ki ke ko se mein me aur ya kaise kyun kab')
    .split(/\s+/),
)
export const RRF_K = 60

// Search words from a question: letters and digits only, no stop words, at most 12, each a prefix match.
export function queryTerms(q) {
  const terms = [...new Set((String(q ?? '').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).filter((w) => w.length > 1 && !STOP.has(w)))]
  return terms.slice(0, 12)
}

// Reciprocal rank fusion of ranked id lists. Pure.
export function fuse(lists, k = RRF_K) {
  const score = new Map()
  for (const list of lists) list.forEach((id, i) => score.set(id, (score.get(id) || 0) + 1 / (k + i + 1)))
  return [...score].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([id, s]) => ({ id, score: s }))
}

export function parseFilters(qs) {
  const f = {}
  const get = (k) => (typeof qs.get === 'function' ? qs.get(k) : qs[k])
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (get('account')) {
    if (!uuid.test(get('account'))) throw bad('Unknown account.', { account: 'format' })
    f.account = get('account')
  }
  if (get('kind')) {
    if (!['competitor', 'channel'].includes(get('kind'))) throw bad('kind must be competitor or channel.', { kind: 'choice' })
    f.kind = get('kind')
  }
  if (get('theme')) {
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(get('theme'))) throw bad('Unknown theme.', { theme: 'format' })
    f.theme = get('theme')
  }
  if (get('format')) {
    if (!/^[a-z-]{1,30}$/.test(get('format'))) throw bad('Unknown format.', { format: 'format' })
    f.format = get('format')
  }
  for (const k of ['from', 'to'])
    if (get(k)) {
      const d = new Date(get(k))
      if (isNaN(d)) throw bad(`${k} must be a date.`, { [k]: 'date' })
      f[k] = d
    }
  return f
}

function where(tx, f) {
  return tx`${f.account ? tx`and m.account_id = ${f.account}` : tx``}
    ${f.kind ? tx`and m.account_kind = ${f.kind}` : tx``}
    ${f.format ? tx`and u.fields->>'format_detail' = ${f.format}` : tx``}
    ${f.theme ? tx`and exists (select 1 from media_categories mc join categories c on c.id = mc.category_id where mc.media_id = m.id and c.slug = ${f.theme})` : tx``}
    ${f.from ? tx`and m.published_at >= ${f.from}` : tx``}
    ${f.to ? tx`and m.published_at <= ${f.to}` : tx``}`
}

/** Returns up to k records, best first, each with its fused score and the lists it came from. */
export async function search(tx, { q, filters = {}, k = 8, pool = 50 }, embedder) {
  const terms = queryTerms(q)
  const text = terms.length
    ? await tx`select u.media_id id from media_understanding u join media m on m.id = u.media_id
        where u.search @@ to_tsquery('simple', ${terms.map((t) => t + ':*').join(' | ')}) ${where(tx, filters)}
        order by ts_rank_cd(u.search, to_tsquery('simple', ${terms.map((t) => t + ':*').join(' | ')})) desc, m.published_at desc limit ${pool}`
    : []
  let vector = []
  if (embedder && String(q ?? '').trim()) {
    const e = await embedder.text(q, { kind: 'query' }).catch(() => null)
    if (e) {
      const qv = toSql(e.vec)
      vector =
        e.vec.length === 384
          ? await tx`select e.media_id id from media_embeddings e join media m on m.id = e.media_id join media_understanding u on u.media_id = m.id
              where e.space = 'text' and e.dims = 384 and e.model = ${e.model} ${where(tx, filters)}
              order by (e.vec::halfvec(384)) <=> ${qv}::halfvec(384) limit ${pool}`
          : await tx`select e.media_id id from media_embeddings e join media m on m.id = e.media_id join media_understanding u on u.media_id = m.id
              where e.space = 'text' and e.dims = ${e.vec.length} and e.model = ${e.model} ${where(tx, filters)}
              order by e.vec <=> ${qv}::halfvec limit ${pool}`
    }
  }
  // No search words and no vector (e.g. filters only): newest records that match the filters.
  const recent =
    !terms.length && !vector.length
      ? await tx`select m.id from media m join media_understanding u on u.media_id = m.id where true ${where(tx, filters)}
          order by m.published_at desc limit ${k}`
      : []
  const fused = fuse([text.map((r) => r.id), vector.map((r) => r.id), recent.map((r) => r.id)]).slice(0, k)
  if (!fused.length) return []
  const ids = fused.map((x) => x.id)
  const rows = await tx`select m.id, m.account_kind, m.platform, m.permalink, m.format, m.published_at, m.likes, m.comments, m.interactions,
      coalesce(kc.handle, ch.handle) handle, u.summary, u.fields, u.computed
    from media m join media_understanding u on u.media_id = m.id
    left join competitors kc on m.account_kind = 'competitor' and kc.id = m.account_id
    left join channels ch on m.account_kind = 'channel' and ch.id = m.account_id
    where m.id = any(${ids})`
  const byId = new Map(rows.map((r) => [r.id, r]))
  const inText = new Set(text.map((r) => r.id))
  const inVec = new Set(vector.map((r) => r.id))
  return fused
    .filter((x) => byId.has(x.id))
    .map((x) => ({ ...byId.get(x.id), score: +x.score.toFixed(5), via: [inText.has(x.id) && 'text', inVec.has(x.id) && 'vector'].filter(Boolean) }))
}

// One short line per record for the model: about 100 tokens each, no raw caption.
export function contextLine(ref, r) {
  const f = r.fields || {}
  const c = r.computed || {}
  return JSON.stringify({
    ref,
    who: `${r.account_kind === 'channel' ? 'own' : 'rival'} @${r.handle ?? '?'}`,
    date: new Date(r.published_at).toISOString().slice(0, 10),
    format: f.format_detail,
    summary: r.summary,
    hook: f.hook,
    themes: (f.themes || []).map((t) => t.slug),
    offer: f.offer && f.offer !== 'none' ? f.offer_text || f.offer : undefined,
    cta: f.cta,
    festival: f.festival_or_event || undefined,
    interactions: r.interactions,
    vsUsual: c.engagement?.ratio ?? undefined,
  })
}

const ANSWER_SCHEMA = {
  type: 'object',
  properties: { answer: { type: 'string' }, citations: { type: 'array', items: { type: 'string' } } },
  required: ['answer', 'citations'],
  additionalProperties: false,
}

export function checkAnswer(out, refs) {
  const errors = []
  if (!out || typeof out.answer !== 'string' || !out.answer.trim()) errors.push('empty answer')
  const cites = Array.isArray(out?.citations) ? out.citations : []
  if (!cites.length) errors.push('no citations')
  for (const c of cites) if (!refs.has(c)) errors.push(`citation ${JSON.stringify(c)} is not in the context`)
  const inline = String(out?.answer ?? '').match(/\br\d{1,2}\b/g) || []
  for (const c of inline) if (!refs.has(c)) errors.push(`answer mentions ${c}, which is not in the context`)
  return errors
}

/**
 * Answers a question from retrieved records. Zero tokens when nothing matches. Haiku first;
 * Sonnet once if Haiku's citations fail or `deep` is set (strategy questions).
 */
export async function ask(withTx, { question, filters = {}, deep = false }, deps) {
  // Retrieval runs in a short transaction; the model call happens outside it.
  const records = await withTx((tx) => search(tx, { q: question, filters, k: 8 }, deps.embedder))
  if (!records.length) return { answer: 'No analysed posts match this question yet.', citations: [], records: [], model: null, usage: null }
  const refs = new Map(records.map((r, i) => [`r${i + 1}`, r]))
  const context = [...refs].map(([ref, r]) => contextLine(ref, r)).join('\n')
  const base = {
    task: 'intel_ask',
    instructions:
      'Answer the question using only the records given, one per line. Cite every record you rely on by its ref (r1, r2…) in citations and inline. ' +
      'Say plainly when the records do not answer the question. At most 120 words. Numbers only as given.',
    text: JSON.stringify({ question: String(question).slice(0, 500), records: context }),
    schema: ANSWER_SCHEMA,
    maxTokens: 600,
    thinking: 'off',
    withUsage: true,
  }
  const usage = { input: 0, output: 0 }
  const tiers = deep ? ['smart'] : ['fast', 'smart']
  let lastErrors = []
  for (const tier of tiers) {
    const r = await deps.call({ ...base, tier, maxTokens: tier === 'smart' ? 2500 : base.maxTokens, ...(lastErrors.length ? { text: JSON.stringify({ ...JSON.parse(base.text), previousProblems: lastErrors }) } : {}) })
    usage.input += r.usage?.input_tokens || 0
    usage.output += r.usage?.output_tokens || 0
    lastErrors = checkAnswer(r.out, refs)
    if (!lastErrors.length)
      return {
        answer: r.out.answer,
        citations: [...new Set(r.out.citations)].map((c) => ({ ref: c, id: refs.get(c).id, permalink: refs.get(c).permalink })),
        records: records.map((x, i) => ({ ref: `r${i + 1}`, id: x.id, summary: x.summary, permalink: x.permalink, score: x.score })),
        model: r.model,
        usage,
      }
  }
  const e = new Error('The answer could not be grounded in the captured posts. Try a narrower question.')
  e.ungrounded = lastErrors
  throw e
}
