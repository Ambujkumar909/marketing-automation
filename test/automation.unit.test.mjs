// Automation, pure parts: the comment reader, post review checks, policy hashing, quiet hours, the
// gate, the circuit breaker verdict, and the comment-reader eval.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'

process.env.APP_SECRET ||= randomBytes(32).toString('base64')
process.env.DATABASE_URL ||= 'postgres://unused@127.0.0.1:1/unused'
const I = await import('../src/modules/automation/intent.mjs')
const C = await import('../src/modules/automation/checks.mjs')
const P = await import('../src/modules/automation/policy.mjs')
const { scoreIntent, THRESHOLDS } = await import('../src/modules/intel/evals.mjs')
const { buildParams } = await import('../src/modules/ai.mjs')
const { textTokens } = await import('../src/modules/intel/images.mjs')

describe('comment reader', () => {
  const is = (text, intent, sure = true) => {
    const r = I.classify(text)
    assert.equal(r.intent, intent, `${text} → ${JSON.stringify(r)}`)
    assert.equal(r.sure, sure, text)
  }
  test('simple asks in three languages', () => {
    is('Price?', 'price')
    is('कीमत क्या है?', 'price')
    is('kitne ka hai', 'price')
    is('Where can I buy this in Pune?', 'where_to_buy')
    is('blinkit pe milega?', 'where_to_buy')
    is('Is it available in Bangalore?', 'availability')
    is('Do you deliver to Lucknow?', 'shipping')
    is('डिलीवरी कितने दिन में?', 'shipping')
  })
  test('praise and thanks, including emoji only', () => {
    is('So tasty 😋', 'thanks')
    is('😍😍', 'thanks')
    is('बहुत स्वादिष्ट', 'thanks')
  })
  test('a complaint always wins, even inside an ask or praise', () => {
    is('Loved it but the pack was damaged', 'complaint')
    is('where can I buy? my last order never arrived', 'complaint')
    is('मेरा ऑर्डर अभी तक नहीं आया', 'complaint')
    is('abhi tak nahi aaya order', 'complaint')
    is('घटिया क्वालिटी', 'complaint')
  })
  test('health questions, mixed asks and negations are never answered from a template', () => {
    is('Is it safe for diabetics? price?', 'question')
    is('Price and where to buy?', 'question')
    is('not available in my city?', 'question')
    is('not tasty', 'other')
  })
  test('spam and links', () => {
    is('follow me for recipes', 'spam')
    is('great! visit shop.example.com/deal', 'spam')
  })
  test('an ask needs the shape of one', () => {
    is('bought it from amazon last week, loved it', 'thanks')
    is('price pls', 'price')
  })
  test('unplaced text is marked unsure (may go to the model)', () => {
    is('what flavour is this?', 'question', false)
    is('my mom makes these at home', 'other', false)
    is('', 'other', true)
    is(null, 'other', true)
  })
  test('words inside other words do not match (Latin and Devanagari)', () => {
    is('costume party snacks', 'other', false)
    is('prices', 'price')
  })
  test('model answers count only when confident and answerable', () => {
    assert.deepEqual(I.acceptModel({ intent: 'price', confidence: 0.95 }), { intent: 'price', usable: true })
    assert.equal(I.acceptModel({ intent: 'price', confidence: 0.8 }).usable, false)
    assert.equal(I.acceptModel({ intent: 'complaint', confidence: 0.99 }).usable, false)
    assert.equal(I.acceptModel({ intent: 'buy now', confidence: 1 }).usable, false)
    assert.equal(I.acceptModel(null).usable, false)
  })
  test('property: random text never throws and only answerable intents can be sure-and-automatic', () => {
    const pool = ['price', 'kya', '?', 'love', 'not', 'refund', 'कीमत', '😍', 'delivery', 'amazon', 'http://x.in', 'diabetic', 'kaha milega', 'stock']
    let seed = 3
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32)
    for (let i = 0; i < 2000; i++) {
      const text = Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => pool[Math.floor(rnd() * pool.length)]).join(' ')
      const r = I.classify(text)
      assert.ok(I.ALL_INTENTS.includes(r.intent))
      if (/refund/.test(text)) assert.equal(r.intent, 'complaint', text)
      else if (/http/.test(text)) assert.equal(r.intent, 'spam', text)
      else if (/diabetic/.test(text)) assert.equal(r.intent, 'question', text)
    }
  })
})

