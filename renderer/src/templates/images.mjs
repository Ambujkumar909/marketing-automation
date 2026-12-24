// The still designs: pack hero, close-up with one line, question card and the four-slide carousel.
// Each draws one picture of 1080 x 1350. Instagram's grid crops it to the middle 1080 x 1080 or a 3:4
// upright, so the words and the pack stay inside a margin on every side.
import { alpha } from '../stage.mjs'

const M = 76 // outer margin

// Where loose pieces hang: near ones big and soft at the edges, far ones small behind the pack.
const back = [
  { i: 0, x: 170, y: 640, size: 74, blur: 3, turn: 0.5 },
  { i: 1, x: 930, y: 560, size: 96, blur: 2, turn: 1.4 },
  { i: 2, x: 118, y: 850, size: 58, blur: 4, turn: 2.2 },
  { i: 3, x: 985, y: 760, size: 62, blur: 4, turn: 0.2 },
  { i: 4, x: 235, y: 500, size: 50, blur: 4, turn: 0.9 },
]
const front = [
  { i: 5, x: 1010, y: 1015, size: 170, blur: 5, turn: 0.8 },
  { i: 0, x: 48, y: 1050, size: 210, blur: 8, turn: 2.6 },
]
const scaled = (list, dy = 0) => list.map((p) => ({ ...p, y: p.y + dy }))

export function packHero(s, { files, slots }) {
  const { W, H } = s
  const [pack] = files.pack
  const bowl = files.bowl?.[0]
  s.backdrop({ x: 0.56, y: 0.62, floor: 0.835 })
  s.dust(0)
  const logo = s.logo({ x: M, y: 64, w: 236 })
  const y0 = 64 + (logo ? logo + 34 : 0)
  // The words come first and the pack takes the height that is left. It stands on the right; the bowl sits in
  // front of its lower left, clear of the label.
  const f = s.words('hook', slots.hook, { x: M, y: y0, width: W - M * 2, height: 280, max: 150, min: 66, lines: 2, accentLast: true, check: true })
  const l = s.words('line', slots.line, { x: M, y: f.bottom + 10, width: W - M * 2, height: 52, max: 44, min: 28, lines: 1, weight: 'medium', leading: 1.12, check: true })
  const base = H * 0.885
  const below = (l || f).bottom
  const h = s.tall(pack, { base, below, gap: 22, most: 790, width: bowl ? 640 : 700 })
  s.scatter(files.pieces, scaled(back, 40), { below })
  s.pack(pack, { x: bowl ? 700 : W / 2, y: base, h, turn: bowl ? 0.035 : 0 })
  if (bowl) s.cutout(bowl, { x: 236, y: base + 22, h: 256 })
  s.scatter(files.pieces, bowl ? [{ ...front[0], y: 1130, x: 1030 }] : front)
  s.button(slots.cta, { x: M, y: H - 112, h: 72, check: true })
  s.company(H - 90, { align: slots.cta ? 'right' : 'center', x: slots.cta ? W - M : W / 2 })
}

export function closeupLine(s, { files, slots, focus }) {
  const { W, H, look } = s
  const [scene] = files.scene
  const pack = files.pack?.[0]
  s.cover(s.img(scene), { focus: focus[scene], zoom: 1.04 })
  s.shade({ from: 'bottom', reach: 0.72, strength: 0.94, colour: s.dark ? look.deep : '#120a04' })
  s.shade({ from: 'top', reach: 0.24, strength: 0.6, colour: s.dark ? look.deep : '#120a04' })
  s.grain(s.ctx)
  s.logo({ x: M, y: 64, w: 220 })
  const cream = '#fff6e6'
  const wide = pack ? 640 : W - M * 2
  const low = H - 84 - (s.spec.company ? 36 : 0)
  const lineH = slots.line ? 104 : 0
  const f = s.words('hook', slots.hook, { x: M, y: low - lineH - 420, width: wide, height: 400, max: 150, min: 58, lines: 3, valign: 'bottom', colour: cream, accent: s.dark ? look.accent : '#ffc35a', accentLast: true, check: true })
  s.words('line', slots.line, { x: M, y: f.bottom + 14, width: wide, height: 100, max: 42, min: 28, lines: 2, weight: 'medium', leading: 1.14, colour: cream, check: true })
  if (pack) s.pack(pack, { x: W - 208, y: H - 70, h: 430, turn: 0.05 })
  s.company(H - 66, { align: 'left', x: M, colour: cream })
}

