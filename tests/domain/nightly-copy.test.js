// When the server copies its store: each night at 01:17 in London, and as
// soon as it can if it missed one. The times are given, as the server's
// clock would say them, in UTC.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyIsDue } from '../../src/domain/nightly-copy.js'

const due = (last, now, tried) => copyIsDue({ last, tried, now })

/** Each minute from `from` until `to` that a server up all along makes a copy at. */
function copiesMade(from, to, last) {
  const made = []
  for (let at = Date.parse(from); at < Date.parse(to); at += 60_000) {
    const now = new Date(at).toISOString()
    if (!due(last, now)) continue
    made.push(now)
    last = now
  }
  return made
}

test('is due if there\'s never been a copy, whatever the time', () => {
  assert.equal(due(undefined, '2026-12-22T14:00:00.000Z'), true)
})

test('is due at 01:17 in London, and not a minute before', () => {
  const last = '2026-12-21T01:17:20.000Z'
  assert.equal(due(last, '2026-12-22T01:16:59.999Z'), false)
  assert.equal(due(last, '2026-12-22T01:17:00.000Z'), true)
})

test('isn\'t due again the same day', () => {
  const last = '2026-12-22T01:17:20.000Z'
  assert.equal(due(last, '2026-12-22T01:18:00.000Z'), false)
  assert.equal(due(last, '2026-12-22T23:59:00.000Z'), false)
  assert.equal(due(last, '2026-12-23T00:30:00.000Z'), false)
})

test('a server that was down at 01:17 makes the copy when it starts, though the last is a few seconds under a day old', () => {
  assert.equal(due('2026-12-21T01:17:30.000Z', '2026-12-22T01:17:10.000Z'), true)
  assert.equal(due('2026-12-21T01:17:30.000Z', '2026-12-22T09:00:00.000Z'), true)
})

test('is due if the last is days old, just before 01:17 too', () => {
  assert.equal(due('2026-12-18T01:17:30.000Z', '2026-12-22T01:00:00.000Z'), true)
})

test('is at 01:17 in London in summer, which is 00:17 UTC', () => {
  assert.deepEqual(copiesMade('2026-07-01T00:00:00.000Z', '2026-07-03T00:00:00.000Z', '2026-06-30T00:17:00.000Z'), [
    '2026-07-01T00:17:00.000Z', '2026-07-02T00:17:00.000Z',
  ])
})

test('the night the clocks go forward, when there\'s no 01:17, is made as they do, once', () => {
  // On 28 March 2027, 00:59 GMT is followed by 02:00 BST.
  assert.deepEqual(copiesMade('2027-03-27T00:00:00.000Z', '2027-03-30T00:00:00.000Z', '2027-03-26T01:17:00.000Z'), [
    '2027-03-27T01:17:00.000Z', '2027-03-28T01:00:00.000Z', '2027-03-29T00:17:00.000Z',
  ])
})

test('the night the clocks go back, when 01:17 comes twice, is made at the first, once', () => {
  // On 31 October 2027, 01:59 BST is followed by 01:00 GMT.
  assert.deepEqual(copiesMade('2027-10-30T00:00:00.000Z', '2027-11-02T00:00:00.000Z', '2027-10-29T00:17:00.000Z'), [
    '2027-10-30T00:17:00.000Z', '2027-10-31T00:17:00.000Z', '2027-11-01T01:17:00.000Z',
  ])
})

test('one that failed is tried again an hour later, not each time it\'s asked', () => {
  const last = '2026-12-21T01:17:20.000Z'
  assert.equal(due(last, '2026-12-22T01:18:00.000Z', '2026-12-22T01:17:00.000Z'), false)
  assert.equal(due(last, '2026-12-22T02:16:59.000Z', '2026-12-22T01:17:00.000Z'), false)
  assert.equal(due(last, '2026-12-22T02:17:00.000Z', '2026-12-22T01:17:00.000Z'), true)
  assert.equal(due(undefined, '2026-12-22T01:18:00.000Z', '2026-12-22T01:17:00.000Z'), false)
})