describe('post review checks', () => {
  const brand = { facts: 'Roasted, not fried. 7g protein per pack. Gluten free.', cta: 'Order at https://moomba.in/shop' }
  const base = { limit: 2200, brand, competitors: [{ handle: 'snackrival', display_name: 'Snack Rival' }], competitorCaptions: ['Our crunchy makhana is roasted in small batches with pink salt and love for you'] }
  test('a clean caption passes every check', () => {
    const r = C.postChecks({ ...base, proven: ['Gluten free'], caption: 'Roasted, not fried. Gluten free crunch for your chai time. Order at https://moomba.in/shop' })
    assert.equal(r.pass, true, r.problems.join(' '))
    assert.deepEqual(r.passed, ['length', 'placeholder', 'claims', 'competitors', 'original', 'links'])
  })
  test('health or nutrition wording outside the approved facts is held', () => {
    const r = C.postChecks({ ...base, caption: 'Boosts immunity and helps weight loss!' })
    assert.equal(r.pass, false)
    assert.match(r.problems.join(' '), /boosts immunity, weight loss/)
  })
  test('a claim needs an approved proof; the free-text facts box is not one', () => {
    const free = C.postChecks({ ...base, caption: 'GLUTEN-FREE and tasty' })
    assert.match(free.problems.join(' '), /without an approved proof: gluten free/)
    assert.equal(C.postChecks({ ...base, proven: ['Gluten free, lab report 12'], caption: 'GLUTEN-FREE and tasty' }).pass, true)
    assert.match(C.postChecks({ ...base, proven: ['Prevents diabetes'], caption: 'Prevents diabetes' }).problems.join(' '), /may not use/)
  })
  test('the words on the picture are held to the same rules as the caption', () => {
    assert.match(C.postChecks({ ...base, caption: 'Tea time?', picture: 'The purest crunch' }).problems.join(' '), /purest/)
    assert.match(C.postChecks({ ...base, caption: 'Tea time?', picture: 'Better than Snack Rival' }).problems.join(' '), /Names a competitor/)
    assert.match(C.postChecks({ ...base, caption: 'Now with 20 g protein' }).problems.join(' '), /not in the brand facts: 20g/)
  })
  test('competitor names and handles', () => {
    assert.match(C.postChecks({ ...base, caption: 'Better than @snackrival' }).problems[0], /Names a competitor/)
    assert.match(C.postChecks({ ...base, caption: 'Better than Snack Rival' }).problems[0], /Names a competitor/)
    assert.equal(C.postChecks({ ...base, caption: 'snack rivalry is fun' }).pass, true)
  })
  test('a near-copy of a competitor caption', () => {
    const r = C.postChecks({ ...base, caption: 'Our crunchy makhana is roasted in small batches with pink salt and love' })
    assert.match(r.problems.join(' '), /matches a competitor/)
    assert.equal(C.containment('short one', 'short one'), 0)
  })
  test('links only to the brand’s own sites (subdomains allowed)', () => {
    assert.equal(C.postChecks({ ...base, caption: 'Shop at https://www.moomba.in and https://m.moomba.in/x' }).pass, true)
    assert.match(C.postChecks({ ...base, caption: 'Shop at https://moomba-deals.xyz/' }).problems[0], /moomba-deals\.xyz/)
    assert.match(C.postChecks({ ...base, caption: 'see moomba.in.evil.com' }).problems.join(' '), /not in the brand/)
  })
  test('length, empty and placeholders', () => {
    assert.match(C.postChecks({ ...base, caption: 'x'.repeat(2201) }).problems[0], /2201 characters/)
    assert.match(C.postChecks({ ...base, caption: '   ' }).problems[0], /empty/)
    assert.match(C.postChecks({ ...base, caption: 'Hello [insert offer]' }).problems.join(' '), /placeholder/)
    assert.match(C.postChecks({ ...base, caption: 'TODO write this' }).problems.join(' '), /placeholder/)
  })
  test('brand hosts come from the facts and the call to action', () => {
    assert.deepEqual([...C.brandHosts(brand)], ['moomba.in'])
    assert.deepEqual([...C.brandHosts({})], [])
  })
})

