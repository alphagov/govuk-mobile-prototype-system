/**
 * What a designer can do with invitations to their prototypes, and what
 * someone holding one can see.
 *
 * Ports:
 *
 * - `store`: where invitations are kept, each by its token's hash
 * - `newToken()`: a new random token, the secret in the link
 * - `newInvitationId()`: a new invitation's id
 * - `hash(token)`: the hash it's kept and found by
 * - `now()`: the time, as an ISO 8601 string
 *
 * A token is never kept, only its hash, so the link is shown once.
 * Withdrawing an invitation keeps it, marked withdrawn, so its designer can
 * see what was shared, and when.
 */
import { isLive, readInvitation } from '../domain/invitation.js'

/** Makes an invitation to one of the designer's prototypes. */
export function invite(designer, prototype, asked, { store, newToken, newInvitationId, hash, now }) {
  if (!isTheirs(designer, prototype, store)) return { notFound: true }
  const time = now()
  const read = readInvitation(asked, time)
  if (read.errors) return read
  const token = newToken()
  const invitation = { id: newInvitationId(), prototype, ...read.invitation, createdAt: time, withdrawnAt: null }
  store.addInvitation({ ...invitation, hash: hash(token) })
  return { invitation: shown(invitation, time), token }
}

/** The invitations to one of the designer's prototypes, newest first. */
export function listInvitations(designer, prototype, { store, now }) {
  if (!isTheirs(designer, prototype, store)) return { notFound: true }
  const time = now()
  return { invitations: store.invitationsTo(prototype).map(invitation => shown(invitation, time)) }
}

/** Withdraws an invitation, at once. Withdrawing it again changes nothing. */
export function withdraw(designer, prototype, id, { store, now }) {
  if (!isTheirs(designer, prototype, store)) return { notFound: true }
  const invitation = store.invitation(id)
  if (invitation?.prototype !== prototype) return { notFound: true }
  const time = now()
  if (!invitation.withdrawnAt) store.withdrawInvitation(id, time)
  return { withdrawn: shown(store.invitation(id), time) }
}

/**
 * The live invitation a token is the secret of, or undefined if there's none,
 * or it's ended or been withdrawn.
 */
export function openInvitation(token, { store, hash, now }) {
  if (typeof token !== 'string' || token === '') return undefined
  const invitation = store.invitationByHash(hash(token))
  return invitation && isLive(invitation, now()) ? invitation : undefined
}

/**
 * The latest version of a prototype, for a guest holding these tokens, if one
 * is a live invitation to it. Asked every time, so withdrawing an invitation
 * works at once.
 */
export function prototypeForGuest(prototype, tokens, ports) {
  const allowed = tokens.some(token => openInvitation(token, ports)?.prototype === prototype)
  return allowed ? ports.store.latestVersion(prototype) : undefined
}

function shown({ id, label, endsAt, createdAt, withdrawnAt }, time) {
  return { id, label, createdAt, endsAt, withdrawnAt, live: isLive({ endsAt, withdrawnAt }, time) }
}

function isTheirs(designer, prototype, store) {
  return store.prototype(prototype)?.designer === designer.id
}
