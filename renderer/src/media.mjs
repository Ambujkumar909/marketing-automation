// Files people upload: photos are measured, videos are made ready for Instagram. Everything goes through
// ffmpeg with a time limit, reading only the file it was given, and never through a shell.
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'

export class BadFile extends Error {}
export class TooSlow extends Error {}
const SAFE = ['-hide_banner', '-nostdin', '-protocol_whitelist', 'file,pipe']
export const LIMITS = { seconds: 90, minSeconds: 3, pixels: 4096 * 2304, outBytes: 40 * 1024 * 1024, threads: Number(process.env.FFMPEG_THREADS || 0) }

export function run(cmd, args, { input, timeout = 60_000, max = 64 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
    const out = []
    let size = 0
    let err = ''
    let slow = false
    const timer = setTimeout(() => ((slow = true), p.kill('SIGKILL')), timeout)
    p.stdout.on('data', (d) => ((size += d.length) > max ? p.kill('SIGKILL') : out.push(d)))
    p.stderr.on('data', (d) => (err = (err + d).slice(-60_000)))
    p.on('error', (e) => (clearTimeout(timer), reject(e)))
    p.on('close', (code) => {
      clearTimeout(timer)
      if (slow) return reject(new TooSlow('it took too long'))
      if (code !== 0) return reject(Object.assign(new BadFile('the file could not be read'), { detail: err.slice(-400) }))
      resolve({ out: Buffer.concat(out), err })
    })
    if (input) {
      p.stdin.on('error', () => {})
      p.stdin.end(input)
    }
  })
}

/** A private folder for one job, always removed. */
async function withDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'job-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function probe(path) {
  const { out } = await run('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-print_format', 'json', '-show_format', '-show_streams', path], { timeout: 20_000 })
  const d = JSON.parse(out)
  if (!/mov|mp4/.test(d.format?.format_name || '')) throw new BadFile('it is not an MP4 or MOV file')
  const v = d.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  if (!v) throw new BadFile('it has no picture')
  const a = d.streams.find((s) => s.codec_type === 'audio')
  const turn = Math.abs(Number(v.side_data_list?.find((x) => x.rotation != null)?.rotation || v.tags?.rotate || 0)) % 180 === 90
  const [w, h] = turn ? [v.height, v.width] : [v.width, v.height]
  const seconds = Number(v.duration || d.format.duration || 0)
  if (!(w > 0 && h > 0) || w * h > LIMITS.pixels) throw new BadFile('the picture size is not supported')
  if (!(seconds > 0)) throw new BadFile('its length could not be read')
  const fps = (v.avg_frame_rate || '0/1').split('/').reduce((x, y) => x / (Number(y) || 1))
  return { width: w, height: h, seconds, hasSound: !!a, codec: v.codec_name, pixels: v.pix_fmt, hdr: /smpte2084|arib-std-b67/.test(v.color_transfer || ''), fps: Number(fps) || 0, bitrate: Number(d.format.bit_rate) || 0, turned: turn, audio: a?.codec_name || null }
}

/** Black or frozen stretches, and an opening that does not move, in words. */
export async function faults(path, seconds) {
  const { err } = await run('ffmpeg', [...SAFE, '-i', path, '-an', '-vf', 'scale=-2:480,blackdetect=d=0.4:pix_th=0.04:pic_th=0.99,freezedetect=n=0.0006:d=2', '-f', 'null', '-'], { timeout: 90_000 })
  const out = []
  const black = [...err.matchAll(/black_start:\s*([\d.]+)/g)].map((m) => Number(m[1]))
  if (black.length) out.push(`The picture is black from second ${black[0].toFixed(1)}.`)
  const frozen = [...err.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => Number(m[1])).filter((t) => t < seconds - 2)
  if (frozen.some((t) => t < 0.2)) out.push('Nothing moves in the first two seconds.')
  else if (frozen.length) out.push(`The picture stands still from second ${frozen[0].toFixed(1)}.`)
  return out
}

/**
 * A video as Instagram takes it: upright or square as filmed, at most 1080 x 1920, H.264 and AAC, its index at
 * the front. A file that already fits is only rewrapped, so nothing is lost and it takes a second.
 */
