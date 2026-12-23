// The way in from planning: whether Relay can make a picture now, for which product, and queueing it.
import { config } from '../../config.mjs'
import { label, shortlist } from './pick.mjs'
import { captionProblem, startCreative, studio } from './flow.mjs'

export { MAKING } from '../intel/calendar.mjs'

/**
 * The product the next post should show and what is needed to write about it, or null when no picture can
 * be made (no picture maker, no product, or no approved photo): then a person adds one, as before.
 */
export async function creativeFor(tx, { now = new Date(), productId = null, on = Boolean(config.renderer.url) } = {}) {
  if (!on) return null
  const s = await studio(tx, { now })
  const pick = shortlist({ ...s, want: { medium: 'carousel', productId }, now })
  if (pick.reason) return null
  return {
    productId: pick.product.id,
    about: { name: pick.product.name, flavour: pick.product.flavour },
    label: label(pick.product),
    /** Why this caption must wait for a person, or null. */
    captionProblem: (caption) => captionProblem(caption, s.claims, pick.product.id),
    start: (tx2, orgId, postId, { medium, submit, userId }) => startCreative(tx2, orgId, postId, { productId: pick.product.id, medium: medium === 'photo' ? 'photo' : 'carousel', submit, userId }),
  }
}
