/**
 * A prototype's draft: the text an agent edits on the server, a piece at a
 * time, so the designer watches each change on the Build page, before it's
 * saved as a version. How it's shown to an agent, as numbered lines, and
 * how it's changed: one exact piece of text replaced, or lines inserted.
 *
 * Edits are only ever operations on strings. Nothing an agent sends is run.
 *
 * Pure: the time is given, never read.
 */
import { MAX_BYTES } from './prototype.js'

/**
 * The most lines shown at once, as a tool that shows a file shows them.
 * The app template, as a designer's account starts it, has about 6,000.
 */
export const MAX_LINES_SHOWN = 2000

/** The most of one line shown, in characters: a custom component's code can be a long line, and an image a very long one. */
export const MAX_LINE_SHOWN = 10_000

/** How many edits may be made to each prototype's draft a minute. */
export const EDITS_A_MINUTE = 60

/** The draft's lines, without the line break at the end of each. */
export function linesOf(text) {
  return text === '' ? [] : text.replace(/\n$/, '').split('\n')
}

/**
 * Reads which lines an agent asked to see, from a query, as
 * URLSearchParams: `from` and `to`, both counted from 1, of a draft of
 * `count` lines. Without `from`, from the first. Without `to`, or past the
 * last, to the last. At most MAX_LINES_SHOWN. Returns `{ from, to }`, or
 * `{ errors }`.
 */
export function readRange(query, count) {
  const errors = []
  for (const key of query.keys()) {
    if (key !== 'from' && key !== 'to') errors.push(`Ask with from and to, not ${JSON.stringify(key)}`)
  }
  const number = name => {
    const given = query.get(name)
    return given === null ? undefined : /^[1-9]\d{0,8}$/.test(given) ? Number(given) : NaN
  }
  const from = number('from') ?? 1
  const asked = number('to')
  if (Number.isNaN(from) || from > Math.max(count, 1)) errors.push(`from must be a line of the draft, from 1 to ${Math.max(count, 1)}`)
  if (Number.isNaN(asked) || asked < from) errors.push('to must be a line of the draft, no earlier than from')
  if (errors.length > 0) return { errors }
  return { from, to: Math.min(asked ?? count, count, from + MAX_LINES_SHOWN - 1) }
}

/**
 * The lines `from` to `to` of a draft, numbered, as a tool that shows a
 * file does: each line's number, then a tab, then the line. A line longer
 * than MAX_LINE_SHOWN is cut, saying how much more there is. Unless it's
 * every line, it ends saying which lines these are.
 */
export function numbered(text, { from, to }) {
  const lines = linesOf(text)
  if (lines.length === 0) return 'The draft is empty.\n'
  const width = String(to).length
  const shown = lines.slice(from - 1, to).map((line, index) => {
    const cut = line.length > MAX_LINE_SHOWN ? `${line.slice(0, MAX_LINE_SHOWN)} [cut: ${(line.length - MAX_LINE_SHOWN).toLocaleString('en-GB')} more characters]` : line
    return `${String(from + index).padStart(width)}\t${cut}`
  })
  const every = from === 1 && to === lines.length
  const more = to < lines.length ? ` Ask from=${to + 1} for the next.` : ''
  return `${shown.join('\n')}\n${every ? '' : `\nThese are lines ${from} to ${to} of ${lines.length}.${more}\n`}`
}

/**
 * Reads a replacement: `{ old, new }`, the exact text to replace, and what
 * to put in its place. Returns `{ old, new }`, or `{ errors }`.
 */
export function readReplace(asked) {
  const errors = keys(asked, ['old', 'new'], '{ "old": "\\"title\\": \\"Hello\\"", "new": "\\"title\\": \\"Renew a passport\\"" }')
  if (errors) return { errors }
  const wrong = []
  if (typeof asked.old !== 'string' || asked.old === '') wrong.push('old must be the text to replace, exactly as it is in the draft')
  if (typeof asked.new !== 'string') wrong.push('new must be the text to put in its place, or "" to take it out')
  return wrong.length > 0 ? { errors: wrong } : { old: asked.old, new: asked.new }
}

/**
 * Replaces `old` in `text` with `replacement`, if it's there exactly once.
 * Returns `{ text, changed }`, the new text and the lines `{ from, to }`
 * that now hold the replacement, or `{ errors }`.
 */
export function replaceOnce(text, old, replacement) {
  const { at, times } = find(text, old)
  if (times === 0) return { errors: ['old isn\'t in the draft. View the draft again, and copy the text exactly, with its spaces and line breaks'] }
  if (times > 1) return { errors: [`old is in the draft ${times} times. Make it longer, with more of the text around it, so it's there once`] }
  const from = lineAt(text, at)
  return {
    text: text.slice(0, at) + replacement + text.slice(at + old.length),
    changed: { from, to: from + count(replacement, '\n') - (replacement.endsWith('\n') ? 1 : 0) },
  }
}

