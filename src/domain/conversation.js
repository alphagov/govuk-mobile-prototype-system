/**
 * The conversation on the Build page, between a designer and their agent,
 * about the prototype it's open on: what a message may be, how many may be
 * sent, and how an agent asks for what's been said.
 *
 * Pure: the time is given, never read.
 */

/** The longest a message may be, in characters: a few paragraphs. */
export const MAX_MESSAGE = 2000

/** How many messages each may send a minute, about one prototype. */
export const MESSAGES_A_MINUTE = { designer: 10, agent: 30 }

/** How many messages are kept about each prototype: the most recent. */
export const KEPT = 200

/** The longest an agent may wait for a message, in seconds: well within a minute, as AWS's load balancer closes a connection quiet for 60. */
export const MAX_WAIT = 50

/**
 * How long an agent counts as working on a prototype after it last did
 * something with it, such as saving it, or reading what the designer said,
 * without replying: long enough to think between one request and the next.
 */
export const WORKING_SECONDS = 60

/**
 * Reads a message sent: `{ text }`. Returns `{ text }`, trimmed, or
 * `{ errors }`, each a sentence saying what to do.
 */
export function readMessage(asked) {
  if (asked === null || typeof asked !== 'object' || Array.isArray(asked)) return { errors: ['Send a JSON object, such as { "text": "I\'ve made the button green" }'] }
  const errors = []
  for (const key of Object.keys(asked)) {
    if (key !== 'text') errors.push(`A message has a text, not ${JSON.stringify(key)}`)
  }
  const { text } = asked
  if (typeof text !== 'string' || text.trim() === '' || [...text].length > MAX_MESSAGE) errors.push(`text must be text, of 1 to ${MAX_MESSAGE} characters`)
  return errors.length > 0 ? { errors } : { text: text.trim() }
}

/**
 * Whether `from`, the designer or the agent, has sent as many messages as
 * they may in the minute before `now`, an ISO 8601 time, among `messages`,
 * each `{ from, at }`.
 */
export function tooMany(messages, from, now) {
  const since = Date.parse(now) - 60_000
  return messages.filter(message => message.from === from && Date.parse(message.at) > since).length >= MESSAGES_A_MINUTE[from]
}

/** What to say when `from` has sent too many. */
export function slowDown(from) {
  return `You have sent ${MESSAGES_A_MINUTE[from]} messages in the last minute. Wait a moment, then send it again`
}

/**
 * Reads how an agent asks for messages: `after`, the id of the last message
 * it has, and `wait`, how many seconds to wait for one from the designer if
 * there's none yet, from a query, as URLSearchParams. Returns `{ after,
 * wait }`, or `{ errors }`.
 */
export function readAsking(query) {
  const errors = []
  for (const key of query.keys()) {
    if (key !== 'after' && key !== 'wait') errors.push(`Ask with after and wait, not ${JSON.stringify(key)}`)
  }
  const number = (name, fallback) => {
    const given = query.get(name)
    return given === null ? fallback : /^(0|[1-9]\d{0,15})$/.test(given) ? Number(given) : NaN
  }
  const after = number('after', 0)
  const wait = number('wait', 0)
  if (Number.isNaN(after)) errors.push('after must be the id of the last message you have, a whole number, or 0 for them all')
  if (Number.isNaN(wait) || wait > MAX_WAIT) errors.push(`wait must be a whole number of seconds, from 0 to ${MAX_WAIT}`)
  return errors.length > 0 ? { errors } : { after, wait }
}

/**
 * The next message's id: a number, bigger than any before it, even after
 * the server restarts and forgets them, as it's the time, in milliseconds,
 * unless that's no bigger than the last. So an agent asking for messages
 * after one it had before can't miss new ones.
 */
export function nextId(last, now) {
  return Math.max(last + 1, Date.parse(now))
}
