// Prototypes for tests. Agents can't start one through the API: a designer
// starts one in their account. So a test starts one straight into the store
// its server uses, through the same use case, with the schema's own checks,
// and changes it as an agent does, by editing its draft.
import { readFileSync } from 'node:fs'
import { SCHEMA_FILES, TABLES, checkPrototype, checkTables, createChecker } from 'govuk-mobile-prototype-schema/src/domain/check.js'
import { newPrototypeId } from '../../src/adapters/secrets.js'
import { openStore, storePath } from '../../src/adapters/sqlite.js'
import { createPrototype } from '../../src/use-cases/prototypes.js'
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

/**
 * Starts a prototype for the designer with the address `email`, as version
 * 1, `prototype`, text or an object, in the store `store`, which a server
 * may be running on. Returns its id.
 */
export function startPrototype(store, email, prototype) {
  const text = typeof prototype === 'string' ? prototype : JSON.stringify(prototype)
  const opened = openStore(storePath(store))
  try {
    const designer = opened.designerByEmail(email) ?? opened.addDesigner({ email, createdAt: now() })
    const created = createPrototype(designer, text, { store: opened, check, newId: newPrototypeId, now })
    if (created.errors) throw new Error(`The prototype didn't pass the checks:\n${created.errors.join('\n')}`)
    return created.saved.id
  } finally {
    opened.close()
  }
}

/**
 * Saves `prototype`, text or an object, as a new version of the prototype
 * `id`, through the API at `base`, with `token`, as an agent does: its
 * draft started again from the latest version, all of it replaced, and
 * saved. Returns the answer to saving it.
 */
export async function saveVersion(base, token, id, prototype) {
  const text = typeof prototype === 'string' ? prototype : JSON.stringify(prototype)
  const call = (method, path, body) => fetch(`${base}/api/prototypes/${id}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  })
  const reset = await call('DELETE', '/draft')
  if (!reset.ok) return reset
  const latest = await (await call('GET', '')).text()
  const replaced = await call('POST', '/draft/replace', { old: latest, new: text })
  if (!replaced.ok) return replaced
  return call('POST', '/draft/save')
}
