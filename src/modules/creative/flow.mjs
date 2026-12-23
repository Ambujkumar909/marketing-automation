// From a planned post to a finished picture waiting for approval. One resumable job per post: words (one
// model call for all options), drawing and checks (code, in the renderer), a last look (one small model
// call), then the files go on the post. Nothing here schedules or publishes.
import { createHash } from 'node:crypto'
import { tenant, system } from '../../db.mjs'
import { audit } from '../audit.mjs'
import { enqueue, MAX_ATTEMPTS, WAIT_FOR } from '../../jobs.mjs'
import { AppError, bad } from '../../http.mjs'
import { claimProblems, provenFor } from '../automation/checks.mjs'
import { costOf } from '../ai.mjs'
import { MOON } from '../intel/calendar.mjs'
import { TEMPLATES, SHOTS } from './templates.mjs'
import { lookFrom } from './look.mjs'
import { label, shortlist } from './pick.mjs'
import { altText, slotProblems } from './words.mjs'
import { lookRequest, readWords, wordsRequest } from './concept.mjs'
import { RendererAway, RendererRefused } from './renderer.mjs'

const DAY = 86400_000
export const OPEN = ['draft', 'pending_approval', 'failed'] // posts whose picture may still change

/** Ends the job with a reason for the person; trying again by itself would end the same way. */
export class Stop extends Error {
  final = true
}

/** Everything the picker and the word checks need, in one short read. */
export async function studio(tx, { now = new Date() } = {}) {
  const [brand = {}] = await tx`select name, voice, audience, cta, facts, logo_asset_id, company_line, colour, language from brands`
  const products = await tx`select p.id, p.name, p.flavour, p.colour, p.mood, p.active, (select max(c.created_at) from creatives c where c.product_id = p.id) "lastUsed" from products p order by p.created_at`
  const assets = await tx`select d.asset_id id, d.product_id "productId", d.shot, d.status, d.problem, d.focus_x, d.focus_y, c.status cutout from asset_details d
    join assets a on a.id = d.asset_id left join cutouts c on c.asset_id = d.asset_id where a.kind = 'image' and a.origin = 'upload' order by a.created_at desc`
  const claims = await tx`select f.claim, f.product_id, f.expires_on::text expires_on, p.flavour from brand_facts f left join products p on p.id = f.product_id`
  const used = await tx`select template, hero_asset_id hero, created_at at from creatives where status in ('ready','held') and template is not null and created_at > ${new Date(now - 45 * DAY)}`
  const stats = await tx`select c.template, pp.outcome ratio from creatives c join post_plans pp on pp.post_id = c.post_id where pp.outcome is not null and c.template is not null`
  const competitors = await tx`select handle, display_name from competitors`
  const competitorCaptions = (await tx`select caption from media where account_kind = 'competitor' and published_at > ${new Date(now - 90 * DAY)} and length(caption) > 40`).map((r) => r.caption)
  return { brand, products, assets, claims, used, stats, competitors, competitorCaptions }
}

/** Why a caption waits for a person, or null: claim wording without an approved proof. */
export function captionProblem(caption, claims, productId = null) {
  const c = claimProblems(caption, provenFor(claims, { productId, text: caption }))
  if (c.never.length) return `The caption uses wording a food may not use: ${c.never.slice(0, 4).join(', ')}.`
  return c.unproven.length ? `The caption makes claims without an approved proof: ${c.unproven.slice(0, 4).join(', ')}.` : null
}

/** Queues the picture for a post. submit: send the draft for approval once it is ready. */
export async function startCreative(tx, orgId, postId, { productId = null, medium = 'photo', submit = false, userId = null } = {}) {
  const [c] = await tx`insert into creatives ${tx({ org_id: orgId, post_id: postId, product_id: productId, medium, submit, created_by: userId })}
    on conflict (post_id) do update set status = 'queued', step = 'words', medium = excluded.medium, product_id = excluded.product_id, submit = creatives.submit or excluded.submit,
      concepts = '[]', chosen = 0, problems = '{}', notes = '{}', error = null, updated_at = now()
    where creatives.status <> 'queued' returning id`
  if (!c) throw bad('The picture for this post is already being made.')
  await enqueue(tx, orgId, 'creative', c.id, { requeue: true })
  return c.id
}

