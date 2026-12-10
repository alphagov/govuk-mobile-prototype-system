// What a token's id and label may be, when its use is worth recording, and
// when its agent has connected.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_LABEL, TOKEN_ID, hasConnected, readLabel, usesToRecord, useIsWorthRecording } from '../../src/domain/token.js'

const used = '2026-12-10T09:00:00.000Z'
const later = seconds => new Date(Date.parse(used) + seconds * 1000).toISOString()

test('a token\'s use is recorded the first time, then at most once a minute', () => {
  assert.equal(useIsWorthRecording(null, used), true)
  assert.equal(useIsWorthRecording(used, used), false)
  assert.equal(useIsWorthRecording(used, later(1)), false)
  assert.equal(useIsWorthRecording(used, new Date(Date.parse(later(60)) - 1).toISOString()), false)
  assert.equal(useIsWorthRecording(used, later(60)), true)
  assert.equal(useIsWorthRecording(used, later(3600)), true)
})

test('a use recorded in the future, as from a clock that was wrong, is recorded again', () => {
  assert.equal(useIsWorthRecording(later(120), used), true)
})

test('a token\'s id is t and 20 hexadecimal digits', () => {
  assert.match('t0123456789abcdef0123', TOKEN_ID)
  for (const wrong of ['t0123456789abcdef012', 't0123456789abcdef01234', 'T0123456789abcdef0123', 't0123456789ABCDEF0123', 'i0123456789abcdef0123', '']) {
    assert.doesNotMatch(wrong, TOKEN_ID, wrong)
  }
})

test('a label is optional, trimmed, and at most 100 characters', () => {
  assert.equal(MAX_LABEL, 100)
  for (const nothing of [undefined, null, '', '   ']) assert.deepEqual(readLabel(nothing), { label: null })
  assert.deepEqual(readLabel('  Claude Code on my laptop '), { label: 'Claude Code on my laptop' })
  assert.deepEqual(readLabel('x'.repeat(100)), { label: 'x'.repeat(100) })
  assert.deepEqual(readLabel(` ${'x'.repeat(100)} `), { label: 'x'.repeat(100) })
  assert.deepEqual(readLabel('x'.repeat(101)), { error: 'Which agent this is for must be 100 characters or fewer' })
})

test('a token\'s first use is recorded once, as its agent connecting, and its last as often as that\'s worth it', () => {
  assert.deepEqual(usesToRecord({ firstUsedAt: null, lastUsedAt: null }, used), { first: true, last: true })
  assert.deepEqual(usesToRecord({ firstUsedAt: used, lastUsedAt: used }, later(1)), { first: false, last: false })
  assert.deepEqual(usesToRecord({ firstUsedAt: used, lastUsedAt: used }, later(60)), { first: false, last: true })
  assert.equal(hasConnected({ firstUsedAt: null }), false)
  assert.equal(hasConnected({ firstUsedAt: used }), true)
})
