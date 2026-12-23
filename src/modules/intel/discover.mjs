// Weekly category discovery. Posts the one-pass analysis could not place ("other") are grouped by one
// Sonnet 5.5 call a week, only when there are enough of them. A proposal becomes a candidate; it is
// promoted to an active theme only when the next weekly run proposes it again with enough posts from
// at least two accounts. Promotion re-labels similar "other" posts by embedding, and from then on the
// one-pass analysis offers the new theme itself. The owner can approve, retire or restore any theme.
import { tenant } from '../../db.mjs'
import { audit } from '../audit.mjs'
import { cosine, fromSql, mean, normalize, toSql } from './embed.mjs'

export const DISCOVER = {
  everyDays: 7,
  windowDays: 28,
  maxPosts: 40, // about 40 tokens a line: the call stays near 2.5k input tokens
  minPosts: 6,
  minAccounts: 2,
  maxProposals: 3,
  runsToPromote: 2,
  minSimilarity: 0.8,
  maxActive: 32, // one anchor slot each in the category view
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Fixed slots on a sphere (Fibonacci lattice): slot i of n is always the same point, so a theme never moves. */
export function anchorSlot(i, n = DISCOVER.maxActive) {
  const y = 1 - (2 * (i + 0.5)) / n
  const r = Math.sqrt(1 - y * y)
  const phi = i * Math.PI * (3 - Math.sqrt(5))
  return [+(r * Math.cos(phi)).toFixed(4), +y.toFixed(4), +(r * Math.sin(phi)).toFixed(4)]
}

/** The first slot not taken by an existing anchor. */
export function freeSlot(taken, n = DISCOVER.maxActive) {
  const near = (a, b) => a && b && Math.abs(a[0] - b[0]) < 1e-3 && Math.abs(a[1] - b[1]) < 1e-3 && Math.abs(a[2] - b[2]) < 1e-3
  for (let i = 0; i < n; i++) {
    const p = anchorSlot(i, n)
    if (!taken.some((t) => near(t, p))) return p
  }
  return null
}

/** Gives every theme without an anchor the next free slot, oldest first. */
export async function assignAnchors(tx) {
  const rows = await tx`select id, anchor from categories where facet = 'theme' order by created_at, slug`
  const taken = rows.filter((r) => r.anchor).map((r) => r.anchor)
  for (const r of rows.filter((r) => !r.anchor)) {
    const a = freeSlot(taken)
    if (!a) break
    taken.push(a)
    await tx`update categories set anchor = ${a}::real[] where id = ${r.id}`
  }
}

export const discoverSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['themes'],
  properties: {
    themes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['slug', 'label', 'definition', 'refs'],
        properties: { slug: { type: 'string' }, label: { type: 'string' }, definition: { type: 'string' }, refs: { type: 'array', items: { type: 'string' } } },
      },
    },
  },
}

export function discoverInstructions(existing) {
  return [
    'These social media posts did not fit any of the workspace themes. Propose at most 3 new themes that each group several of them.',
    'A theme is a recurring content subject, not a format or a single product. Do not propose a theme that overlaps an existing one.',
    'slug: lowercase words joined by hyphens, at most 3 words. label: at most 4 words. definition: at most 15 words.',
    'refs: the ref of every post that belongs to the theme. Leave out posts that fit no proposal. Return an empty list if no group is clear.',
    'Existing themes (slug: meaning):',
    ...existing.map((t) => `- ${t.slug}: ${t.definition || t.label}`),
  ].join('\n')
}

/** One compact line per post: ref, account, the model's own short label for it, and its summary. */
export const postLine = (p, i) => `p${i + 1} | @${p.handle} | ${String(p.other_label || '').slice(0, 40)} | ${String(p.summary || '').slice(0, 220)}`

/**
 * Checks proposals in code. refs: Map ref → { id, accountId }. Drops anything malformed, anything that
 * repeats an existing theme (by slug or label), unknown refs, and groups too small or from one account.
 */
