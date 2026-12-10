// The home screen icons are what tools/icons.js draws, at the sizes they say,
// and the site serves them where a phone looks.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { ICONS, SHAPES, pixels } from '../tools/icons.js'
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

test('they\'re drawn from the viewer\'s icon\'s shapes: change tools/icons.js with viewer/icon.svg', () => {
  const svg = readFileSync(`${ROOT}viewer/icon.svg`, 'utf8')
  const rects = [...svg.matchAll(/<rect ([^>]*?)\/>/g)].map(([, attributes]) => Object.fromEntries([...attributes.matchAll(/([a-z-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])))
  assert.equal(rects.length, 3, 'a background, a phone and its home bar')
  const [background, phone, homeBar] = rects
  const number = rect => ({ x: Number(rect.x ?? 0), y: Number(rect.y ?? 0), width: Number(rect.width), height: Number(rect.height), radius: Number(rect.rx) })
  assert.deepEqual({ ...number(background), fill: background.fill }, { x: 0, y: 0, width: 64, height: 64, radius: 14, fill: SHAPES.background })
  assert.deepEqual({ ...number(phone), stroke: Number(phone['stroke-width']), colour: phone.stroke, fill: phone.fill }, { ...SHAPES.phone, colour: '#fff', fill: 'none' })
  assert.deepEqual({ ...number(homeBar), fill: homeBar.fill }, { ...SHAPES.homeBar, fill: '#fff' })
})
