// What an image in the chat may be: read from its bytes, and the size it's
// made to fit.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkImage, isKept, readUpload } from '../../src/domain/image.js'
import { MAX_EDGE, MAX_IMAGE_TOKENS, fits, fitted, visualTokens } from '../../viewer/image.js'
import { jpeg, png } from '../helpers/images.js'

test('the tokens an image costs are Anthropic\'s own examples', () => {
  // https://platform.claude.com/docs/en/build-with-claude/vision
  for (const [width, height, tokens] of [[1000, 1000, 1296], [1920, 1080, 2691], [2000, 1500, 3888], [28, 28, 1], [29, 28, 2]]) assert.equal(visualTokens(width, height), tokens)
})

test('an image is made to fit what the model uses, the same shape, and never bigger than it was', () => {
  assert.deepEqual(fitted(390, 844), { width: 390, height: 844 })
  for (const [width, height] of [[4032, 3024], [3024, 4032], [2577, 2577], [2576, 2576], [1290, 2796], [10_000, 500], [40, 9000], [1, 10_000], [16_000, 16_000]]) {
    const size = fitted(width, height)
    assert.ok(fits(size.width, size.height), `${width} by ${height}: ${JSON.stringify(size)}`)
    assert.ok(size.width >= 1 && size.width <= width && size.height >= 1 && size.height <= height)
    if (Math.min(size.width, size.height) > 100) assert.ok(Math.abs(size.width / size.height / (width / height) - 1) < 0.01, `${width} by ${height}: ${JSON.stringify(size)}`)
    // As big as it may be, or nearly.
    assert.ok(Math.max(size.width, size.height) > MAX_EDGE * 0.97 || visualTokens(size.width, size.height) > MAX_IMAGE_TOKENS * 0.95, JSON.stringify(size))
  }
})

test('a PNG or JPEG is told from its bytes, with its size', () => {
  assert.deepEqual(checkImage(png(390, 844)), { image: { type: 'image/png', width: 390, height: 844 } })
  assert.deepEqual(checkImage(jpeg(390, 844)), { image: { type: 'image/jpeg', width: 390, height: 844 } })
})

test('anything else isn\'t an image, and nothing makes it throw', () => {
  const notOne = { error: 'An image must be a PNG or JPEG. Choose another' }
  const [whole, photo] = [png(), jpeg()]
  for (const bytes of [
    Buffer.alloc(0), Buffer.from([0xff]), Buffer.from([0xff, 0xd8, 0xff, 0xd9]), Buffer.from('RIFF....WEBPVP8 '),
    // A frame that isn't there, or lies beyond the end, and a picture before its size.
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0, 0, 0, 0, 0, 0xff, 0xd9]),
    Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 8, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]),
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]),
    ...[8, 20, 45, 60].map(length => whole.subarray(0, length)),
    ...photo.keys().map(length => photo.subarray(0, length)),
    Buffer.concat([whole, Buffer.from('<script>')]), Buffer.concat([photo, Buffer.from('<script>')]),
  ]) assert.deepEqual(checkImage(bytes), notOne, bytes.toString('hex').slice(0, 60))
})

test('one that\'s bigger than the page would make it, or too small to see, is refused', () => {
  for (const [width, height, error] of [[MAX_EDGE, 1000, undefined], [MAX_EDGE + 1, 1000, /too big/], [2400, 2400, /too big/], [65_535, 65_535, /too big/], [27, 400, /too small/], [0, 0, /too small/]]) {
    const { error: said } = checkImage(jpeg(width, height))
    if (error) assert.match(said, error, `${width} by ${height}`)
    else assert.equal(said, undefined)
  }
})

test('it\'s kept for a day, and only a PNG or JPEG may be asked for', () => {
  const at = '2026-12-24T10:00:00.000Z'
  assert.equal(isKept(at, '2026-12-25T09:59:59.999Z'), true)
  assert.equal(isKept(at, '2026-12-25T10:00:00.000Z'), false)
  assert.equal(isKept('not a time', at), false)
  assert.deepEqual(readUpload({ type: 'image/png' }), { type: 'image/png' })
  for (const asked of [undefined, null, [], 'image/png', {}, { type: ['image/png'] }, { type: 'IMAGE/PNG' }]) assert.ok(readUpload(asked).errors)
})
