// The renderer container, seen from Relay. It has no keys and no internet; Relay sends it what to draw and
// checks what comes back.
import { config } from '../../config.mjs'
import { AppError } from '../../http.mjs'
import { pack, unpack } from './wire.mjs'

/** The renderer said no to this file or request; trying again gives the same answer. */
export class RendererRefused extends Error {
  final = true
}
/** Not running, restarting or busy: the job waits without using up an attempt. */
export class RendererAway extends Error {
  code = 'renderer_away'
}

const isJpeg = (b) => b[0] === 0xff && b[1] === 0xd8
export function rendererFrom({ url } = config.renderer) {
  if (!url) return null
  const call = async (path, body, timeout) => {
    let res
    try {
      res = await fetch(new URL(path, url), { method: 'POST', body, duplex: 'half', headers: { 'Content-Type': 'application/octet-stream' }, signal: AbortSignal.timeout(timeout) })
    } catch (e) {
      // The person's own upload breaking off is not the renderer's fault.
      if (e.cause instanceof AppError) throw e.cause
      if (e instanceof AppError) throw e
      throw new RendererAway(e.name === 'TimeoutError' ? 'The picture maker took too long.' : 'The picture maker is not running.')
    }
    if (res.status === 503 || res.status === 502) throw new RendererAway('The picture maker is busy.')
    if (!res.ok) {
      const why = String((await res.json().catch(() => null))?.error || '').slice(0, 200)
      if (res.status >= 500 && res.status !== 504) throw new Error(why || `renderer returned ${res.status}`)
      throw new RendererRefused(why || 'the file could not be used')
    }
    try {
      return unpack(Buffer.from(await res.arrayBuffer()))
    } catch {
      throw new Error('the renderer returned an unreadable answer')
    }
  }
  return {
    async render({ spec, files }) {
      const r = await call('/render', pack({ spec }, files), 60_000)
      const pictures = r.files.filter((f) => f.role !== 'sheet')
      const sheet = r.files.find((f) => f.role === 'sheet')
      if (!pictures.length || !sheet || r.files.some((f) => !isJpeg(f.bytes)) || !Array.isArray(r.report?.problems)) throw new Error('the renderer returned an incomplete answer')
      return { pictures, sheet: { mime: 'image/jpeg', bytes: sheet.bytes }, report: r.report }
    },
    async photo(bytes) {
      const r = await call('/photo', bytes, 45_000)
      return { width: r.width, height: r.height, blur: r.blur, light: r.light, cutout: !!r.cutout, problem: r.problem ? String(r.problem).slice(0, 300) : null, small: { mime: 'image/jpeg', bytes: r.files[0].bytes } }
    },
    /** body: a Buffer or a stream, sent on as it arrives. */
    async video(body) {
      const r = await call('/video', body, 280_000)
      const video = r.files.find((f) => f.name === 'video')
      if (!video || video.bytes.subarray(4, 8).toString() !== 'ftyp') throw new Error('the renderer returned an incomplete answer')
      return { video: video.bytes, width: r.width, height: r.height, seconds: r.seconds, hasSound: !!r.hasSound, notes: (r.notes || []).map((x) => String(x).slice(0, 200)).slice(0, 4), covers: r.files.filter((f) => f.name !== 'video' && isJpeg(f.bytes)).map((f) => ({ at: Number(f.at), bytes: f.bytes })) }
    },
  }
}