export function questionCard(s, { files, slots }) {
  const { W, H, look } = s
  const [pack] = files.pack
  s.backdrop({ x: 0.5, y: 0.72, floor: 0 })
  // A big quiet question mark behind everything ties the card together at thumbnail size.
  s.words('mark', '?', { x: W / 2, y: 250, width: W, height: 1150, max: 1250, min: 1250, lines: 1, align: 'center', colour: alpha(look.glow, s.dark ? 0.26 : 0.8), leading: 0.9 })
  s.dust(0, { n: 34 })
  s.logo({ x: W / 2, y: 60, w: 220, align: 'center' })
  const f = s.words('hook', slots.hook, { x: W / 2, y: 166, width: W - M * 2, height: 370, max: 148, min: 58, lines: 3, align: 'center', accentLast: true, check: true })
  const l = s.words('line', slots.line, { x: W / 2, y: f.bottom + 16, width: W - M * 2, height: 54, max: 44, min: 28, lines: 1, weight: 'medium', leading: 1.12, align: 'center', check: true })
  const h = s.tall(pack, { base: H - 92, below: (l || f).bottom, most: 720, width: 560 })
  s.scatter(files.pieces, [
    { i: 0, x: 150, y: 760, size: 120, blur: 1, turn: 0.4 }, { i: 1, x: 940, y: 720, size: 104, blur: 1, turn: 1.8 },
    { i: 2, x: 205, y: 1030, size: 74, blur: 3, turn: 2.3 }, { i: 3, x: 885, y: 990, size: 82, blur: 3, turn: 0.9 }, { i: 4, x: 92, y: 900, size: 50, blur: 4, turn: 1.2 },
  ])
  s.pack(pack, { x: W / 2, y: H - 92, h, turn: -0.045 })
  s.scatter(files.pieces, [{ i: 5, x: 1000, y: 1190, size: 190, blur: 6, turn: 0.4 }, { i: 0, x: 70, y: 1230, size: 230, blur: 8, turn: 1.6 }])
  s.company(H - 58)
}

