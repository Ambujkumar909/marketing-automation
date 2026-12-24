// Reading uploaded photos and making videos ready for Instagram, with real FFmpeg on made-up files.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { BadFile, judge, readPhoto, readVideo } from '../src/media.mjs'
import * as art from './art.mjs'

describe('photos', () => {
  test('good, blurred, dark, washed out and small', async () => {
    assert.equal((await readPhoto(art.photo().bytes)).problem, null)
    assert.match((await readPhoto(art.photo({ soft: true }).bytes)).problem, /out of focus/)
    assert.match((await readPhoto(art.photo({ light: 0 }).bytes)).problem, /too dark/)
    assert.match((await readPhoto(art.photo({ light: 2 }).bytes)).problem, /washed out/)
    assert.match((await readPhoto(art.photo({ w: 600, h: 800 }).bytes)).problem, /only 600 pixels/)
    assert.equal(judge({ blur: 3, light: 120, shortSide: 1200 }), null)
  })
  test('a clear background is recognised; junk is refused', async () => {
    const r = await readPhoto(art.pack().bytes)
    assert.equal(r.cutout, true)
    assert.equal(r.problem, null)
    await assert.rejects(readPhoto(Buffer.from('not a picture at all')), BadFile)
  })
})

describe('videos', () => {
  test('a file that already fits is only rewrapped', async () => {
    const r = await readVideo(art.testClip({ size: '720x1280' }))
    assert.deepEqual([r.copied, r.width, r.height, r.hasSound, r.covers.length], [true, 720, 1280, true, 8])
    assert.ok(r.video.indexOf('moov') < r.video.indexOf('mdat'), 'the index comes first')
    assert.ok(r.covers.every((c) => c.jpeg[0] === 0xff))
  })
  test('4K, 60 frames or another codec is made to fit, keeping its shape', async () => {
    const r = await readVideo(art.testClip({ s: 3.2, size: '1440x2560', codec: ['-c:v', 'libx265', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-x265-params', 'log-level=error'] }))
    assert.deepEqual([r.copied, r.width, r.height], [false, 1080, 1920])
    assert.ok(Math.abs(r.seconds - 3.2) < 0.2)
  })
  test('a clip filmed sideways is turned upright', async () => {
    const flat = art.testClip({ s: 3.5, size: '1280x720', sound: false })
    const { writeFileSync, mkdtempSync } = await import('node:fs')
    const dir = mkdtempSync('/tmp/turn-')
    writeFileSync(dir + '/a.mp4', flat)
    const r = await readVideo(art.clip(['-display_rotation', '90', '-i', dir + '/a.mp4', '-c', 'copy']))
    assert.deepEqual([r.width, r.height], [720, 1280])
  })
  test('too short, too small, black, still, sound only and junk', async () => {
    await assert.rejects(readVideo(art.testClip({ s: 1, size: '720x1280' })), /shorter than 3/)
    await assert.rejects(readVideo(art.testClip({ size: '320x480' })), /too small/)
    await assert.rejects(readVideo(art.clip(['-f', 'lavfi', '-i', 'sine=440:d=4', '-c:a', 'aac'])), /no picture/)
    await assert.rejects(readVideo(Buffer.from('....ftypisom and then nonsense')), BadFile)
    const black = await readVideo(art.clip(['-f', 'lavfi', '-i', 'color=black:s=720x1280:d=4:r=30', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']))
    assert.match(black.notes.join(' '), /black/)
  })
  test('a playlist or address inside the file cannot make it open anything else', async () => {
    await assert.rejects(readVideo(Buffer.from('#EXTM3U\n#EXTINF:10,\nhttp://169.254.169.254/latest\n')), BadFile)
    await assert.rejects(readVideo(Buffer.from("ffconcat version 1.0\nfile '/etc/passwd'\n")), BadFile)
  })
})

