// The home screen icons are what tools/icons.js draws, at the sizes they say,
// and the site serves them where a phone looks.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { ICONS, pixels } from '../tools/icons.js'
import { ROOT } from './helpers/run.js'

/** A PNG's chunks, by type: IDAT's joined, as there may be several. */
function chunks(png) {
  const found = {}
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at)
    const type = png.toString('ascii', at + 4, at + 8)
    found[type] = Buffer.concat([found[type] ?? Buffer.alloc(0), png.subarray(at + 8, at + 8 + length)])
    at += 12 + length
  }
  return found
}

test('each icon is what tools/icons.js draws: run npm run icons after changing it', () => {
  for (const [file, size] of Object.entries(ICONS)) {
    const png = readFileSync(`${ROOT}${file}`)
    const { IHDR, IDAT } = chunks(png)
    assert.deepEqual([...IHDR.subarray(8)], [8, 2, 0, 0, 0], `${file} is 8-bit RGB`)
    // Its pixels, not its bytes: another platform's zlib may compress them differently.
    assert.ok(inflateSync(IDAT).equals(pixels(size)), file)
    assert.equal(png.readUInt32BE(16), size, `${file}'s width`)
    assert.equal(png.readUInt32BE(20), size, `${file}'s height`)
  }
})

test('the built site has them where a phone asks for them', () => {
  for (const [file] of Object.entries(ICONS)) {
    const served = file.replace(/^site\//, '_site/')
    assert.ok(readFileSync(`${ROOT}${served}`).equals(readFileSync(`${ROOT}${file}`)), served)
  }
})
