/**
 * Tokens: the secrets designers give their agents, in a link, so an agent
 * can save prototypes as them. What a token's id and label may be, when
 * its use is worth recording, and when its agent has connected.
 *
 * Pure: the time is given, never read.
 */

/**
 * A token's id, by which its designer names it in a form, to withdraw it:
 * `t` and 20 hexadecimal digits, 80 random bits. It's never the token, or
 * its hash. Hexadecimal, so the store could give the tokens it had before
 * ids one each, with SQLite's own `randomblob`.
 */
export const TOKEN_ID = /^t[0-9a-f]{20}$/

/** The longest a label may be: it's for the designer to tell their agents' links apart. */
export const MAX_LABEL = 100

/** How often a token's use is recorded, at most, so the API doesn't write on every request. */
const RECORD_USE_EVERY = 60 * 1000

/**
 * Whether a token used at `now`, last recorded as used at `lastUsedAt`, or
 * never, is worth recording again: it's been a minute.
 */
export function useIsWorthRecording(lastUsedAt, now) {
  if (!lastUsedAt) return true
  const since = Date.parse(now) - Date.parse(lastUsedAt)
  return since >= RECORD_USE_EVERY || since < 0
}

/**
 * What's worth recording of a token used at `now`: `first`, if it's never
 * been used, as its first use is its agent connecting, and `last`, as
 * `useIsWorthRecording` says.
 */
export function usesToRecord({ firstUsedAt, lastUsedAt }, now) {
  return { first: !firstUsedAt, last: useIsWorthRecording(lastUsedAt, now) }
}

/**
 * Whether a token's agent has connected: it's asked the API something with
 * it, once at least. Reading the instructions for agents doesn't count: the
 * token is after the link's `#`, so it's never sent then.
 */
export function hasConnected(token) {
  return Boolean(token.firstUsedAt)
}

/**
 * Reads a label for a token: which agent it's for, which may be left out.
 * Returns `{ label }`, trimmed, or null if there's none, or `{ error }`, a
 * sentence to show the designer.
 */
export function readLabel(given) {
  const label = (given ?? '').trim()
  if (label === '') return { label: null }
  if (label.length > MAX_LABEL) return { error: `Which agent this is for must be ${MAX_LABEL} characters or fewer` }
  return { label }
}
