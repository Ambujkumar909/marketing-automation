// Reads an image's pixel size from its header (PNG, JPEG, WebP, GIF) without decoding it, and
// estimates what Claude will bill for it. Used for token budgets; never trusted for security.

export function imageSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10) return null
  // PNG: IHDR width and height at bytes 16-23.
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('latin1', 12, 16) === 'IHDR')
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  // GIF: little-endian at 6-9.
  if (/^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
  // WebP: VP8 (lossy), VP8L (lossless), VP8X (extended).
  if (buf.length >= 30 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    const kind = buf.toString('latin1', 12, 16)
    if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    if (kind === 'VP8L') {
      const b = buf.readUInt32LE(21)
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }
    }
    if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) }
    return null
  }
  // JPEG: walk the segments to the first start-of-frame marker.
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null
      const marker = buf[i + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      const len = buf.readUInt16BE(i + 2)
      if (len < 2) return null
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
      i += 2 + len
    }
  }
  return null
}

// Claude bills one token per 28 x 28 pixel patch: ceil(w / 28) x ceil(h / 28). Haiku 5.5 and Sonnet 5.5 are
// in the high-resolution tier (Claude 4.7 and later): an image is first scaled down, keeping its shape, to
// the largest size whose long edge rounds to at most 2,576 px and that costs at most 4,784 tokens.
// Source: Anthropic's vision docs, read 21 Dec 2026. Unknown sizes count as the maximum.
export const HIGH_RES = { maxEdge: 2576, maxTokens: 4784 }
const patches = (w, h) => Math.ceil(w / 28) * Math.ceil(h / 28)
const roundTiesToEven = (v) => {
  const f = Math.floor(v)
  return v - f !== 0.5 ? Math.round(v) : f % 2 === 0 ? f : f + 1
}

/** The size the API scales an image to (Anthropic's reference resize: largest width that fits). */
export function resizedSize(width, height, { maxEdge, maxTokens } = HIGH_RES) {
  const fits = (w, h) => Math.ceil(w / 28) * 28 <= maxEdge && Math.ceil(h / 28) * 28 <= maxEdge && patches(w, h) <= maxTokens
  if (fits(width, height)) return [width, height]
  if (height > width) {
    const [h, w] = resizedSize(height, width, { maxEdge, maxTokens })
    return [w, h]
  }
  const ar = width / height
  let lo = 1
  let hi = width
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (fits(mid, Math.max(roundTiesToEven(mid / ar), 1))) lo = mid
    else hi = mid
  }
  return [lo, Math.max(roundTiesToEven(lo / ar), 1)]
}

export function imageTokens(size) {
  if (!size || !(size.width > 0) || !(size.height > 0)) return HIGH_RES.maxTokens
  const [w, h] = resizedSize(size.width, size.height)
  return patches(w, h)
}

// Rough text token estimate (about 3.5 characters per token for English and Hinglish).
export const textTokens = (s) => Math.ceil(String(s ?? '').length / 3.5)

// Estimated input tokens of a Messages request built by ai.buildParams.
export function estimateInputTokens(params) {
  let n = 0
  for (const b of params.system || []) n += textTokens(b.text)
  for (const m of params.messages || [])
    for (const c of Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]) {
      if (c.type === 'text') n += textTokens(c.text)
      else if (c.type === 'image') n += imageTokens(imageSize(Buffer.from(c.source.data, 'base64')))
    }
  n += textTokens(JSON.stringify(params.output_config?.format?.schema || {}))
  return n
}
