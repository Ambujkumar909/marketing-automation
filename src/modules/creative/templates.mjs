// What each design template needs and allows. Data only, shared by the app (which picks a template, fills its
// words and photos) and the renderer container (which draws it). A template's look lives in renderer/src.
// Raise `version` whenever a template's drawing changes, so an old post can still say what it was made with.
export const IMAGE = [1080, 1350]

// What a photo shows. pack_*, bowl and piece are used as cutouts; the rest fill the frame.
export const SHOTS = {
  pack_front: { label: 'Pack, front', cutout: true },
  pack_angle: { label: 'Pack, at an angle', cutout: true },
  bowl: { label: 'Bowl or serving, cut out', cutout: true },
  piece: { label: 'Loose piece or ingredient, cut out', cutout: true },
  closeup: { label: 'Close-up of the food' },
  use: { label: 'Being used: hand, pouring, eating' },
  occasion: { label: 'Occasion: desk, travel, tea time' },
  festival: { label: 'Festival setting' },
}
const PACK = ['pack_front', 'pack_angle']
const SCENE = ['closeup', 'use', 'occasion', 'festival']

const hook = (max) => ({ max, required: true, what: 'the opening line, the biggest words on the picture' })
const line = (max) => ({ max, required: false, what: 'one short supporting line' })
const cta = { max: 24, required: false, what: 'a short call to action, two to four words' }

export const TEMPLATES = {
  'pack-hero': {
    version: 1, medium: 'photo', name: 'Pack hero', size: IMAGE,
    files: { pack: { shots: PACK }, bowl: { shots: ['bowl'], optional: true }, pieces: { shots: ['piece'], optional: true, max: 6 } },
    slots: { hook: hook(30), line: line(54), cta },
  },
  'closeup-line': {
    version: 1, medium: 'photo', name: 'Close-up with one line', size: IMAGE,
    files: { scene: { shots: SCENE }, pack: { shots: PACK, optional: true } },
    slots: { hook: hook(36), line: line(60) },
  },
  'question-card': {
    version: 1, medium: 'photo', name: 'Question card', size: IMAGE,
    files: { pack: { shots: PACK }, pieces: { shots: ['piece'], optional: true, max: 6 } },
    slots: { hook: { ...hook(44), what: 'a short question people can answer in a comment, ending with "?"' }, line: { ...line(40), what: 'how to answer, such as "Tell us below"' } },
    question: true,
  },
  'carousel-4': {
    version: 1, medium: 'carousel', name: 'Four-slide carousel', size: IMAGE, slides: 4,
    files: { pack: { shots: PACK }, bowl: { shots: ['bowl'], optional: true }, scene: { shots: SCENE, optional: true, max: 2 }, pieces: { shots: ['piece'], optional: true, max: 6 } },
    needsOne: ['bowl', 'scene'],
    slots: {
      hook: hook(34),
      line: { max: 58, required: true, what: 'slide 2: one sentence about the food itself' },
      line2: { max: 58, required: true, what: 'slide 3: one sentence on when or how to enjoy it' },
      cta: { ...cta, required: true },
    },
  },
}

const clamp = (x, [lo, hi], fallback) => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fallback)
const HEX = /^#[0-9a-f]{6}$/i
export const LOOK_KEYS = ['deep', 'mid', 'glow', 'ink', 'accent', 'button', 'buttonInk']

/**
 * Checks a render request against its template. Used on both sides: the app before it asks, the renderer
 * before it draws. Words are plain text, files are names of attached files, and nothing can hold an address.
 * Returns the cleaned spec; throws RangeError with the reason.
 */
export function checkSpec(spec, fileNames = null) {
  const no = (why) => {
    throw new RangeError(why)
  }
  const t = Object.hasOwn(TEMPLATES, spec?.template) ? TEMPLATES[spec.template] : no('unknown template')
  if (spec.version !== t.version) no(`template version ${spec.version} is not available`)
  const slots = {}
  for (const k of Object.keys(spec.slots || {})) if (!t.slots[k]) no(`unknown slot ${k.slice(0, 30)}`)
  for (const [k, s] of Object.entries(t.slots)) {
    const x = spec.slots?.[k]
    if (x == null || x === '') {
      if (s.required) no(`the ${k} is missing`)
      continue
    }
    if (typeof x !== 'string') no(`the ${k} must be text`)
    const clean = x.normalize('NFC').replace(/\p{C}+/gu, (m) => (/^[\u200c\u200d]+$/.test(m) ? m : ' ')).replace(/\s+/g, ' ').trim()
    if ([...clean].length > s.max) no(`the ${k} is longer than ${s.max} characters`)
    if (clean) slots[k] = clean
  }
  const files = {}
  for (const k of Object.keys(spec.files || {})) if (!t.files[k] && k !== 'logo') no(`unknown file role ${k.slice(0, 30)}`)
  for (const [k, f] of [...Object.entries(t.files), ['logo', { optional: true }]]) {
    const list = spec.files?.[k] == null ? [] : [].concat(spec.files[k])
    if (list.some((n) => typeof n !== 'string' || !/^[a-z0-9-]{1,40}$/.test(n))) no(`${k} has a bad file name`)
    if (fileNames && list.some((n) => !fileNames.has(n))) no(`a file for ${k} was not sent`)
    if (list.length < (f.optional ? 0 : (f.min ?? 1))) no(`${k} needs ${f.min ?? 1} file${(f.min ?? 1) > 1 ? 's' : ''}`)
    if (list.length > (f.max ?? 1)) no(`too many files for ${k}`)
    if (list.length) files[k] = list
  }
  if (t.needsOne && !t.needsOne.some((k) => files[k])) no(`needs one of ${t.needsOne.join(' or ')}`)
  const look = {}
  for (const k of LOOK_KEYS) look[k] = HEX.test(spec.look?.[k] || '') ? spec.look[k] : no(`the look needs ${k}`)
  const company = typeof spec.company === 'string' ? spec.company.replace(/\p{C}+/gu, ' ').trim().slice(0, 60) : ''
  const seed = Number.isInteger(spec.seed) && spec.seed >= 0 ? spec.seed % 2 ** 31 : 1
  const focus = {}
  for (const [n, p] of Object.entries(spec.focus || {})) if (/^[a-z0-9-]{1,40}$/.test(n)) focus[n] = { x: clamp(p?.x, [0, 1], 0.5), y: clamp(p?.y, [0, 1], 0.5) }
  return { template: spec.template, version: t.version, slots, files, look, company, seed, focus }
}
