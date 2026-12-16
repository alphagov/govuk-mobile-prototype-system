// When an invitation lets people in, and what a designer may ask for.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_LABEL, isLive, readInvitation } from '../../src/domain/invitation.js'

const now = '2026-12-01T12:00:00.000Z'

test('an invitation is live until it\'s withdrawn', () => {
  assert.equal(isLive({ endsAt: null, withdrawnAt: null }, now), true)
  assert.equal(isLive({ endsAt: null, withdrawnAt: '2026-12-01T11:00:00.000Z' }, now), false)
})

// Invitations made before 16 December 2026 could be given an end. They still
// end then.
test('an invitation given an end, before they were taken out, is live until then', () => {
  assert.equal(isLive({ endsAt: '2026-12-01T12:00:01.000Z', withdrawnAt: null }, now), true)
  assert.equal(isLive({ endsAt: now, withdrawnAt: null }, now), false)
  assert.equal(isLive({ endsAt: '2026-11-30T12:00:00.000Z', withdrawnAt: null }, now), false)
  assert.equal(isLive({ endsAt: '2027-01-01T00:00:00.000Z', withdrawnAt: '2026-12-01T11:00:00.000Z' }, now), false)
})

test('takes a label, which is optional', () => {
  assert.deepEqual(readInvitation({}), { invitation: { label: null } })
  assert.deepEqual(readInvitation({ label: '  Research  ' }), { invitation: { label: 'Research' } })
  assert.deepEqual(readInvitation({ label: null }), { invitation: { label: null } })
})

test('refuses an end, saying what to do instead', () => {
  for (const endsAt of ['2026-12-03T17:00:00Z', null, 'next week']) {
    assert.deepEqual(readInvitation({ label: 'Research', endsAt }), {
      errors: ['An invitation no longer has an end. Leave out endsAt, and withdraw the invitation when people should stop seeing the prototype'],
    })
  }
})

test('refuses what isn\'t an object', () => {
  for (const asked of [null, [], 'Research', 3]) assert.ok(readInvitation(asked).errors, JSON.stringify(asked))
})

test('says everything wrong at once', () => {
  const { errors } = readInvitation({ label: '', secret: 'x' })
  assert.equal(errors.length, 2)
  assert.match(errors[0], /not "secret"/)
})

test('a label is text of a sensible length', () => {
  assert.ok(readInvitation({ label: 'x'.repeat(MAX_LABEL) }).invitation)
  for (const label of ['x'.repeat(MAX_LABEL + 1), '   ', 7, true]) assert.ok(readInvitation({ label }).errors, String(label))
})
