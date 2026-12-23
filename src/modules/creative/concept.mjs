// The two model calls behind a picture: one writes the words for all options at once, one takes a last look
// at the finished result. Everything else is code.
import { TEMPLATES } from './templates.mjs'

const S = (props) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false })
const str = { type: 'string' }
export const SLOTS = ['hook', 'line', 'line2', 'cta']

export const WORDS_INSTRUCTIONS =
  'Write the words that go on social media pictures for one product. You get the finished caption, the plan and a numbered list of designs. ' +
  'For each design, in the same order, fill only the parts it lists, within each part\'s character limit; leave the others as empty strings. ' +
  'Give each design its own idea: a small moment, a habit, a craving, a wink. Be specific and plain, the way a friend talks. ' +
  'The hook must make sense alone at a glance, two to seven words, and must not repeat the caption\'s first line. Later parts add something new and never say the hook again. ' +
  'Never use words such as fresh, natural, pure, healthy, premium, guilt-free, best, or any claim, number or price that is not in "allowedClaims" or "facts". ' +
  'Name no other flavour, brand or person. No emoji, hashtags, links, quotation marks or full stops at the end. Do not reuse anything in "avoid".'

const LANGUAGE = { english: 'Simple Indian English.', hinglish: 'Hinglish: everyday Hindi written in Latin letters, mixed with English.', hindi: 'Everyday Hindi in Devanagari script.' }

/** The request for the words. options: [{ template }]; feedback: why earlier words were refused. */
export function wordsRequest({ brand, product, caption, plan, options, proven = [], facts = '', avoid = [], feedback = null, tier = 'fast' }) {
  return {
    task: 'creative_words',
    tier,
    instructions: WORDS_INSTRUCTIONS,
    data: {
      language: LANGUAGE[brand?.language] || LANGUAGE.english,
      brand: { name: brand?.name, voice: brand?.voice, audience: brand?.audience },
      product: { name: product.name, flavour: product.flavour },
      caption,
      ...(plan ? { plan: { theme: plan.themeLabel, day: plan.day, hook: plan.brief?.hookLine, onPicture: plan.brief?.visual?.onScreenText, mood: plan.brief?.visual?.mood } } : {}),
      designs: options.map((o, i) => ({ n: i + 1, design: TEMPLATES[o.template].name, parts: Object.fromEntries(Object.entries(TEMPLATES[o.template].slots).map(([k, s]) => [k, `${s.what}; at most ${s.max} characters${s.required ? '' : ' (may be empty)'}`])) })),
      facts,
      allowedClaims: proven,
      ...(avoid.length ? { avoid } : {}),
      ...(feedback ? { yourLastTry: feedback } : {}),
    },
    schema: S({ designs: { type: 'array', items: S(Object.fromEntries(SLOTS.map((k) => [k, str]))) } }),
    maxTokens: 900,
    thinking: 'off',
    withUsage: true,
  }
}

/** The model's answer as slots per option: only the parts each design has, tidied, empty ones dropped. */
export function readWords(out, options) {
  const list = Array.isArray(out?.designs) ? out.designs : []
  return options.map((o, i) =>
    Object.fromEntries(
      Object.keys(TEMPLATES[o.template].slots)
        .map((k) => [k, String(list[i]?.[k] ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().replace(/^["“”']+|["“”']+$/g, '').replace(/([^.])\.$/, '$1')])
        .filter(([, x]) => x),
    ),
  )
}

export const LOOK_INSTRUCTIONS =
  'Take a last look at this finished social media picture (or the slides of one carousel, left to right) before a person approves it. Report only what a careful brand owner would want fixed: ' +
  'words cut off, unreadable or misspelled; something covering the product; an object that looks broken or badly cut out; words that say or hint at anything about health, fitness, digestion, nutrition, ingredients, purity, being the best or a price that is not in "facts" or "approvedClaims"; anything tasteless or insensitive. ' +
  'Do not comment on taste, style or how well it might do, or on words printed on the pack itself. When all is well, return an empty list.'
export function lookRequest({ sheet, slots, facts, proven }) {
  return {
    task: 'creative_look',
    instructions: LOOK_INSTRUCTIONS,
    images: [sheet],
    data: { wordsOnPicture: slots, facts, approvedClaims: proven },
    schema: S({ problems: { type: 'array', items: str } }),
    maxTokens: 300,
    thinking: 'off',
    withUsage: true,
  }
}
