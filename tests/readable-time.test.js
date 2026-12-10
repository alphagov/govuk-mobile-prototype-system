// Times on the account pages, as GOV.UK writes them, in London's time.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readableDate, readableTime } from '../src/adapters/pages.js'

test('a time is written as GOV.UK writes it: the date, then the time, with am or pm', () => {
  assert.equal(readableTime('2026-12-10T15:04:00.000Z'), '10 December 2026 at 3:04pm')
  assert.equal(readableTime('2026-12-01T09:30:59.999Z'), '1 December 2026 at 9:30am')
})

test('on the hour, without minutes; 12 o\'clock as midday or midnight', () => {
  assert.equal(readableTime('2026-12-10T17:00:00.000Z'), '10 December 2026 at 5pm')
  assert.equal(readableTime('2026-12-10T12:00:00.000Z'), '10 December 2026 at midday')
  assert.equal(readableTime('2026-12-10T00:00:00.000Z'), '10 December 2026 at midnight')
  assert.equal(readableTime('2026-12-10T12:15:00.000Z'), '10 December 2026 at 12:15pm')
  assert.equal(readableTime('2026-12-10T00:15:00.000Z'), '10 December 2026 at 12:15am')
})

test('in London\'s time, which is an hour ahead in summer', () => {
  assert.equal(readableTime('2026-07-01T08:00:00.000Z'), '1 July 2026 at 9am')
  assert.equal(readableTime('2026-06-30T23:30:00.000Z'), '1 July 2026 at 12:30am')
})

test('a day is written as GOV.UK writes it, in London', () => {
  assert.equal(readableDate('2026-12-10T23:59:59.999Z'), '10 December 2026')
  assert.equal(readableDate('2027-07-01T22:59:59.999Z'), '1 July 2027')
  assert.equal(readableDate('2027-07-01T23:00:00.000Z'), '2 July 2027')
})