export function readVideo(bytes) {
  return withDir(async (dir) => {
    const src = join(dir, 'in.mp4')
    const out = join(dir, 'out.mp4')
    await writeFile(src, bytes)
    const p = await probe(src)
    if (p.seconds > LIMITS.seconds) throw new BadFile(`it is longer than ${LIMITS.seconds} seconds`)
    if (p.seconds < LIMITS.minSeconds) throw new BadFile(`it is shorter than ${LIMITS.minSeconds} seconds, the least Instagram takes`)
    if (Math.min(p.width, p.height) < 480) throw new BadFile('it is too small; use 1080 x 1920')
    const fits = p.codec === 'h264' && p.pixels === 'yuv420p' && !p.turned && !p.hdr && (!p.audio || p.audio === 'aac') && p.width <= 1080 && p.height <= 1920 && p.fps >= 23 && p.fps <= 60.5 && p.bitrate < 25e6 && p.width % 2 === 0 && p.height % 2 === 0 && bytes.length < LIMITS.outBytes
    const head = [...SAFE, '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1', '-sn', '-dn']
    if (fits) await run('ffmpeg', [...head, '-c', 'copy', '-movflags', '+faststart', '-y', out], { timeout: 60_000 })
    else {
      const vf = [
        p.hdr ? 'zscale=t=linear:npl=100,tonemap=hable:desat=0,zscale=p=bt709:t=bt709:m=bt709:r=tv' : null,
        "scale='min(1080,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos",
        'fps=30', 'format=yuv420p', 'setsar=1',
      ].filter(Boolean).join(',')
      // Long files get a lower ceiling, so the result always stays under the limit.
      const rate = Math.min(9000, Math.floor((LIMITS.outBytes * 8) / 1000 / p.seconds) - 300)
      await run('ffmpeg', [...head, '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-maxrate', `${rate}k`, '-bufsize', `${rate * 2}k`, '-g', '60', '-threads', String(LIMITS.threads), '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', '-y', out], { timeout: 170_000 })
    }
    const kept = await probe(out)
    const video = await readFile(out)
    // Eight moments to choose the cover from; the first is a little way in, past any fade.
    const n = 8
    const covers = await stills(out, Array.from({ length: n }, (_, i) => +Math.min(kept.seconds - 0.1, 0.3 + ((kept.seconds - 0.6) * i) / (n - 1)).toFixed(2)), 1920)
    return { video, width: kept.width, height: kept.height, seconds: +kept.seconds.toFixed(2), hasSound: kept.hasSound, copied: fits, notes: await faults(out, kept.seconds), covers }
  })
}

/** JPEG stills at the given seconds. */
export async function stills(path, times, edge = 512) {
  const out = []
  for (const at of times) {
    const r = await run('ffmpeg', [...SAFE, '-ss', Math.max(0, at).toFixed(2), '-i', path, '-frames:v', '1', '-vf', `scale='if(gt(iw,ih),min(${edge},iw),-2)':'if(gt(iw,ih),-2,min(${edge},ih))'`, '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '3', '-'], { timeout: 20_000 })
    if (r.out.length) out.push({ at, jpeg: r.out })
  }
  if (!out.length) throw new BadFile('no picture could be taken from it')
  return out
}

/** JPEG, PNG or WebP by its first bytes. The drawing library also opens SVG, which can point elsewhere. */
export const isPicture = (b) => (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b.subarray(1, 4).toString() === 'PNG') || (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP')

/** Why a photo should be left out, in words a person can act on; null when it is fine. */
export function judge({ blur, light, shortSide }) {
  if (shortSide != null && shortSide < 900) return `It is only ${shortSide} pixels on its short side. Use a photo of 1080 or more.`
  if (light != null && light < 32) return 'It is too dark. Take it by a window or add a light.'
  if (light != null && light > 236) return 'It is washed out. Turn the light down or move away from the window.'
  if (blur != null && blur > 14) return 'It is out of focus. Tap the subject on the screen before you take it.'
  return null
}
const round = (x) => (x == null ? null : +x.toFixed(2))

/** Size, sharpness and light of a photo, a small copy for reading, and whether it is a finished cutout. */
export async function readPhoto(bytes) {
  let im
  if (!isPicture(bytes)) throw new BadFile('the photo could not be read')
  try {
    im = await loadImage(bytes)
  } catch {
    throw new BadFile('the photo could not be read')
  }
  if (im.width * im.height > 60_000_000) throw new BadFile('the photo is too large')
  const small = (edge, type = 'image/jpeg') => {
    const k = Math.min(1, edge / Math.max(im.width, im.height))
    const c = createCanvas(Math.max(1, Math.round(im.width * k)), Math.max(1, Math.round(im.height * k)))
    const x = c.getContext('2d')
    if (type === 'image/jpeg') (x.fillStyle = '#fff'), x.fillRect(0, 0, c.width, c.height)
    x.drawImage(im, 0, 0, c.width, c.height)
    return { c, x, bytes: () => c.toBuffer(type, 82) }
  }
  const s = small(640)
  const d = s.x.getImageData(0, 0, s.c.width, s.c.height).data
  let light = 0
  for (let i = 0; i < d.length; i += 4) light += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
  light /= d.length / 4
  // A PNG with real empty space around the subject is a finished cutout.
  const t = small(400, 'image/png')
  const td = t.x.getImageData(0, 0, t.c.width, t.c.height).data
  let clear = 0
  for (let i = 3; i < td.length; i += 4) if (td[i] < 16) clear++
  const empty = clear / (td.length / 4)
  const cutout = empty > 0.03 && empty < 0.97
  const { out } = await run('ffmpeg', [...SAFE, '-f', 'mjpeg', '-i', 'pipe:0', '-vf', 'blurdetect,metadata=print:file=-', '-f', 'null', '-'], { input: s.bytes(), timeout: 20_000 }).catch(() => ({ out: '' }))
  const blur = Number(/lavfi\.blur=([\d.]+)/.exec(String(out))?.[1] ?? NaN)
  const b = Number.isFinite(blur) ? blur : null
  return { width: im.width, height: im.height, blur: round(b), light: round(light), cutout, problem: cutout ? (Math.max(im.width, im.height) < 700 ? `It is only ${Math.max(im.width, im.height)} pixels tall. Use one of 1200 or more.` : null) : judge({ blur: b, light, shortSide: Math.min(im.width, im.height) }), small: small(640).bytes() }
}