export function checkProposals(out, refs, existing, rules = DISCOVER) {
  const kept = []
  const problems = []
  const slugs = new Set(existing.map((t) => t.slug))
  const labels = new Set(existing.map((t) => norm(t.label)))
  for (const t of Array.isArray(out?.themes) ? out.themes.slice(0, rules.maxProposals) : []) {
    const slug = String(t?.slug || '').trim()
    const label = String(t?.label || '').trim().slice(0, 80)
    if (!SLUG.test(slug) || slug.split('-').length > 4) {
      problems.push(`bad slug ${JSON.stringify(slug)}`)
      continue
    }
    if (slug === 'other' || slugs.has(slug) || labels.has(norm(label)) || !label) {
      problems.push(`repeats an existing theme: ${slug}`)
      continue
    }
    const members = [...new Set((Array.isArray(t.refs) ? t.refs : []).map(String))].filter((r) => refs.has(r))
    const accounts = new Set(members.map((r) => refs.get(r).accountId)).size
    if (members.length < rules.minPosts || accounts < rules.minAccounts) {
      problems.push(`${slug}: ${members.length} posts from ${accounts} accounts`)
      continue
    }
    slugs.add(slug)
    labels.add(norm(label))
    kept.push({ slug, label, definition: String(t.definition || '').trim().slice(0, 200), mediaIds: members.map((r) => refs.get(r).id) })
  }
  return { kept, problems }
}

/**
 * Mean of member embeddings, then every "other" post at least as close to it as the members are to
 * each other (leave-one-out: each member against the mean of the rest, so members do not set the bar
 * by being part of the mean themselves), and never below minSimilarity.
 */
export function relabelBar(vectors, minSimilarity = DISCOVER.minSimilarity) {
  if (vectors.length < 2) return null
  let floor = Infinity
  for (let i = 0; i < vectors.length; i++) {
    const rest = normalize(mean(vectors.filter((_, j) => j !== i)))
    floor = Math.min(floor, cosine(normalize(vectors[i]), rest))
  }
  return Math.max(minSimilarity, floor)
}

export async function relabel(tx, orgId, category, memberIds, rules = DISCOVER) {
  const vecs = await tx`select media_id, vec::text v from media_embeddings where media_id = any(${memberIds}::uuid[]) and space = 'text'`
  if (vecs.length < 2) return 0
  const vectors = vecs.map((r) => fromSql(r.v))
  const centroid = normalize(mean(vectors))
  const c = toSql(centroid)
  await tx`update categories set centroid = ${c}::halfvec where id = ${category.id}`
  for (const id of memberIds)
    await tx`insert into media_categories ${tx({ media_id: id, category_id: category.id, org_id: orgId, confidence: 0.8, method: 'model' })}
      on conflict (media_id, category_id) do nothing`
  const bar = relabelBar(vectors, rules.minSimilarity)
  const near = await tx`select e.media_id, 1 - (e.vec <=> ${c}::halfvec) sim
    from media_embeddings e join media_understanding u on u.media_id = e.media_id
    where e.space = 'text' and e.dims = ${centroid.length} and u.fields->'themes' @> '[{"slug":"other"}]'
      and not (e.media_id = any(${memberIds}::uuid[]))
      and 1 - (e.vec <=> ${c}::halfvec) >= ${bar}`
  for (const r of near)
    await tx`insert into media_categories ${tx({ media_id: r.media_id, category_id: category.id, org_id: orgId, confidence: Math.min(1, Math.max(0, r.sim)), method: 'centroid' })}
      on conflict (media_id, category_id) do nothing`
  return near.length
}

/**
 * One workspace's weekly run. deps.call(opts) → { out, usage, model }. Makes no model call unless at
 * least minPosts "other" posts from minAccounts accounts arrived in the window.
 */