const requeue = async (tx, orgId, id, fields) => {
  const [r] = await tx`update creatives set ${tx({ status: 'queued', error: null, problems: [], updated_at: new Date(), ...fields })} where id = ${id} and status <> 'queued' returning id`
  if (!r) throw bad('The picture for this post is already being made.')
  await enqueue(tx, orgId, 'creative', id, { requeue: true })
}

/** The next idea: one already written costs nothing; after the last, new ones are written. */
export async function another(tx, orgId, c) {
  if (c.chosen + 1 < c.concepts.length) await requeue(tx, orgId, c.id, { chosen: c.chosen + 1, step: 'drawing' })
  else await requeue(tx, orgId, c.id, { concepts: tx.json([]), chosen: 0, step: 'words' })
}

/** The person's own words on the same design. Checked like the model's; drawn again without AI words. */
export async function changeWords(tx, orgId, c, slots) {
  const now = c.concepts[c.chosen]
  if (!now) throw bad('There is no picture to change yet.')
  const s = await studio(tx)
  const clean = Object.fromEntries(Object.entries(slots || {}).filter(([k, x]) => TEMPLATES[now.template].slots[k] && typeof x === 'string').map(([k, x]) => [k, x.normalize('NFC').replace(/\s+/g, ' ').trim()]).filter(([, x]) => x))
  const why = slotProblems(now.template, clean, rulesFor(s, s.products.find((p) => p.id === c.product_id)))
  if (why.length) throw bad('These words cannot go on the picture: ' + why.join('; ') + '.')
  const concepts = c.concepts.map((x, i) => (i === c.chosen ? { ...x, slots: clean, own: true } : x))
  await requeue(tx, orgId, c.id, { concepts: tx.json(concepts), step: 'drawing' })
}

function rulesFor(s, product) {
  return { product, products: s.products, proven: provenFor(s.claims, { productId: product?.id }), facts: s.brand.facts || '', competitors: s.competitors, competitorCaptions: s.competitorCaptions, language: s.brand.language }
}

async function loadJob(tx, id) {
  const [c] = await tx`select * from creatives where id = ${id}`
  if (!c || c.status !== 'queued') return null
  const [post] = await tx`select p.id, p.caption, p.status, p.source, p.scheduled_at, pp.plan from posts p left join post_plans pp on pp.post_id = p.id where p.id = ${c.post_id}`
  const [org] = await tx`select creative_model from orgs where id = ${c.org_id}`
  const signed = post.source === 'autopilot' ? (await tx`select signed from autopilot`)[0]?.signed ?? null : null
  const hooks = (await tx`select concepts->chosen->'slots'->>'hook' hook from creatives where template is not null order by updated_at desc limit 12`).map((r) => r.hook)
  return { c, post, org, signed, avoid: [...new Set([...(c.report?.tried || []), ...hooks].filter(Boolean))].slice(0, 20) }
}

async function writeOptions(s, job, call, now) {
  const { c, post, org, avoid } = job
  const pick = shortlist({ ...s, want: { medium: c.medium, productId: c.product_id, caption: post.caption, question: post.plan?.hook === 'question' }, seed: parseInt(c.id.slice(0, 7), 16) + avoid.length, now })
  if (pick.reason) throw new Stop(pick.reason)
  const rules = rulesFor(s, pick.product)
  let cost = 0
  let feedback = null
  for (let i = 0; i < 2; i++) {
    const r = await call(wordsRequest({ brand: s.brand, product: pick.product, caption: post.caption, plan: post.plan, options: pick.options, proven: rules.proven, facts: rules.facts, avoid, feedback, tier: org.creative_model === 'sonnet' ? 'smart' : 'fast' }))
    cost += costOf(r.model, r.usage)
    const words = readWords(r.out, pick.options)
    const why = words.map((w, k) => slotProblems(pick.options[k].template, w, rules))
    const good = pick.options.map((o, k) => ({ ...o, slots: words[k] })).filter((_, k) => !why[k].length)
    if (good.length) return { product: pick.product, notes: pick.notes, concepts: good, cost }
    feedback = words.map((w, k) => ({ words: w, refused: why[k] }))
  }
  throw Object.assign(new Stop(`The words did not pass the checks: ${feedback[0].refused.slice(0, 3).join('; ')}.`), { cost })
}

