// Autopilot without a database: every line it may use, the gate that lets only those lines out, and the
// choices of what and when. Many cases are drawn at random from a fixed seed, so a failure can be repeated.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
process.env.APP_SECRET ||= Buffer.alloc(32, 7).toString('base64')
process.env.DATABASE_URL ||= 'postgres://unused/unused'
const { LINES, LANGUAGES, MOMENTS } = await import('../src/modules/autopilot/lines.mjs')
const { allowed, compose, onList, refusal, signProblems, signedHash, slotsFor, snapshot, flavourKey, suits } = await import('../src/modules/autopilot/words.mjs')
const { RULES, addDays, freePlaces, momentsAt, resumeAt, themeArms, supply, turn, verdict, writeRecipe } = await import('../src/modules/autopilot/plan.mjs')
const { captionKey, pictureKey, plainText, textKey } = await import('../src/modules/autopilot/once.mjs')
const { claimProblems, strayAmounts, postChecks, NEVER, PROVE } = await import('../src/modules/automation/checks.mjs')
const { slotProblems, wrongFlavours } = await import('../src/modules/creative/words.mjs')
const { hookType } = await import('../src/modules/intel/hooks.mjs')
const { DAYPARTS, TEXT_HOOKS, seeded, slotOf, localParts } = await import('../src/modules/intel/playbook.mjs')
const { TEMPLATES } = await import('../src/modules/creative/templates.mjs')
const { STARTER_THEMES } = await import('../src/modules/intel/understand.mjs')
const { localDay } = await import('../src/modules/intel/calendar.mjs')

const HOUR = 3600_000
const FLAVOURS = ['Mint', 'Peri-Peri', 'Himalayan Salt', 'Salt & Pepper', 'Cream & Onion', 'Chocolate', 'Phool Makhana', '']
export const PRODUCTS = FLAVOURS.map((flavour, i) => ({ id: 'p' + i, name: 'Crunchy Makhana', flavour }))
const BRAND = { name: 'Moomba', company_line: 'Liru Dryfruits & Spices Company', cta: 'Order at moomba.in' }
const sign = (language = 'english', o = {}) => snapshot({ brand: { ...BRAND, language, ...o }, products: PRODUCTS })
const rng = (seed) => { let x = seed >>> 0 || 1; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32) }
const pick = (r, list) => list[Math.floor(r() * list.length)]
const everyText = (lang) => {
  const L = LINES[lang]
  return [...Object.values(L.moments).flatMap((m) => Object.values(m).flat()), ...L.ctas, ...L.asks, ...Object.values(L.flavours).flat(), ...Object.values(L.festivals).flat(2)]
}
const anyRecipe = (r, signed, off = []) => {
  const a = allowed(signed, off)
  const product = pick(r, signed.products)
  if (r() < 0.1) { const festival = pick(r, Object.keys(a.festivals)); return { product: product.id, festival, body: pick(r, a.festivals[festival][2]) } }
  const moment = pick(r, Object.keys(a.moments).filter((m) => suits(m, product)))
  const m = a.moments[moment]
  return { product: product.id, moment, opener: pick(r, m.openers), body: pick(r, m.bodies), ask: pick(r, a.asks), hook: pick(r, m.hooks), line: pick(r, m.lines), taste: pick(r, a.flavours[flavourKey(product.flavour, a.flavours)]), when: pick(r, m.when), cta: pick(r, a.ctas) }
}
// A design that can hold these words.
const drawn = (signed, recipe) => {
  const words = compose(signed, recipe).words
  const template = Object.keys(TEMPLATES).reverse().find((t) => slotsFor(t, words))
  return { template, slots: slotsFor(template, words) }
}

