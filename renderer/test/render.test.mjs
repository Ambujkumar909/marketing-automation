// Draws every design for real and compares it with a saved picture. After a wanted change, look at the new
// pictures and save them with: npm run golden
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { render, inspect, packSame, RULES } from '../src/render.mjs'
import { Stage } from '../src/stage.mjs'
import { fit } from '../src/text.mjs'
import { BadFile } from '../src/media.mjs'
import { serve } from '../src/server.mjs'
import { pack as wrap, unpack } from '../../src/modules/creative/wire.mjs'
import * as art from './art.mjs'

const CASES = {
  'pack-hero': ['pack-hero', { hook: 'Your 5 pm just got loud', line: 'Roasted, never fried', cta: 'Save for snack time' }],
  'pack-hero-light': ['pack-hero', { hook: 'Mint, but crunchy', line: 'For the desk drawer' }, { mood: 'light' }],
  'pack-hero-hindi': ['pack-hero', { hook: 'चाय का नया साथी', line: 'पाँच बजे वाली भूख के लिए', cta: 'दोस्त को बताओ' }, { colour: '#c62828' }],
  'closeup-line': ['closeup-line', { hook: 'One handful is a myth', line: 'You have been warned' }],
  'question-card': ['question-card', { hook: 'Tea or coffee with this one?', line: 'Tell us below' }, { colour: '#6d4c41' }],
  'carousel-4': ['carousel-4', { hook: 'Your desk drawer needs this', line: 'Roasted slowly till it snaps', line2: 'Open at 4 pm, share if you must', cta: 'Pick your flavour' }],
  'carousel-4-photos': ['carousel-4', { hook: 'Pack one for the train', line: 'Fits the seat pocket', line2: 'Lasts until Surat', cta: 'Tag your co-traveller' }, { files: { pack: 'pack', scene: ['photo'] } }],
}
const SAVE = process.env.GOLDEN === 'save'
async function small(bytes) {
  const im = await loadImage(bytes)
  const c = createCanvas(216, 270)
  const x = c.getContext('2d')
  x.imageSmoothingQuality = 'high'
  x.drawImage(im, 0, 0, 216, 270)
  return c
}
const difference = (a, b) => {
  const [x, y] = [a, b].map((c) => c.getContext('2d').getImageData(0, 0, 216, 270).data)
  let sum = 0
  for (let i = 0; i < x.length; i++) if (i % 4 !== 3) sum += Math.abs(x[i] - y[i])
  return sum / (216 * 270 * 3)
}

describe('every design', () => {
  for (const [name, [template, slots, o]] of Object.entries(CASES))
    test(name, async () => {
      const r = await render(art.request(template, slots, o))
      assert.deepEqual(r.report.problems, [])
      assert.equal(r.files.length, template === 'carousel-4' ? 4 : 1)
      for (const [i, f] of r.files.entries()) {
        assert.ok(f.bytes.length < 8_000_000 && f.width === 1080 && f.height === 1350)
        const now = await small(f.bytes)
        const path = new URL(`./golden/${name}${r.files.length > 1 ? '-' + (i + 1) : ''}.png`, import.meta.url)
        if (SAVE) writeFileSync(path, now.toBuffer('image/png'))
        else {
          assert.ok(existsSync(path), 'no saved picture for ' + name)
          const d = difference(now, await small(readFileSync(path)))
          assert.ok(d < 2.5, `${name} ${i + 1} changed by ${d.toFixed(2)} of 255 on average`)
        }
      }
      assert.ok(r.sheet.length < 200_000, 'the last look costs one small picture')
    })
  test('the same request gives the same picture, byte for byte', async () => {
    const [a, b] = await Promise.all([1, 2].map(() => render(art.request(...CASES['pack-hero']))))
    assert.ok(a.files[0].bytes.equals(b.files[0].bytes))
  })
  test('every colour and mood stays readable', async () => {
    for (const colour of ['#ffeb3b', '#111111', '#ffffff', '#0d47a1', '#ff6f00', '#7b1fa2', '#9e9e9e'])
      for (const mood of ['dark', 'light']) {
        const r = await render(art.request('pack-hero', CASES['pack-hero'][1], { colour, mood }))
        assert.deepEqual(r.report.problems, [], colour + ' ' + mood)
      }
  })
  test('the longest allowed words fit', async () => {
    const long = (n) => 'crunchy snacks for long train rides and late meetings tonight'.slice(0, n).trim()
    for (const [t, slots] of [['pack-hero', { hook: long(30), line: long(54), cta: long(24) }], ['closeup-line', { hook: long(36), line: long(60) }], ['question-card', { hook: long(43) + '?', line: long(40) }], ['carousel-4', { hook: long(34), line: long(58), line2: 'x' + long(57), cta: long(24) }]])
      assert.deepEqual((await render(art.request(t, slots))).report.problems, [], t)
  })
})