async function draw(sql, orgId, s, product, concept, seed, renderer) {
  const ids = [...new Set(Object.values(concept.files).flat())]
  const rows = await tenant(sql, orgId, async (tx) => {
    const a = await tx`select a.id, a.mime, a.bytes, c.png from assets a left join cutouts c on c.asset_id = a.id and c.status = 'approved' where a.id = any(${ids})`
    const [logo] = s.brand.logo_asset_id ? await tx`select mime, bytes from assets where id = ${s.brand.logo_asset_id} and mime like 'image/%'` : []
    return { a, logo }
  })
  const files = []
  const focus = {}
  for (const [i, id] of ids.entries()) {
    const d = s.assets.find((x) => x.id === id)
    const row = rows.a.find((x) => x.id === id)
    const cut = d && SHOTS[d.shot]?.cutout
    const bytes = cut ? row?.png : row?.bytes
    if (!d || !bytes) throw new RendererRefused('a photo is no longer in the library')
    files.push({ name: `f${i}`, mime: cut ? 'image/png' : row.mime, bytes })
    if (d.focus_x != null) focus[`f${i}`] = { x: d.focus_x, y: d.focus_y }
  }
  if (rows.logo?.bytes) files.push({ name: 'logo', mime: rows.logo.mime, bytes: rows.logo.bytes })
  const roles = Object.fromEntries(Object.entries(concept.files).map(([k, list]) => [k, list.map((id) => `f${ids.indexOf(id)}`)]))
  const spec = {
    template: concept.template, version: concept.version, slots: concept.slots, files: { ...roles, ...(rows.logo?.bytes ? { logo: 'logo' } : {}) },
    look: lookFrom({ colour: product.colour, mood: product.mood, brand: s.brand.colour }), company: s.brand.company_line, seed, focus,
  }
  return renderer.render({ spec, files })
}

/** What each picture of the result shows and says, for its description. */
function descriptions(concept, product, s, n) {
  const shot = (role) => (concept.files[role] || []).map((id) => s.assets.find((a) => a.id === id)?.shot)
  const w = concept.slots
  if (n === 1) return [altText({ product, shots: [...shot('scene'), ...shot('pack'), ...shot('bowl')], words: [w.hook, w.line, w.cta] })]
  return [
    altText({ product, shots: [...shot('pack'), ...shot('bowl')], words: [w.hook] }),
    altText({ product, shots: concept.files.scene ? [shot('scene')[0]] : shot('bowl'), words: [w.line] }),
    altText({ product, shots: concept.files.scene?.[1] ? [shot('scene')[1]] : shot('pack'), words: [w.line2] }),
    altText({ product, shots: shot('pack'), words: [w.cta] }),
  ].slice(0, n)
}