export async function discoverCategories(sql, orgId, deps, { now = new Date(), rules = DISCOVER } = {}) {
  const ctx = await tenant(sql, orgId, async (tx) => {
    await tx`update orgs set categories_checked_at = ${now} where id = ${orgId}`
    const posts = await tx`select m.id, m.account_id, coalesce(k.handle, c.handle, '') handle, u.summary, u.fields->>'other_label' other_label
      from media_understanding u join media m on m.id = u.media_id
      left join competitors k on m.account_kind = 'competitor' and k.id = m.account_id
      left join channels c on m.account_kind = 'channel' and c.id = m.account_id
      where u.fields->'themes' @> '[{"slug":"other"}]' and m.published_at > ${new Date(now - rules.windowDays * 86400_000)}
        and not exists (select 1 from media_categories mc where mc.media_id = m.id)
      order by m.published_at desc limit ${rules.maxPosts}`
    const existing = await tx`select slug, label, definition, status from categories where facet = 'theme'`
    return { posts, existing }
  })
  const { posts, existing } = ctx
  if (posts.length < rules.minPosts || new Set(posts.map((p) => p.account_id)).size < rules.minAccounts) return { called: false, reason: 'not enough unplaced posts', posts: posts.length }

  const refs = new Map(posts.map((p, i) => [`p${i + 1}`, { id: p.id, accountId: p.account_id }]))
  const shown = existing.filter((t) => t.status !== 'retired')
  const r = await deps.call({
    task: 'intel_discover',
    tier: 'smart',
    instructions: discoverInstructions(shown),
    text: posts.map(postLine).join('\n'),
    schema: discoverSchema,
    maxTokens: 2500, // Sonnet thinks inside this cap; a cut-off answer is paid for and lost
    withUsage: true,
  })
  // Retired themes stay blocked: the owner said no, so the same slug is never proposed back in.
  const { kept, problems } = checkProposals(r.out, refs, existing.filter((t) => t.status !== 'candidate'), rules)

  const result = { called: true, usage: r.usage, model: r.model, proposed: [], promoted: [], relabelled: 0, problems }
  await tenant(sql, orgId, async (tx) => {
    const [{ active }] = await tx`select count(*)::int active from categories where facet = 'theme' and status = 'active'`
    let room = rules.maxActive - active
    for (const p of kept) {
      const [cur] = await tx`select id, status, seen_runs from categories where slug = ${p.slug}`
      if (!cur) {
        const [c] = await tx`insert into categories ${tx({
          org_id: orgId, slug: p.slug, label: p.label, definition: p.definition, facet: 'theme', source: 'discovered',
          status: 'candidate', seen_runs: 1, last_seen_at: now, evidence: p.mediaIds,
        })} returning id`
        result.proposed.push({ id: c.id, slug: p.slug, posts: p.mediaIds.length })
        continue
      }
      if (cur.status !== 'candidate') continue
      const seen = cur.seen_runs + 1
      const promote = seen >= rules.runsToPromote && room > 0
      await tx`update categories set seen_runs = ${seen}, last_seen_at = ${now}, evidence = ${p.mediaIds}::uuid[],
        label = ${p.label}, definition = ${p.definition}, status = ${promote ? 'active' : 'candidate'} where id = ${cur.id}`
      if (promote) {
        room--
        result.promoted.push({ id: cur.id, slug: p.slug, posts: p.mediaIds.length })
        result.relabelled += await relabel(tx, orgId, { id: cur.id }, p.mediaIds, rules)
      }
    }
    if (result.promoted.length) await assignAnchors(tx)
  })
  for (const c of result.proposed)
    await audit(sql, { orgId, action: 'intel.category_proposed', targetType: 'category', targetId: c.id, meta: { slug: c.slug, posts: c.posts } })
  for (const c of result.promoted)
    await audit(sql, { orgId, action: 'intel.category_promoted', targetType: 'category', targetId: c.id, meta: { slug: c.slug, posts: c.posts, by: 'rule' } })
  return result
}
