import { SCHEMA_FILES } from '../domain/check.js'

/**
 * Loads a prototype by its id, from the prototypes the viewer is served with.
 * `fetch` is the browser's, or a fake one in a test.
 */

const IDENTIFIER = /^[a-z][a-z0-9-]*$/

export async function loadPrototype(fetch, id) {
  if (!IDENTIFIER.test(id)) throw new Error(`"${id}" isn't a prototype's id`)
  const response = await fetch(`../prototypes/${id}.json`)
  if (!response.ok) throw new Error(`There's no prototype called "${id}"`)
  return response.json()
}

/**
 * Loads one of the bank's tables, such as councils, by its name, from the
 * bank the viewer is served with.
 */
export async function loadTable(fetch, name) {
  if (!IDENTIFIER.test(name)) throw new Error(`"${name}" isn't a table in the bank`)
  const response = await fetch(`../bank/${name}.json`)
  if (!response.ok) throw new Error(`There's no table called "${name}" in the bank`)
  return response.json()
}

// The schema's files and the bank's tables are the domain's, so a node
// caller finds them without this, the browser's loader.
export { SCHEMA_FILES, TABLES } from '../domain/check.js'

/** Loads the schema's files, parsed. */
export async function loadSchemas(fetch) {
  return Promise.all(SCHEMA_FILES.map(async name => {
    const response = await fetch(`../schema/0/${name}.schema.json`)
    if (!response.ok) throw new Error(`Couldn't load the schema's ${name}.schema.json`)
    return response.json()
  }))
}
