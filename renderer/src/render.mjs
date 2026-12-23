// Turns one checked request into finished pictures, then checks them in code: do the words fit and read, is
// the pack untouched, and is the file what Instagram accepts.
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { TEMPLATES, checkSpec } from './shared.mjs'
import { Stage } from './stage.mjs'
import { canDraw } from './text.mjs'
import { carousel, closeupLine, packHero, questionCard } from './templates/images.mjs'
import { BadFile, isPicture } from './media.mjs'

const DRAW = { 'pack-hero': packHero, 'closeup-line': closeupLine, 'question-card': questionCard, 'carousel-4': carousel }
export const RULES = { contrast: 4.5, pack: 0.97, margin: 40, bytes: 7_500_000 }

/**
 * request: { spec, files: [{ name, mime, bytes }] }. Returns { files: [{ mime, bytes, width, height }],
 * report: { texts, packs, problems }, sheet }, where sheet is one small JPEG of the result for a last look.
 */
export async function render({ spec: raw, files }) {
  const byName = new Map(files.map((f) => [f.name, f]))
  let spec
  try {
    spec = checkSpec(raw, byName)
  } catch (e) {
    throw new BadFile(e.message)
  }
  for (const [k, v] of [...Object.entries(spec.slots), ['company line', spec.company]]) if (!canDraw(v)) throw new BadFile(`the ${k} has characters the fonts cannot draw`)
  const t = TEMPLATES[spec.template]
  const images = new Map()
  for (const name of new Set(Object.values(spec.files).flat())) {
    if (!isPicture(byName.get(name).bytes)) throw new BadFile('a photo could not be read')
    try {
      images.set(name, await loadImage(byName.get(name).bytes))
    } catch {
      throw new BadFile('a photo could not be read')
    }
  }
  const stage = new Stage({ size: t.size, look: spec.look, seed: spec.seed, images, spec })
  const n = t.slides || 1
  const out = []
  const report = { texts: [], packs: [], problems: [] }
  for (let slide = 0; slide < n; slide++) {
    stage.reset()
    stage.ctx.clearRect(0, 0, stage.W, stage.H)
    DRAW[spec.template](stage, { ...spec, slide })
    const where = n > 1 ? `slide ${slide + 1}` : 'the picture'
    inspect(stage, report, { where, slide })
    // Quality 92 keeps lettering clean and stays far below Instagram's 8 MB.
    const bytes = stage.canvas.toBuffer('image/jpeg', 92)
    if (bytes.length > RULES.bytes) report.problems.push(`${where} is too large a file`)
    out.push({ mime: 'image/jpeg', bytes, width: stage.W, height: stage.H })
  }
  return { files: out, report, sheet: await sheet(out.map((f) => f.bytes), n > 1 ? 4 : 1, n > 1 ? 330 : 560) }
}

/** Checks what was just drawn and adds it to the report. */
export function inspect(stage, report, { where, slide }) {
  const m = RULES.margin
  for (const x of stage.texts) {
    report.texts.push({ ...x, slide })
    if (!x.fits) report.problems.push(`the ${x.slot} does not fit on ${where}`)
    if (x.contrast < RULES.contrast) report.problems.push(`the ${x.slot} is hard to read on ${where} (contrast ${x.contrast})`)
    if (x.x < m || x.y < m || x.x + x.w > stage.W - m || x.y + x.h > stage.H - m) report.problems.push(`the ${x.slot} is too near the edge on ${where}`)
  }
  for (const p of stage.packs) {
    const same = packSame(stage, p)
    report.packs.push({ name: p.name, slide, same })
    if (same < RULES.pack) report.problems.push(`the pack is covered or changed on ${where} (${Math.round(same * 100)}% the same)`)
    for (const x of stage.texts) if (overlap(x, p) > 0.02) report.problems.push(`the ${x.slot} runs over the pack on ${where}`)
  }
}
function overlap(x, p) {
  const l = Math.max(x.x, p.x - p.w / 2)
  const r = Math.min(x.x + x.w, p.x + p.w / 2)
  const t = Math.max(x.y, p.y - p.h)
  const b = Math.min(x.y + x.h, p.y)
  return r > l && b > t ? ((r - l) * (b - t)) / (x.w * x.h) : 0
}
/**
 * How much of the pack in the finished picture is still the photo's own pixels: the photo is drawn again at
 * the same place on an empty canvas and compared, ignoring its soft edge. The label carries the brand and
 * the law, so anything drawn over it counts.
 */
export function packSame(stage, p) {
  const k = 0.5
  const W = Math.round(stage.W * k)
  const H = Math.round(stage.H * k)
  const im = stage.img(p.name)
  const draw = (fn) => {
    const c = createCanvas(W, H)
    const x = c.getContext('2d')
    x.scale(k, k)
    fn(x)
    return x.getImageData(0, 0, W, H).data
  }
  const want = draw((x) => {
    x.translate(p.x, p.y)
    x.rotate(p.turn)
    x.drawImage(im, -p.w / 2, -p.h, p.w, p.h)
  })
  const got = draw((x) => x.drawImage(stage.canvas, 0, 0))
  let n = 0
  let same = 0
  for (let i = 0; i < want.length; i += 4) {
    if (want[i + 3] < 250) continue
    n++
    if (Math.abs(want[i] - got[i]) + Math.abs(want[i + 1] - got[i + 1]) + Math.abs(want[i + 2] - got[i + 2]) < 60) same++
  }
  return n ? +(same / n).toFixed(4) : 0
}

/** One small picture of the whole result, so a last look costs one image. */
async function sheet(jpegs, cols, width) {
  const ims = await Promise.all(jpegs.map((b) => loadImage(b)))
  const h = Math.round((width * ims[0].height) / ims[0].width)
  const c = createCanvas(cols * width + (cols - 1) * 6, Math.ceil(ims.length / cols) * h)
  const x = c.getContext('2d')
  x.fillStyle = '#ffffff'
  x.fillRect(0, 0, c.width, c.height)
  ims.forEach((im, i) => x.drawImage(im, (i % cols) * (width + 6), Math.floor(i / cols) * h, width, h))
  return c.toBuffer('image/jpeg', 80)
}
