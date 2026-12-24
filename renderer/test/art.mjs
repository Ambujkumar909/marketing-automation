// Made-up pictures for the tests: no brand, no client files.
import { createCanvas } from '@napi-rs/canvas'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lookFrom } from '../../src/modules/creative/look.mjs'

const paint = (w, h, fn, type = 'image/png') => {
  const c = createCanvas(w, h)
  fn(c.getContext('2d'), w, h)
  return { mime: type, bytes: c.toBuffer(type) }
}
export const pack = (colour = '#2e7d32') => paint(700, 1000, (x, w, h) => {
  x.fillStyle = '#f7f3ea'
  x.beginPath(); x.roundRect(10, 10, w - 20, h - 20, 26); x.fill()
  x.fillStyle = colour; x.fillRect(10, 120, w - 20, 150)
  x.fillStyle = '#fff'; x.font = 'bold 90px sans-serif'; x.fillText('SAMPLE', 160, 228)
  x.fillStyle = colour
  for (let i = 0; i < 9; i++) { x.beginPath(); x.arc(180 + (i % 3) * 170, 460 + Math.floor(i / 3) * 150, 58, 0, 7); x.fill() }
})
export const bowl = () => paint(800, 460, (x, w, h) => {
  x.fillStyle = '#e8d9b8'
  for (let i = 0; i < 24; i++) { x.beginPath(); x.arc(120 + (i % 8) * 80, 130 + Math.floor(i / 8) * 40, 52, 0, 7); x.fill() }
  x.fillStyle = '#5d4037'
  x.beginPath(); x.moveTo(30, 200); x.quadraticCurveTo(w / 2, h * 1.6, w - 30, 200); x.fill()
})
export const piece = () => paint(160, 160, (x) => { x.fillStyle = '#efe3c6'; x.beginPath(); x.arc(80, 80, 70, 0, 7); x.fill(); x.fillStyle = '#b08d57'; x.beginPath(); x.arc(60, 60, 14, 0, 7); x.fill() })
export const logo = () => paint(500, 200, (x) => { x.fillStyle = '#d32f2f'; x.beginPath(); x.roundRect(0, 0, 500, 200, 60); x.fill(); x.fillStyle = '#fff'; x.fillRect(80, 80, 340, 40) })
// Detail everywhere, so sharpness can be measured. light: 0 dark, 1 normal, 2 washed out.
export const photo = ({ w = 1600, h = 2000, light = 1, soft = false } = {}) => paint(w, h, (x) => {
  x.fillStyle = ['#050505', '#7a5a38', '#fdfdfd'][light]; x.fillRect(0, 0, w, h)
  for (let i = 0; i < 900; i++) { x.fillStyle = light === 0 ? '#0c0a08' : light === 2 ? '#f6f6f6' : `hsl(${30 + (i % 20)} ${40 + (i % 30)}% ${30 + ((i * 7) % 55)}%)`; x.fillRect((i * 379) % w, (i * 613) % h, 60 + (i % 40), 60 + (i % 50)) }
  if (soft) { x.filter = 'blur(40px)'; x.drawImage(x.canvas, 0, 0) }
}, 'image/jpeg')

export const FILES = { pack: pack(), bowl: bowl(), piece: piece(), photo: photo(), logo: logo() }
export function request(template, slots, { files, colour = '#2e7d32', mood = 'dark', company = 'Sample Foods Company', seed = 7, ...more } = {}) {
  const roles = files || { 'pack-hero': { pack: 'pack', bowl: 'bowl', pieces: ['piece'] }, 'closeup-line': { scene: 'photo', pack: 'pack' }, 'question-card': { pack: 'pack', pieces: ['piece'] }, 'carousel-4': { pack: 'pack', bowl: 'bowl', pieces: ['piece'] } }[template]
  const names = [...new Set([...Object.values(roles).flat(), 'logo'])]
  return { spec: { template, version: 1, slots, files: { ...roles, logo: 'logo' }, look: lookFrom({ colour, mood, brand: '#d32f2f' }), company, seed, ...more }, files: names.map((n) => ({ name: n, ...FILES[n] })) }
}

/** A short test clip: ffmpeg's own test picture and tone. */
export function clip(args) {
  const dir = mkdtempSync(join(tmpdir(), 'clip-'))
  try {
    const out = join(dir, 'c.mp4')
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args, out])
    if (r.status !== 0) throw Error(String(r.stderr))
    return readFileSync(out)
  } finally {
    rmSync(dir, { recursive: true })
  }
}
export const testClip = ({ s = 5, size = '1080x1920', fps = 30, sound = true, codec = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'], more = [] } = {}) =>
  clip(['-f', 'lavfi', '-i', `testsrc2=s=${size}:r=${fps}:d=${s}`, ...(sound ? ['-f', 'lavfi', '-i', `sine=440:d=${s}`, '-c:a', 'aac'] : []), ...codec, ...more])
