/**
 * Signing in with a link sent by email, and the sessions it starts.
 *
 * A link's secret and a session's are kept only as their hashes. Ports:
 *
 * - `store`: where links, sessions and designers are kept
 * - `hash(secret)`: the hash a secret is kept and found by
 * - `now()`: the time, as an ISO 8601 string
 * - `newLinkSecret()`, `newSessionSecret()`: new random secrets
 * - `allowedDomains`: the domains people may sign in with addresses at
 * - `linkFor(secret)`: the link a secret is sent in
 * - `sendLink({ email, link })`: sends it, or throws, saying why without
 *   saying who or what
 * - `rootAdmin`: the root admin's address, or undefined if there's none
 */
import { personFrom } from '../domain/people.js'
import { LINKS_AN_HOUR, LINK_SECRET, SESSION_SECRET, anHourBefore, linkEnds, linkIsLive, readEmail, sessionEnds, sessionIsLive, tooManyLinks } from '../domain/sign-in.js'

/**
 * Sends a link to sign in to the address given, if it's one that may.
 * Returns `{ sent }`, the address, or `{ error }`, a sentence to show them,
 * or `{ failed }`, why it couldn't be sent, which says nothing of who or what.
 *
 * Someone signing in is off for is sent one too, and it's the link's page
 * that tells them: said here, it would tell anyone who typed their address.
 */
export async function askForLink(given, { store, hash, now, newLinkSecret, allowedDomains, linkFor, sendLink }) {
  const { email, error } = readEmail(given, allowedDomains)
  if (error) return { error }
  const at = now()
  if (tooManyLinks(store.linksSince(email, anHourBefore(at)))) {
    return { error: `You have asked for ${LINKS_AN_HOUR} links in the last hour. Wait an hour, then try again` }
  }
  const secret = newLinkSecret()
  store.addLink({ hash: hash(secret), email, createdAt: at, expiresAt: linkEnds(at) })
  try {
    await sendLink({ email, link: linkFor(secret) })
  } catch (problem) {
    return { failed: problem.message }
  }
  return { sent: email }
}

/**
 * What a link's secret is: `{ live }`, with the address it's for, or
 * `{ used }`, `{ expired }` or `{ unknown }`, or `{ off }` if signing in is
 * off for them. Changes nothing.
 */
export function findLink(secret, { store, hash, now, rootAdmin }) {
  const link = LINK_SECRET.test(secret) ? store.link(hash(secret)) : undefined
  if (!link) return { unknown: true }
  if (link.usedAt) return { used: true }
  if (!linkIsLive(link, now())) return { expired: true }
  if (personFrom(store.personByEmail(link.email), rootAdmin)?.signIn === 'off') return { off: true }
  return { live: { email: link.email } }
}

/**
 * Signs in with a link's secret, using it up. Adds the designer the first
 * time they sign in, or finds the one there is. Returns `{ session }`, the
 * new session's secret, shown once and never kept, or what `findLink` says.
 */
export function signIn(secret, ports) {
  const found = findLink(secret, ports)
  if (!found.live) return found
  const { store, hash, now, newSessionSecret } = ports
  const at = now()
  if (!store.useLink(hash(secret), at)) return { used: true }
  const { email } = found.live
  const designer = store.designerByEmail(email) ?? store.addDesigner({ email, createdAt: at })
  const session = newSessionSecret()
  store.addSession({ hash: hash(session), designer: designer.id, createdAt: at, expiresAt: sessionEnds(at) })
  return { session }
}

/**
 * The designer a session's secret is for, as `personFrom` gives them, if
 * it's live, and signing in is on for them, or undefined. Asked on every
 * request, so a change to their role counts from the next.
 */
export function designerForSession(secret, { store, hash, now, rootAdmin }) {
  if (typeof secret !== 'string' || !SESSION_SECRET.test(secret)) return undefined
  const session = store.session(hash(secret))
  if (!session || !sessionIsLive(session, now())) return undefined
  const person = personFrom(session, rootAdmin)
  return person.signIn === 'on' ? person : undefined
}

/** Ends a session at once. It's kept, marked, as a withdrawn invitation is. */
export function signOut(secret, { store, hash, now }) {
  if (typeof secret === 'string' && SESSION_SECRET.test(secret)) store.endSession(hash(secret), now())
}
