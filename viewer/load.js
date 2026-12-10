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

/**
 * Loads the schema's files, parsed: `names`, the engine's SCHEMA_FILES,
 * which main.js gives it. So nothing here imports the engine, and this runs
 * in node, for its tests, as well as in the browser.
 */
export async function loadSchemas(fetch, names) {
  return Promise.all(names.map(async name => {
    const response = await fetch(`../schema/0/${name}.schema.json`)
    if (!response.ok) throw new Error(`Couldn't load the schema's ${name}.schema.json`)
    return response.json()
  }))
}
