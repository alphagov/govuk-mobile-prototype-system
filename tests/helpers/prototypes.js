// Prototypes for tests, started, changed and shared straight in the store a
// test's server uses, through the same use cases, with the schema's own
// checks. A Build page open on the server hears nothing of it: where that
// matters, have the fake Claude do it, with tests/helpers/claude.js.
import { readFileSync } from 'node:fs'
import { SCHEMA_FILES, TABLES, checkPrototype, checkTables, createChecker } from 'govuk-mobile-prototype-schema/src/domain/check.js'
import { edits } from '../../src/adapters/edits.js'
import { hash, newInvitationId, newInvitationKey, newPrototypeId } from '../../src/adapters/secrets.js'
import { openStore, storePath } from '../../src/adapters/sqlite.js'
import { invite, withdraw } from '../../src/use-cases/invitations.js'
import { createPrototype, savePrototype } from '../../src/use-cases/prototypes.js'
import { TOOLS, said } from '../../src/use-cases/tools.js'
import { ROOT } from './run.js'

const SCHEMA = `${ROOT}node_modules/govuk-mobile-prototype-schema/`
const read = path => JSON.parse(readFileSync(`${SCHEMA}${path}`, 'utf8'))
const { validate, validateTable } = createChecker(SCHEMA_FILES.map(name => read(`schema/0/${name}.schema.json`)))
const bank = Object.fromEntries(TABLES.map(name => [name, read(`bank/${name}.json`)]))
const check = prototype => {
  const errors = checkPrototype(prototype, validate)
  return errors.length > 0 ? errors : checkTables(prototype, bank, validateTable)
}

// The time, never the same twice, so prototypes started one after another
// are listed in that order.
let last = 0
const now = () => {
  last = Math.max(Date.now(), last + 1)
  return new Date(last).toISOString()
}

// How many times each prototype has been edited, which the server holds in
// its own memory.
const edited = edits()

/**
 * Calls `run(designer, ports)` with the designer with the address `email`,
 * added if they're new, and the ports use cases need, on the store `store`,
 * which a server may be running on. Returns what it does.
 *
 * SQLite lets one program write at a time, and gives up at once if another
 * is. The server can be, for a moment after a page has heard Claude's reply.
 * So this tries again, for up to a second. `run` must write only once, as a
 * use case does.
 */
export function onStore(store, email, run) {
  for (let tries = 1; ; tries++) {
    try {
      return onceOnStore(store, email, run)
    } catch (error) {
      if (error.errstr !== 'database is locked' || tries === 50) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
}

function onceOnStore(store, email, run) {
  const opened = openStore(storePath(store))
  try {
    const designer = opened.designerByEmail(email) ?? opened.addDesigner({ email, createdAt: now() })
    return run(designer, {
      store: opened, check, now, hash, newId: newPrototypeId, newInvitationId, newInvitationKey,
      invitationUrl: key => key, edits: edited, watching: { tell: () => 0 },
    })
  } finally {
    opened.close()
  }
}

const textOf = prototype => typeof prototype === 'string' ? prototype : JSON.stringify(prototype)

/**
 * Starts a prototype for the designer with the address `email`, as version
 * 1, `prototype`, text or an object. Returns its id.
 */
export function startPrototype(store, email, prototype) {
  const created = onStore(store, email, (designer, ports) => createPrototype(designer, textOf(prototype), ports))
  if (created.errors) throw new Error(`The prototype didn't pass the checks:\n${created.errors.join('\n')}`)
  return created.saved.id
}

/** Saves `prototype`, text or an object, as a new version of the prototype `id`, which is `email`'s. Returns the version's number. */
export function saveVersion(store, email, id, prototype) {
  const { saved, ...wrong } = onStore(store, email, (designer, ports) => savePrototype(designer, id, textOf(prototype), ports))
  if (!saved) throw new Error(`It wasn't saved: ${JSON.stringify(wrong)}`)
  return saved.version
}

/** Uses one of Claude's tools on the prototype `id`, for the designer `email`. Returns what Claude is told, `{ text, isError }`. */
export function useTool(store, email, id, name, input = {}) {
  return said(onStore(store, email, (designer, ports) => TOOLS.find(tool => tool.name === name).run(designer, id, input, ports)))
}

/** Invites people to the prototype `id`, which is `email`'s. Returns the invitation's `id` and `key`. */
export function inviteTo(store, email, id) {
  const { invitation } = onStore(store, email, (designer, ports) => invite(designer, id, {}, ports))
  return { id: invitation.id, key: invitation.url }
}

/** Withdraws the invitation `invitation` to the prototype `id`, which is `email`'s. */
export function withdrawFrom(store, email, id, invitation) {
  onStore(store, email, (designer, ports) => withdraw(designer, id, invitation, ports))
}
