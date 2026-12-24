// Nothing twice: no caption, no opening-and-text pair and no finished picture goes out a second time, ever.
// Planning looks at everything that was posted or waits to be. The table posted_once is the lock behind it:
// its key can hold one post only, and a post takes its keys in the same step that marks it as being sent, so
// two servers, a restart or a deleted post cannot bring anything back.
import { createHash } from 'node:crypto'

/** A caption as a reader sees it: capitals, spacing, punctuation, emoji and hashtags make no new caption. */
export const plainText = (s) =>
  String(s ?? '').normalize('NFKC').toLowerCase().replace(/#[\p{L}\p{M}\p{N}_]+/gu, ' ').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
const short = (s) => createHash('sha256').update(s).digest('hex').slice(0, 32)

export const captionKey = (caption) => { const t = plainText(caption); return t && 'caption:' + short(t) }
/** The first line and the sentence after it, whatever product, question or closing line came with them. */
export const textKey = (r) => 'text:' + short(r.festival ? `${r.festival}|${plainText(r.body)}` : `${plainText(r.opener)}|${plainText(r.body)}`)
/** The design with its photos and its words. The same photo in another design or with other words is another picture. */
export const pictureKey = (c) => {
  const part = (o) => Object.keys(o || {}).sort().map((k) => [k, o[k]])
  return 'picture:' + short(JSON.stringify([c.template, part(c.files), part(c.slots).map(([k, v]) => [k, plainText(v)])]))
}
export const keysOf = ({ caption, recipe, concept }) => [captionKey(caption), recipe && textKey(recipe), concept && pictureKey(concept)].filter(Boolean).sort()

/**
 * Everything that was posted or is about to be. has(key, post): whether another post than this one has it. A
 * post on the account that Relay does not know, from about this post's own time, may be this very post (as after
 * restoring a backup): that is for the look on the account to settle, so it does not count here.
 */
export async function loadPast(tx) {
  const owners = new Map()
  const add = (key, owner) => key && owners.set(key, [...(owners.get(key) || []), owner])
  for (const p of await tx`select id, caption from posts`) add(captionKey(p.caption), { id: p.id })
  for (const m of await tx`select id, post_id, caption, published_at from media where account_kind = 'channel'`) add(captionKey(m.caption), m.post_id ? { id: m.post_id } : { at: +m.published_at })
  for (const c of await tx`select c.post_id, c.concepts->c.chosen concept from creatives c join posts p on p.id = c.post_id where c.status = 'ready' and p.status::text in ('scheduled', 'publishing', 'published', 'needs_review')`) if (c.concept) add(pictureKey(c.concept), { id: c.post_id })
  for (const k of await tx`select key, post_id from posted_once`) add(k.key, { id: k.post_id })
  // Places left empty do not count, unless their post was sent all the same: in doubt, or deleted here afterwards.
  const rows = (await tx`select recipe, post_id, (status <> 'dropped' or kind = 'unconfirmed') used from autopilot_posts order by scheduled_at desc`).filter((r) => r.used || owners.has(textKey(r.recipe)))
  for (const r of rows) add(textKey(r.recipe), { id: r.post_id })
  return {
    recipes: rows.map((r) => r.recipe),
    has: (key, post = null) => (owners.get(key) || []).some((o) => !(post && (o.at ? o.at >= +post.scheduled_at - 15 * 60_000 : o.id === post.id))),
    add: (key, id) => add(key, { id }),
  }
}

/** Takes the keys for this post, for good. False when another post has one of them. In the transaction that marks the post as sent. */
export async function takeKeys(tx, orgId, postId, keys) {
  for (const key of keys) await tx`insert into posted_once ${tx({ org_id: orgId, key, post_id: postId })} on conflict do nothing`
  const [other] = await tx`select 1 from posted_once where key = any(${keys}) and post_id <> ${postId} limit 1`
  return !other
}
