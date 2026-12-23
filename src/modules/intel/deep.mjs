// The deeper read. Only winners (winners.mjs) and ads a person picked get one: every slide of a photo post,
// or frames and speech from a clip, go to Haiku once, and come back as a shot list another post can be
// planned from. The first read's notes stand in when the network keeps the file back, marked less certain.
import { tenant } from '../../db.mjs'
import { enqueue, MAX_ATTEMPTS } from '../../jobs.mjs'
import { fetchImage, fetchVideo, FetchRefused } from './fetch.mjs'
import { VideoRefused } from './embed.mjs'
import { imageSize, imageTokens } from './images.mjs'

// Claude charges per 28 x 28 pixel tile, a cut-off tile in full, so both picture sizes are whole tiles.
export const DEEP = { days: 90, slides: 10, edgeFew: 1008, edgeMany: 756, maxImageTokens: 12_000, beats: 8, fileHours: 72, captionChars: 600, speechChars: 1500 }
export const NOTES = {
  withheld: 'The network does not share this file, often because of licensed music. Upload a screen recording to read it in full.',
  gone: 'The file could not be downloaded any more. Upload it to read the post in full.',
  readerOff: 'Reading clips needs the video service, which is not running.',
  unreadable: 'The file could not be read. Try another recording.',
  waiting: 'Add the picture or clip to read this ad.',
}

const VIDEO = new Set(['VIDEO', 'REELS', 'REEL', 'GIFV'])
export const isVideo = (m) => VIDEO.has(String(m.format || '').toUpperCase()) || VIDEO.has(String(m.product_type || '').toUpperCase())

/** Every picture of a photo post, in order. A video slide gives its cover, which leaves the read partial. */
export function slidePlan(m) {
  if (!/^CAROUSEL/i.test(m.format || '')) return m.media_url ? [{ url: m.media_url, whole: true }] : []
  const kids = (Array.isArray(m.children) ? m.children : []).slice(0, DEEP.slides)
  const plan = kids.map((c) => (VIDEO.has(String(c?.mediaType || '').toUpperCase()) ? { url: c.thumbnailUrl || null, whole: false } : { url: c?.mediaUrl || null, whole: true }))
  return plan.length ? plan : m.media_url ? [{ url: m.media_url, whole: false }] : []
}

// ---------- The model call ----------
const ROLES = ['hook', 'product', 'proof', 'how-to', 'story', 'offer', 'cta', 'other']
const HOOKS = ['question', 'bold-claim', 'number', 'visual-surprise', 'trend', 'offer', 'none']
const str = { type: 'string' }
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const schema = obj({
  hook_line: str,
  hook_type: { type: 'string', enum: HOOKS },
  hook_visual: str,
  beats: { type: 'array', items: obj({ image: { type: 'integer' }, role: { type: 'string', enum: ROLES }, shows: str, text: str }) },
  product_image: { type: 'integer' },
  product_placement: str,
  layout: str,
  text_style: str,
  ending: str,
  takeaway: str,
  confidence: { type: 'number' },
})
const INSTRUCTIONS = [
  'Break down one marketing post that did well, so a brand can learn how it is built. The images are in order: slides of a post, or frames of a clip taken at the seconds listed in "seconds". "speech" is what is said, with its seconds.',
  'Describe only what is visible, written or said. Never identify or describe a person beyond what they do.',
  'hook_line: the opening words on screen or spoken, at most 14 words, copied as they are; "" if there are none. hook_visual: what the viewer sees first, at most 14 words.',
  `beats: the sequence, at most ${DEEP.beats}, one per distinct shot or slide. image: the number of its first image, from 1. role: its job. shows: at most 14 words. text: its on-screen words, at most 12, else "".`,
  'product_image: the number of the first image that shows the product, 0 if none. product_placement: where and how it appears, at most 12 words, else "".',
  'layout: composition and framing, at most 14 words. text_style: how on-screen text looks and where it sits, at most 12 words, else "". ending: how it closes, at most 14 words.',
  'takeaway: one sentence of at most 25 words on why the idea holds attention, worded so another brand can use the idea without copying it.',
  'confidence: 0 to 1, how sure you are of the whole breakdown.',
].join('\n')