/**
 * Reads an insertion: `{ after, text }`, the line to insert after, 0 for
 * the top, and the lines to insert. Returns `{ after, text }`, or
 * `{ errors }`.
 */
export function readInsert(asked) {
  const errors = keys(asked, ['after', 'text'], '{ "after": 12, "text": "      { \\"type\\": \\"text\\", \\"text\\": \\"Hello\\" }," }')
  if (errors) return { errors }
  const wrong = []
  if (!Number.isSafeInteger(asked.after) || asked.after < 0) wrong.push('after must be the number of the line to insert after, or 0 for the top')
  if (typeof asked.text !== 'string' || asked.text === '') wrong.push('text must be the lines to insert')
  return wrong.length > 0 ? { errors: wrong } : { after: asked.after, text: asked.text }
}

/**
 * Inserts `lines` into `text` after its line `after`, 0 for the top.
 * Returns `{ text, changed }`, as `replaceOnce` does, or `{ errors }`.
 */
export function insertAfter(text, after, lines) {
  const existing = linesOf(text)
  if (after > existing.length) return { errors: [`after must be a line of the draft, from 0, for the top, to ${existing.length}, its last`] }
  const inserted = linesOf(lines)
  const ending = text === '' || text.endsWith('\n') ? '\n' : ''
  return {
    text: [...existing.slice(0, after), ...inserted, ...existing.slice(after)].join('\n') + ending,
    changed: { from: after + 1, to: after + inserted.length },
  }
}

/** Whether a draft is small enough to keep: no bigger than a prototype may be. */
export function fits(text) {
  return new TextEncoder().encode(text).length <= MAX_BYTES
}

/** What to say when a draft would be too big. */
export const TOO_BIG = `The draft would be more than ${MAX_BYTES} bytes, the most a prototype may be`

/** Whether as many edits as may be made have been, in the minute before `now`, among `times`, each an ISO 8601 time. */
export function tooManyEdits(times, now) {
  const since = Date.parse(now) - 60_000
  return times.filter(at => Date.parse(at) > since).length >= EDITS_A_MINUTE
}

/** What to say when too many edits have been made. */
export const SLOW_DOWN = `This draft has been changed ${EDITS_A_MINUTE} times in the last minute. Wait a moment, then send it again`

/**
 * Where `old`, which is never empty, is first in `text`, and how many times
 * it's there, counting ones that overlap: `{ at, times }`, `at` being -1 if
 * it isn't.
 *
 * This is the Knuth-Morris-Pratt algorithm. It reads `text` once, never
 * going back, keeping `matched`: how many characters of `old`, from its
 * start, the text just read ends with. When the next character doesn't fit,
 * that text may still end with a shorter start of `old`, and `shorter`,
 * worked out first from `old` alone, says how long that is. So it carries on
 * from there, rather than reading any of `text` again.
 *
 * `indexOf` isn't used, as in very repetitive text it can compare most of
 * `old` again at each position. This takes time in proportion to the length
 * of `text` and `old`, whatever they are.
 */
function find(text, old) {
  // For the first i + 1 characters of old: the length of the longest start
  // of old that they also end with, other than all of them.
  const shorter = new Int32Array(old.length)
  for (let i = 1, matched = 0; i < old.length; i++) {
    while (matched > 0 && old.charCodeAt(i) !== old.charCodeAt(matched)) matched = shorter[matched - 1]
    if (old.charCodeAt(i) === old.charCodeAt(matched)) matched++
    shorter[i] = matched
  }

  let at = -1
  let times = 0
  for (let i = 0, matched = 0; i < text.length; i++) {
    while (matched > 0 && text.charCodeAt(i) !== old.charCodeAt(matched)) matched = shorter[matched - 1]
    if (text.charCodeAt(i) === old.charCodeAt(matched)) matched++
    if (matched === old.length) {
      if (times === 0) at = i - old.length + 1
      times++
      matched = shorter[matched - 1] // The next match may overlap this one.
    }
  }
  return { at, times }
}

/** The line `at`, a position in `text`, is on, counted from 1. */
function lineAt(text, at) {
  return count(text.slice(0, at), '\n') + 1
}

function count(text, character) {
  return text.split(character).length - 1
}

/** What's wrong with the keys of an object asked for, if anything: it must have only `names`, as `example` does. */
function keys(asked, names, example) {
  if (asked === null || typeof asked !== 'object' || Array.isArray(asked)) return [`Send a JSON object, such as ${example}`]
  const extra = Object.keys(asked).filter(key => !names.includes(key))
  return extra.length > 0 ? extra.map(key => `Send ${names.join(' and ')}, not ${JSON.stringify(key)}`) : undefined
}
