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
import { belongsTo, readPrototype, schemaVersionOf, titleOf } from '../domain/prototype.js'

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
  if (!isTheirs(designer, id, store)) return { notFound: true }
  const read = checked(text, check)
  if (read.errors) return read
  const savedAt = now()
  const version = store.addVersion({ prototype: id, ...details(text, read.prototype), savedAt })
  watching.tell(id, 'version', { version, savedAt })
  return { saved: { id, version } }
}

/** The latest version of one of the designer's prototypes, as it was saved. */
export function getPrototype(designer, id, { store }) {
  if (!isTheirs(designer, id, store)) return { notFound: true }
  return { found: store.latestVersion(id) }
}

/**
 * One of the designer's prototypes, for its page in their account: its id,
 * its latest title, and its versions, newest first, each
 * `{ version, title, savedAt }`.
 */
export function prototypeVersions(designer, id, { store }) {
  if (!isTheirs(designer, id, store)) return { notFound: true }
  const versions = store.versionsOf(id)
  return { found: { id, title: versions[0].title, versions } }
}

/**
 * Deletes one of the designer's prototypes. It's hidden, not removed: it
 * leaves every list, its invitations stop working at once, and it's answered
 * everywhere as one that doesn't exist. A Build page open on it stops
 * hearing anything at once, its conversation is forgotten, and an agent
 * waiting for a message about it is told it doesn't exist. Every version and invitation of it is kept, so
 * it can be restored. Returns `{ deleted }`, its id.
 */
export function deletePrototype(designer, id, { store, now, watching, conversations }) {
  if (!isTheirs(designer, id, store)) return { notFound: true }
  store.deletePrototype(id, now())
  watching.end(id)
  conversations.end(id)
  return { deleted: id }
}

/** The title of one of the designer's prototypes that they've deleted, or undefined: to say what they deleted. */
export function deletedTitle(designer, id, { store }) {
  const prototype = store.prototype(id)
  if (prototype?.designer !== designer.id || !prototype.deletedAt) return undefined
  return store.latestVersion(id).title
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
 * Whether the prototype `id` is the designer's own, so they can see it and
 * change it: every use case asks this, and the viewer's gate, the prototype
 * it loads and the Build page do too. A deleted one is no one's, by
 * `belongsTo`, so deleting closes everything at once.
 */
export function isTheirs(designer, id, store) {
  return belongsTo(store.prototype(id), designer)
}
