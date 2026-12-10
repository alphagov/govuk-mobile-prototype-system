/**
 * A prototype's draft: the text its designer's agent edits on the server, a
 * piece at a time, so the designer watches each change on the Build page,
 * and saves as a version when a piece of work is done. There's one draft
 * for each prototype. It starts as the latest version, and every version
 * saved, however it's saved, starts it again. Only the draft is kept, never
 * a history of its edits.
 *
 * Each takes the designer, as `authenticate` found them, and the ports it
 * needs:
 *
 * - `store`: where prototypes, their versions and their drafts are kept
 * - `check(prototype)`: the schema's checker, returning every error, or none
 * - `now()`: the time, as an ISO 8601 string
 * - `watching`: the Build pages open on each prototype, which are told of
 *   each change to its draft
 * - `edits`: when each prototype's draft was edited, lately, in memory
 *
 * A prototype that's someone else's, or deleted, is answered as one that
 * doesn't exist, as everywhere else. Nothing an agent sends is ever run:
 * every edit is an operation on strings (src/domain/draft.js).
 */
import { SLOW_DOWN, TOO_BIG, fits, insertAfter, linesOf, numbered, readInsert, readRange, readReplace, replaceOnce, tooManyEdits } from '../domain/draft.js'
import { checkWithoutSaving, mayOpenPrototype, savePrototype } from './prototypes.js'

/**
 * The prototype `id`'s draft, `{ body, changedAt, saved }`: `saved` if it's
 * the latest version, unedited.
 */
function draftOf(id, store) {
  const draft = store.draft(id)
  if (draft) return { ...draft, saved: false }
  const { body, savedAt } = store.latestVersion(id)
  return { body, changedAt: savedAt, saved: true }
}

/**
 * Whether the draft is as the Build page shows it, `{ changedAt, saved,
 * passes }`: when it last changed, whether it's the latest version, and
 * whether it passes the checks, so the page can run it.
 */
function stateOf(draft, check) {
  return { changedAt: draft.changedAt, saved: draft.saved, passes: draft.saved || checkWithoutSaving(draft.body, { check }).errors.length === 0 }
}

/**
 * Lines of the designer's prototype `id`'s draft, numbered, as `query`
 * asks: `from` and `to`. Returns `{ shown }`, the text, or `{ errors }`, or
 * `{ notFound }`.
 */
export function viewDraft(designer, id, query, { store }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const { body } = draftOf(id, store)
  const range = readRange(query, linesOf(body).length)
  if (range.errors) return range
  return { shown: numbered(body, range) }
}

/**
 * Replaces one exact piece of the draft, `asked`, `{ old, new }`. Returns
 * what `edit` does.
 */
export function replaceInDraft(designer, id, asked, ports) {
  return edit(designer, id, ports, () => {
    const read = readReplace(asked)
    return read.errors ? read : body => replaceOnce(body, read.old, read.new)
  })
}

/**
 * Inserts lines in the draft, `asked`, `{ after, text }`. Returns what
 * `edit` does.
 */
export function insertInDraft(designer, id, asked, ports) {
  return edit(designer, id, ports, () => {
    const read = readInsert(asked)
    return read.errors ? read : body => insertAfter(body, read.after, read.text)
  })
}

/**
 * Makes the draft a new version, through the same checks as any, if it
 * passes them. A draft unedited since the latest version is that version:
 * nothing new is made. Returns `{ saved: { id, version } }`, or `{ errors
 * }`, or `{ tooMany }`, or `{ notFound }`.
 */
export function saveDraft(designer, id, ports) {
  const { store, edits, now } = ports
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const at = now()
  if (tooManyEdits(edits.times(id), at)) return { tooMany: SLOW_DOWN }
  edits.add(id, at)
  const draft = store.draft(id)
  if (!draft) return { saved: { id, version: store.latestVersion(id).version } }
  return savePrototype(designer, id, draft.body, ports)
}

/**
 * Starts the draft again from the latest version, forgetting every edit
 * since. Returns `{ reset: { version, lines } }`, or `{ tooMany }`, or
 * `{ notFound }`.
 */
export function resetDraft(designer, id, { store, edits, now, watching }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const at = now()
  if (tooManyEdits(edits.times(id), at)) return { tooMany: SLOW_DOWN }
  edits.add(id, at)
  store.dropDraft(id)
  const { version, body, savedAt } = store.latestVersion(id)
  watching.tell(id, 'draft', { changedAt: savedAt, saved: true, passes: true })
  return { reset: { version, lines: linesOf(body).length } }
}

/**
 * The draft of the designer's prototype `id`, as it is, for the Build
 * page: `{ found: { body, changedAt, saved } }`, or `{ notFound }`.
 */
export function draftFor(designer, id, { store }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  return { found: draftOf(id, store) }
}

/** Whether the prototype `id`'s draft is as the Build page shows it: see `stateOf`. */
export function draftState(id, { store, check }) {
  return stateOf(draftOf(id, store), check)
}

/**
 * The prototype `id`'s draft, parsed, if it passes the checks, for the
 * agent to show the designer something on it, as the Build page shows it:
 * `{ prototype }`, or `{ errors }`.
 */
export function draftOnShow(id, { store, check }) {
  const draft = draftOf(id, store)
  if (!stateOf(draft, check).passes) return { errors: ['The draft doesn\'t pass the checks, so the Build page is showing an earlier one. Fix the draft, then show it'] }
  return { prototype: JSON.parse(draft.body) }
}

/**
 * Makes an edit to the designer's prototype `id`'s draft, as `read()`
 * says: `{ errors }`, if what was asked isn't an edit, or a function that
 * edits the draft's text, returning `{ text, changed }` or `{ errors }`.
 * Keeps the draft, tells the Build pages open on it, and returns `{ edited:
 * { lines, changed, errors } }`: how many lines it has now, which hold
 * what changed, and what the checks say of it now, none if it passes. Or
 * `{ errors }`, if it can't be made, `{ tooMany }`, or `{ notFound }`.
 */
function edit(designer, id, { store, check, now, watching, edits }, read) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const change = read()
  if (change.errors) return change
  const at = now()
  if (tooManyEdits(edits.times(id), at)) return { tooMany: SLOW_DOWN }
  edits.add(id, at)
  const edited = change(draftOf(id, store).body)
  if (edited.errors) return edited
  if (!fits(edited.text)) return { errors: [TOO_BIG] }
  store.setDraft({ prototype: id, body: edited.text, changedAt: at })
  const { errors } = checkWithoutSaving(edited.text, { check })
  watching.tell(id, 'draft', { changedAt: at, saved: false, passes: errors.length === 0 })
  return { edited: { lines: linesOf(edited.text).length, changed: edited.changed, errors } }
}
