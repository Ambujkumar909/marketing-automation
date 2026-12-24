// Colours for one post, worked out from the product's own colour so every flavour has its mood and every
// word stays readable. Works in OKLCH, where equal steps of lightness look equal; contrast is WCAG's.
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
export function toOklch(hex) {
  const [r, g, b] = rgb(hex).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { l: L, c: Math.hypot(A, B), h: Math.atan2(B, A) }
}
function toLinear({ l, c, h }) {
  const a = c * Math.cos(h)
  const b = c * Math.sin(h)
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S]
}
/** Hex for an OKLCH colour, giving up chroma (never hue or lightness) until the screen can show it. */
export function fromOklch(o) {
  let c = o.c
  let v = toLinear(o)
  while (c > 0 && v.some((x) => x < -0.0005 || x > 1.0005)) v = toLinear({ ...o, c: (c -= 0.004) > 0 ? c : (c = 0) })
  return '#' + v.map((x) => Math.round(gam(Math.min(1, Math.max(0, x))) * 255).toString(16).padStart(2, '0')).join('')
}
export const luminance = (hex) => {
  const [r, g, b] = rgb(hex).map(lin)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
// Moves a colour's lightness away from the background until it reads.
function readable(o, bg, min) {
  const step = luminance(bg) > 0.18 ? -0.01 : 0.01
  let c = { ...o }
  let hex = fromOklch(c)
  while (contrast(hex, bg) < min && c.l > 0.02 && c.l < 0.99) hex = fromOklch((c = { ...c, l: c.l + step }))
  return hex
}

/**
 * colour: the product's (or brand's) hex. mood: 'dark' or 'light'. brand: the brand's own colour, used for
 * the button. Returns the seven colours a template draws with.
 */
export function lookFrom({ colour, mood = 'dark', brand } = {}) {
  const base = toOklch(/^#[0-9a-f]{6}$/i.test(colour || '') ? colour : '#c62828')
  const c = Math.max(0, Math.min(0.24, base.c))
  const grey = c < 0.03
  const h = base.h
  const at = (l, k) => ({ l, c: grey ? c * k : Math.min(c, 0.2) * k, h })
  const dark = mood !== 'light'
  const deep = fromOklch(dark ? at(0.17, 0.42) : at(0.965, 0.14))
  const mid = fromOklch(dark ? at(0.36, 0.75) : at(0.86, 0.45))
  const glow = fromOklch(dark ? at(0.58, 1.05) : at(0.99, 0.08))
  // Words sit on the darkest or lightest part and on the middle of the gradient, so they must pass on both.
  const hard = dark ? mid : fromOklch(at(0.82, 0.5))
  const ink = readable(dark ? { l: 0.95, c: 0.03, h: 1.3 } : { l: 0.24, c: 0.05, h }, hard, 7)
  // Reds turn salmon when lightened, so on a dark ground a hot colour gets an amber accent instead.
  const hot = !grey && c > 0.12 && h > 0.3 && h < 1
  const accent = readable(dark ? { ...at(0.79, 0.85), h: hot ? 1.2 : h } : at(0.46, 1.1), hard, 4.6)
  const button = /^#[0-9a-f]{6}$/i.test(brand || '') ? brand : accent
  const buttonInk = contrast('#ffffff', button) >= 4.5 ? '#ffffff' : contrast('#1a1208', button) >= 4.5 ? '#1a1208' : '#ffffff'
  // A brand colour that no text reads on is darkened just enough for white.
  const btn = contrast(buttonInk, button) >= 4.5 ? button : readable(toOklch(button), '#ffffff', 4.6)
  return { deep, mid, glow, ink, accent, button: btn, buttonInk: contrast(buttonInk, btn) >= 4.5 ? buttonInk : '#ffffff' }
}
