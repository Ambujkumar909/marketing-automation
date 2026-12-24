// Type: fonts, line breaking and fitting. Changa for Latin letters, Baloo 2 for Hindi; the canvas shapes both
// (joined Devanagari letters included) and falls back from one to the other inside a line.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { GlobalFonts, createCanvas } from '@napi-rs/canvas'

const require = createRequire(import.meta.url)
const face = (pkg, sub, weight) => readFileSync(join(dirname(require.resolve(`${pkg}/package.json`)), 'files', `${pkg.split('/')[1]}-${sub}-${weight}-normal.woff2`))
const WEIGHTS = { heavy: 800, medium: 600 }
for (const [name, w] of Object.entries(WEIGHTS)) {
  for (const sub of ['latin', 'latin-ext']) GlobalFonts.register(face('@fontsource/changa', sub, w), `head-${name}${sub === 'latin' ? '' : '-x'}`)
  GlobalFonts.register(face('@fontsource/baloo-2', 'devanagari', w), `hindi-${name}`)
  // The rupee sign and a few marks that Changa lacks.
  GlobalFonts.register(face('@fontsource/baloo-2', 'latin', w), `spare-${name}`)
}
export const fontOf = (weight, size) => `${WEIGHTS[weight]} ${size}px head-${weight}, head-${weight}-x, hindi-${weight}, spare-${weight}`
export const isHindi = (s) => /\p{Script=Devanagari}/u.test(s)

const probe = createCanvas(8, 8).getContext('2d')
/** Whether every character has a real glyph; a missing one would print as an empty box. */
export const canDraw = (s) => /^[\p{Script=Latin}\p{Script=Devanagari}\p{N}\p{P}\p{Zs}\p{M}₹+=%°|~^`$<>\u200c\u200d]*$/u.test(s) && !/[\u0600-\u06ff]/.test(s)

export function widthOf(text, weight, size, spacing = 0) {
  probe.font = fontOf(weight, size)
  probe.letterSpacing = `${spacing}px`
  return probe.measureText(text).width
}

// Every way to break n words into at most `max` lines is few enough to try; the best has the most even lines.
function breakInto(words, lines, width) {
  let best = null
  const go = (from, left, acc) => {
    if (left === 1) {
      const all = [...acc, words.slice(from).join(' ')]
      const ws = all.map(width)
      const widest = Math.max(...ws)
      // A last line of one short word looks like a mistake; an even shape reads fastest.
      const rag = ws.reduce((a, w) => a + (widest - w) ** 2, 0) / widest ** 2
      const score = widest * (1 + 0.04 * rag)
      if (!best || score < best.score) best = { lines: all, widest, score }
      return
    }
    for (let i = from + 1; i <= words.length - left + 1; i++) go(i, left - 1, [...acc, words.slice(from, i).join(' ')])
  }
  go(0, lines, [])
  return best
}

/**
 * The largest size at which the text fits a box, and its lines. Returns { lines, size, lead, height, width, fits }.
 * leading is the line height in ems; Hindi needs more room for its marks above and below.
 */
export function fit(text, { width, height, max, min, lines = 3, weight = 'heavy', leading = 0.98, spacing = 0 }) {
  // "4 pm" and "₹ 99" stay on one line.
  const words = text.replace(/(\d) (am|pm|g|gm|kg|ml|min|mins|rs)\b/gi, '$1\u00a0$2').replace(/(₹|\bRs\.?) (\d)/g, '$1\u00a0$2').split(' ').filter(Boolean)
  const lh = isHindi(text) ? Math.max(1.22, leading) : leading
  const at100 = (s) => widthOf(s, weight, 100, spacing * 100)
  let best = null
  for (let n = 1; n <= Math.min(lines, words.length); n++) {
    const b = breakInto(words, n, at100)
    const size = Math.floor(Math.min(max, (width / b.widest) * 100, height / (n * lh)))
    // More lines only when they make the words clearly bigger.
    if (!best || size > best.size * 1.06) best = { lines: b.lines, size }
  }
  const size = Math.max(min, best.size)
  const w = Math.max(...best.lines.map((l) => widthOf(l, weight, size, spacing * size)))
  const lead = Math.round(size * lh)
  return { lines: best.lines, size, lead, height: lead * best.lines.length, width: w, weight, spacing: spacing * size, hindi: isHindi(text), fits: best.size >= min && w <= width + 1 && lead * best.lines.length <= height + 1 }
}