/** The job. call(opts) → { out, usage, model }. */
export async function processCreative(sql, job, { renderer, call, now = new Date() } = {}) {
  const orgId = job.org_id
  const started = performance.now()
  const read = (fn) => tenant(sql, orgId, fn)
  const work = await read((tx) => loadJob(tx, job.ref_id))
  if (!work) return null
  const { c, post } = work
  const auto = post.source === 'autopilot'
  let cost = 0
  try {
    if (!OPEN.includes(post.status)) throw new Stop('The post was approved before its new picture was ready, so nothing was changed.')
    if (!renderer) throw new RendererAway('The picture maker is not running.')
    const s = await read((tx) => studio(tx, { now }))
    if (auto) {
      // Nobody reads this one first, so every name on it comes from the signed copy, and no model writes.
      if (!work.signed) throw new Stop('Autopilot is not signed.')
      s.brand.company_line = work.signed.company
      s.products = s.products.flatMap((p) => { const x = work.signed.products.find((y) => y.id === p.id); return x ? [{ ...p, name: x.name, flavour: x.flavour }] : [] })
      if (c.chosen >= c.concepts.length || !s.products.some((p) => p.id === c.product_id)) throw new Stop('There is no signed design left to draw.')
    }
    let { concepts, chosen, notes } = c
    let product = s.products.find((p) => p.id === c.product_id)
    if (chosen >= concepts.length || !product) {
      const w = await writeOptions(s, work, call, now)
      ;({ concepts, product, notes } = w)
      chosen = 0
      cost += w.cost
      await read((tx) => tx`update creatives set ${tx({ concepts: tx.json(concepts), chosen, notes, product_id: product.id, step: 'drawing', error: null, cost_usd: tx`cost_usd + ${cost}`, updated_at: new Date() })} where id = ${c.id}`)
      cost = 0
    }

    // Draw until one passes every check; look at two at most.
    const seed = parseInt(c.id.slice(0, 7), 16)
    const proven = provenFor(s.claims, { productId: product.id })
    const refused = []
    let best = null
    let looks = 0
    for (let i = chosen; i < concepts.length && looks < 2; i++) {
      let r
      try {
        r = await draw(sql, orgId, s, product, concepts[i], seed + i, renderer)
      } catch (e) {
        if (!(e instanceof RendererRefused)) throw e
        r = { report: { problems: [e.message] } }
      }
      if (r.report.problems.length) refused.push(r.report.problems[0])
      else {
        await read((tx) => tx`update creatives set step = 'checking', updated_at = now() where id = ${c.id}`)
        const look = await lastLook(call, { sheet: r.sheet, slots: concepts[i].slots, facts: s.brand.facts || '', proven }, auto)
        cost += look.cost
        looks++
        if (!best || look.problems.length < best.problems.length) best = { ...r, i, problems: look.problems }
        if (!look.problems.length || !look.done) break
      }
      if (concepts[i].own) break // a person's own words: say what is wrong, never swap in others
    }
    if (!best) throw new Stop(`The picture did not pass the checks: ${[...new Set(refused)].slice(0, 2).join('; ')}.`)

    const concept = concepts[best.i]
    const alts = descriptions(concept, product, s, best.pictures.length)
    const saved = await read(async (tx) => {
      const [p] = await tx`select status, scheduled_at, source, review_note from posts where id = ${post.id} for update`
      if (!p || !OPEN.includes(p.status)) throw new Stop('The post was approved before its new picture was ready, so nothing was changed.')
      const old = (await tx`select a.id from assets a where a.origin = 'render' and (a.id in (select asset_id from post_assets where post_id = ${post.id}) or a.id = (select asset_id from posts where id = ${post.id}))`).map((x) => x.id)
      const ids = []
      for (const [k, f] of best.pictures.entries()) {
        const [a] = await tx`insert into assets ${tx({ org_id: orgId, title: `${label(product)}, ${TEMPLATES[concept.template].name.toLowerCase()}${best.pictures.length > 1 ? ` ${k + 1}` : ''}`.slice(0, 150), kind: 'image', mime: f.mime, bytes: f.bytes, size: f.bytes.length, sha256: createHash('sha256').update(f.bytes).digest('hex'), origin: 'render', alt_text: alts[k] || '', created_by: c.created_by })} returning id`
        ids.push(a.id)
      }
      await tx`delete from post_assets where post_id = ${post.id}`
      if (ids.length > 1) await tx`insert into post_assets ${tx(ids.map((asset_id, position) => ({ post_id: post.id, org_id: orgId, position, asset_id })))}`
      const later = p.scheduled_at && p.scheduled_at > new Date()
      const send = c.submit && p.status === 'draft' && later
      const note = !c.submit || p.status !== 'draft' ? p.review_note : !later ? 'The planned time has passed. Choose a new time, then submit for approval.' : p.source === 'calendar_review' ? MOON : null
      await tx`update posts set asset_id = ${ids[0]}, container_id = null, container_at = null, sent_at = null, status = ${send ? 'pending_approval' : p.status}, review_note = ${note}, version = version + 1, updated_at = now() where id = ${post.id}`
      if (old.length) await tx`delete from assets where id = any(${old}) and not exists (select 1 from posts where asset_id = assets.id) and not exists (select 1 from post_assets where asset_id = assets.id)`
      const status = best.problems.length ? 'held' : 'ready'
      const tried = [...new Set([...(c.report?.tried || []), concept.slots.hook])].slice(-12)
      const report = { contrast: Math.min(...best.report.texts.map((x) => x.contrast)), pack: best.report.packs.length ? Math.min(...best.report.packs.map((x) => x.same)) : null, tried }
      await tx`update creatives set ${tx({ status, step: 'done', chosen: best.i, template: concept.template, template_version: concept.version, hero_asset_id: concept.hero, problems: best.problems, report: tx.json(report), error: null, cost_usd: tx`cost_usd + ${cost}`, ms: Math.round(performance.now() - started), updated_at: new Date() })} where id = ${c.id}`
      // Closed here, with the result: a "Try another" a moment later must find the job finished.
      await tx`update jobs set status = 'done', locked_until = null, last_error = null, updated_at = now() where id = ${job.id}`
      return { status, sent: send, assets: ids }
    })
    await audit(sql, { orgId, action: 'creative.made', targetType: 'post', targetId: post.id, meta: { template: concept.template, product: label(product), status: saved.status } })
    return saved
  } catch (e) {
    cost += e.cost || 0
    const known = e instanceof Stop || e instanceof AppError || e instanceof RendererAway || e instanceof RendererRefused
    const message = known ? e.message : 'Something went wrong while making the picture.'
    const over = e.final || e.code === 'ai_declined' || (!WAIT_FOR[e.code] && job.attempts >= MAX_ATTEMPTS)
    await read(async (tx) => {
      // service: something was away, not the design at fault, so the same one may be tried again later.
      const service = !(e instanceof Stop || e instanceof RendererRefused || e.code === 'ai_declined')
      await tx`update creatives set ${tx({ status: over ? 'failed' : 'queued', error: message.slice(0, 500), report: tx.json({ ...(c.report || {}), service }), cost_usd: tx`cost_usd + ${cost}`, updated_at: new Date() })} where id = ${c.id}`
      if (over && c.submit) await tx`update posts set review_note = ${(message + ' Add a picture yourself or try again.').slice(0, 500)}, updated_at = now() where id = ${post.id} and status = 'draft'`
    }).catch(() => {})
    throw e
  }
}

