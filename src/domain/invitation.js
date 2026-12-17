/**
 * Invitations: how a designer lets people see a prototype. An invitation is a
 * link with a random key in it, which nobody can guess. Anyone with the link
 * can see the prototype, without an account, until the designer withdraws it.
 * The link belongs to the prototype, not to the people it's sent to, so its
 * designer can see it, and share it again, whenever they like. David decided
 * this on 17 December 2026: before then, a link was shown once.
 *
 * Invitations made before 16 December 2026 could be given an end, and still
 * end then: `endsAt`, kept in the store. New ones have none. David decided
 * that day that choosing one isn't needed.
 *
 * Pure: the time is given, never read.
 */

/**
 * An invitation's key, in its link: `k` and 52 characters of base
 * 32, 260 random bits. The link opens the viewer at `?prototype=<key>`, so a
 * key is a name the viewer takes: lower-case letters and digits, starting
 * with a letter.
 */
export const INVITATION_KEY = /^k[a-z2-7]{52}$/

/** An invitation's id, by which its designer lists and withdraws it. */
export const INVITATION_ID = /^i[a-z2-7]{16}$/

/**
 * The longest a label may be. It's the designer's note to themselves, which
 * the people invited never see, to find the invitation again to withdraw it.
 */
export const MAX_LABEL = 100

/**
 * Whether an invitation lets people in at `now`, an ISO 8601 time: it hasn't
 * been withdrawn, or reached the end an older one was given.
 */
export function isLive(invitation, now) {
  if (invitation.withdrawnAt) return false
  return !invitation.endsAt || Date.parse(invitation.endsAt) > Date.parse(now)
}

/**
 * Reads what a designer asked for: `{ label }`, optional. Returns
 * `{ invitation: { label } }`, with `null` if it's not given, or `{ errors }`.
 * An end, which an agent might still send, is refused, saying what to do.
 */
export function readInvitation(asked) {
  if (asked === null || typeof asked !== 'object' || Array.isArray(asked)) return { errors: ["Send a JSON object, such as { \"label\": \"Research, 3 December\" }"] }
  const errors = []
  for (const key of Object.keys(asked)) {
    if (key === 'endsAt') errors.push('An invitation no longer has an end. Leave out endsAt, and withdraw the invitation when people should stop seeing the prototype')
    else if (key !== 'label') errors.push(`An invitation has a label, not ${JSON.stringify(key)}`)
  }

  const { label = null } = asked
  if (label !== null && (typeof label !== 'string' || label.trim() === '' || label.length > MAX_LABEL)) {
    errors.push(`label must be text, of 1 to ${MAX_LABEL} characters`)
  }
  if (errors.length > 0) return { errors }
  return { invitation: { label: label?.trim() ?? null } }
}

/**
 * Reads the form a designer invites people with, on their prototype's page:
 * `label`, a note for themselves, optional. Returns `{ asked }`, for
 * `readInvitation`, or `{ errors }`, each `{ field, text }`, a sentence to
 * show by the field.
 */
export function readInvitationForm(form) {
  const label = (form.label ?? '').trim()
  if (label.length > MAX_LABEL) return { errors: [{ field: 'label', text: `Your note must be ${MAX_LABEL} characters or fewer` }] }
  return { asked: { label: label === '' ? null : label } }
}
