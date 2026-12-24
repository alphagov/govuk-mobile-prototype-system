/**
 * What a designer can do with their prototypes: start one from a template,
 * list them, find one to share it, and delete one. And what Claude can, as it
 * works on one with them: check its draft without saving it, and save it as a
 * new version.
 *
 * Each takes the designer, as their session found them, and the ports it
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
import { costLine, costOf } from '../domain/cost.js'
import { mayManagePrototypes, maySeePeople } from '../domain/people.js'
import { mayOpen, readPrototype, readStart, schemaVersionOf, titleOf, titled } from '../domain/prototype.js'
import { deleteImages, imagesOf } from './images.js'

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
 * Starts a new prototype for the designer, in their account, from one of the
 * site's templates, with the title they give it in place of the template's.
 * `asked` is the form: `{ template, title }`. Ports, besides
 * `createPrototype`'s:
 *
 * - `templates`: the names of the templates it may start from
 * - `templateText(name)`: a template's text
 *
 * Returns `{ started: { id } }`, or `{ errors }`, each `{ field, text }`.
 */
export function startPrototype(designer, asked, ports) {
  const read = readStart(asked, ports.templates)
  if (read.errors) return read
  const { template, title } = read.asked
  const created = createPrototype(designer, titled(ports.templateText(template), title), ports)
  if (created.errors) return { errors: [{ field: 'template', text: 'That template cannot be started at the moment. Select another' }] }
  return { started: { id: created.saved.id } }
}

/**
 * Saves a new version of one of the designer's prototypes, which starts its
 * draft again from it, and tells the Build pages open on it of both.
 */
export function savePrototype(designer, id, text, { store, check, now, watching }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const read = checked(text, check)
  if (read.errors) return read
  const savedAt = now()
  const version = store.addVersion({ prototype: id, ...details(text, read.prototype), savedAt })
  watching.tell(id, 'version', { version, savedAt })
  watching.tell(id, 'draft', { changedAt: savedAt, saved: true, passes: true })
  return { saved: { id, version } }
}

/**
 * A prototype the designer may open, for its page in their account: its id,
 * its latest version's title, and its designer's address, `madeBy`.
 */
export function findPrototype(designer, id, { store }) {
  const prototype = store.prototype(id)
  if (!mayOpen(prototype, designer)) return { notFound: true }
  return { found: { id, title: store.latestTitle(id), madeBy: prototype.email } }
}

/**
 * Deletes one of the designer's prototypes. It's hidden, not removed: it
 * leaves every list, its invitations stop working at once, and it's answered
 * everywhere as one that doesn't exist. A Build page open on it stops
 * hearing anything at once, and Claude stops. Every version and invitation of it is kept, so it
 * can be restored, but not its conversation, or the images in it: they're
 * deleted for good.
 * Returns `{ deleted }`, its id.
 */
export function deletePrototype(designer, id, ports) {
  const { store, now, watching, conversations } = ports
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const images = imagesOf(id, ports)
  store.deletePrototype(id, now())
  watching.end(id)
  conversations.end(id)
  deleteImages(id, images, ports)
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
 * `deletedAt`, if it was, and what the built-in agent has cost on it,
 * `cost`: for whoever may see that. And whether they may open and restore
 * them, `mayManage`, which a manager may not.
 */
export function allPrototypes(designer, { store }) {
  if (!maySeePeople(designer)) return { notFound: true }
  return { found: withCosts(store.allPrototypes(), store.usageOfEach()), mayManage: mayManagePrototypes(designer) }
}

/**
 * Restores a deleted prototype, for an admin alone: it's its designer's
 * again, as it was, and its invitations that haven't ended or been
 * withdrawn work again. Returns `{ restored }`, its id.
 */
export function restorePrototype(designer, id, { store }) {
  if (!mayManagePrototypes(designer) || !store.restorePrototype(id)) return { notFound: true }
  return { restored: id }
}

/** The designer's prototypes, most recently saved first. */
export function listPrototypes(designer, { store }) {
  return store.prototypesOf(designer.id)
}

/**
 * The same, for the designer's own page of them, as `found`, each with what
 * the built-in agent has cost on it, `cost`; and `showCosts`, whether to
 * show that: only if there is that agent, which `hasBuiltIn` says, or it's
 * been used on one of these, when there was.
 */
export function listPrototypesWithCosts(designer, { store, hasBuiltIn }) {
  const used = store.usageOfTheirs(designer.id)
  return { found: withCosts(listPrototypes(designer, { store }), used), showCosts: hasBuiltIn || used.length > 0 }
}

/**
 * What the Build page says the built-in agent has cost on the prototype
 * `id`, `{ text }`, by the same rule as the list: only if there is that
 * agent, or it's been used on it. Otherwise undefined. `uncounted` has what's
 * been used that the store couldn't keep the count of yet (spending.js).
 */
export function costSoFar(id, { store, hasBuiltIn, uncounted }) {
  const used = store.usageOf(id)
  if (!hasBuiltIn && used.length === 0) return undefined
  return { text: costLine(costOf(used), uncounted.some(({ prototype }) => prototype === id)) }
}

/** These prototypes, each with its cost, as `costOf` gives it, from what's been used on them all, each with its `prototype`. */
function withCosts(prototypes, used) {
  const usedOn = Map.groupBy(used, ({ prototype }) => prototype)
  return prototypes.map(prototype => ({ ...prototype, cost: costOf(usedOn.get(prototype.id) ?? []) }))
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
 * everything at once.
 */
export function mayOpenPrototype(designer, id, store) {
  return mayOpen(store.prototype(id), designer)
}