// Never blocks the post: when the look cannot be taken, a person is told to look instead.
// With auto there is no person: a look that cannot be taken stops the picture until it can.
async function lastLook(call, input, auto = false) {
  try {
    const r = await call({ ...lookRequest(input), ...(auto ? { task: 'autopilot_look' } : {}) })
    if (auto && !Array.isArray(r.out?.problems)) throw new AppError(502, 'ai_incomplete', 'The last look gave no answer.')
    return { done: true, cost: costOf(r.model, r.usage), problems: (Array.isArray(r.out?.problems) ? r.out.problems : []).map((x) => String(x).replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean).slice(0, 4) }
  } catch (e) {
    if (!(e instanceof AppError) || auto) throw e
    return { done: false, cost: 0, problems: ['The last look could not be done. Check the picture yourself.'] }
  }
}

/** Hourly and before each round: pictures whose job was given up on, and drawn files nothing uses any more. */
export async function sweepCreatives(sql) {
  await system(sql, (tx) => tx`update creatives c set status = 'failed', error = coalesce(c.error, 'Making the picture was interrupted. Try again.'), updated_at = now()
    where c.status = 'queued' and exists (select 1 from jobs j where j.org_id = c.org_id and j.kind = 'creative' and j.ref_id = c.id and j.status = 'dead')`)
}
export async function sweepRenders(sql) {
  const r = await system(sql, (tx) => tx`delete from assets a where a.origin = 'render' and a.created_at < now() - interval '1 day'
    and not exists (select 1 from posts p where p.asset_id = a.id) and not exists (select 1 from asset_details d where d.cover_asset_id = a.id) and not exists (select 1 from post_assets x where x.asset_id = a.id)`)
  return r.count
}
