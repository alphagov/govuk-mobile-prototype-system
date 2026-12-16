// What a designer asks for in the form to invite people: a note for
// themselves, its label, which is optional. An invitation has no end date.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readInvitation, readInvitationForm } from '../../src/domain/invitation.js'

test('nothing asked for is an invitation with no label', () => {
  assert.deepEqual(readInvitationForm({ label: '' }), { asked: { label: null } })
  assert.deepEqual(readInvitationForm({}), { asked: { label: null } })
  assert.deepEqual(readInvitationForm({ label: '   ' }), { asked: { label: null } })
})

test('a label is kept without the spaces around it', () => {
  assert.deepEqual(readInvitationForm({ label: '  Research, 3 December  ' }), { asked: { label: 'Research, 3 December' } })
})

test('a label that\'s too long is refused, saying why, by its field', () => {
  assert.deepEqual(readInvitationForm({ label: 'x'.repeat(101) }), { errors: [{ field: 'label', text: 'Your note must be 100 characters or fewer' }] })
  assert.ok(readInvitationForm({ label: 'x'.repeat(100) }).asked)
})

test('what the form asks for is an invitation the API\'s rules take', () => {
  for (const label of ['', 'Research']) {
    assert.ok(readInvitation(readInvitationForm({ label }).asked).invitation)
  }
})
