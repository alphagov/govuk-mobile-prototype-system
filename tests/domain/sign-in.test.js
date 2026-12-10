// Who may sign in, and when a sign-in link and a session are live.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LINKS_AN_HOUR, linkEnds, linkIsLive, readEmail, sessionEnds, sessionIsLive, tooManyLinks } from '../../src/domain/sign-in.js'

const signedIn = '2026-12-10T09:00:00.000Z'
const at = (minutes) => new Date(Date.parse(signedIn) + minutes * 60 * 1000).toISOString()
const DAY = 24 * 60

test('a link works for 15 minutes from when it was made, up to the last millisecond', () => {
  const link = { expiresAt: linkEnds(signedIn), usedAt: null }
  assert.equal(link.expiresAt, at(15))
  assert.equal(linkIsLive(link, at(0)), true)
  assert.equal(linkIsLive(link, at(14)), true)
  assert.equal(linkIsLive(link, new Date(Date.parse(at(15)) - 1).toISOString()), true)
  assert.equal(linkIsLive(link, at(15)), false)
  assert.equal(linkIsLive(link, at(16)), false)
})

test('a link works once', () => {
  assert.equal(linkIsLive({ expiresAt: at(15), usedAt: at(1) }, at(2)), false)
})

test('a session lasts 7 days from signing in, and no longer', () => {
  const session = { expiresAt: sessionEnds(signedIn), endedAt: null }
  assert.equal(session.expiresAt, at(7 * DAY))
  assert.equal(sessionIsLive(session, at(0)), true)
  assert.equal(sessionIsLive(session, at(7 * DAY - 1)), true)
  assert.equal(sessionIsLive(session, at(7 * DAY)), false)
  assert.equal(sessionIsLive(session, at(8 * DAY)), false)
})

test('a session that\'s been ended, by signing out, is over at once', () => {
  assert.equal(sessionIsLive({ expiresAt: at(7 * DAY), endedAt: at(1) }, at(1)), false)
  assert.equal(sessionIsLive({ expiresAt: at(7 * DAY), endedAt: at(1) }, at(2)), false)
})

test('at most 5 links an hour for an address', () => {
  assert.equal(LINKS_AN_HOUR, 5)
  assert.equal(tooManyLinks(4), false)
  assert.equal(tooManyLinks(5), true)
})

const allowed = ['dsit.gov.uk']

test('takes an email address at an allowed domain, lower-cased and trimmed', () => {
  assert.deepEqual(readEmail('  Ada.Lovelace@DSIT.gov.uk ', allowed), { email: 'ada.lovelace@dsit.gov.uk' })
  assert.deepEqual(readEmail('grace+test@dsit.gov.uk', allowed), { email: 'grace+test@dsit.gov.uk' })
  assert.deepEqual(readEmail('ada@other.gov.uk', ['dsit.gov.uk', 'other.gov.uk']), { email: 'ada@other.gov.uk' })
})

test('asks for an address when there isn\'t one', () => {
  for (const given of ['', '   ', undefined]) assert.deepEqual(readEmail(given, allowed), { error: 'Enter your email address' }, String(given))
})

test('says what an address looks like when it isn\'t one', () => {
  const error = 'Enter an email address in the correct format, like name@dsit.gov.uk'
  for (const given of ['ada', 'ada@', '@dsit.gov.uk', 'ada@dsit', 'ada dsit@dsit.gov.uk', 'ada@@dsit.gov.uk', 'ada@dsit..gov.uk', 'ada@.dsit.gov.uk', `${'a'.repeat(250)}@dsit.gov.uk`]) {
    assert.deepEqual(readEmail(given, allowed), { error }, given)
  }
})

test('takes only the allowed domains, exactly: not their subdomains, or domains that end the same', () => {
  const error = 'You can only sign in with a dsit.gov.uk email address'
  for (const given of ['ada@gmail.com', 'ada@sub.dsit.gov.uk', 'ada@notdsit.gov.uk', 'ada@dsit.gov.uk.example.com', 'ada@gov.uk']) {
    assert.deepEqual(readEmail(given, allowed), { error }, given)
  }
})

test('names every allowed domain when there are several', () => {
  assert.deepEqual(readEmail('ada@gmail.com', ['dsit.gov.uk', 'cabinetoffice.gov.uk']), { error: 'You can only sign in with a dsit.gov.uk or cabinetoffice.gov.uk email address' })
})
