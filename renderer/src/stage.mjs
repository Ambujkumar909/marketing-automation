// The drawing kit every template shares: backdrops, light, shadows, floating pieces, the pack and
// words. Anything used on several slides is drawn once and reused.
import { createCanvas } from '@napi-rs/canvas'
import { fit, fontOf } from './text.mjs'

const clamp01 = (x) => Math.min(1, Math.max(0, x))

export function rng(seed) {
  let x = seed >>> 0 || 1
  return () => {
    x = (x + 0x6d2b79f5) >>> 0
    let t = Math.imul(x ^ (x >>> 15), 1 | x)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export const alpha = (hex, a) => hex + Math.round(clamp01(a) * 255).toString(16).padStart(2, '0')
const lum = (r, g, b) => {
  const f = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
const hexLum = (h) => lum(...[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)))
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

export class Stage {
  constructor({ size, look, seed, images, spec }) {
    ;[this.W, this.H] = size
    this.canvas = createCanvas(this.W, this.H)
    this.ctx = this.canvas.getContext('2d')
    this.ctx.imageSmoothingQuality = 'high'
    this.look = look
    this.spec = spec
    this.images = images
    this.seed = seed
    this.kept = new Map()
    this.dark = hexLum(look.deep) < 0.18
    this.reset()
  }
  reset() {
    this.texts = []
    this.packs = []
  }
  /** Draws once per render and hands back the same picture afterwards. */
  once(key, w, h, draw) {
    if (!this.kept.has(key)) {
      const c = createCanvas(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)))
      const x = c.getContext('2d')
      x.imageSmoothingQuality = 'high'
      draw(x, c)
      this.kept.set(key, c)
    }
    return this.kept.get(key)
  }
  /** The tallest a pack may stand: under the words, within a width. */
  tall(name, { base, below, gap = 34, most, width }) {
    const im = this.img(name)
    return Math.min(most, base - below - gap, (width * im.height) / im.width)
  }
  img(name) {
    return name == null ? null : this.images.get(name)
  }

  // ---------- Backdrop ----------
  /** The mood: a deep ground, a pool of light where the product stands, soft rays and film grain. */
  backdrop({ x = 0.5, y = 0.6, floor = 0.8, key = 'bg', rays = true } = {}) {
    const { W, H, look, dark } = this
    const bg = this.once(key, W, H, (c) => {
      const g = c.createLinearGradient(0, 0, 0, H)
      if (dark) for (const [p, k] of [[0, look.deep], [0.55, look.mid], [1, look.deep]]) g.addColorStop(p, k)
      else for (const [p, k] of [[0, look.glow], [0.6, look.mid], [1, look.mid]]) g.addColorStop(p, k)
      c.fillStyle = g
      c.fillRect(0, 0, W, H)
      if (rays) {
        c.save()
        c.translate(W * x, H * y)
        c.globalCompositeOperation = dark ? 'screen' : 'soft-light'
        const r = rng(this.seed + 5)
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2 + r() * 0.2
          const wide = 0.05 + r() * 0.1
          const ray = c.createRadialGradient(0, 0, W * 0.1, 0, 0, W * 1.05)
          ray.addColorStop(0, alpha(dark ? look.glow : '#ffffff', dark ? 0.2 : 0.5))
          ray.addColorStop(1, alpha(dark ? look.glow : '#ffffff', 0))
          c.fillStyle = ray
          c.beginPath()
          c.moveTo(0, 0)
          c.lineTo(Math.cos(a - wide) * W * 1.6, Math.sin(a - wide) * W * 1.6)
          c.lineTo(Math.cos(a + wide) * W * 1.6, Math.sin(a + wide) * W * 1.6)
          c.fill()
        }
        c.restore()
      }
      const pool = c.createRadialGradient(W * x, H * y, 0, W * x, H * y, W * 0.78)
      pool.addColorStop(0, alpha(look.glow, dark ? 0.95 : 1))
      pool.addColorStop(0.45, alpha(look.glow, dark ? 0.4 : 0.55))
      pool.addColorStop(1, alpha(look.glow, 0))
      c.fillStyle = pool
      c.fillRect(0, 0, W, H)
      if (floor) {
        const f = c.createLinearGradient(0, H * floor, 0, H)
        f.addColorStop(0, alpha(dark ? look.deep : look.glow, dark ? 0.55 : 0.5))
        f.addColorStop(0.5, alpha(dark ? look.deep : look.glow, dark ? 0.8 : 0.2))
        f.addColorStop(1, alpha(dark ? look.deep : look.mid, dark ? 0.95 : 0.5))
        c.fillStyle = f
        c.fillRect(0, H * floor, W, H * (1 - floor))
        const edge = c.createLinearGradient(0, 0, W, 0)
        for (const [p, k] of [[0, 0], [x, dark ? 0.5 : 0.9], [1, 0]]) edge.addColorStop(p, alpha(dark ? look.glow : '#ffffff', k))
        c.fillStyle = edge
        c.fillRect(0, H * floor - 1, W, 2)
      }
      // Words live at the top, so the light never reaches full strength there.
      const top = c.createLinearGradient(0, 0, 0, H * 0.52)
      top.addColorStop(0, alpha(dark ? look.deep : look.glow, dark ? 0.72 : 0.6))
      top.addColorStop(0.62, alpha(dark ? look.deep : look.glow, dark ? 0.52 : 0.35))
      top.addColorStop(1, alpha(dark ? look.deep : look.glow, 0))
      c.fillStyle = top
      c.fillRect(0, 0, W, H * 0.52)
      const v = c.createRadialGradient(W / 2, H * 0.52, W * 0.55, W / 2, H * 0.52, H * 0.78)
      v.addColorStop(0, '#00000000')
      v.addColorStop(1, dark ? '#0000008c' : alpha(look.accent, 0.16))
      c.fillStyle = v
      c.fillRect(0, 0, W, H)
      this.grain(c)
    })
    this.ctx.drawImage(bg, 0, 0)
  }
  // Fine noise stops gradients showing as bands after Instagram compresses them.
  grain(c) {
    const S = 256
    const tile = this.once('grain', S, S, (g) => {
      const d = g.createImageData(S, S)
      const r = rng(99)
      for (let i = 0; i < d.data.length; i += 4) {
        const n = r() * 255
        d.data[i] = d.data[i + 1] = d.data[i + 2] = n
        d.data[i + 3] = 13
      }
      g.putImageData(d, 0, 0)
    })
    c.save()
    c.globalCompositeOperation = 'overlay'
    c.fillStyle = c.createPattern(tile, 'repeat')
    c.fillRect(0, 0, this.W, this.H)
    c.restore()
  }
  /** Sparks of light in the air; t gives each slide its own scatter. */
  dust(t = 0, { n = 46 } = {}) {
    const period = 6
    const { W, H, ctx: c, look, dark } = this
    const dot = this.once('dot', 40, 40, (g) => {
      const r = g.createRadialGradient(20, 20, 0, 20, 20, 20)
      r.addColorStop(0, '#ffffff')
      r.addColorStop(0.25, alpha(dark ? look.accent : '#ffffff', 0.8))
      r.addColorStop(1, alpha(dark ? look.accent : '#ffffff', 0))
      g.fillStyle = r
      g.fillRect(0, 0, 40, 40)
    })
    const r = rng(this.seed + 31)
    c.save()
    c.globalCompositeOperation = dark ? 'screen' : 'source-over'
    for (let i = 0; i < n; i++) {
      const px = W * (0.5 + (r() - 0.5) * 1.15)
      const start = r()
      const speed = 1 + Math.floor(r() * 2)
      const s = 3 + r() ** 3 * 22
      const at = (((start - (t / period) * speed) % 1) + 1) % 1
      c.globalAlpha = (0.15 + r() * 0.6) * Math.sin(at * Math.PI)
      c.drawImage(dot, px + Math.sin((t / period + start) * Math.PI * 2) * 18, at * H, s, s)
    }
    c.restore()
  }

  // ---------- Photos ----------
  /** Fills a box with a photo, keeping its focus point in view. zoom 1 just covers. */
  cover(src, { x = 0, y = 0, w = this.W, h = this.H, zoom = 1, focus = { x: 0.5, y: 0.5 } } = {}) {
    const s = Math.max(w / src.width, h / src.height) * zoom
    const sw = w / s
    const sh = h / s
    const sx = Math.min(src.width - sw, Math.max(0, src.width * focus.x - sw / 2))
    const sy = Math.min(src.height - sh, Math.max(0, src.height * focus.y - sh / 2))
    this.ctx.drawImage(src, sx, sy, sw, sh, x, y, w, h)
  }
  /** Darkens (or lightens) one side so words read over any photo. */
  shade({ from = 'top', reach = 0.6, strength = 0.85, colour } = {}) {
    const { W, H, ctx: c } = this
    const k = colour || (this.dark ? this.look.deep : '#120a04')
    const g = from === 'top' ? c.createLinearGradient(0, 0, 0, H * reach) : c.createLinearGradient(0, H, 0, H * (1 - reach))
    g.addColorStop(0, alpha(k, strength))
    g.addColorStop(0.55, alpha(k, strength * 0.62))
    g.addColorStop(1, alpha(k, 0))
    c.fillStyle = g
    c.fillRect(0, 0, W, H)
  }

  // ---------- Cutouts ----------
  // The soft shadow an object throws on the ground, from its own width.
  ground(cx, y, w, { strength = 0.55, flat = 0.16 } = {}) {
    const key = `ground${Math.round(w / 40)}`
    const pw = w * 1.5
    const ph = Math.max(40, w * flat * 2.4)
    const s = this.once(key, pw, ph, (c) => {
      c.translate(pw / 2, ph / 2)
      c.scale(1, ph / pw)
      const g = c.createRadialGradient(0, 0, 0, 0, 0, pw / 2)
      g.addColorStop(0, '#000000e6')
      g.addColorStop(0.45, '#00000099')
      g.addColorStop(1, '#00000000')
      c.fillStyle = g
      c.fillRect(-pw / 2, -pw / 2, pw, pw)
    })
    this.ctx.save()
    this.ctx.globalAlpha = strength
    this.ctx.drawImage(s, cx - pw / 2, y - ph / 2, pw, ph)
    this.ctx.restore()
  }
  // Light behind the object, in its own outline, so it lifts off the ground.
  halo(name, h, colour, blur) {
    const im = this.img(name)
    const w = (h * im.width) / im.height
    const pad = blur * 3
    return this.once(`halo-${name}-${Math.round(h)}`, w + pad * 2, h + pad * 2, (c) => {
      c.shadowColor = colour
      c.shadowBlur = blur
      c.shadowOffsetX = 5000
      c.drawImage(im, pad - 5000, pad, w, h)
      c.drawImage(im, pad - 5000, pad, w, h)
    })
  }
  /**
   * The pack, exactly as photographed: placed, turned and scaled, never recoloured or drawn over. Its place is
   * reported so the finished picture can be compared with the source. x, y: the middle of its base.
   */
  pack(name, { x, y, h, turn = 0 }) {
    const im = this.img(name)
    const w = (h * im.width) / im.height
    const c = this.ctx
    this.ground(x, y - h * 0.008, w, { strength: this.dark ? 0.8 : 0.42 })
    c.save()
    c.translate(x, y)
    c.rotate(turn)
    const blur = 46
    const halo = this.halo(name, h, alpha(this.dark ? this.look.glow : '#3a2a12', this.dark ? 0.85 : 0.35), blur)
    c.drawImage(halo, -w / 2 - blur * 3, -h - blur * 3 + (this.dark ? 0 : 14))
    c.drawImage(im, -w / 2, -h, w, h)
    c.restore()
    this.packs.push({ name, x, y, w, h, turn })
  }
  cutout(name, { x, y, h, turn = 0 }) {
    const im = this.img(name)
    const w = (h * im.width) / im.height
    this.ground(x, y - h * 0.03, w * 0.86, { strength: this.dark ? 0.75 : 0.4 })
    const c = this.ctx
    c.save()
    c.translate(x, y)
    c.rotate(turn)
    c.drawImage(im, -w / 2, -h, w, h)
    c.restore()
  }
  // A loose piece at one of a few depths: far ones small and soft, near ones large and out of focus.
  piece(name, size, blur) {
    const im = this.img(name)
    const k = size / Math.max(im.width, im.height)
    const w = im.width * k
    const h = im.height * k
    const pad = Math.ceil(blur * 3)
    return this.once(`piece-${name}-${Math.round(size)}-${blur}`, w + pad * 2, h + pad * 2, (c) => {
      if (blur) c.filter = `blur(${blur}px)`
      c.drawImage(im, pad, pad, w, h)
    })
  }
  /** Pieces hanging in the air. list: [{ i, x, y, size, blur, turn }] in stage units; names cycle. */
  scatter(names, list, { below = 0 } = {}) {
    if (!names?.length) return
    const c = this.ctx
    for (const p of list) {
      if (p.y - p.size * 0.7 < below) continue // never over the words
      const s = this.piece(names[p.i % names.length], p.size, p.blur || 0)
      c.save()
      c.translate(p.x + Math.sin(p.i * 2.1) * 10, p.y + Math.cos(p.i * 1.7) * 10)
      c.rotate(p.turn || 0)
      c.drawImage(s, -s.width / 2, -s.height / 2)
      c.restore()
    }
  }

  // ---------- Words ----------
  // The real contrast behind the words: the hardest tenth of the pixels they will cover.
  contrastAt(x, y, w, h, colour) {
    const bx = Math.max(0, Math.floor(x))
    const by = Math.max(0, Math.floor(y))
    const bw = Math.min(this.W - bx, Math.ceil(w))
    const bh = Math.min(this.H - by, Math.ceil(h))
    if (bw < 1 || bh < 1) return 0
    const { data } = this.ctx.getImageData(bx, by, bw, bh)
    const own = hexLum(colour)
    const rs = []
    const step = Math.max(1, Math.floor((bw * bh) / 2500))
    for (let i = 0; i < bw * bh; i += step) rs.push(ratio(own, lum(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])))
    rs.sort((a, b) => a - b)
    return +rs[Math.floor(rs.length * 0.1)].toFixed(2)
  }
  layout(key, text, box) {
    const k = 'fit-' + key
    if (!this.kept.has(k)) this.kept.set(k, fit(text, box))
    return this.kept.get(k)
  }
  /**
   * Words in a box. x is the left edge, middle or right edge by `align`. accentLast colours the last line.
   * check records place, fit and contrast for the report.
   */
  words(slot, text, { x, y, width, height, max, min = 34, lines = 3, weight = 'heavy', leading, align = 'left', colour = this.look.ink, accentLast = false, accent = this.look.accent, check = false, valign = 'top' }) {
    if (!text) return null
    const f = this.layout(slot, text, { width, height, max, min, lines, weight, leading })
    const c = this.ctx
    const top = valign === 'middle' ? y + (height - f.height) / 2 : valign === 'bottom' ? y + height - f.height : y
    const left = align === 'left' ? x : align === 'center' ? x - f.width / 2 : x - f.width
    if (check) {
      const lastOnly = accentLast && f.lines.length > 1
      const body = this.contrastAt(left, top, f.width, f.lead * (f.lines.length - (lastOnly ? 1 : 0)), colour)
      const tail = lastOnly ? this.contrastAt(left, top + f.height - f.lead, f.width, f.lead, accent) : body
      this.texts.push({ slot, text, x: Math.round(left), y: Math.round(top), w: Math.round(f.width), h: Math.round(f.height), size: f.size, lines: f.lines.length, fits: f.fits, contrast: Math.min(body, tail) })
    }
    const n = f.lines.length
    f.lines.forEach((l, i) => {
      const base = top + i * f.lead + f.lead * (f.hindi ? 0.74 : 0.8)
      const ink = accentLast && n > 1 && i === n - 1 ? accent : colour
      const im = this.once(`line-${slot}-${i}-${ink}`, f.width + 80, f.lead * 1.7, (g) => {
        g.font = fontOf(weight, f.size)
        g.letterSpacing = `${f.spacing}px`
        g.fillStyle = ink
        const w = g.measureText(l).width
        g.fillText(l, align === 'left' ? 40 : align === 'center' ? (g.canvas.width - w) / 2 : g.canvas.width - 40 - w, f.lead * (f.hindi ? 1.04 : 1.1))
      })
      c.drawImage(im, left - 40, base - f.lead * (f.hindi ? 1.04 : 1.1))
    })
    return { ...f, top, left, bottom: top + f.height }
  }
  /** The call to action: a solid button. */
  button(text, { x, y, h = 92, align = 'left', check = false, maxWidth = this.W * 0.8 }) {
    if (!text) return null
    const size = h * 0.46
    const f = this.layout('button', text, { width: maxWidth - h * 0.9, height: h, max: size, min: 24, lines: 1, weight: 'medium', leading: 1 })
    const w = f.width + h * 0.9
    const left = align === 'left' ? x : align === 'center' ? x - w / 2 : x - w
    const c = this.ctx
    c.save()
    c.translate(left, y)
    c.shadowColor = '#00000059'
    c.shadowBlur = 28
    c.shadowOffsetY = 10
    c.fillStyle = this.look.button
    c.beginPath()
    c.roundRect(0, 0, w, h, h / 2)
    c.fill()
    c.shadowColor = '#00000000'
    if (check) this.texts.push({ slot: 'cta', text, x: Math.round(left + h * 0.45), y: Math.round(y + (h - f.size) / 2), w: Math.round(f.width), h: Math.round(f.size), size: f.size, lines: 1, fits: f.fits, contrast: +ratio(hexLum(this.look.button), hexLum(this.look.buttonInk)).toFixed(2) })
    c.fillStyle = this.look.buttonInk
    c.font = fontOf('medium', f.size)
    c.letterSpacing = '0px'
    c.textBaseline = 'middle'
    c.fillText(f.lines[0], h * 0.45, h / 2 + h * (f.hindi ? 0.06 : 0.02))
    c.restore()
  }
  logo({ x, y, w = 250, align = 'left' }) {
    const im = this.img('logo')
    if (!im) return 0
    const h = (w * im.height) / im.width
    this.ctx.drawImage(im, align === 'left' ? x : align === 'center' ? x - w / 2 : x - w, y, w, h)
    return h
  }
  /** The company's name along the bottom, small and quiet. */
  company(y, { align = 'center', x = this.W / 2, colour = this.look.ink } = {}) {
    if (!this.spec.company) return
    this.words('company', this.spec.company, { x, y, width: this.W * 0.86, height: 34, max: 25, min: 15, lines: 1, weight: 'medium', align, colour: alpha(colour, 0.78) })
  }
}
