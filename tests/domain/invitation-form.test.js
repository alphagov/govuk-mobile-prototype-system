// What a designer asks for in the form to invite people: who it's for, and
// the day it stops working, in London, both optional.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readInvitation, readInvitationForm } from '../../src/domain/invitation.js'

// Midday on 1 December 2026, in London and in UTC alike.
const now = '2026-12-01T12:00:00.000Z'
const form = (day, month, year, label = '') => ({ label, day, month, year })

test('nothing asked for is an invitation with no label, that never ends', () => {
  assert.deepEqual(readInvitationForm(form('', '', ''), now), { asked: { label: null, endsAt: null } })
  assert.deepEqual(readInvitationForm({}, now), { asked: { label: null, endsAt: null } })
  assert.deepEqual(readInvitationForm(form(' ', ' ', ' ', '  '), now), { asked: { label: null, endsAt: null } })
})

test('a label is trimmed, and at most 100 characters', () => {
  assert.deepEqual(readInvitationForm(form('', '', '', ' Research '), now).asked.label, 'Research')
  assert.deepEqual(readInvitationForm(form('', '', '', 'x'.repeat(101)), now), { errors: [{ field: 'label', text: 'Who it is for must be 100 characters or fewer' }] })
})

test('a day ends at the end of its last minute in London: in winter, at UTC\'s', () => {
  assert.equal(readInvitationForm(form('24', '12', '2026'), now).asked.endsAt, '2026-12-24T23:59:59.999Z')
})

test('in summer, London is an hour ahead', () => {
  assert.equal(readInvitationForm(form('1', '7', '2027'), now).asked.endsAt, '2027-07-01T22:59:59.999Z')
})

test('on the days the clocks change', () => {
  // The clocks go forward on 28 March 2027, and back on 31 October 2027.
  assert.equal(readInvitationForm(form('28', '3', '2027'), now).asked.endsAt, '2027-03-28T22:59:59.999Z')
  assert.equal(readInvitationForm(form('31', '10', '2027'), now).asked.endsAt, '2027-10-31T23:59:59.999Z')
  assert.equal(readInvitationForm(form('30', '10', '2027'), now).asked.endsAt, '2027-10-30T22:59:59.999Z')
})

test('today works, until the end of today', () => {
  assert.equal(readInvitationForm(form('1', '12', '2026'), now).asked.endsAt, '2026-12-01T23:59:59.999Z')
  assert.equal(readInvitationForm(form('01', '012', '2026'), now).errors[0].text, 'The date it stops working must be a real date')
  assert.equal(readInvitationForm(form('01', '12', '2026'), now).asked.endsAt, '2026-12-01T23:59:59.999Z')
})

test('says which parts of a date are missing', () => {
  const missing = (day, month, year) => readInvitationForm(form(day, month, year), now).errors
  assert.deepEqual(missing('1', '', '2026'), [{ field: 'ends-month', parts: ['month'], text: 'The date it stops working must include a month' }])
  assert.deepEqual(missing('', '12', '2026'), [{ field: 'ends-day', parts: ['day'], text: 'The date it stops working must include a day' }])
  assert.deepEqual(missing('1', '12', ''), [{ field: 'ends-year', parts: ['year'], text: 'The date it stops working must include a year' }])
  assert.deepEqual(missing('', '', '2026'), [{ field: 'ends-day', parts: ['day', 'month'], text: 'The date it stops working must include a day and month' }])
  assert.deepEqual(missing('1', '', ''), [{ field: 'ends-month', parts: ['month', 'year'], text: 'The date it stops working must include a month and year' }])
  assert.deepEqual(missing('', '12', ''), [{ field: 'ends-day', parts: ['day', 'year'], text: 'The date it stops working must include a day and year' }])
})

test('a date that isn\'t one, is past, or is more than a year away is refused', () => {
  const error = (day, month, year) => readInvitationForm(form(day, month, year), now).errors
  const whole = text => [{ field: 'ends-day', parts: ['day', 'month', 'year'], text }]
  assert.deepEqual(error('31', '2', '2027'), whole('The date it stops working must be a real date'))
  assert.deepEqual(error('29', '2', '2027'), whole('The date it stops working must be a real date'))
  assert.deepEqual(error('0', '1', '2027'), whole('The date it stops working must be a real date'))
  assert.deepEqual(error('1', '13', '2027'), whole('The date it stops working must be a real date'))
  assert.deepEqual(error('one', '1', '2027'), whole('The date it stops working must be a real date'))
  assert.deepEqual(error('1.5', '1', '2027'), whole('The date it stops working must be a real date'))
  assert.deepEqual(error('1', '1', '27'), [{ field: 'ends-year', parts: ['year'], text: 'Year must include 4 numbers' }])
  assert.deepEqual(error('30', '11', '2026'), whole('The date it stops working must be today or in the future'))
  assert.deepEqual(error('2', '12', '2027'), whole('The date it stops working must be within a year'))
  assert.ok(readInvitationForm(form('1', '12', '2027'), now).asked)
})

test('a label and a date can both be wrong at once', () => {
  const { errors } = readInvitationForm(form('1', '', '2027', 'x'.repeat(101)), now)
  assert.deepEqual(errors.map(error => error.field), ['label', 'ends-month'])
})

test('what the form asks for is an invitation the API\'s rules take', () => {
  for (const asked of [form('', '', ''), form('1', '12', '2026', 'Research'), form('1', '12', '2027')]) {
    assert.ok(readInvitation(readInvitationForm(asked, now).asked, now).invitation)
  }
})