const words = (s, n) => String(s ?? '').trim().split(/\s+/).filter(Boolean).slice(0, n).join(' ')

/** Checks an answer against what was sent and turns image numbers into slides or seconds. */
export function checkBreakdown(raw, { kind, images, seconds = [], duration = 0, transcript = [] }) {
  const errors = []
  if (!raw || typeof raw !== 'object') return { record: null, errors: ['not an object'] }
  const valid = (n) => Number.isInteger(n) && n >= 1 && n <= images
  const seen = new Set()
  const beats = []
  for (const b of Array.isArray(raw.beats) ? raw.beats : []) {
    if (!valid(b?.image)) {
      errors.push(`beat points at image ${JSON.stringify(b?.image)}; there are ${images}`)
      continue
    }
    if (seen.has(b.image)) continue
    seen.add(b.image)
    beats.push({ image: b.image, role: ROLES.includes(b.role) ? b.role : 'other', shows: words(b.shows, 14), text: words(b.text, 12) })
  }
  beats.sort((a, b) => a.image - b.image)
  if (!beats.length) errors.push('no beats')
  if (beats.some((b) => !b.shows)) errors.push('a beat says nothing about what it shows')
  if (!words(raw.takeaway, 25)) errors.push('empty takeaway')
  if (!Number.isFinite(raw.confidence) || raw.confidence < 0 || raw.confidence > 1) errors.push('confidence must be between 0 and 1')
  if (raw.product_image !== 0 && !valid(raw.product_image)) errors.push('product_image is not one of the images')
  const clip = kind === 'video'
  const where = (n) => (clip ? seconds[n - 1] : n)
  const record = {
    kind,
    hook: { line: words(raw.hook_line, 14), type: HOOKS.includes(raw.hook_type) ? raw.hook_type : 'none', visual: words(raw.hook_visual, 14) },
    // from and to are seconds in a clip, slide numbers otherwise: what a shot list needs, ready to reuse.
    beats: beats.slice(0, DEEP.beats).map((b, i, all) => {
      const from = i === 0 && clip ? 0 : where(b.image)
      const to = clip ? (all[i + 1] ? where(all[i + 1].image) : Math.max(duration, from)) : b.image
      const said = clip ? transcript.filter((s) => s.at >= from && (s.at < to || i === all.length - 1)).map((s) => s.text).join(' ') : ''
      return { from, to, role: b.role, shows: b.shows, text: b.text, ...(said ? { said: words(said, 30) } : {}) }
    }),
    product: { at: valid(raw.product_image) ? where(raw.product_image) : null, placement: words(raw.product_placement, 12) },
    layout: words(raw.layout, 14),
    textStyle: words(raw.text_style, 12),
    ending: words(raw.ending, 14),
    takeaway: words(raw.takeaway, 25),
    confidence: Number.isFinite(raw.confidence) ? Math.min(1, Math.max(0, raw.confidence)) : 0,
  }
  return { record, errors }
}

/** One Haiku call, and one more that is told what was wrong if the answer fails the checks. */
export async function breakDown({ kind, caption, images, seconds = [], duration = 0, transcript = [] }, call) {
  let speech = ''
  for (const s of transcript) {
    if (speech.length > DEEP.speechChars) break
    speech += `${s.at}s ${s.text}\n`
  }
  const input = { kind, caption: String(caption ?? '').slice(0, DEEP.captionChars), ...(kind === 'video' ? { seconds, lasts: duration, speech: speech.trim() } : { slides: images.length }) }
  const usage = { input: 0, output: 0 }
  let last
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await call({
      task: 'intel_deep',
      tier: 'fast',
      thinking: 'off',
      instructions: INSTRUCTIONS,
      text: JSON.stringify(last ? { ...input, previousProblems: last.errors.slice(0, 5) } : input),
      images,
      schema,
      maxTokens: 1000,
      withUsage: true,
    })
    usage.input += (r.usage?.input_tokens || 0) + (r.usage?.cache_read_input_tokens || 0) + (r.usage?.cache_creation_input_tokens || 0)
    usage.output += r.usage?.output_tokens || 0
    last = { ...checkBreakdown(r.out, { kind, images: images.length, seconds, duration, transcript }), model: r.model, usage }
    if (!last.errors.length) return last
  }
  return { ...last, record: null }
}

