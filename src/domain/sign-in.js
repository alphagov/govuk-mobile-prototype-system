/**
 * Signing in: who may, and for how long a sign-in link and a session last.
 *
 * A designer signs in with a link sent to their email address. The link has
 * a secret in it, which works once, for 15 minutes. Using it starts a
 * session, another secret, kept in a cookie, which lasts 7 days, or until
 * they sign out.
 *
 * Pure: the time is given, never read.
 */

/** How long a sign-in link works for, in minutes. */
export const LINK_MINUTES = 15

/** How long a session lasts from signing in, in days. */
export const SESSION_DAYS = 7

/** The most links an address may be sent in an hour. */
export const LINKS_AN_HOUR = 5

/** The secret in a sign-in link: `s` and 52 characters of base 32, 260 random bits. */
export const LINK_SECRET = /^s[a-z2-7]{52}$/

/** The secret in a session's cookie: `c` and 52 characters of base 32, 260 random bits. */
export const SESSION_SECRET = /^c[a-z2-7]{52}$/

/** The longest an email address can be. */
const MAX_EMAIL = 254

const MINUTE = 60 * 1000
const later = (now, minutes) => new Date(Date.parse(now) + minutes * MINUTE).toISOString()

/** When a link made at `now` stops working. */
export function linkEnds(now) {
  return later(now, LINK_MINUTES)
}

/** When a session started at `now` ends, if it isn't ended sooner. */
export function sessionEnds(now) {
  return later(now, SESSION_DAYS * 24 * 60)
}

/** The time an hour before `now`: links made since count towards the limit. */
export function anHourBefore(now) {
  return later(now, -60)
}

/** Whether a link still signs someone in at `now`: it's unused, and hasn't expired. */
export function linkIsLive(link, now) {
  return !link.usedAt && Date.parse(link.expiresAt) > Date.parse(now)
}

/** Whether a session still says who someone is at `now`: it hasn't ended, or expired. */
export function sessionIsLive(session, now) {
  return !session.endedAt && Date.parse(session.expiresAt) > Date.parse(now)
}

/** Whether an address that's been sent `count` links in the last hour has had enough. */
export function tooManyLinks(count) {
  return count >= LINKS_AN_HOUR
}

/**
 * Reads the email address someone gave to sign in with. It must be an email
 * address at one of the `allowed` domains, exactly: not a subdomain of one.
 * Returns `{ email }`, lower-cased, or `{ error }`, a sentence to show them.
 */
export function readEmail(given, allowed) {
  const email = (given ?? '').trim().toLowerCase()
  if (email === '') return { error: 'Enter your email address' }
  const match = /^([a-z0-9!#$%&'*+/=?^_`{|}~.-]+)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/.exec(email)
  const [, local, domain] = match ?? []
  const plain = name => name.split('.').every(part => part !== '' && !part.startsWith('-') && !part.endsWith('-'))
  if (!match || email.length > MAX_EMAIL || local.split('.').includes('') || !plain(domain)) {
    return { error: `Enter an email address in the correct format, like name@${allowed[0]}` }
  }
  if (!allowed.includes(domain)) return { error: `You can only sign in with a ${allowed.join(' or ')} email address` }
  return { email }
}
