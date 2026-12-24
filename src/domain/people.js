/**
 * The people who sign in: what each one's role lets them see and change, what
 * Claude may cost for them in a day, and whether it, and signing in, are on
 * for them. Every right is one rule here, asked everywhere.
 *
 * A role comes only with a session (src/use-cases/sign-in.js). The root
 * admin's isn't kept in the store: it's whoever has the address the server is
 * given, so nothing done on the site can give it, or take it away.
 *
 * What's kept is read so that anything that isn't as it should be gives no
 * rights, and stops Claude.
 *
 * Pure: no I/O, so it's tested directly.
 */

/** Each role, from the least to the most, with what it can do, in words to go after its title. */
export const ROLES = {
  designer: { title: 'Designer', can: 'can work on their own prototypes' },
  manager: { title: 'Manager', can: 'can see costs and people, but cannot change anything' },
  admin: { title: 'Admin', can: 'can open and manage everyone\'s prototypes, change people\'s roles and budgets, and turn images in the chat on or off' },
  root: { title: 'Root admin', can: 'can do everything an admin can, and change the monthly limit' },
}

/** The roles that can be given on the site. */
export const ROLES_TO_GIVE = ['designer', 'manager', 'admin']

/** What Claude may cost in a day, in US dollars, for someone new. David decided it on 24 December 2026. */
export const NEW_BUDGET = 5

/** The most a daily budget, and the limit for everyone in a month, may be set to, in US dollars. */
export const MAX_BUDGET = 100
export const MAX_MONTH_LIMIT = 5000

const isAmount = value => Number.isSafeInteger(value) && value >= 0
const onOrOff = value => value === 'on' ? 'on' : 'off'

/**
 * Someone, from what the store keeps of them, `kept`, or undefined if it's
 * nothing: `{ id, email, role, budget, claude, signIn }`. A role that isn't
 * one is a designer's, a budget that isn't an amount is undefined, and
 * anything but `on` is `off`. `rootAdmin` is the root admin's address, or
 * undefined: for them, whatever's kept, everything's on.
 */
export function personFrom(kept, rootAdmin) {
  if (kept === undefined) return undefined
  const { id, email, role, budget, claude, signIn } = kept
  const known = { id, email, budget: isAmount(budget) ? budget : undefined }
  if (rootAdmin !== undefined && email === rootAdmin) return { ...known, role: 'root', claude: 'on', signIn: 'on' }
  return { ...known, role: ROLES_TO_GIVE.includes(role) ? role : 'designer', claude: onOrOff(claude), signIn: onOrOff(signIn) }
}

/** The month's limit, from what the store keeps, or undefined if it can't be read. */
export function monthLimitFrom(kept) {
  return isAmount(kept) ? kept : undefined
}

/** Whether images in the chat are `on` or `off`, for everyone, from what the store keeps. Anything but `on`, as if it can't be read, is `off`. */
export function chatImagesFrom(kept) {
  return onOrOff(kept)
}

const hasRole = (person, ...roles) => roles.includes(person?.role)

/** Whether someone may see what Claude costs, everyone and their budgets, the titles of everyone's prototypes, and the record of changes. */
export function maySeePeople(person) {
  return hasRole(person, 'manager', 'admin', 'root')
}

/** Whether someone may open, share, delete and restore everyone's prototypes. */
export function mayManagePrototypes(person) {
  return hasRole(person, 'admin', 'root')
}

/**
 * Whether someone may change something, `what`, about `other`: their `role`,
 * their `budget`, or whether `claude` or `signIn` is on for them.
 *
 * Only an admin or the root admin may. Of the root admin, only their budget
 * can be changed, by anyone. Nobody may change their own role, or turn off
 * signing in for themselves: so an admin is only ever removed by another who's
 * still there, and nobody shuts themselves out by mistake.
 */
export function mayChange(person, other, what) {
  if (!hasRole(person, 'admin', 'root') || other === undefined) return false
  if (what === 'budget') return true
  if (hasRole(other, 'root')) return false
  if (what === 'claude') return true
  return ['role', 'signIn'].includes(what) && person.id !== other.id
}

/** Whether someone may change what Claude may cost for everyone in a month. */
export function mayChangeMonthLimit(person) {
  return hasRole(person, 'root')
}

/** Whether someone may turn images in the chat on and off, for everyone. Whoever `maySeePeople` says sees which they are. */
export function mayChangeChatImages(person) {
  return hasRole(person, 'admin', 'root')
}

/**
 * Reads what a form asks to change, `what`, to: text. Returns `{ value }`, or
 * `{ error }`, a sentence to show them.
 */
export function readChange(what, given) {
  const text = (given ?? '').trim()
  if (what === 'role') return ROLES_TO_GIVE.includes(text) ? { value: text } : { error: 'Select a role' }
  if (what === 'budget') return readDollars(text, 'Daily budget', MAX_BUDGET)
  if (what === 'monthLimit') return readDollars(text, 'Monthly limit', MAX_MONTH_LIMIT)
  if (['on', 'off'].includes(text)) return { value: text }
  if (what === 'chatImages') return { error: 'Select whether images can be added to the chat' }
  return { error: what === 'claude' ? 'Select whether they can use Bedrock' : 'Select whether they can sign in' }
}

/** A whole number of dollars, from 0 to `most`, written in digits alone. */
function readDollars(text, name, most) {
  if (text === '') return { error: `Enter a ${name.toLowerCase()}` }
  if (!/^\d+$/.test(text)) return { error: `${name} must be a whole number of dollars, like 5` }
  const value = Number(text)
  return value <= most ? { value } : { error: `${name} must be ${dollars(most)} or less` }
}

const WHOLE_DOLLARS = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

/** An amount someone set, in words, such as "$500", or "not known" if it couldn't be read. */
export function dollars(amount) {
  return amount === undefined ? 'not known' : WHOLE_DOLLARS.format(amount)
}