/** What the first read already knows, in the same shape. No call. */
export const fromCover = (fields, video) => ({
  kind: video ? 'video' : 'photo',
  hook: { line: fields?.hook || '', type: fields?.hook_type || 'none', visual: '' },
  beats: fields?.summary ? [{ from: video ? 0 : 1, to: video ? 0 : 1, role: 'hook', shows: words(fields.summary, 30), text: fields.on_screen_text || '' }] : [],
  product: { at: null, placement: '' },
  layout: '',
  textStyle: '',
  ending: '',
  takeaway: '',
  confidence: Math.min(0.5, fields?.confidence ?? 0),
})

/** Pictures within the token budget. Without the resize service files arrive full size, so later slides may not fit. */
export function withinBudget(images, max = DEEP.maxImageTokens) {
  let spent = 0
  const keep = []
  for (const im of images) {
    const cost = imageTokens(imageSize(im.bytes))
    if (keep.length && spent + cost > max) break
    spent += cost
    keep.push(im)
  }
  return keep
}

// ---------- Queue ----------
/** Queues a read for each winner of the last 90 days that has none, and retries clips once the reader is back on. */
export async function queueReads(sql, orgId, winnerIds, { now = new Date(), reader = false } = {}) {
  return tenant(sql, orgId, async (tx) => {
    let queued = 0
    if (winnerIds.length) {
      const fresh = await tx`insert into deep_reads (org_id, media_id) select org_id, id from media
        where id = any(${winnerIds}::uuid[]) and published_at > ${new Date(now - DEEP.days * 86400_000)} order by published_at desc
        on conflict (media_id) do nothing returning id`
      for (const r of fresh) if (await enqueue(tx, orgId, 'deep', r.id)) queued++
    }
    if (reader) {
      const waiting = await tx`update deep_reads set status = 'queued', updated_at = now() where media_id is not null and status = 'needs_file' and note = ${NOTES.readerOff} returning id`
      for (const r of waiting) if (await enqueue(tx, orgId, 'deep', r.id, { requeue: true })) queued++
    }
    return queued
  })
}

const stale = (e) => e instanceof FetchRefused && /^status (403|404|410)$/.test(e.reason)
const passing = (e) => e instanceof FetchRefused && /^(connection failed|timed out|status (429|5\d\d))$/.test(e.reason)

/**
 * Job handler; ref_id is the deep_reads row. deps: { call, resize?, video?, refresh?(mediaId), fetchImage?, fetchVideo? }.
 * video is the clip reader (absent when the ML service is off); refresh asks the network for a new file link,
 * because links are signed and run out days before some posts settle.
 */
