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

/** The parts of a date, as GOV.UK's date input asks for them. */
const PARTS = ['day', 'month', 'year']

/**
 * Reads the form a designer invites people with, on their prototype's page:
 * `label`, who it's for, and `day`, `month` and `year`, the day it stops
 * working, all optional. An invitation ends at the end of its last day in
 * London. Returns `{ asked }`, for `readInvitation`, or `{ errors }`, each
 * `{ field, text }`, a sentence to show by the field, and for a date, the
 * `parts` of it that are wrong.
 */
export function readInvitationForm(form, now) {
  const errors = []
  const label = (form.label ?? '').trim()
  if (label.length > MAX_LABEL) errors.push({ field: 'label', text: `Who it is for must be ${MAX_LABEL} characters or fewer` })

  const given = Object.fromEntries(PARTS.map(part => [part, (form[part] ?? '').trim()]))
  const missing = PARTS.filter(part => given[part] === '')
  let endsAt = null
  const wrong = (parts, text) => errors.push({ field: `ends-${parts[0]}`, parts, text })
  if (missing.length === 1 || missing.length === 2) {
    wrong(missing, `The date it stops working must include a ${missing.join(' and ')}`)
  } else if (missing.length === 0) {
    const [day, month, year] = PARTS.map(part => given[part])
    const real = /^\d{1,2}$/.test(day) && /^\d{1,2}$/.test(month) && /^\d{4}$/.test(year) && isRealDate(Number(year), Number(month), Number(day))
    if (/^\d+$/.test(year) && year.length !== 4) wrong(['year'], 'Year must include 4 numbers')
    else if (!real) wrong(PARTS, 'The date it stops working must be a real date')
    else {
      endsAt = endOfDayInLondon(Number(year), Number(month), Number(day))
      if (Date.parse(endsAt) <= Date.parse(now)) wrong(PARTS, 'The date it stops working must be today or in the future')
      else if (Date.parse(endsAt) > Date.parse(now) + MAX_DAYS * DAY) wrong(PARTS, 'The date it stops working must be within a year')
    }
  }
  if (errors.length > 0) return { errors }
  return { asked: { label: label === '' ? null : label, endsAt } }
}

const DAY = 24 * 60 * 60 * 1000

function isRealDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

const LONDON = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })

/** How far London's clocks are ahead of UTC's at a time, in milliseconds. */
function londonAhead(time) {
  const { year, month, day, hour, minute, second } = Object.fromEntries(LONDON.formatToParts(new Date(time)).map(({ type, value }) => [type, Number(value)]))
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(time / 1000) * 1000
}

/**
 * The last millisecond of a day in London, as an ISO 8601 time: just before
 * the next day's midnight there. London's clocks change at 1am UTC, never
 * at midnight, so midnight is always one time.
 */
function endOfDayInLondon(year, month, day) {
  const midnight = Date.UTC(year, month - 1, day + 1)
  return new Date(midnight - londonAhead(midnight - 60 * 60 * 1000) - 1).toISOString()
}
