/**
 * Invitations: how a designer lets people see a prototype. An invitation is a
 * link with a secret in it, its key. Anyone with the link can see the
 * prototype, without an account, until it ends or the designer withdraws it.
 *
 * Pure: the time is given, never read.
 */

/**
 * An invitation's key, the secret in its link: `k` and 52 characters of base
 * 32, 260 random bits. The link opens the viewer at `?prototype=<key>`, so a
 * key is a name the viewer takes: lower-case letters and digits, starting
 * with a letter.
 */
export const INVITATION_KEY = /^k[a-z2-7]{52}$/

/** An invitation's id, by which its designer lists and withdraws it. */
export const INVITATION_ID = /^i[a-z2-7]{16}$/

/** The longest a label may be: it's for the designer to tell invitations apart. */
export const MAX_LABEL = 100

/** The furthest ahead an invitation may end: a year. */
export const MAX_DAYS = 366

/** Whether an invitation lets people in at `now`, an ISO 8601 time. */
export function isLive(invitation, now) {
  if (invitation.withdrawnAt) return false
  return invitation.endsAt === null || Date.parse(invitation.endsAt) > Date.parse(now)
}

/**
 * Reads what a designer asked for: `{ label, endsAt }`, both optional. Returns
 * `{ invitation: { label, endsAt } }`, with `null` for either not given, or
 * `{ errors }`.
 */
export function readInvitation(asked, now) {
  if (asked === null || typeof asked !== 'object' || Array.isArray(asked)) return { errors: ["Send a JSON object, such as { \"label\": \"Research, 3 December\" }"] }
  const errors = []
  for (const key of Object.keys(asked)) {
    if (key !== 'label' && key !== 'endsAt') errors.push(`An invitation has a label and an endsAt, not ${JSON.stringify(key)}`)
  }

  const { label = null, endsAt = null } = asked
  if (label !== null && (typeof label !== 'string' || label.trim() === '' || label.length > MAX_LABEL)) {
    errors.push(`label must be text, of 1 to ${MAX_LABEL} characters`)
  }
  if (endsAt !== null) {
    const ends = typeof endsAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(endsAt) ? Date.parse(endsAt) : NaN
    if (Number.isNaN(ends)) errors.push('endsAt must be a date and time, with its time zone, such as 2026-12-03T17:00:00Z')
    else if (ends <= Date.parse(now)) errors.push('endsAt must be in the future')
    else if (ends > Date.parse(now) + MAX_DAYS * 24 * 60 * 60 * 1000) errors.push(`endsAt must be within ${MAX_DAYS} days`)
  }
  if (errors.length > 0) return { errors }
  return { invitation: { label: label?.trim() ?? null, endsAt: endsAt === null ? null : new Date(endsAt).toISOString() } }
}
