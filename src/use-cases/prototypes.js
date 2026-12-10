/**
 * What a designer, through their agent, can do with their prototypes: check
 * one without saving it, save a new one, save a new version of one, read
 * one, and list them.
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
 * nobody can find out which ids are in use.
 */
import { readPrototype, schemaVersionOf, titleOf } from '../domain/prototype.js'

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
 * change it. When a prototype can be deleted, a deleted one is no one's:
 * check that here, so everything that's theirs follows.
 */
export function isTheirs(designer, id, store) {
  return designer !== undefined && store.prototype(id)?.designer === designer.id
}
