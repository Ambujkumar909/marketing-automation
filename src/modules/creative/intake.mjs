// Getting a photo ready for designs: measured in the renderer, looked at once by the small model (what is
// on it, which product, where the subject is), and cut out when its kind needs that. A cutout made by
// Relay waits for a person; one that arrives already cut out was made by a person and is approved.
import { system, tenant } from '../../db.mjs'
import { enqueue } from '../../jobs.mjs'
import { AppError } from '../../http.mjs'
import { SHOTS } from './templates.mjs'
import { CutoutRefused } from '../intel/embed.mjs'
import { RendererAway, RendererRefused } from './renderer.mjs'
import { packSpelling } from './words.mjs'
import { norm } from '../automation/checks.mjs'

const S = (props) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false })
export const PHOTO_INSTRUCTIONS =
  'Sort one photo from a food brand\'s library. shot: pack_front (one pack seen straight on), pack_angle (one pack from an angle), bowl (a bowl or serving of the food), piece (one loose piece or ingredient), ' +
  'closeup (the food filling the frame), use (a hand, pouring, eating), occasion (a desk, travel, tea time), festival (festival decoration), or other when it is a finished advert, has words added over it, shows several packs, or is none of these. ' +
  'product: the number of the matching product from the list, or 0 when it shows no product or you are not sure. packWords: the words printed on the pack exactly as spelled, even if misspelled, or an empty string. ' +
  'x and y: the centre of the main subject, from 0 (left, top) to 100 (right, bottom).'
export function photoRequest(small, products) {
  return {
    task: 'photo_read',
    instructions: PHOTO_INSTRUCTIONS,
    images: [small],
    data: { products: products.map((p, i) => ({ n: i + 1, name: p.name, flavour: p.flavour })) },
    schema: S({ shot: { type: 'string', enum: [...Object.keys(SHOTS), 'other'] }, product: { type: 'integer' }, packWords: { type: 'string' }, x: { type: 'integer' }, y: { type: 'integer' } }),
    maxTokens: 200,
    thinking: 'off',
    withUsage: true,
  }
}

/** The product a reading points to: its number, checked against the pack's own words when there are any. */
export function matchProduct(r, products) {
  const words = ` ${norm(r.packWords)} `
  const byWords = products.filter((p) => p.flavour && words.includes(` ${norm(p.flavour)} `)).sort((a, b) => b.flavour.length - a.flavour.length)
  return byWords[0] || products[r.product - 1] || null
}

/** Queues the reading of a new photo. Videos and links are not used in designs. */
export async function queuePhoto(tx, orgId, assetId) {
  await tx`insert into asset_details ${tx({ asset_id: assetId, org_id: orgId })} on conflict (asset_id) do update set status = 'queued', updated_at = now()`
  await enqueue(tx, orgId, 'photo', assetId, { requeue: true })
}

export async function processPhoto(sql, job, { renderer, call = null, cutout = null } = {}) {
  const orgId = job.org_id
  const id = job.ref_id
  const read = (fn) => tenant(sql, orgId, fn)
  const a = await read(async (tx) => {
    const [x] = await tx`select a.id, a.mime, a.bytes, d.shot, d.product_id, d.checked from assets a join asset_details d on d.asset_id = a.id where a.id = ${id} and a.kind = 'image'`
    return x && { ...x, products: await tx`select id, name, flavour from products where active order by created_at` }
  })
  if (!a?.bytes) return null
  if (!renderer) throw new RendererAway('The picture maker is not running.')
  const save = (d, cut) =>
    read(async (tx) => {
      // What a person set while this ran stays as they set it.
      await tx`update asset_details set ${tx({ status: 'ready', updated_at: new Date(), ...d })} where asset_id = ${id}`
      if (cut) await tx`insert into cutouts ${tx({ asset_id: id, org_id: orgId, ...cut })} on conflict (asset_id) do update set status = excluded.status, png = excluded.png, width = excluded.width, height = excluded.height, note = excluded.note, decided_by = null, updated_at = now()`
    })
  let m
  try {
    m = await renderer.photo(a.bytes)
  } catch (e) {
    if (!(e instanceof RendererRefused)) throw e
    return save({ status: 'failed', problem: 'This photo could not be read. Save it again as JPEG or PNG and upload that.' })
  }
  let shot = a.checked ? a.shot : null
  let product = a.checked ? a.products.find((p) => p.id === a.product_id) || null : null
  let seen = null
  let problem = m.problem
  if (call && a.products.length) {
    try {
      seen = (await call(photoRequest(m.small, a.products))).out
    } catch (e) {
      // A person can still say what is on it; a used-up allowance is worth waiting for.
      if (!(e instanceof AppError) || e.code === 'ai_limit' || e.code === 'ai_busy') throw e
    }
  }
  if (seen && !a.checked) {
    shot = SHOTS[seen.shot] ? seen.shot : null
    product = matchProduct(seen, a.products)
    if (!shot && !m.cutout) problem ||= 'It looks like a finished design or shows several packs. Relay needs plain photos.'
  }
  const focus = seen && seen.x >= 0 && seen.x <= 100 && seen.y >= 0 && seen.y <= 100 ? { focus_x: seen.x / 100, focus_y: seen.y / 100 } : {}
  const d = { width: m.width, height: m.height, blur: m.blur, light: m.light, ...focus, pack_words: seen?.packWords ? String(seen.packWords).replace(/\s+/g, ' ').trim().slice(0, 300) || null : null, problem, ...(a.checked ? {} : { shot, product_id: product?.id ?? null }) }

  let cut = null
  if (shot && SHOTS[shot].cutout && !problem) {
    const wrong = packSpelling(d.pack_words, product)
    const spell = wrong.length ? `The pack reads "${wrong[0].read.toUpperCase()}" where the product says "${wrong[0].expected}".` : null
    if (m.cutout) cut = { status: spell ? 'waiting' : 'approved', png: a.bytes, width: m.width, height: m.height, note: spell }
    else {
      try {
        const r = cutout ? await cutout({ mime: a.mime, bytes: a.bytes }) : null
        cut = r ? { status: 'waiting', png: r.png, width: r.width, height: r.height, note: [spell, r.note].filter(Boolean).join(' ').slice(0, 300) || null } : { status: 'failed', png: null, width: null, height: null, note: 'Upload this one as a PNG with a clear background. Your designer has it, and it gives the best edges.' }
      } catch (e) {
        if (!(e instanceof CutoutRefused)) throw e
        cut = { status: 'failed', png: null, width: null, height: null, note: `It could not be cut out: ${e.message}.` }
      }
    }
  }
  await save(d, cut)
  return { shot, product: product?.id ?? null, cutout: cut?.status ?? null }
}

/** Photos uploaded before this existed, or while the picture maker was off: twenty a round. */
export async function queueOlderPhotos(sql) {
  const rows = await system(sql, (tx) => tx`select a.id, a.org_id from assets a where a.kind = 'image' and a.origin = 'upload' and a.bytes is not null
    and exists (select 1 from products p where p.org_id = a.org_id) and not exists (select 1 from asset_details d where d.asset_id = a.id) order by a.created_at desc limit 20`)
  for (const r of rows) await tenant(sql, r.org_id, (tx) => queuePhoto(tx, r.org_id, r.id))
  await system(sql, (tx) => tx`update asset_details d set status = 'failed', problem = 'It could not be read. Upload it again.', updated_at = now()
    where d.status = 'queued' and exists (select 1 from jobs j where j.org_id = d.org_id and j.kind = 'photo' and j.ref_id = d.asset_id and j.status = 'dead')`)
  return rows.length
}
