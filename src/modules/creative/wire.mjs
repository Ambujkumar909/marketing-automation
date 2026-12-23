// How Relay and the renderer hand each other files: a 4-byte length, a JSON note, then the files' bytes one
// after the other. No base64, so a clip costs its own size and nothing more.
export function pack(note, files = []) {
  const head = Buffer.from(JSON.stringify({ ...note, files: files.map(({ bytes, ...f }) => ({ ...f, size: bytes.length })) }))
  const len = Buffer.alloc(4)
  len.writeUInt32BE(head.length)
  return Buffer.concat([len, head, ...files.map((f) => f.bytes)])
}

export function unpack(buf, { maxFiles = 24 } = {}) {
  const no = () => {
    throw new RangeError('malformed message')
  }
  if (!Buffer.isBuffer(buf) || buf.length < 6) no()
  const n = buf.readUInt32BE(0)
  if (n > 256 * 1024 || 4 + n > buf.length) no()
  let note
  try {
    note = JSON.parse(buf.subarray(4, 4 + n))
  } catch {
    no()
  }
  if (!note || typeof note !== 'object' || !Array.isArray(note.files) || note.files.length > maxFiles) no()
  let at = 4 + n
  const files = note.files.map((f) => {
    if (!f || typeof f !== 'object' || !Number.isInteger(f.size) || f.size < 1 || at + f.size > buf.length) no()
    const bytes = buf.subarray(at, (at += f.size))
    return { ...f, bytes }
  })
  if (at !== buf.length) no()
  return { ...note, files }
}
