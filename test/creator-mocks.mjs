// Stand-ins for the two services the creator calls: the Claude API and the renderer container. Both speak
// real HTTP on this machine, so the clients, retries and limits under test are the ones that ship.
import { createServer } from 'node:http'
import { pack, unpack } from '../src/modules/creative/wire.mjs'

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + server.address().port)))
const body = async (req) => {
  const c = []
  for await (const x of req) c.push(x)
  return Buffer.concat(c)
}

/** answers: { task keyword → (data, request) => object }. The keyword is looked for in the instructions. */
export async function aiMock() {
  const calls = []
  const m = {
    calls,
    answers: {
      'Write one original': (d) => ({ caption: `${{ question: 'Pudina, but crunchy?', number: '2 minutes to snack time.' }[d.plan?.hook] || 'Pudina, but make it crunchy.'}\n${d.product ? d.product.flavour + ' makhana' : 'Makhana'} for the 5 pm slump. Tag your snack partner.`, angle: 'a', hypothesis: 'h', hookLine: 'Pudina, but crunchy', cta: 'Tag a friend', visual: { scene: 's', productShot: 'p', onScreenText: 't', mood: 'm' }, beats: ['one'] }),
      'Independently review': () => ({ pass: true, reason: '' }),
      'Write the words': (d) => ({ designs: d.designs.map((x, i) => ({ hook: `Snack idea ${'abcdef'[i]}${calls.filter((c) => c.kind === 'Write the words').length}?`, line: 'For the 5 pm slump', line2: 'Open at your desk', cta: 'Tag a friend' })) }),
      'Take a last look': () => ({ problems: [] }),
      'Sort one photo': () => ({ shot: 'pack_front', product: 1, packWords: 'CRUNCHY MAKHANA MINT', x: 50, y: 40 }),
    },
    status: 200,
  }
  const server = createServer(async (req, res) => {
    const p = JSON.parse(await body(req))
    const system = p.system.map((s) => s.text).join(' ')
    const kind = Object.keys(m.answers).find((k) => system.includes(k))
    const text = p.messages[0].content.find((c) => c.type === 'text').text
    let data = text
    try { data = JSON.parse(text) } catch {}
    calls.push({ kind, model: p.model, data, images: p.messages[0].content.filter((c) => c.type === 'image').length })
    const send = (status, o) => (res.writeHead(status, { 'content-type': 'application/json' }), res.end(JSON.stringify(o)))
    if (m.status !== 200) return send(m.status, { type: 'error', error: { type: 'api_error', message: 'mock' } })
    const out = kind ? await m.answers[kind](data, p) : { }
    send(200, { id: 'msg_1', type: 'message', role: 'assistant', model: p.model, stop_reason: 'end_turn', stop_sequence: null, content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 1000, output_tokens: 100 } })
  })
  m.url = await listen(server)
  m.close = () => (server.closeAllConnections(), server.close())
  return m
}

export const JPEG = Buffer.from('ffd8ffe000104a46494600010100000100010000ffdb004300030202020202030202020303030304060404040404080606050609080a0a090809090a0c0f0c0a0b0e0b09090d110d0e0f101011100a0c12131210130f101010ffc9000b080001000101011100ffcc000600101005ffda0008010100003f00d2cf20ffd9', 'hex')
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
export const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(400, 7)])

export async function rendererMock() {
  const m = {
    calls: [],
    problems: () => [],
    photo: () => ({ width: 2000, height: 2500, blur: 4, light: 120, cutout: false, problem: null }),
    video: () => ({ width: 1080, height: 1920, seconds: 21, hasSound: true, notes: [] }),
    status: 200,
  }
  const server = createServer(async (req, res) => {
    let b
    try { b = await body(req) } catch { return }
    const fail = (status, error) => (res.writeHead(status, { 'content-type': 'application/json' }), res.end(JSON.stringify({ error })))
    if (m.status !== 200) return fail(m.status, 'mock')
    let out
    if (req.url === '/render') {
      const { spec, files } = unpack(b)
      m.calls.push({ path: req.url, spec, files: files.map((f) => ({ name: f.name, mime: f.mime, size: f.bytes.length })) })
      const n = spec.template === 'carousel-4' ? 4 : 1
      out = pack({ report: { texts: [{ contrast: 7 }], packs: [{ same: 0.99 }], problems: m.problems(spec) } }, [...Array.from({ length: n }, () => ({ mime: 'image/jpeg', bytes: JPEG })), { role: 'sheet', mime: 'image/jpeg', bytes: JPEG }])
    } else if (req.url === '/photo') {
      m.calls.push({ path: req.url })
      out = pack(m.photo(b), [{ name: 'small', mime: 'image/jpeg', bytes: JPEG }])
    } else if (req.url === '/video') {
      m.calls.push({ path: req.url, size: b.length })
      const v = m.video(b)
      if (v.error) return fail(400, v.error)
      out = pack(v, [{ name: 'video', mime: 'video/mp4', bytes: MP4 }, { name: 'cover-0', mime: 'image/jpeg', at: 0.3, bytes: JPEG }])
    } else return fail(404, 'not found')
    res.writeHead(200, { 'content-length': out.length })
    res.end(out)
  })
  m.url = await listen(server)
  m.close = () => (server.closeAllConnections(), server.close())
  return m
}