export async function processDeep(sql, job, deps) {
  const load = () =>
    tenant(sql, job.org_id, async (tx) => {
      const [r] = await tx`select d.id, d.media_id, d.ad_id, d.status, d.transcript, d.speech, d.duration, coalesce(m.caption, a.body) caption, m.platform, m.format, m.product_type,
          m.media_url, m.children, u.fields
        from deep_reads d left join media m on m.id = d.media_id left join picked_ads a on a.id = d.ad_id left join media_understanding u on u.media_id = d.media_id
        where d.id = ${job.ref_id}`
      if (!r) return null
      r.files = await tx`select position, at, mime, bytes from deep_files where read_id = ${r.id} and expires_at > now() order by position`
      return r
    })
  let r = await load()
  if (!r) return { skipped: 'gone' }
  if (r.status === 'done') return { skipped: 'already read' }

  const save = (fields) =>
    tenant(sql, job.org_id, async (tx) => {
      const row = { ...fields, updated_at: new Date() }
      if (row.record) row.record = tx.json(row.record)
      if (row.transcript) row.transcript = tx.json(row.transcript)
      await tx`update deep_reads set ${tx(row)} where id = ${r.id}`
      await tx`delete from deep_files where read_id = ${r.id}`
    })
  // No file: an ad waits for one, a post falls back to the first read's notes.
  const fallBack = async (note) => {
    if (r.ad_id) await save({ status: 'needs_file', note })
    else await save({ status: 'needs_file', certainty: 'cover', source: 'cover', record: fromCover(r.fields, isVideo(r)), note })
    return { fallback: note }
  }

  let input
  if (r.files.length) {
    const clip = r.files[0].at != null
    input = { kind: clip ? 'video' : r.files.length > 1 ? 'carousel' : 'photo', source: 'upload', images: r.files, seconds: r.files.map((f) => f.at), duration: r.duration || 0, transcript: r.transcript, speech: r.speech, whole: true }
  } else if (r.ad_id) return fallBack(NOTES.waiting)
  else {
    const video = isVideo(r)
    if (video && !deps.video) return fallBack(NOTES.readerOff)
    const get = async () => {
      if (video) {
        if (!r.media_url) return null
        const clip = await deps.video({ ...(await (deps.fetchVideo || fetchVideo)(r.media_url, r.platform)), hint: r.caption })
        return { kind: 'video', source: 'link', images: clip.frames, seconds: clip.frames.map((f) => f.at), duration: clip.duration, transcript: clip.transcript, speech: clip.speech, whole: true }
      }
      const plan = slidePlan(r)
      const images = []
      let first = null
      for (const p of plan) {
        if (!p.url) continue
        try {
          images.push({ ...(await (deps.fetchImage || fetchImage)(p.url, r.platform)), whole: p.whole })
        } catch (e) {
          if (!(e instanceof FetchRefused)) throw e
          first ||= e
        }
      }
      if (!images.length) {
        if (first) throw first
        return null
      }
      return { kind: plan.length > 1 ? 'carousel' : 'photo', source: 'link', images, whole: images.length === plan.length && images.every((x) => x.whole) }
    }
    try {
      try {
        input = await get()
      } catch (e) {
        if (!stale(e) || !deps.refresh) throw e
        if (!(await deps.refresh(r.media_id))) return fallBack(NOTES.gone)
        r = (await load()) || r
        input = await get()
      }
    } catch (e) {
      if (e instanceof VideoRefused) return fallBack(NOTES.unreadable)
      // A dropped connection is worth another try; the last try settles for the cover.
      if (!(e instanceof FetchRefused) || (passing(e) && job.attempts < MAX_ATTEMPTS)) throw e
      return fallBack(NOTES.gone)
    }
    if (!input) return fallBack(video ? NOTES.withheld : NOTES.gone)
  }

  // GIFs reach the first read as stills; Claude takes them too, so nothing is converted here.
  if (input.kind !== 'video' && deps.resize) {
    const edge = input.images.length <= 4 ? DEEP.edgeFew : DEEP.edgeMany
    input.images = await Promise.all(input.images.map((f) => deps.resize(f, edge)))
  }
  const images = withinBudget(input.images.map((f) => ({ mime: f.mime, bytes: f.bytes })))
  const b = await breakDown({ ...input, caption: r.caption, images, seconds: (input.seconds || []).slice(0, images.length) }, deps.call)
  if (!b.record) {
    await save({ status: 'failed', note: 'The breakdown came back incomplete twice. Upload the file again to retry.', model: b.model, input_tokens: b.usage.input, output_tokens: b.usage.output })
    return { failed: b.errors, usage: b.usage }
  }
  const whole = input.whole && images.length === input.images.length && input.speech !== 'unavailable'
  await save({
    status: 'done',
    certainty: whole ? 'full' : 'partial',
    source: input.source,
    record: b.record,
    transcript: input.transcript || [],
    speech: input.speech ?? null,
    duration: input.kind === 'video' ? input.duration : null,
    note: whole ? null : input.speech === 'unavailable' ? 'Speech could not be written down.' : 'Some slides could not be read.',
    model: b.model,
    input_tokens: b.usage.input,
    output_tokens: b.usage.output,
  })
  return { read: input.kind, images: images.length, usage: b.usage }
}

/** The parts of a breakdown a caption writer needs: short, because it is sent with every suggestion. */
export function brief(record, certainty) {
  if (!record?.beats?.length || certainty === 'cover') return null
  return {
    shots: record.beats.slice(0, 6).map((b) => `${record.kind === 'video' ? `${b.from}-${b.to}s` : `slide ${b.from}`} ${b.role}: ${b.shows}${b.text ? ` (text: ${b.text})` : ''}`),
    ending: record.ending || undefined,
    why: record.takeaway || undefined,
    ...(certainty === 'partial' ? { note: 'partly read' } : {}),
  }
}
