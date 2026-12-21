// A fake Claude for testing the study's plumbing without a key (npm run study -- --live --mock).
// It answers from the gold labels with made-up errors that grow as images shrink or disappear.
// Its numbers say nothing about Claude; they only prove the harness runs end to end.
import { estTextTokens, imageTokensExact } from './tokens.mjs'

function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s + 0x6d2b79f5) >>> 0), (((s ^ (s >>> 15)) * (1 | s)) >>> 0) / 4294967296)
}
const jpegSize = (buf) => {
  let i = 2
  while (i + 9 < buf.length) {
    const m = buf[i + 1]
    const len = buf.readUInt16BE(i + 2)
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }
    i += 2 + len
  }
  return { w: 500, h: 500 }
}

export function mockClient(cases) {
  const byCaption = new Map(cases.map((c) => [c.caption, c]))
  const r = rng(42)
  const seen = new Set()
  const create = async (params) => {
    const content = params.messages[0].content
    const text = content.find((b) => b.type === 'text').text
    const caption = JSON.parse(text).caption
    const c = byCaption.get(caption)
    const imgs = content.filter((b) => b.type === 'image').map((b) => jpegSize(Buffer.from(b.source.data, 'base64')))
    const edge = imgs.length ? Math.max(imgs[0].w, imgs[0].h) : 0
    const g = c.gold
    const seesImage = edge > 0
    const err = edge >= 700 ? 0.04 : edge >= 500 ? 0.05 : edge > 0 ? 0.09 : 0.2
    const flip = (v, alt) => (r() < err ? alt : v)
    const imageOnlyLost = !seesImage && g.image_only
    const screen = seesImage ? g.screen.split(' ').filter(() => r() > err).join(' ') : ''
    const offer = imageOnlyLost ? 'none' : flip(g.offer, 'none')
    const lean = 'screen_text' in params.output_config.format.schema.properties
    const base = {
      summary: 'A snack brand post with a product and headline text',
      hook: caption.split(' ').slice(0, 6).join(' '),
      hook_type: flip(g.hook_type?.[0] || 'none', 'bold-claim'),
      other_label: g.themes.includes('other') ? 'availability' : '',
      offer,
      offer_text: offer === 'none' ? '' : (seesImage ? screen : caption).split(' ').slice(0, 8).join(' '),
      cta: flip(g.cta || 'none', 'none'),
      people: seesImage ? flip(g.people || 'none', 'one') : 'none',
      setting: seesImage ? flip(g.setting || 'graphic', 'studio') : 'graphic',
    }
    const festival = imageOnlyLost && !caption.toLowerCase().includes(g.festival.toLowerCase()) ? '' : g.festival
    let themes = r() < err ? g.themes.slice(0, 1) : g.themes
    // Now and then a broken answer, so the retry and Sonnet routing get exercised.
    if (!params.model.startsWith('claude-sonnet') && r() < 0.05) themes = ['not-a-theme']
    const out = lean
      ? { ...base, format: flip(g.format[0], 'static'), themes, products: [], screen_text: screen, festival, confidence: seesImage ? 8 : g.image_only ? 3 : 7 }
      : { ...base, format_detail: flip(g.format[0], 'static'), themes: themes.map((slug) => ({ slug, confidence: 0.8 })), products: [], on_screen_text: screen, colours: [], festival_or_event: festival, claims: [], language: 'en', confidence: 0.8 }
    const sys = params.system[0].text
    const prefix = estTextTokens(sys) + estTextTokens(JSON.stringify(params.output_config.format.schema))
    const key = params.model + sys
    const cached = seen.has(key)
    seen.add(key)
    const body = JSON.stringify(out)
    return {
      model: params.model,
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: body }],
      usage: {
        input_tokens: estTextTokens(text) + imgs.reduce((s, i) => s + imageTokensExact(i.w, i.h), 0),
        cache_read_input_tokens: cached ? prefix : 0,
        cache_creation_input_tokens: cached ? 0 : prefix,
        output_tokens: Math.ceil(body.length / 3.2),
      },
    }
  }
  return { messages: { create }, beta: { messages: { create } } }
}