describe('the lines', () => {
  for (const lang of LANGUAGES) {
    test(`${lang}: no claim, price, amount, link, tag, emoji or placeholder in any line`, () => {
      for (const t of everyText(lang)) {
        const c = claimProblems(t)
        assert.deepEqual([...c.never, ...c.unproven], [], t)
        assert.deepEqual(strayAmounts(t, ''), [], t)
        assert.ok(!/[#@]|https?:|www\.|₹|\bRs\b|%|\p{Extended_Pictographic}/iu.test(t), t)
        assert.equal(t, t.normalize('NFC').replace(/\s+/g, ' ').trim(), 'stored tidy: ' + t)
        assert.ok(t.length >= 3 && t.length <= 120, t)
        for (const x of t.match(/\{.*?\}/g) || []) assert.ok(['{p}', '{b}'].includes(x), t)
      }
    })
    test(`${lang}: right script, right length for its place, and one of the openings that are learned from`, () => {
      const L = LINES[lang]
      for (const t of everyText(lang)) {
        const deva = /\p{Script=Devanagari}/u.test(t)
        assert.equal(deva, lang === 'hindi', t)
      }
      const max = (list, n) => list.forEach((t) => assert.ok([...t].length <= n && !t.includes('{'), `${t} (${[...t].length} of ${n})`))
      for (const [id, m] of Object.entries(L.moments)) {
        assert.ok(MOMENTS[id], id)
        assert.deepEqual([m.hooks.length, m.openers.length, m.lines.length, m.when.length, m.bodies.length], [12, 24, 4, 4, 5], id)
        for (const [k, x] of Object.entries(m)) assert.equal(new Set(x).size, x.length, `${id} ${k}: a line twice`)
        max(m.hooks, 34)
        max(m.lines, 54)
        max(m.when, 58)
        m.bodies.forEach((t) => assert.ok(t.includes('{p}'), t))
        assert.ok(m.hooks.some((t) => /\?$/.test(t)), id + ' has a question for the question card')
        m.openers.forEach((t) => assert.ok(TEXT_HOOKS.includes(hookType(t)), `${t}: ${hookType(t)}`))
        assert.ok(new Set(m.openers.map(hookType)).size >= 2, id + ' has different kinds of opening')
        assert.ok(!m.hooks.some((x) => m.openers.includes(x)), id)
      }
      max(L.ctas, 24)
      Object.values(L.flavours).forEach((x) => max(x, 54))
      Object.values(L.festivals).forEach((f) => { assert.equal(f.length, 4); assert.equal(new Set(f[2]).size, 3); max([f[0]], 30); max([f[3]], 54); assert.ok(f[1].includes('{b}')) })
      assert.deepEqual([new Set(L.asks).size, new Set(L.ctas).size], [12, 10])
      const all = Object.values(L.moments).flatMap((m) => m.openers)
      assert.equal(new Set(all).size, all.length, 'no opening twice')
    })
  }
  test('all three languages hold the same moments, flavours and festivals', () => {
    for (const k of ['moments', 'flavours', 'festivals']) for (const lang of LANGUAGES) assert.deepEqual(Object.keys(LINES[lang][k]), Object.keys(LINES.english[k]))
    assert.deepEqual(Object.keys(LINES.english.moments), Object.keys(MOMENTS))
  })
  test('every moment belongs to a theme Relay sorts posts by, never health, protein or offers', () => {
    const themes = STARTER_THEMES.map((t) => t[0])
    for (const m of Object.values(MOMENTS)) {
      assert.ok(themes.includes(m.theme))
      assert.ok(!['health', 'protein', 'offer'].includes(m.theme))
    }
  })
  test('a flavour line names its own flavour and no other', () => {
    for (const lang of LANGUAGES) for (const p of PRODUCTS) for (const t of LINES[lang].flavours[flavourKey(p.flavour, LINES[lang].flavours)]) assert.deepEqual(wrongFlavours(t, p, PRODUCTS), [], `${p.flavour}: ${t}`)
    assert.equal(flavourKey('Peri-Peri', LINES.english.flavours), 'peri peri')
    assert.equal(flavourKey('Salt & Pepper', LINES.english.flavours), 'salt pepper')
    assert.equal(flavourKey('Cream & Onion', LINES.english.flavours), 'cream onion')
    assert.equal(flavourKey('Phool Makhana', LINES.english.flavours), 'other')
  })
  test('chocolate is never put on chaat', () => {
    assert.equal(suits('bowl', { flavour: 'Chocolate' }), false)
    assert.equal(suits('bowl', { flavour: 'Mint' }), true)
  })
})

describe('the gate', () => {
  const r = rng(7)
  test('5,000 posts built from the lines: all accepted, and all pass the older checks too', () => {
    for (let i = 0; i < 5000; i++) {
      const signed = sign(LANGUAGES[i % 3])
      const recipe = anyRecipe(r, signed)
      const made = compose(signed, recipe)
      const concept = drawn(signed, recipe)
      assert.equal(refusal({ signed, recipe, caption: made.caption, concept, productId: recipe.product }), null)
      if (i % 10) continue // the older checks are slower, so every tenth
      const k = postChecks({ caption: made.caption, picture: Object.values(concept.slots).join('\n'), limit: 2200, brand: { cta: signed.cta } })
      assert.deepEqual(k.problems, [], made.caption)
      const product = PRODUCTS.find((p) => p.id === recipe.product)
      assert.deepEqual(slotProblems(concept.template, concept.slots, { product, products: PRODUCTS, language: signed.language }), [], JSON.stringify(concept))
    }
  })
  test('risky lines nobody tuned for, in three languages: none can get out, wherever they are put', () => {
    const g = JSON.parse(readFileSync(new URL('./evals/autopilot.json', import.meta.url)))
    const signed = sign()
    let tried = 0
    for (const words of g.risky.flatMap((x) => x.lines)) {
      for (const part of ['opener', 'body', 'ask', 'hook', 'line', 'taste', 'when', 'cta', 'moment', 'festival', 'product']) {
        const recipe = { ...anyRecipe(r, signed), [part]: words }
        if (part !== 'festival') delete recipe.festival
        const made = compose(signed, recipe)
        const slots = { hook: words }
        assert.ok(refusal({ signed, recipe, caption: made?.caption ?? words, concept: { template: 'pack-hero', slots }, productId: recipe.product }), `${part}: ${words}`)
        tried++
      }
      // Slipped into the caption, or onto the picture, of an otherwise good post.
      const good = anyRecipe(r, signed)
      const made = compose(signed, good)
      const concept = drawn(signed, good)
      for (const caption of [words, made.caption + ' ' + words, words + '\n' + made.caption, made.caption.replace('#', words + ' #')])
        assert.ok(refusal({ signed, recipe: good, caption, concept, productId: good.product }))
      for (const k of Object.keys(concept.slots)) assert.ok(refusal({ signed, recipe: good, caption: made.caption, concept: { ...concept, slots: { ...concept.slots, [k]: words } }, productId: good.product }))
      assert.ok(refusal({ signed, recipe: good, caption: made.caption, concept: { ...concept, slots: { ...concept.slots, extra: words } }, productId: good.product }))
    }
    assert.equal(tried, 50 * 11)
  })
  test('20,000 random changes to a good post: every one is refused', () => {
    const chars = [...'aeiou nstr!?.,%₹0123456789अआकमशक्ति\u200b\u0301#@']
    for (let i = 0; i < 20_000; i++) {
      const signed = sign(LANGUAGES[i % 3])
      const recipe = anyRecipe(r, signed)
      const made = compose(signed, recipe)
      const concept = drawn(signed, recipe)
      const edit = (s) => {
        const a = [...s]
        const at = Math.floor(r() * a.length)
        const how = r()
        if (how < 0.4) a.splice(at, 0, pick(r, chars))
        else if (how < 0.7) a.splice(at, 1)
        else a[at] = pick(r, chars)
        return a.join('')
      }
      const x = { signed, recipe, caption: made.caption, concept, productId: recipe.product }
      if (i % 2) x.caption = edit(made.caption)
      else {
        const k = pick(r, Object.keys(concept.slots))
        x.concept = { ...concept, slots: { ...concept.slots, [k]: edit(concept.slots[k]) } }
        if (x.concept.slots[k] === concept.slots[k]) continue
      }
      if (x.caption === made.caption && x.concept === concept) continue
      assert.ok(refusal(x), JSON.stringify([x.caption, x.concept.slots]))
    }
  })
  test('a line that was struck out is refused, and so is a post for another product', () => {
    const signed = sign()
    const recipe = { ...anyRecipe(rng(3), signed) }
    while (recipe.festival) Object.assign(recipe, { festival: undefined }, anyRecipe(r, signed))
    const made = compose(signed, recipe)
    const x = { signed, recipe, caption: made.caption, concept: drawn(signed, recipe), productId: recipe.product }
    assert.equal(refusal(x), null)
    for (const k of ['opener', 'body', 'ask', 'hook', 'line', 'taste', 'when', 'cta']) assert.match(refusal({ ...x, off: [recipe[k]] }), /not on the signed list/, k)
    assert.match(refusal({ ...x, productId: 'p9' }), /another product/)
    assert.match(refusal({ ...x, signed: null }), /Nothing is signed/)
    assert.match(refusal({ ...x, signed: { ...signed, brand: 'Farmley' } }), /not the one built/)
    assert.ok(refusal({ ...x, concept: null }))
  })
  test('names that look like objects or patterns do no harm', () => {
    const signed = sign('english', { name: '$& {p} \\1' })
    for (const moment of ['__proto__', 'constructor', 'toString']) assert.equal(onList(signed, [], { ...anyRecipe(r, signed), festival: undefined, moment }), false)
    for (const festival of ['__proto__', 'constructor']) assert.equal(onList(signed, [], { product: 'p0', festival, body: 'x' }), false)
    assert.equal(onList(signed, [], { product: 'p0', festival: 'holi' }), false)
    assert.equal(onList(signed, [], { product: 'p0', festival: 'holi', body: LINES.english.festivals.diwali[2][0] }), false, 'the text of another festival')
    assert.ok(compose(signed, { product: 'p0', festival: 'diwali', body: LINES.english.festivals.diwali[2][0] }).caption.includes('$&'))
  })
  test('what cannot be signed: claims, medical words and placeholders in the names, line or closing', () => {
    assert.deepEqual(signProblems(sign()), [])
    const no = (o, re) => assert.match(signProblems(sign('english', o)).join(' '), re)
    no({ cta: 'Naturally good. Order at moomba.in' }, /call to action says "naturally"/)
    no({ cta: 'Fresh makhana, link in bio' }, /fresh/)
    no({ company_line: 'The purest makhana company' }, /company line says "purest"/)
    no({ name: 'Immunity Foods' }, /brand name says "immunity"/)
    no({ name: '' }, /Add your brand name/)
    no({ cta: 'Order at [link]' }, /placeholder/)
    no({ cta: 'x'.repeat(201) }, /longer/)
    assert.match(signProblems(snapshot({ brand: BRAND, products: [{ id: 'a', name: 'Healthy Makhana', flavour: 'Mint' }] })).join(' '), /Healthy Makhana Mint/)
    assert.match(signProblems(snapshot({ brand: BRAND, products: [] })).join(' '), /at least one product/)
  })
  test('the fingerprint changes with any word, and not with the order things were stored in', () => {
    const a = sign()
    const b = JSON.parse(JSON.stringify(a))
    b.lines = Object.fromEntries(Object.entries(b.lines).reverse())
    assert.equal(signedHash(a), signedHash(b))
    b.lines.ctas[0] += '!'
    assert.notEqual(signedHash(a), signedHash(b))
  })
})

describe('the words, letter for letter', () => {
  const signed = snapshot({ brand: { ...BRAND, language: 'english' }, products: [{ id: 'a', name: 'Crunchy Makhana', flavour: 'Mint' }, { id: 'b', name: 'Crunchy  Makhana', flavour: 'Peri-Peri' }, { id: 'c', name: '365', flavour: '' }] })
  const m = LINES.english.moments.crunch
  const recipe = (product) => ({ product, moment: 'crunch', opener: m.openers[1], body: m.bodies[0], ask: LINES.english.asks[2], hook: m.hooks[0], line: m.lines[1], taste: LINES.english.flavours.mint[0], when: m.when[0], cta: LINES.english.ctas[3] })
  test('a caption is the opening, the body with an ask, the closing line and the tags, for the product asked for', () => {
    const a = compose(signed, recipe('a'))
    assert.equal(a.caption, `${m.openers[1]}\n\nCrunchy Makhana Mint has one job and does it loudly. ${LINES.english.asks[2]}\n\nOrder at moomba.in\n\n#Moomba #CrunchyMakhana #Mint #SnackTime`)
    assert.deepEqual(a.words, { hook: m.hooks[0], line: m.lines[1], taste: LINES.english.flavours.mint[0], when: m.when[0], cta: LINES.english.ctas[3] })
    assert.equal(a.medium, undefined)
    assert.match(compose(signed, recipe('b')).caption, /Crunchy Makhana Peri-Peri has one job.*#PeriPeri #SnackTime$/s)
    // A name of digits only makes no tag, and no flavour leaves no gap.
    assert.match(compose(signed, recipe('c')).caption, /365 has one job.*\n\n#Moomba #SnackTime$/s)
    assert.equal(compose(signed, recipe('zz')), null)
  })
  test('no more than four tags, and none twice', () => {
    const same = snapshot({ brand: { name: 'Mint', language: 'english' }, products: [{ id: 'a', name: 'Mint', flavour: 'Mint' }] })
    assert.match(compose(same, recipe('a')).caption, /\n\n#Mint #SnackTime$/)
    assert.doesNotMatch(compose(same, recipe('a')).caption, /\n\n\n/)
  })
  test('a greeting', () => {
    const g = compose(signed, { product: 'a', festival: 'holi', body: LINES.english.festivals.holi[2][0] })
    assert.equal(g.caption, 'Happy Holi from all of us at Moomba.\nPlay with colour, look after each other and keep the snacks dry.\n\n#Moomba #CrunchyMakhana #Mint #SnackTime')
    assert.deepEqual([g.words, g.medium], [{ hook: 'Happy Holi', line: 'Colours first, snacks after' }, 'photo'])
    assert.equal(compose(signed, { product: 'a', festival: 'nope' }), null)
  })
  test('which words go where on each design, and which design cannot hold them', () => {
    const w = { hook: 'Can you eat just one?', line: 'L', taste: 'T', when: 'W', cta: 'C' }
    assert.deepEqual(slotsFor('pack-hero', w), { hook: w.hook, line: 'T', cta: 'C' })
    assert.deepEqual(slotsFor('pack-hero', { ...w, taste: undefined }), { hook: w.hook, line: 'L', cta: 'C' })
    assert.deepEqual(slotsFor('closeup-line', w), { hook: w.hook, line: 'L' })
    assert.deepEqual(slotsFor('question-card', w), { hook: w.hook, line: 'C' })
    assert.equal(slotsFor('question-card', { ...w, hook: 'No question' }), null)
    assert.deepEqual(slotsFor('carousel-4', w), { hook: w.hook, line: 'T', line2: 'W', cta: 'C' })
    assert.equal(slotsFor('carousel-4', { ...w, when: undefined }), null)
    assert.equal(slotsFor('nope', w), null)
    const max = TEMPLATES['carousel-4'].slots.line.max
    assert.equal(slotsFor('carousel-4', { ...w, taste: 'x'.repeat(max) }).line.length, max)
    assert.equal(slotsFor('carousel-4', { ...w, taste: 'x'.repeat(max + 1) }), null)
  })
  test('striking one line of a greeting drops that greeting only; a moment without lines of a kind is gone', () => {
    const a = allowed(signed, [LINES.english.festivals.holi[1]])
    assert.equal(a.festivals.holi, undefined)
    assert.equal(Object.keys(a.festivals).length, Object.keys(LINES.english.festivals).length - 1)
    const b = allowed(signed, m.when)
    assert.equal(b.moments.crunch, undefined)
    assert.equal(Object.keys(b.moments).length, Object.keys(LINES.english.moments).length - 1)
    // A signed moment this version does not know is not used.
    assert.equal(allowed({ ...signed, lines: { ...signed.lines, moments: { ...signed.lines.moments, later: m } } }).moments.later, undefined)
    assert.equal(onList(signed, [], { ...recipe('zz') }), false)
  })
  test('what stops signing, exactly', () => {
    const say = (brand, products = [{ id: 'a', name: 'Makhana', flavour: 'Mint' }]) => signProblems(snapshot({ brand: { name: 'Moomba', ...brand }, products }))
    assert.deepEqual(say({}), [])
    assert.deepEqual(say({ name: '' }), ['Add your brand name under Settings > Brand voice.'])
    assert.deepEqual(say({}, []), ['Choose at least one product.'])
    assert.deepEqual(say({ cta: 'x'.repeat(200) }), [])
    assert.deepEqual(say({ cta: 'x'.repeat(201) }), ['The call to action is longer than 200 characters.'])
    assert.deepEqual(say({ cta: 'Order at https://moomba.in or moomba.shop today' }), [])
    assert.equal(say({ company_line: 'See moomba.in' }).length, 1)
    assert.equal(say({}, [{ id: 'a', name: 'www.evil.test', flavour: '' }]).length, 1)
    assert.match(say({ cta: 'Pure, natural, healthy, immunity, detox' })[0], /^The call to action says "[^"]+", "[^"]+", "[^"]+"\. On autopilot/)
    assert.equal(signedHash(signed).length, 16)
  })
})

describe('what and when', () => {
  const lines = allowed(sign())
  const Z = ['Asia/Kolkata', 'UTC', 'America/New_York', 'Australia/Lord_Howe', 'Pacific/Kiritimati', 'Europe/London']
  test('10,000 random moments: places are on time, apart, never more than the day allows, never past tomorrow', () => {
    const r = rng(11)
    for (let i = 0; i < 10_000; i++) {
      const timeZone = pick(r, Z)
      const now = new Date(Date.UTC(2027, Math.floor(r() * 12), 1 + Math.floor(r() * 28), Math.floor(r() * 24), Math.floor(r() * 60), Math.floor(r() * 60)))
      const perDay = 1 + Math.floor(r() * 4)
      const times = r() < 0.5 ? [] : [[9], [9, 13], [7, 13, 19], [0, 6, 12, 18]][perDay - 1]
      const taken = freePlaces({ now: new Date(now - 20 * HOUR), timeZone, perDay, times, normal: seeded(i + 1) }).filter(() => r() < 0.6)
      const got = freePlaces({ now, timeZone, perDay, times, taken, normal: seeded(i + 7) })
      const all = [...taken, ...got]
      for (const p of got) {
        assert.ok(p.at - now >= RULES.leadMs && p.at - now <= 49 * HOUR)
        assert.equal(localDay(p.at, timeZone), p.day)
        if (times.length) assert.ok(times.includes(localParts(p.at, timeZone).hour) || timeZone !== 'Asia/Kolkata')
      }
      const keys = all.map((p) => p.day + p.n)
      assert.equal(new Set(keys).size, keys.length)
      for (const a of got) for (const b of all) if (a !== b) assert.ok(Math.abs(a.at - b.at) >= RULES.gapMs, `${now.toISOString()} ${timeZone}`)
      for (const d of new Set(all.map((p) => p.day))) assert.ok(all.filter((p) => p.day === d).length <= perDay)
    }
  })
  test('the numbers the rest relies on', () => {
    assert.deepEqual(RULES, { leadMs: 30 * 60_000, gapMs: 3 * HOUR, graceMs: 2 * HOUR, tries: 3, apart: 150, nudge: 0.15 })
    assert.equal(addDays('2027-02-28', 1), '2027-03-01')
    assert.equal(addDays('2027-01-01', -1), '2026-12-31')
  })
  test('a theme nobody has results for starts even; a rising one and a gap each add a little', () => {
    const [t, g, r] = themeArms({ theme: [{ value: 'taste', mean: 0.2, sd: 0.1, own: 4 }] }, ['taste', 'gifting', 'recipe'], { rising: ['gifting'], gaps: ['taste', 'gifting'] })
    assert.deepEqual([t.mean, t.sd, t.own, t.rising, t.gap], [0.35, 0.1, 4, false, true])
    assert.deepEqual([g.mean, g.lift, g.own, g.competitor, g.rising, g.gap], [0.3, 1, 0, 0, true, true])
    assert.deepEqual([r.mean, r.lift, r.own, r.competitor, r.rising], [0, 1, 0, 0, undefined])
    assert.ok(r.sd > 0)
  })
  test('the time of day that does best is taken, with weekdays and weekends learned apart', () => {
    const arms = [{ value: 'weekday-night', mean: 9, sd: 0.01 }, { value: 'weekend-morning', mean: 9, sd: 0.01 }]
    const hours = (iso) => freePlaces({ now: new Date(iso), timeZone: 'Asia/Kolkata', perDay: 1, arms, normal: seeded(3) }).map((x) => [x.day, new Date(+x.at + 5.5 * HOUR).getUTCHours()])
    assert.deepEqual(hours('2027-01-07T19:00:00Z'), [['2027-01-08', 21], ['2027-01-09', 9]]) // Friday, Saturday
    assert.deepEqual(hours('2027-01-09T19:00:00Z'), [['2027-01-10', 9], ['2027-01-11', 21]]) // Sunday, Monday
  })
  test('the edges: half an hour is enough time and less is not, three hours apart is enough', () => {
    const places = (now, o = {}) => freePlaces({ now: new Date(now), timeZone: 'UTC', perDay: 1, times: [9], normal: seeded(1), ...o }).map((x) => x.day)
    assert.deepEqual(places('2027-01-05T08:30:00Z'), ['2027-01-05', '2027-01-06'])
    assert.deepEqual(places('2027-01-05T08:30:01Z'), ['2027-01-06'])
    assert.deepEqual(places('2027-01-04T17:00:00Z'), ['2027-01-05'], 'today and tomorrow, no further')
    const near = (h) => places('2027-01-05T00:00:00Z', { perDay: 2, taken: [{ day: '2027-01-05', n: 2, at: new Date(`2027-01-05T${h}:00Z`) }] })
    assert.deepEqual(near('06:00'), ['2027-01-05', '2027-01-06'])
    assert.deepEqual(near('06:01'), ['2027-01-06'])
    assert.deepEqual(near('11:59'), ['2027-01-06'])
    assert.deepEqual(near('12:00'), ['2027-01-05', '2027-01-06'])
  })
  test('a time that has passed today is skipped, not caught up', () => {
    const now = new Date('2027-01-05T10:00:00Z') // 15:30 in Kolkata
    const got = freePlaces({ now, timeZone: 'Asia/Kolkata', perDay: 2, times: [9, 19], normal: seeded(1) })
    assert.deepEqual(got.map((x) => [x.day, x.n, x.at.toISOString()]), [['2027-01-05', 2, '2027-01-05T13:30:00.000Z'], ['2027-01-06', 1, '2027-01-06T03:30:00.000Z'], ['2027-01-06', 2, '2027-01-06T13:30:00.000Z']])
  })
  test('run day after day, every time of day has its chance, the evening too', () => {
    const n = {}
    const normal = seeded(21)
    let taken = []
    // A round every ten minutes for 60 days: each day is planned at the first moment it can be.
    for (let t = Date.parse('2027-01-03T18:30:00Z'); t < Date.parse('2027-03-04T18:30:00Z'); t += 10 * 60_000) {
      const got = freePlaces({ now: new Date(t), timeZone: 'Asia/Kolkata', perDay: 1, taken: taken.slice(-3), normal })
      for (const p of got) { const h = new Date(+p.at + 5.5 * HOUR).getUTCHours(); n[h] = (n[h] || 0) + 1 }
      taken = [...taken, ...got]
    }
    assert.deepEqual(Object.keys(n).map(Number), DAYPARTS.map((d) => d[3]))
    assert.ok(Object.values(n).every((x) => x >= 7), JSON.stringify(n))
  })
  test('a greeting takes the first time of its day', () => {
    for (let s = 1; s < 30; s++) {
      const got = freePlaces({ now: new Date('2027-01-13T12:00:00Z'), timeZone: 'Asia/Kolkata', perDay: 1, early: ['2027-01-14'], normal: seeded(s) })
      assert.equal(got.find((x) => x.day === '2027-01-14').at.toISOString(), '2027-01-14T03:30:00.000Z')
    }
  })
  test('moments fit the hour, the day of the week, the season and the flavour', () => {
    const at = (iso) => momentsAt({ lines, at: new Date(iso), timeZone: 'Asia/Kolkata', product: PRODUCTS[0] })
    const monMorning = at('2027-01-04T03:30:00Z')
    assert.ok(monMorning.includes('desk') && !monMorning.includes('midnight') && !monMorning.includes('weekend') && !monMorning.includes('rain'))
    const satNight = at('2027-07-10T15:30:00Z')
    assert.ok(satNight.includes('midnight') && satNight.includes('weekend') && satNight.includes('rain') && satNight.includes('study') && !satNight.includes('desk'))
    assert.ok(!momentsAt({ lines, at: new Date('2027-01-04T03:30:00Z'), timeZone: 'Asia/Kolkata', product: PRODUCTS[5] }).includes('bowl'))
  })
  // Years of planning without a database: what comes back, when, and what never does.
  const plan = (language, { days, perDay, seed, hours = null }) => {
    const signed = sign(language)
    const lines = allowed(signed)
    const normal = seeded(seed)
    const r = rng(seed)
    const history = []
    const texts = new Set()
    const captions = new Set()
    const taken = (x) => texts.has(textKey(x))
    const out = { posts: 0, first: null, closest: Infinity, end: null }
    const last = new Map()
    for (let d = 0; d < days; d++) for (let k = 0; k < perDay; k++) {
      const hour = hours ? hours[k] : pick(r, [[9, 13], [18, 21]][perDay > 1 ? k : Math.floor(r() * 2)])
      const at = new Date(Date.parse('2027-01-01T00:00:00Z') + d * 24 * HOUR + (hour - 5.5) * HOUR)
      const x = writeRecipe({ lines, product: PRODUCTS[out.posts % 7], at, timeZone: 'Asia/Kolkata', playbook: {}, arms: themeArms({}, ['taste', 'recipe', 'gifting']), history, taken, normal })
      if (!x) { out.end ??= d; continue }
      const { recipe } = x
      const key = captionKey(compose(signed, recipe).caption)
      assert.ok(!captions.has(key) && !taken(recipe), `day ${d}: ${recipe.opener}`)
      if (last.has(recipe.opener)) { out.first ??= d; out.closest = Math.min(out.closest, d - last.get(recipe.opener)) }
      if (history[0]) assert.notEqual(history[0].moment, recipe.moment, 'day ' + d)
      captions.add(key)
      texts.add(textKey(recipe))
      last.set(recipe.opener, d)
      history.unshift(recipe)
      out.posts++
    }
    return out
  }
  for (const language of LANGUAGES)
    test(`${language}: a year and a half of posts without one caption, or one first line with its text, twice`, (t) => {
      for (const [seed, perDay] of [[1, 1], [2, 2], [3, 2]]) {
        const got = plan(language, { days: 540, perDay, seed })
        t.diagnostic(`${perDay} a day: ${got.posts} posts, a first line comes back on day ${got.first}, soonest after ${got.closest} days`)
        assert.equal(got.posts, 540 * perDay)
        assert.ok(got.first >= 280 / perDay && got.closest >= 90 / perDay && got.first <= 336 / perDay, JSON.stringify(got))
      }
    })
  test('the least used first line goes first, and one is never used with the same text again', () => {
    const at = new Date('2027-01-05T13:30:00Z')
    const go = (history, taken) => writeRecipe({ lines, product: PRODUCTS[0], at, timeZone: 'Asia/Kolkata', playbook: {}, arms: themeArms({}, ['taste', 'recipe', 'gifting']), history, taken, normal: seeded(3) })
    const fits = momentsAt({ lines, at, timeZone: 'Asia/Kolkata', product: PRODUCTS[0] })
    const all = fits.flatMap((moment) => lines.moments[moment].openers.map((opener) => ({ moment, opener })))
    // Everything used once but one line: that one, even though its moment rests only one post.
    const only = { moment: 'chai', opener: lines.moments.chai.openers[20] }
    const others = all.filter((x) => x.opener !== only.opener)
    assert.equal(go([...others].reverse().map((x) => ({ ...x }))).recipe.opener, only.opener)
    // Used by the post just before: another moment first.
    assert.notEqual(go([{ moment: 'chai', opener: lines.moments.chai.openers[0] }, ...others]).recipe.moment, 'chai')
    // Four of its five texts went out: the fifth. All five: not this line any more.
    const texts = lines.moments.chai.bodies
    assert.equal(go(others, (x) => x.opener === only.opener && x.body !== texts[2]).recipe.body, texts[2])
    assert.notEqual(go(others, (x) => x.opener === only.opener).recipe.opener, only.opener)
    assert.equal(go([], () => true), null, 'nothing left: no post, never an old one')
  })
  test('how long the lines last: counted in days, for the hours and the month there are', () => {
    const o = { lines, history: [], taken: () => false, products: PRODUCTS, now: new Date('2027-01-05T06:00:00Z'), timeZone: 'Asia/Kolkata' }
    assert.deepEqual(supply({ ...o, perDay: 1 }), { first: 13 * 24, all: 13 * 24 * 5 }) // no rain in January
    assert.deepEqual(supply({ ...o, perDay: 1, now: new Date('2027-07-05T06:00:00Z') }), { first: 14 * 24, all: 14 * 24 * 5 })
    assert.deepEqual(supply({ ...o, perDay: 2, times: [9, 13] }), { first: 11 * 12, all: 11 * 60 }) // nor films and late nights at 9 and 1
    assert.equal(supply({ ...o, perDay: 1, products: [PRODUCTS[5]] }).first, 12 * 24) // chocolate on chaat: never
    const used = lines.moments.crunch.openers.map((opener) => ({ opener, moment: 'crunch' }))
    assert.deepEqual(supply({ ...o, perDay: 1, history: used, taken: (x) => used[0].opener === x.opener }), { first: 12 * 24, all: 13 * 120 - 5 })
  })
  test('results move the choice: a theme and a moment that did well come up more', () => {
    const count = (arms, results = []) => {
      const n = {}
      const normal = seeded(5)
      for (let i = 0; i < 400; i++) {
        const d = writeRecipe({ lines, product: PRODUCTS[0], at: new Date('2027-01-05T13:30:00Z'), timeZone: 'Asia/Kolkata', playbook: {}, arms, results, normal })
        n[MOMENTS[d.recipe.moment].theme] = (n[MOMENTS[d.recipe.moment].theme] || 0) + 1
        n[d.recipe.moment] = (n[d.recipe.moment] || 0) + 1
      }
      return n
    }
    const base = ['taste', 'recipe', 'gifting']
    const flat = count(themeArms({}, base))
    const lifted = count(themeArms({ theme: [{ value: 'gifting', mean: 0.6, sd: 0.15, own: 5, competitor: 9 }, { value: 'taste', mean: -0.3, sd: 0.15 }, { value: 'recipe', mean: -0.3, sd: 0.15 }] }, base))
    assert.ok(lifted.gifting > flat.gifting * 2 && lifted.gifting > 350, JSON.stringify([flat, lifted]))
    const m = count(themeArms({}, base), Array.from({ length: 12 }, () => ({ moment: 'chai', outcome: 2.5 })))
    assert.ok(m.chai > (flat.chai || 0) * 2, JSON.stringify([flat.chai, m.chai]))
    assert.ok(themeArms({}, base, { rising: ['taste'], gaps: ['taste'] })[0].mean > 0.29)
  })
  test('the last try is plain: the shortest words, so they fit any design', () => {
    const d = writeRecipe({ lines, product: PRODUCTS[0], at: new Date('2027-01-05T13:30:00Z'), timeZone: 'Asia/Kolkata', playbook: {}, arms: themeArms({}, ['taste', 'recipe', 'gifting']), normal: seeded(4), plain: true })
    const m = lines.moments[d.recipe.moment]
    assert.ok([...m.hooks].sort((a, b) => a.length - b.length).slice(0, 4).includes(d.recipe.hook))
  })
  test('the kind of opening that does best is used, among those not used lately', () => {
    const kinds = {}
    for (let i = 1; i <= 60; i++) {
      const d = writeRecipe({ lines, product: PRODUCTS[0], at: new Date('2027-01-05T13:30:00Z'), timeZone: 'Asia/Kolkata', playbook: { hook: [{ value: 'question', mean: 5, sd: 0.01 }] }, arms: themeArms({}, ['taste', 'recipe', 'gifting']), normal: seeded(i) })
      assert.equal(d.picks.hook.value, hookType(d.recipe.opener))
      assert.equal(d.picks.slot.value, slotOf(19, 'Tuesday'))
      const any = lines.moments[d.recipe.moment].openers.some((x) => hookType(x) === 'question')
      if (any) kinds[d.picks.hook.value] = (kinds[d.picks.hook.value] || 0) + 1
    }
    assert.deepEqual(Object.keys(kinds), ['question'])
  })
  test('bad results move a moment down, and nobody\'s results count for another', () => {
    const count = (results) => { const normal = seeded(9); let n = 0; for (let i = 0; i < 400; i++) if (writeRecipe({ lines, product: PRODUCTS[0], at: new Date('2027-01-05T13:30:00Z'), timeZone: 'Asia/Kolkata', playbook: {}, arms: themeArms({}, ['recipe']), results, normal }).recipe.moment === 'chai') n++; return n }
    const flat = count([])
    assert.ok(count(Array.from({ length: 12 }, () => ({ moment: 'chai', outcome: 0.2 }))) < flat / 3)
    assert.ok(Math.abs(count(Array.from({ length: 12 }, () => ({ moment: 'crunch', outcome: 0.2 }))) - flat) < 5)
    assert.equal(count([{ moment: 'chai', outcome: 0 }, { moment: 'chai', outcome: -1 }]), flat, 'a post without a real result says nothing')
  })
  test('taking turns: the one used longest ago, never used first', () => {
    const n = seeded(2)
    assert.equal(turn(['a', 'b', 'c'], ['a', 'c'], n), 'b')
    assert.equal(turn(['a', 'b', 'c'], ['a', 'c', 'b', 'a'], n), 'b')
    assert.equal(turn(['a'], ['a'], n), 'a')
  })
  test('with every line of a kind struck out there is nothing to write, and no crash', () => {
    const signed = sign()
    const go = (off) => writeRecipe({ lines: allowed(signed, off), product: PRODUCTS[0], at: new Date('2027-01-05T13:30:00Z'), timeZone: 'UTC', playbook: {}, arms: themeArms({}, ['taste', 'recipe', 'gifting']), normal: seeded(1) })
    assert.equal(go(signed.lines.ctas), null)
    assert.equal(go(signed.lines.asks), null)
    assert.equal(go(signed.lines.flavours.mint), null)
    assert.equal(go(Object.values(signed.lines.moments).flatMap((m) => m.hooks)), null)
    assert.ok(go(Object.entries(signed.lines.moments).filter(([k]) => k !== 'crunch').flatMap(([, m]) => m.openers)).recipe.moment === 'crunch')
  })
})

describe('stopping and starting again', () => {
  const now = new Date('2027-01-10T12:00:00Z')
  test('what trips it', () => {
    assert.equal(verdict({}), null)
    assert.equal(verdict({ finished: ['publish', 'picture', 'unconfirmed'] }), 'errors')
    assert.equal(verdict({ finished: ['publish', null, 'publish', 'publish'] }), null)
    assert.equal(verdict({ finished: ['publish', 'publish'] }), null)
    assert.equal(verdict({ outcomes: [0.4, 0.3, 0.49] }), 'weak')
    assert.equal(verdict({ outcomes: [0.4, 0.5, 0.3] }), null)
    assert.equal(verdict({ complaints: 2 }), null)
    assert.equal(verdict({ complaints: 3, blocked: true }), 'complaints')
    assert.equal(verdict({ blocked: true, outcomes: [0, 0, 0] }), 'blocked')
  })
  test('what may start again by itself, and when a person has to look', () => {
    const at = (h) => new Date(+now - h * HOUR).toISOString()
    assert.equal(resumeAt('errors', [], now) - now, 6 * HOUR)
    assert.equal(resumeAt('errors', [{ kind: 'errors', at: at(20) }], now) - now, 6 * HOUR)
    assert.equal(resumeAt('errors', [1, 2].map((d) => ({ kind: 'errors', at: at(24 * d) })), now), null)
    assert.equal(resumeAt('errors', [1, 7].map((d) => ({ kind: 'errors', at: at(24 * d) })), now) - now, 6 * HOUR, 'exactly a week ago no longer counts')
    assert.equal(resumeAt('errors', [8, 9, 10].map((d) => ({ kind: 'errors', at: at(24 * d) })), now) - now, 6 * HOUR)
    assert.equal(resumeAt('weak', [], now) - now, 72 * HOUR)
    assert.equal(resumeAt('blocked', [], now) - now, 48 * HOUR)
    assert.equal(resumeAt('blocked', [{ kind: 'blocked', at: at(24 * 5) }, { kind: 'blocked', at: at(24 * 9) }], now), null)
    assert.equal(resumeAt('complaints', [], now), null)
    // Only stops of the same kind count.
    assert.equal(resumeAt('errors', [1, 2, 3].map((d) => ({ kind: 'weak', at: at(24 * d) })), now) - now, 6 * HOUR)
    assert.equal(resumeAt('blocked', [{ kind: 'blocked', at: at(24 * 5) }], now) - now, 48 * HOUR)
    assert.equal(resumeAt('weak', [1, 5, 9, 13, 17].map((d) => ({ kind: 'weak', at: at(24 * d) })), now) - now, 72 * HOUR)
    assert.equal(verdict({ outcomes: [0.4, 0.3] }), null)
    assert.equal(verdict({ finished: ['late', 'publish', 'publish'] }), null)
  })
})

describe('the same again', () => {
  test('a caption is the same whatever its capitals, spacing, marks, emoji and hashtags', () => {
    const a = 'Turn the volume up. Or just open the pack.\n\nOrder at moomba.in\n\n#Moomba #SnackTime'
    for (const b of ['turn the VOLUME up, or just open the pack! Order at moomba.in', 'Turn the volume up 🔊🔊 Or just open the pack… Order at moomba.in #new #चाय', '  Turn  the volume\tup. Or just open the pack. Order at moomba.in  '])
      assert.equal(captionKey(a), captionKey(b), b)
    assert.notEqual(captionKey(a), captionKey(a.replace('volume', 'music')))
    assert.equal(plainText('चाय के साथ क्या? जवाब यह रहा। #चाय'), 'चाय के साथ क्या जवाब यह रहा')
    assert.notEqual(captionKey('चाय के साथ क्या'), captionKey('चाय क साथ क्या'), 'vowel signs count')
    assert.equal(captionKey('Ｃｒｕｎｃｈ １'), captionKey('crunch 1'))
    assert.equal(captionKey('🔥🔥 #wow'), '', 'nothing said, nothing to compare')
    assert.equal(captionKey(null), '')
  })
  test('text: the first line with its text, not the product, the question or the closing line', () => {
    const x = { product: 'a', opener: 'One.', body: 'Two {p}.', ask: 'Three?' }
    assert.equal(textKey(x), textKey({ ...x, product: 'b', ask: 'Four?' }))
    assert.notEqual(textKey(x), textKey({ ...x, body: 'Two.' }))
    assert.notEqual(textKey(x), textKey({ ...x, opener: 'Two.' }))
    assert.notEqual(textKey({ festival: 'holi', body: 'x' }), textKey({ festival: 'diwali', body: 'x' }))
  })
  test('picture: the design, its photos and its words', () => {
    const x = { template: 'pack-hero', version: 1, files: { pack: 'p1', bowl: 'b1' }, slots: { hook: 'Hear that?', line: 'x' }, hero: 'p1' }
    assert.equal(pictureKey(x), pictureKey({ template: 'pack-hero', files: { bowl: 'b1', pack: 'p1' }, slots: { line: 'X', hook: 'hear that' } }))
    for (const y of [{ template: 'closeup-line' }, { files: { pack: 'p2', bowl: 'b1' } }, { slots: { hook: 'Hear this?', line: 'x' } }]) assert.notEqual(pictureKey(x), pictureKey({ ...x, ...y }))
  })
})
