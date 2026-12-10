/**
 * What a designer, through their agent, can do with their prototypes: check
 * one without saving it, save a new one, save a new version of one, read
 * one, and list them. And, in their account, see each one's versions, and
 * delete one.
 *
 * Each takes the designer, as `authenticate` found them, and the ports it
 * needs:
 *
 * - `store`: where prototypes and their versions are kept
 * - `check(prototype)`: the schema's checker, returning every error, or none
 * - `newId()`: a new prototype's id
 * - `now()`: the time, as an ISO 8601 string
 * - `watching`: the Build pages open on each prototype, which are told of
 *   each version saved
 *
 * A prototype that's someone else's is answered as one that doesn't exist, so
 * nobody can find out which ids are in use. So is one that's been deleted.
 */
import { isAdmin, mayOpen, readPrototype, schemaVersionOf, titleOf } from '../domain/prototype.js'

/**
 * What's wrong with a prototype, exactly as saving it would say, without
 * keeping anything: `{ errors }`, none if it passes.
 */
export function checkWithoutSaving(text, { check }) {
  return { errors: checked(text, check).errors ?? [] }
}

/** Saves a new prototype, as its first version. */
export function createPrototype(designer, text, { store, check, newId, now }) {
  const read = checked(text, check)
  if (read.errors) return read
  const id = newId()
  const savedAt = now()
  store.addPrototype({ id, designer: designer.id, createdAt: savedAt })
  const version = store.addVersion({ prototype: id, ...details(text, read.prototype), savedAt })
  return { saved: { id, version } }
}

/**
 * Saves a new version of one of the designer's prototypes, and tells the
 * Build pages open on it.
 */
export function savePrototype(designer, id, text, { store, check, now, watching }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const read = checked(text, check)
  if (read.errors) return read
  const savedAt = now()
  const version = store.addVersion({ prototype: id, ...details(text, read.prototype), savedAt })
  watching.tell(id, 'version', { version, savedAt })
  return { saved: { id, version } }
}

/** The latest version of one of the designer's prototypes, as it was saved. */
export function getPrototype(designer, id, { store }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  return { found: store.latestVersion(id) }
}

/**
 * A prototype the designer may open, for its page in their account: its id,
 * its latest title, its designer's address, `madeBy`, and its versions,
 * newest first, each `{ version, title, savedAt }`.
 */
export function prototypeVersions(designer, id, { store }) {
  const prototype = store.prototype(id)
  if (!mayOpen(prototype, designer)) return { notFound: true }
  const versions = store.versionsOf(id)
  return { found: { id, title: versions[0].title, madeBy: prototype.email, versions } }
}

/**
 * Deletes one of the designer's prototypes. It's hidden, not removed: it
 * leaves every list, its invitations stop working at once, and it's answered
 * everywhere as one that doesn't exist. A Build page open on it stops
 * hearing anything at once. Every version and invitation of it is kept, so
 * it can be restored. Returns `{ deleted }`, its id.
 */
export function deletePrototype(designer, id, { store, now, watching }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  store.deletePrototype(id, now())
  watching.end(id)
  return { deleted: id }
}

/** The title of one of the designer's prototypes that they've deleted, or undefined: to say what they deleted. */
export function deletedTitle(designer, id, { store }) {
  const prototype = store.prototype(id)
  if (prototype?.designer !== designer.id || !prototype.deletedAt) return undefined
  return store.latestVersion(id).title
}

/**
 * Every designer's prototypes, deleted ones too, most recently saved first,
 * each with its designer's address, `email`, and when it was deleted,
 * `deletedAt`, if it was: for an admin alone.
 */
export function allPrototypes(designer, { store }) {
  if (!isAdmin(designer)) return { notFound: true }
  return { found: store.allPrototypes() }
}

/**
 * Restores a deleted prototype, for an admin alone: it's its designer's
 * again, as it was, and its invitations that haven't ended or been
 * withdrawn work again. Returns `{ restored }`, its id.
 */
export function restorePrototype(designer, id, { store }) {
  if (!isAdmin(designer) || !store.restorePrototype(id)) return { notFound: true }
  return { restored: id }
}

/** The designer's prototypes, most recently saved first. */
export function listPrototypes(designer, { store }) {
  return store.prototypesOf(designer.id)
}

function checked(text, check) {
  const read = readPrototype(text)
  if (read.errors) return read
  const errors = check(read.prototype)
  return errors.length > 0 ? { errors } : read
}

function details(text, prototype) {
  return { body: text, title: titleOf(prototype), schemaVersion: schemaVersionOf(prototype) }
}

/**
 * Whether the designer may open the prototype `id`, to see it and change
 * it: it's theirs, or they're an admin, signed in. Every use case asks
 * this, and the viewer's gate, the prototype it loads and the Build page do
 * too. A deleted one is no one's, by `mayOpen`, so deleting closes
 * everything at once. A token never makes an admin, so the API stays each
 * designer's own.
 */
export function mayOpenPrototype(designer, id, store) {
  return mayOpen(store.prototype(id), designer)
}
