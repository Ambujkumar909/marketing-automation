// Text embeddings behind one interface. Backends:
//   hash    deterministic pseudo-embeddings from content hashes (tests, development, no model)
//   sidecar the ml/ service on the owner's server: one small multilingual text model on CPU
//   off     nothing is embedded; retrieval falls back to full-text search alone
// Vectors are unit length so cosine similarity is a dot product.
import { createHash } from 'node:crypto'

export const SPACES = {
  text: { dims: 384, model: 'multilingual-e5-small' },
}

export function normalize(v) {
  let n = 0
  for (const x of v) n += x * x
  n = Math.sqrt(n)
  if (!(n > 0) || !Number.isFinite(n)) throw new RangeError('cannot normalise a zero or non-finite vector')
  return v.map((x) => x / n)
}

export function cosine(a, b) {
  if (a.length !== b.length) throw new RangeError('vectors differ in length')
  let dot = 0,
    na = 0,
    nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  if (!(na > 0 && nb > 0)) return 0
  return dot / Math.sqrt(na * nb)
}

// Mean of unit vectors, renormalised. Used for a reel (frames) or carousel (slides).
export function mean(vectors) {
  if (!vectors.length) throw new RangeError('no vectors to average')
  const out = new Array(vectors[0].length).fill(0)
  for (const v of vectors) {
    if (v.length !== out.length) throw new RangeError('vectors differ in length')
    for (let i = 0; i < v.length; i++) out[i] += v[i]
  }
  return normalize(out)
}

// pgvector text form. halfvec stores about 3 significant digits, so 6 decimals is plenty.
export const toSql = (v) => '[' + v.map((x) => (Number.isFinite(x) ? x.toFixed(6) : '0')).join(',') + ']'
export const fromSql = (s) => String(s).replace(/^\[|\]$/g, '').split(',').filter(Boolean).map(Number)

function hashVector(input, dims, salt) {
  const out = new Array(dims)
  let block = Buffer.alloc(0)
  let counter = 0
  for (let i = 0; i < dims; i++) {
    if ((i * 2) % 32 === 0) block = createHash('sha256').update(salt).update(String(counter++)).update(input).digest()
    out[i] = block.readUInt16BE((i * 2) % 32) / 32767.5 - 1
  }
  return normalize(out)
}

const hash = {
  name: 'hash',
  async text(text) {
    return { vec: hashVector(Buffer.from(String(text)), SPACES.text.dims, 'text'), model: 'hash-' + SPACES.text.dims }
  },
}

function sidecar(baseUrl, timeoutMs = 60_000) {
  const call = async (path, body, type) => {
    const res = await fetch(new URL(path, baseUrl), { method: 'POST', body, headers: { 'Content-Type': type }, signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) throw new Error(`embedding service returned ${res.status}`)
    const data = await res.json()
    const space = SPACES.text
    if (!Array.isArray(data.vector) || data.vector.length !== space.dims || !data.vector.every(Number.isFinite))
      throw new Error('embedding service returned a malformed vector')
    return { vec: normalize(data.vector), model: String(data.model || space.model).slice(0, 120) }
  }
  return {
    name: 'sidecar',
    text: (text) => call('/embed/text', JSON.stringify({ text: String(text).slice(0, 8000) }), 'application/json'),
  }
}

const off = { name: 'off', text: async () => null }

export function embedderFrom({ backend = 'hash', url } = {}) {
  if (backend === 'off') return off
  if (backend === 'sidecar') {
    if (!url) throw new Error('ML_URL is required when EMBEDDER=sidecar')
    return sidecar(url)
  }
  return hash
}