// ---------- Carousel ----------
// Slides share one wide floor and light, so swiping feels like moving along one scene.
const dots = (s, n, i) => {
  const c = s.ctx
  for (let k = 0; k < n; k++) {
    c.fillStyle = alpha(s.look.ink, k === i ? 0.95 : 0.32)
    c.beginPath()
    c.roundRect(s.W - 76 - (n - k) * 26 + (k > i ? 0 : -14), 90, k === i ? 32 : 12, 12, 6)
    c.fill()
  }
}
const arrow = (s, y) => {
  const c = s.ctx
  c.save()
  c.strokeStyle = s.look.ink
  c.lineWidth = 7
  c.lineCap = c.lineJoin = 'round'
  c.beginPath()
  c.moveTo(s.W - 176, y)
  c.lineTo(s.W - 84, y)
  c.moveTo(s.W - 118, y - 34)
  c.lineTo(s.W - 84, y)
  c.lineTo(s.W - 118, y + 34)
  c.stroke()
  c.restore()
}
export function carousel(s, { files, slots, focus, slide }) {
  const { W, H, look } = s
  const [pack] = files.pack
  const bowl = files.bowl?.[0]
  const scenes = files.scene || []
  const base = H * 0.9
  const words = (slot, o) => s.words(slot, slots[slot], { x: M, width: W - M * 2, min: 50, lines: 3, check: true, ...o })
  if (slide === 0) {
    s.backdrop({ x: 0.72, y: 0.66, floor: 0.83 })
    s.dust(0)
    s.logo({ x: M, y: 62, w: 220 })
    const f = words('hook', { y: 176, height: 400, max: 190, accentLast: true, min: 66 })
    // The pack leans in from the right edge and the next slide picks it up: a reason to swipe.
    s.scatter(files.pieces, scaled(back, 60), { below: f.bottom })
    const h = s.tall(pack, { base, below: f.bottom, gap: 46, most: 720, width: 560 })
    s.pack(pack, { x: 700, y: base + 6, h, turn: 0.06 })
    if (bowl) s.cutout(bowl, { x: 236, y: base + 34, h: 230 })
    s.scatter(files.pieces, [{ i: 1, x: 1040, y: 1100, size: 200, blur: 6, turn: 1 }])
    arrow(s, H - 66)
  } else if (slide === 1 || slide === 2) {
    const slot = slide === 1 ? 'line' : 'line2'
    const scene = scenes[slide - 1]
    if (scene) {
      s.cover(s.img(scene), { focus: focus[scene], zoom: slide === 1 ? 1.05 : 1.16 })
      s.shade({ from: 'top', reach: 0.62, strength: 0.95, colour: s.dark ? look.deep : '#120a04' })
      s.shade({ from: 'top', reach: 0.42, strength: 0.5, colour: s.dark ? look.deep : '#120a04' })
      s.grain(s.ctx)
      words(slot, { y: 190, height: 420, max: 116, colour: '#fff6e6', accent: s.dark ? look.accent : '#ffc35a', accentLast: true })
    } else {
      s.backdrop({ x: slide === 1 ? 0.5 : 0.35, y: 0.68, floor: 0.8, key: 'bg' + slide })
      s.dust(slide)
      const f = words(slot, { y: 176, height: 400, max: 124, accentLast: true })
      if (slide === 1 && bowl) {
        s.scatter(files.pieces, [
          { i: 0, x: 250, y: 720, size: 118, blur: 0, turn: 0.4 }, { i: 1, x: 540, y: 640, size: 140, blur: 0, turn: 1.2 }, { i: 2, x: 820, y: 720, size: 112, blur: 0, turn: 2 },
          { i: 3, x: 400, y: 600, size: 66, blur: 3, turn: 0.2 }, { i: 4, x: 700, y: 590, size: 70, blur: 3, turn: 0.9 },
        ])
        s.cutout(bowl, { x: W / 2, y: base + 20, h: 480 })
      } else {
        const names = files.pieces?.length ? files.pieces : null
        s.scatter(names, [
          { i: 0, x: 830, y: 700, size: 170, blur: 0, turn: 0.5 }, { i: 1, x: 940, y: 900, size: 120, blur: 2, turn: 1.6 },
          { i: 2, x: 640, y: 660, size: 90, blur: 2, turn: 2.4 }, { i: 5, x: 985, y: 1130, size: 220, blur: 6, turn: 0.2 },
        ])
        s.pack(pack, { x: 390, y: base + 10, h: s.tall(pack, { base: base + 10, below: f.bottom, gap: 54, most: 700, width: 520 }), turn: -0.05 })
      }
    }
    s.logo({ x: M, y: 62, w: 170 })
    arrow(s, H - 66)
  } else {
    s.backdrop({ x: 0.5, y: 0.56, floor: 0.8, key: 'bg3' })
    s.dust(3)
    s.logo({ x: W / 2, y: 62, w: 250, align: 'center' })
    s.scatter(files.pieces, [
      { i: 0, x: 140, y: 420, size: 130, blur: 1, turn: 0.4 }, { i: 1, x: 950, y: 380, size: 116, blur: 1, turn: 1.8 },
      { i: 2, x: 120, y: 760, size: 84, blur: 3, turn: 2.3 }, { i: 3, x: 975, y: 700, size: 92, blur: 3, turn: 0.9 },
    ])
    s.pack(pack, { x: W / 2, y: H * 0.845, h: s.tall(pack, { base: H * 0.845, below: 200, most: 880, width: 700 }) })
    s.scatter(files.pieces, [{ i: 4, x: 60, y: 1080, size: 210, blur: 7, turn: 1.6 }, { i: 5, x: 1025, y: 1040, size: 180, blur: 6, turn: 0.4 }])
    s.button(slots.cta, { x: W / 2, y: H - 176, h: 96, align: 'center', check: true })
    s.company(H - 60)
  }
  if (slide > 0 && slide < 3) dots(s, 4, slide)
}
