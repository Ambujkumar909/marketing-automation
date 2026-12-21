import { readdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { imageLink } from './image-link.mjs'

const files = new Map()
function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}
export function importPhotos(s, dir) {
  if (!dir) return
  s.imported ??= []
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    if (!f.isFile() || !/^.{1,120}\.jpe?g$/i.test(f.name)) continue
    const path = join(dir, f.name)
    const bytes = readFileSync(path)
    if (bytes.length > 8_000_000 || bytes[0] !== 255 || bytes[1] !== 216)
      continue
    const id = hash(bytes)
    files.set(id, path)
    if (s.imported.includes(id)) continue
    s.assets.push({
      id,
      title: f.name.replace(/\.jpe?g$/i, ''),
      type: 'Photo',
      url: 'relay:' + id,
      local: true,
    })
    s.imported.push(id)
  }
}
export function readPhoto(id) {
  if (!files.has(id)) throw Error('Local photo unavailable.')
  const bytes = readFileSync(files.get(id))
  if (hash(bytes) !== id) throw Error('Photo changed. Select it again.')
  return bytes
}
export async function publishPhoto(provider, p, save) {
  if (!p.url?.startsWith('relay:') || p.container)
    return provider.publish(p, save)
  const link = await imageLink(readPhoto(p.url.slice(6)))
  try {
    const pending = { ...p, url: link.url }
    const done = await provider.publish(
      pending,
      () => {
        p.container = pending.container
        save()
      },
      true,
    )
    if (pending.remote) p.remote = pending.remote
    return done
  } finally {
    link.close()
  }
}
