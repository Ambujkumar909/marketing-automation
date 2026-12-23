// Capture: turns an observed post into stored image files for the one-pass analysis.
// Raw files carry an expiry (photos 7 days, reel covers and frames 3 days, or shorter per
// workspace); the retention purge deletes them, while embeddings and summaries stay.
import { createHash } from 'node:crypto'
import { system, tenant } from '../../db.mjs'
import { audit } from '../audit.mjs'
import { fetchImage as defaultFetch, FetchRefused } from './fetch.mjs'
import { enqueue } from '../../jobs.mjs'

// The first read looks at two slides (MAX_IMAGES in understand.mjs), so only two are fetched. A winner's
// deeper read fetches every slide itself.
const MAX_FILES = 2
const VIDEO = new Set(['VIDEO', 'REELS', 'REEL', 'GIFV'])

/**
 * Which files to fetch for one post, in order. Pure: depends only on the media row.
 * Photos give their image; videos and reels give only their cover (the video itself is not
 * kept, and Instagram often withholds it anyway); carousels give their first two slides.
 */
export function capturePlan(m) {
  const plan = []
  const format = String(m.format || '').toUpperCase()
  const isVideo = VIDEO.has(format) || VIDEO.has(String(m.product_type || '').toUpperCase())
  if (format === 'CAROUSEL' || format === 'CAROUSEL_ALBUM') {
    const kids = Array.isArray(m.children) ? m.children : []
    kids.forEach((c, i) => {
      if (plan.length >= MAX_FILES) return
      const kidVideo = VIDEO.has(String(c?.mediaType || '').toUpperCase())
      const url = kidVideo ? c?.thumbnailUrl : c?.mediaUrl
      if (url) plan.push({ role: kidVideo ? 'thumb' : 'image', position: i, url })
    })
    if (!plan.length && m.thumbnail_url) plan.push({ role: 'thumb', position: 0, url: m.thumbnail_url })
    if (!plan.length && m.media_url) plan.push({ role: 'image', position: 0, url: m.media_url })
  } else if (isVideo) {
    if (m.thumbnail_url) plan.push({ role: 'thumb', position: 0, url: m.thumbnail_url })
  } else if (m.media_url) plan.push({ role: 'image', position: 0, url: m.media_url })
  return plan
}

export const retentionHours = (role, org) => (role === 'image' ? org.retain_images_hours : org.retain_frames_hours)

export function captureLevel(stored) {
  if (!stored.length) return 'none'
  return stored.some((s) => s.role === 'image') ? 'image' : stored.some((s) => s.role === 'frame') ? 'frames' : 'thumbnail'
}

export const defaultDeps = () => ({ fetchImage: defaultFetch })

// Job handler. Network work happens outside any transaction.
export async function processCapture(sql, job, deps) {
  deps ||= defaultDeps()
  const [m] = await tenant(sql, job.org_id, (tx) => tx`select m.id, m.platform, m.format, m.product_type, m.media_url, m.thumbnail_url, m.children,
      o.retain_images_hours, o.retain_frames_hours
    from media m join orgs o on o.id = m.org_id where m.id = ${job.ref_id}`)
  if (!m) return { skipped: 'gone' }
  const plan = capturePlan(m)
  const fetched = []
  const refused = []
  for (const p of plan) {
    try {
      const f = await deps.fetchImage(p.url, m.platform)
      fetched.push({ ...p, ...f })
    } catch (e) {
      if (!(e instanceof FetchRefused)) throw e
      refused.push({ position: p.position, reason: e.reason })
    }
  }
  const stored = []
  await tenant(sql, job.org_id, async (tx) => {
    // The purge compares with the database clock, so the limit is counted from the same clock.
    const [{ now }] = await tx`select now() now`
    for (const f of fetched) {
      const hours = retentionHours(f.role, m)
      stored.push(f)
      await tx`insert into media_assets ${tx({
        org_id: job.org_id,
        media_id: m.id,
        role: f.role,
        position: f.position,
        mime: f.mime,
        bytes: f.bytes,
        size: f.bytes.length,
        sha256: createHash('sha256').update(f.bytes).digest('hex'),
        expires_at: new Date(+now + hours * 3600_000),
      })} on conflict (media_id, role, position) do update set bytes = excluded.bytes, size = excluded.size, mime = excluded.mime,
          sha256 = excluded.sha256, expires_at = excluded.expires_at`
    }
    await tx`update media set capture_level = ${captureLevel(stored)}, captured_at = now() where id = ${m.id}`
    // Analysis follows capture, with or without files (the caption alone still says a lot).
    await enqueue(tx, job.org_id, 'understand', m.id)
  })
  return { planned: plan.length, stored: stored.length, refused }
}

// Deletes expired raw files in batches. Writes one audit entry per workspace per run.
export async function purgeExpired(sql, { batch = 500, now = null } = {}) {
  const counts = new Map()
  for (;;) {
    const rows = await system(sql, (tx) => tx`delete from media_assets where id in (
        select id from media_assets where expires_at <= coalesce(${now}::timestamptz, now()) order by expires_at limit ${batch})
      returning org_id, role`)
    for (const r of rows) {
      const c = counts.get(r.org_id) || { image: 0, thumb: 0, frame: 0 }
      c[r.role]++
      counts.set(r.org_id, c)
    }
    if (rows.length < batch) break
  }
  await system(sql, (tx) => tx`delete from deep_files where expires_at <= coalesce(${now}::timestamptz, now())`)
  for (const [orgId, c] of counts)
    await audit(sql, { orgId, action: 'intel.retention_purged', targetType: 'org', targetId: orgId, meta: { deleted: c } })
  return counts
}
