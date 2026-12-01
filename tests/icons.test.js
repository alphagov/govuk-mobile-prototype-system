// The home screen icons are what tools/icons.js draws, at the sizes they say,
// and the site serves them where a phone looks.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ICONS, icon } from '../tools/icons.js'
import { ROOT } from './helpers/run.js'

test('each icon is what tools/icons.js draws: run npm run icons after changing it', () => {
  for (const [file, size] of Object.entries(ICONS)) {
    const png = readFileSync(`${ROOT}${file}`)
    assert.ok(png.equals(icon(size)), file)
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
