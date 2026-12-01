// When an invitation lets people in, and what a designer may ask for.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_DAYS, MAX_LABEL, isLive, readInvitation } from '../../src/domain/invitation.js'

const now = '2026-12-01T12:00:00.000Z'

test('an invitation is live until it ends, or is withdrawn', () => {
  assert.equal(isLive({ endsAt: null, withdrawnAt: null }, now), true)
  assert.equal(isLive({ endsAt: '2026-12-01T12:00:01.000Z', withdrawnAt: null }, now), true)
  assert.equal(isLive({ endsAt: now, withdrawnAt: null }, now), false)
  assert.equal(isLive({ endsAt: '2026-11-30T12:00:00.000Z', withdrawnAt: null }, now), false)
  assert.equal(isLive({ endsAt: null, withdrawnAt: '2026-12-01T11:00:00.000Z' }, now), false)
  assert.equal(isLive({ endsAt: '2027-01-01T00:00:00.000Z', withdrawnAt: '2026-12-01T11:00:00.000Z' }, now), false)
})

test('takes a label and an end, both optional', () => {
  assert.deepEqual(readInvitation({}, now), { invitation: { label: null, endsAt: null } })
  assert.deepEqual(readInvitation({ label: '  Research  ', endsAt: '2026-12-03T17:00:00+01:00' }, now), {
    invitation: { label: 'Research', endsAt: '2026-12-03T16:00:00.000Z' },
  })
  assert.deepEqual(readInvitation({ label: null, endsAt: null }, now), { invitation: { label: null, endsAt: null } })
})

test('refuses what isn\'t an object', () => {
  for (const asked of [null, [], 'Research', 3]) assert.ok(readInvitation(asked, now).errors, JSON.stringify(asked))
})

test('says everything wrong at once', () => {
  const { errors } = readInvitation({ label: '', endsAt: 'tomorrow', secret: 'x' }, now)
  assert.equal(errors.length, 3)
  assert.match(errors[0], /not "secret"/)
})

test('a label is text of a sensible length', () => {
  assert.ok(readInvitation({ label: 'x'.repeat(MAX_LABEL) }, now).invitation)
  for (const label of ['x'.repeat(MAX_LABEL + 1), '   ', 7, true]) assert.ok(readInvitation({ label }, now).errors, String(label))
})

test('an end is a full date and time with its zone, in the future, within the limit', () => {
  const day = 24 * 60 * 60 * 1000
  assert.ok(readInvitation({ endsAt: new Date(Date.parse(now) + MAX_DAYS * day).toISOString() }, now).invitation)
  const refused = [
    '2026-12-03', '2026-12-03T17:00:00', '3 December 2026', '2026-13-03T17:00:00Z', 1764763200000,
    now, '2026-11-30T12:00:00Z', new Date(Date.parse(now) + MAX_DAYS * day + 1000).toISOString(),
  ]
  for (const endsAt of refused) assert.ok(readInvitation({ endsAt }, now).errors, String(endsAt))
})
