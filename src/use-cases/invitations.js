/**
 * What a designer can do with invitations to their prototypes, and what
 * someone holding one can see.
 *
 * Ports:
 *
 * - `store`: where invitations are kept, each by its key's hash
 * - `newInvitationKey()`: a new random key, the secret in the link
 * - `newInvitationId()`: a new invitation's id
 * - `hash(key)`: the hash it's kept and found by
 * - `now()`: the time, as an ISO 8601 string
 *
 * A key is never kept, only its hash, so the link is shown once.
 * Withdrawing an invitation keeps it, marked withdrawn, so its designer can
 * see what was shared, and when.
 */
import { INVITATION_KEY, isLive, readInvitation } from '../domain/invitation.js'
import { mayOpenPrototype } from './prototypes.js'

/** Makes an invitation to one of the designer's prototypes. */
export function invite(designer, prototype, asked, { store, newInvitationKey, newInvitationId, hash, now }) {
  if (!mayOpenPrototype(designer, prototype, store)) return { notFound: true }
  const read = readInvitation(asked)
  if (read.errors) return read
  const time = now()
  const key = newInvitationKey()
  const invitation = { id: newInvitationId(), prototype, ...read.invitation, createdAt: time, withdrawnAt: null }
  store.addInvitation({ ...invitation, hash: hash(key) })
  return { invitation: shown(invitation, time), key }
}

/** The invitations to one of the designer's prototypes, newest first. */
export function listInvitations(designer, prototype, { store, now }) {
  if (!mayOpenPrototype(designer, prototype, store)) return { notFound: true }
  const time = now()
  return { invitations: store.invitationsTo(prototype).map(invitation => shown(invitation, time)) }
}

/** Withdraws an invitation, at once. Withdrawing it again changes nothing. */
export function withdraw(designer, prototype, id, { store, now }) {
  if (!mayOpenPrototype(designer, prototype, store)) return { notFound: true }
  const invitation = store.invitation(id)
  if (invitation?.prototype !== prototype) return { notFound: true }
  const time = now()
  if (!invitation.withdrawnAt) store.withdrawInvitation(id, time)
  return { withdrawn: shown(store.invitation(id), time) }
}

/**
 * The latest version of the prototype an invitation's key opens, or undefined
 * if the key is no invitation's, its invitation has been withdrawn, or has
 * reached the end an older one was given,
 * or its prototype has been deleted. Asked on every request, so withdrawing
 * and deleting work at once.
 */
export function prototypeForKey(key, { store, hash, now }) {
  if (typeof key !== 'string' || !INVITATION_KEY.test(key)) return undefined
  const invitation = store.invitationByHash(hash(key))
  if (!invitation || !isLive(invitation, now())) return undefined
  if (store.prototype(invitation.prototype).deletedAt) return undefined
  return store.latestVersion(invitation.prototype)
}

/**
 * An invitation as its designer sees it. An older one's end isn't shown, but
 * still counts: once it's reached, it isn't `live`.
 */
function shown({ id, label, endsAt, createdAt, withdrawnAt }, time) {
  return { id, label, createdAt, withdrawnAt, live: isLive({ endsAt, withdrawnAt }, time) }
}
