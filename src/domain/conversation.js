/**
 * The conversation on the Build page, between a designer and Claude, about
 * the prototype it's open on: what a message may be, and how many a designer
 * may send.
 *
 * Pure: the time is given, never read.
 */

/** The longest a message may be, in characters: a few paragraphs. */
export const MAX_MESSAGE = 2000

/** How many messages a designer may send a minute, about one prototype. */
export const MESSAGES_A_MINUTE = 10

/** How many messages are kept about each prototype: the most recent. The rest are deleted. */
export const KEPT = 200

/**
 * Reads a message a designer sent: `{ text }`. Returns `{ text }`, trimmed, or
 * `{ errors }`, each a sentence saying what to do.
 */
export function readMessage(asked) {
  if (asked === null || typeof asked !== 'object' || Array.isArray(asked)) return { errors: ['Send a JSON object, such as { "text": "Make the button green" }'] }
  const errors = []
  for (const key of Object.keys(asked)) {
    if (key !== 'text') errors.push(`A message has a text, not ${JSON.stringify(key)}`)
  }
  const { text } = asked
  if (typeof text !== 'string' || text.trim() === '' || [...text].length > MAX_MESSAGE) errors.push(`text must be text, of 1 to ${MAX_MESSAGE} characters`)
  return errors.length > 0 ? { errors } : { text: text.trim() }
}

/**
 * Whether the designer has sent as many messages as they may in the minute
 * before `now`, an ISO 8601 time, among `messages`, each `{ from, at }`.
 */
export function tooMany(messages, now) {
  const since = Date.parse(now) - 60_000
  return messages.filter(message => message.from === 'designer' && Date.parse(message.at) > since).length >= MESSAGES_A_MINUTE
}

/** What to say when they've sent too many. */
export const SLOW_DOWN = `You have sent ${MESSAGES_A_MINUTE} messages in the last minute. Wait a moment, then send it again`

/**
 * The next message's id: a number, bigger than any before it, even those
 * deleted, as it's the time, in milliseconds, unless that's no bigger than
 * the last. So what's been read, and cleared, can be kept as the last id it
 * goes up to.
 */
export function nextId(last, now) {
  return Math.max(last + 1, Date.parse(now))
}