describe('checks', () => {
  const stage = async () => {
    const { spec, files } = art.request('pack-hero', CASES['pack-hero'][1])
    const images = new Map()
    for (const f of files) images.set(f.name, await loadImage(f.bytes))
    return new Stage({ size: [1080, 1350], look: spec.look, seed: 1, images, spec })
  }
  const report = () => ({ texts: [], packs: [], problems: [] })
  test('something drawn over the pack is caught', async () => {
    const s = await stage()
    s.pack('pack', { x: 540, y: 1200, h: 800 })
    assert.ok(packSame(s, s.packs[0]) >= RULES.pack)
    s.ctx.fillStyle = '#ff00ff'
    s.ctx.fillRect(400, 700, 200, 200)
    const r = report()
    inspect(s, r, { where: 'the picture', slide: 0 })
    assert.match(r.problems.join(), /pack is covered or changed/)
  })
  test('words over the pack, off the edge or without contrast are caught', async () => {
    const s = await stage()
    s.ctx.fillStyle = '#888888'
    s.ctx.fillRect(0, 0, 1080, 1350)
    s.pack('pack', { x: 540, y: 1200, h: 800 })
    s.words('hook', 'Over the pack', { x: 400, y: 800, width: 500, height: 200, max: 90, colour: '#808080', check: true })
    s.words('line', 'Edge', { x: 5, y: 20, width: 300, height: 80, max: 60, check: true })
    const r = report()
    inspect(s, r, { where: 'the picture', slide: 0 })
    assert.match(r.problems.join(), /runs over the pack/)
    assert.match(r.problems.join(), /hard to read/)
    assert.match(r.problems.join(), /too near the edge/)
  })
  test('amounts and times are never split over two lines', () => {
    for (const w of [260, 320, 380, 440]) {
      const f = fit('Desk snack at 4 pm for ₹ 99 only', { width: w, height: 900, max: 80, min: 40, lines: 8, weight: 'heavy' })
      const lines = f.lines.map((l) => l.replace(/\u00a0/g, ' '))
      assert.ok(lines.some((l) => l.includes('4 pm')) && lines.some((l) => l.includes('₹ 99')), lines.join('|'))
    }
  })
  test('characters the fonts cannot draw are refused, not drawn as boxes', async () => {
    for (const hook of ['新しい味', 'Crunch 🎉', 'مرحبا']) await assert.rejects(render(art.request('pack-hero', { hook })), /cannot draw/)
  })
  test('hostile requests are refused', async () => {
    const good = art.request(...CASES['pack-hero'])
    await assert.rejects(render({ ...good, spec: { ...good.spec, files: { pack: '../../../etc/passwd' } } }), BadFile)
    await assert.rejects(render({ ...good, files: good.files.map((f) => ({ ...f, bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><image href="http://169.254.169.254/"/></svg>') })) }), BadFile)
    const r = await render(art.request('pack-hero', { hook: '<script>{{7*7}}</script>' }))
    assert.equal(r.report.texts[0].text, '<script>{{7*7}}</script>', 'words are only ever drawn as words')
  })
})

describe('the service', () => {
  let server, at
  before(async () => {
    server = serve()
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    at = 'http://127.0.0.1:' + server.address().port
  })
  after(() => server.close())
  const send = (path, body) => fetch(at + path, { method: 'POST', body })
  test('draws, and answers in its own format', async () => {
    const { spec, files } = art.request(...CASES['carousel-4'])
    const r = await send('/render', wrap({ spec }, files))
    assert.equal(r.status, 200)
    const m = unpack(Buffer.from(await r.arrayBuffer()))
    assert.equal(m.files.length, 5)
  })
  test('refuses what it should, and keeps running', async () => {
    assert.equal((await send('/render', Buffer.from('junk'))).status, 400)
    assert.equal((await send('/nothing', Buffer.from('x'))).status, 404)
    assert.equal((await send('/__proto__', Buffer.from('x'))).status, 404)
    assert.equal((await fetch(at + '/render')).status, 404)
    assert.equal((await send('/photo', Buffer.alloc(21 * 1024 * 1024))).status, 413)
    assert.equal((await fetch(at + '/health')).status, 200)
  })
  test('under load: twenty at once are drawn or told to come back, none is lost', async () => {
    const { spec, files } = art.request(...CASES['pack-hero'])
    const body = wrap({ spec }, files)
    const t = performance.now()
    const s = await Promise.all(Array.from({ length: 20 }, () => send('/render', body).then(async (r) => (await r.arrayBuffer(), r.status))))
    assert.ok(s.every((x) => x === 200 || x === 503), s.join())
    assert.ok(s.filter((x) => x === 200).length >= 6)
    assert.ok(performance.now() - t < 30_000)
    assert.equal((await send('/render', body)).status, 200)
  })
})
