/**
 * What a designer can do with invitations to their prototypes, and what
 * someone holding one can see.
 *
 * Ports:
 *
 * - `store`: where invitations are kept, each with its key, found by its
 *   key's hash
 * - `newInvitationKey()`: a new random key, in the link
 * - `newInvitationId()`: a new invitation's id
 * - `hash(key)`: the hash it's found by
 * - `invitationUrl(key)`: the link a key is in
 * - `now()`: the time, as an ISO 8601 string
 *
 * A link belongs to the prototype, not to the people it's sent to, so it
 * isn't a secret given once: its key is kept, and a live invitation's link
 * is shown whenever its designer asks. David decided this on 17 December
 * 2026. The key is still random, and over 255 bits, so nobody finds a
 * prototype by trying addresses. Invitations made before then kept only
 * their key's hash, so their links can't be shown: `url` is null.
 * Withdrawing an invitation keeps it, marked withdrawn, without its link, so
 * its designer can see what was shared, and when.
 */
import { INVITATION_KEY, isLive, readInvitation } from '../domain/invitation.js'
import { mayOpenPrototype } from './prototypes.js'

/** Makes an invitation to one of the designer's prototypes. */
export function invite(designer, prototype, asked, ports) {
  const { store, newInvitationKey, newInvitationId, hash, now } = ports
  if (!mayOpenPrototype(designer, prototype, store)) return { notFound: true }
  const read = readInvitation(asked)
  if (read.errors) return read
  const time = now()
  const key = newInvitationKey()
  const invitation = { id: newInvitationId(), prototype, key, ...read.invitation, createdAt: time, withdrawnAt: null }
  store.addInvitation({ ...invitation, hash: hash(key) })
  return { invitation: shown(invitation, time, ports) }
}

/**
 * The prototype's link to share, for the Build page's Share button: its
 * newest live invitation whose link can be shown, `{ invitation }`, or, if
 * it has none, a new one, with no label, `{ invitation, made: true }`.
 */
export function linkToShare(designer, prototype, ports) {
  const { store, now } = ports
  if (!mayOpenPrototype(designer, prototype, store)) return { notFound: true }
  const time = now()
  const newest = store.invitationsTo(prototype).find(invitation => invitation.key && isLive(invitation, time))
  if (newest) return { invitation: shown(newest, time, ports) }
  return { ...invite(designer, prototype, {}, ports), made: true }
}

/** The invitations to one of the designer's prototypes, newest first. */
export function listInvitations(designer, prototype, ports) {
  const { store, now } = ports
  if (!mayOpenPrototype(designer, prototype, store)) return { notFound: true }
  const time = now()
  return { invitations: store.invitationsTo(prototype).map(invitation => shown(invitation, time, ports)) }
}

/** Withdraws an invitation, at once. Withdrawing it again changes nothing. */
export function withdraw(designer, prototype, id, ports) {
  const { store, now } = ports
  if (!mayOpenPrototype(designer, prototype, store)) return { notFound: true }
  const invitation = store.invitation(id)
  if (invitation?.prototype !== prototype) return { notFound: true }
  const time = now()
  if (!invitation.withdrawnAt) store.withdrawInvitation(id, time)
  return { withdrawn: shown(store.invitation(id), time, ports) }
}

/**
 * The prototype an invitation's key opens, as it's kept, or undefined
 * if the key is no invitation's, its invitation has been withdrawn, or has
 * reached the end an older one was given,
 * or its prototype has been deleted. Asked on every request, so withdrawing
 * and deleting work at once.
 */
function openedBy(key, { store, hash, now }) {
  if (typeof key !== 'string' || !INVITATION_KEY.test(key)) return undefined
  const invitation = store.invitationByHash(hash(key))
  if (!invitation || !isLive(invitation, now())) return undefined
  const prototype = store.prototype(invitation.prototype)
  return prototype.deletedAt ? undefined : prototype
}

/** The latest version of the prototype an invitation's key opens, or undefined if it opens none. */
export function prototypeForKey(key, ports) {
  const prototype = openedBy(key, ports)
  return prototype && ports.store.latestVersion(prototype.id)
}

/** How rough the prototype an invitation's key opens looks, or undefined if it opens none, or it has the app's own look. */
export function lookForKey(key, ports) {
  return openedBy(key, ports)?.look ?? undefined
}

/**
 * An invitation as its designer sees it, with its link, `url`, while it's
 * live, if its key was kept: null otherwise. An older one's end isn't shown,
 * but still counts: once it's reached, it isn't `live`.
 */
function shown({ id, key, label, endsAt, createdAt, withdrawnAt }, time, { invitationUrl }) {
  const live = isLive({ endsAt, withdrawnAt }, time)
  return { id, label, createdAt, withdrawnAt, live, url: live && key ? invitationUrl(key) : null }
}