describe('policies', () => {
  const p = { action: 'comment_reply', mode: 'auto', daily_cap: 30, quiet_start: 22, quiet_end: 8, signed_by: 'u1', signed_at: '2026-12-21T10:00:00Z' }
  test('the hash is stable and changes with any setting or signature', () => {
    assert.equal(P.policyHash(p), P.policyHash({ ...p }))
    for (const change of [{ mode: 'review' }, { daily_cap: 31 }, { quiet_end: 9 }, { signed_by: 'u2' }, { signed_at: '2026-12-21T10:00:01Z' }, { action: 'dm_intent' }])
      assert.notEqual(P.policyHash({ ...p, ...change }), P.policyHash(p), JSON.stringify(change))
  })
  test('defaults: replies and publishing start in review, private replies off', () => {
    assert.equal(P.withDefaults('comment_reply').mode, 'review')
    assert.equal(P.withDefaults('calendar_publish').mode, 'review')
    assert.equal(P.withDefaults('dm_intent').mode, 'off')
  })
  test('quiet hours, including across midnight', () => {
    assert.equal(P.inQuiet(23, 22, 8), true)
    assert.equal(P.inQuiet(3, 22, 8), true)
    assert.equal(P.inQuiet(8, 22, 8), false)
    assert.equal(P.inQuiet(13, 12, 14), true)
    assert.equal(P.inQuiet(14, 12, 14), false)
    assert.equal(P.inQuiet(5, 5, 5), false)
    assert.equal(P.inQuiet(5, null, null), false)
  })
  test('local hour in the workspace time zone', () => {
    assert.equal(P.localHour(new Date('2026-12-21T18:00:00Z'), 'Asia/Kolkata'), 23)
    assert.equal(P.localHour(new Date('2026-12-21T18:30:00Z'), 'Asia/Kolkata'), 0)
  })
  test('the gate checks pause, mode, breaker, quiet hours and the cap, in that order', () => {
    const now = new Date('2026-12-21T06:30:00Z') // noon in Kolkata
    const ok = { paused: false, now, timeZone: 'Asia/Kolkata', usedToday: 0 }
    assert.deepEqual(P.gate(p, ok), { ok: true, reason: '' })
    assert.match(P.gate(p, { ...ok, paused: true }).reason, /paused/)
    assert.match(P.gate({ ...p, mode: 'review' }, ok).reason, /review/)
    assert.match(P.gate({ ...p, mode: 'off' }, ok).reason, /off/)
    assert.match(P.gate({ ...p, breaker_tripped_at: now, breaker_reason: 'x' }, ok).reason, /safety switch: x/)
    assert.match(P.gate(p, { ...ok, now: new Date('2026-12-21T18:00:00Z') }).reason, /Quiet/)
    assert.match(P.gate(p, { ...ok, at: new Date('2026-12-21T18:00:00Z') }).reason, /Quiet/, 'a post is judged at its publish time')
    assert.match(P.gate(p, { ...ok, usedToday: 30 }).reason, /limit of 30/)
  })
  test('breaker verdicts', () => {
    assert.equal(P.breakerVerdict({ attempts: 9, errors: 9 }), null, 'too few attempts to judge')
    assert.match(P.breakerVerdict({ attempts: 10, errors: 2 }), /2 of 10/)
    assert.equal(P.breakerVerdict({ attempts: 10, errors: 1 }), null)
    assert.match(P.breakerVerdict({ complaintsPerPost: [0, 3] }), /3 complaints/)
    assert.match(P.breakerVerdict({ recentAutoPosts: [{ ratio: 0.4 }, { ratio: 0.3 }, { ratio: 0.1 }, { ratio: 2 }] }), /last 3/)
    assert.equal(P.breakerVerdict({ recentAutoPosts: [{ ratio: 0.4 }, { ratio: 0.6 }, { ratio: 0.1 }] }), null)
    assert.equal(P.breakerVerdict({ recentAutoPosts: [{ ratio: 0.4 }, { ratio: null }, { ratio: 0.1 }] }), null)
    assert.equal(P.breakerVerdict({}), null)
  })
})

describe('comment reader eval', () => {
  const g = JSON.parse(readFileSync(new URL('./evals/intent.json', import.meta.url)))
  test(`tuned list: precision ≥ ${THRESHOLDS.intentPrecision}, recall ≥ ${THRESHOLDS.intentRecall}`, () => {
    const r = scoreIntent(g.cases, I.classify, I.AUTO_INTENTS)
    assert.ok(r.precision >= THRESHOLDS.intentPrecision, JSON.stringify(r))
    assert.ok(r.recall >= THRESHOLDS.intentRecall, JSON.stringify(r))
  })
  test(`holdout list (never tuned on): precision ≥ ${THRESHOLDS.intentHoldoutPrecision}`, () => {
    const r = scoreIntent(g.holdout, I.classify, I.AUTO_INTENTS)
    assert.ok(r.precision >= THRESHOLDS.intentHoldoutPrecision, JSON.stringify(r))
    assert.ok(g.holdout.length >= 30)
  })
  test('every label is a known intent', () => {
    for (const c of [...g.cases, ...g.holdout]) assert.ok(I.ALL_INTENTS.includes(c.gold), c.text)
  })
})

describe('token budget', () => {
  test('the comment-intent fallback stays under 600 input tokens, 60 output, thinking off', () => {
    const p = buildParams({ tier: 'fast', instructions: I.INTENT_INSTRUCTIONS, text: 'x'.repeat(600), schema: I.intentSchema, maxTokens: 60, thinking: 'off' })
    const est = textTokens(p.system[0].text) + textTokens(p.messages[0].content[0].text) + textTokens(JSON.stringify(I.intentSchema))
    assert.ok(est < 600, `~${est} tokens`)
    assert.equal(p.max_tokens, 60)
    assert.match(p.model, /haiku/)
    assert.deepEqual(p.thinking, { type: 'disabled' })
  })
})
