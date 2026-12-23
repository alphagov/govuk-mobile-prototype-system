/**
 * What a designer, through their agent, can do with their prototypes: check
 * one without saving it, save a new one, save a new version of one, read
 * one, and list them. And, in their account, start one from a template, find
 * one to share it, and delete one.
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
import { costLine, costOf } from '../domain/cost.js'
import { isAdmin, mayOpen, readPrototype, readStart, schemaVersionOf, titleOf, titled } from '../domain/prototype.js'
import { hasConnected } from '../domain/token.js'
import { makeToken } from './designers.js'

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
 * site's templates, with the title they give it in place of the template's,
 * and makes a token for their agent to work on it with, labelled with the
 * title, unless they have the agent built in to the Build page, which needs
 * none: one nobody uses is a needless risk. `asked` is the form: `{ template, title }`. Ports, besides
 * `createPrototype`'s and `makeToken`'s:
 *
 * - `templates`: the names of the templates it may start from
 * - `templateText(name)`: a template's text
 * - `hasBuiltIn(designer)`: whether they have the built-in agent
 *
 * Returns `{ started: { id, title, token } }`, the token, if there's one,
 * shown once and never kept, or `{ errors }`, each `{ field, text }`.
 */
export function startPrototype(designer, asked, ports) {
  const read = readStart(asked, ports.templates)
  if (read.errors) return read
  const { template, title } = read.asked
  const created = fromTemplate(designer, template, title, ports)
  if (created.errors) return { errors: [{ field: 'template', text: 'That template cannot be started at the moment. Select another' }] }
  const { id } = created.saved
  if (ports.hasBuiltIn(designer)) return { started: { id, title } }
  return { started: { id, title, token: makeToken(designer.email, title, ports, id).token } }
}

/** Saves a template, `template`, by its name, with `title` in place of its own, as the designer's new prototype. */
function fromTemplate(designer, template, title, ports) {
  return createPrototype(designer, titled(ports.templateText(template), title), ports)
}

/**
 * Whether an agent has connected to one of the designer's prototypes, with
 * a token made for it when they started it: `{ connected }`, or
 * `{ notFound }`.
 */
export function agentConnected(designer, id, { store }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  return { connected: store.tokensFor(id).some(hasConnected) }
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

/** The latest version of one of the designer's prototypes, as it was saved. */
export function getPrototype(designer, id, { store }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  return { found: store.latestVersion(id) }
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
 * hearing anything at once, and an agent waiting for a message about it is
 * told it doesn't exist. Every version and invitation of it is kept, so it
 * can be restored, but not its conversation: that's deleted for good.
 * Returns `{ deleted }`, its id.
 */
export function deletePrototype(designer, id, { store, now, watching, conversations }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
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

/**
 * Every designer's prototypes, deleted ones too, most recently saved first,
 * each with its designer's address, `email`, and when it was deleted,
 * `deletedAt`, if it was, and what the built-in agent has cost on it,
 * `cost`; and what it's cost on all of them this month, by UTC,
 * `costThisMonth`: for an admin alone.
 */
export function allPrototypes(designer, { store, now }) {
  if (!isAdmin(designer)) return { notFound: true }
  const month = now().slice(0, 7)
  return {
    found: withCosts(store.allPrototypes(), store.usageOfEach()),
    // No month has a day after its 31st.
    costThisMonth: costOf(store.usageBetween(`${month}-01`, `${month}-31`)),
  }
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

/**
 * The same, for the designer's own page of them, as `found`, each with what
 * the built-in agent has cost on it, `cost`; and `showCosts`, whether to
 * show that: only if they have that agent, which `hasBuiltIn(designer)`
 * says, or it's been used on one of these. Otherwise, nothing should tell
 * them there's such an agent.
 */
export function listPrototypesWithCosts(designer, { store, hasBuiltIn }) {
  const used = store.usageOfTheirs(designer.id)
  return { found: withCosts(listPrototypes(designer, { store }), used), showCosts: hasBuiltIn(designer) || used.length > 0 }
}

/**
 * What the Build page says the built-in agent has cost on the prototype
 * `id`, `{ text }`, by the same rule as the list: only if it has that agent,
 * or it's been used on it. Otherwise undefined. `uncounted` has the
 * prototypes with tokens the store couldn't keep the count of.
 */
export function costSoFar(id, { store, hasBuiltIn, uncounted }) {
  const used = store.usageOf(id)
  if (!hasBuiltIn(store.prototype(id)) && used.length === 0) return undefined
  return { text: costLine(costOf(used), uncounted.has(id)) }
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
 * everything at once. A token never makes an admin, so the API stays each
 * designer's own.
 */
export function mayOpenPrototype(designer, id, store) {
  return mayOpen(store.prototype(id), designer)
}
