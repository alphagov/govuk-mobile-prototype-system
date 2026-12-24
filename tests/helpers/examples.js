// What the JSON examples in Claude's guidance are: each is often a piece of a
// prototype, such as one screen or one component, and is checked as what it
// is. A copy of the schema repo's tests/examples.js, which its own docs'
// examples are checked with, as its package doesn't carry its tests: keep
// them the same.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SCHEMA = 'https://prototype-kit.invalid/schema/0/'
const prototype = `${SCHEMA}prototype.schema.json`
// A component by its type, as a part, such as a segment, can't go just anywhere.
const component = part => [`${SCHEMA}components.schema.json#/$defs/${part.type}`, part]

/**
 * Every ``` block opened as JSON in a directory's Markdown, by the file it's
 * in, with what follows `json` on its opening line, such as `fragment`.
 */
export function examples(directory) {
  return readdirSync(directory, { recursive: true })
    .filter(file => file.endsWith('.md'))
    .flatMap(file => [...readFileSync(join(directory, file), 'utf8').matchAll(/```json\b([^\n]*)\n([^]*?)```/g)]
      .map(([, marked, source]) => ({ file: join(directory, file), marked: marked.trim(), source })))
}

/** A piece as JSON: as it is, or as the inside of an object or a list. Undefined if it's none of them. */
export function parse(source) {
  for (const wrapped of [source, `{${source}}`, `[${source}]`]) {
    try { return JSON.parse(wrapped) } catch {}
  }
}

/** Each part of an example, with the schema it's written to. */
export function parts(example) {
  if (Array.isArray(example)) return example.map(component)
  if (example.version) return [[prototype, example]]
  if (example.type) return [component(example)]
  return Object.entries(example).flatMap(([key, value]) => {
    if (key === 'next') return value.map(each => [`${prototype}#/$defs/transition`, each])
    if (key === 'derived') return Object.values(value).map(each => [`${prototype}#/$defs/derivation`, each])
    if (key === 'uses') return [[`${prototype}#/properties/uses`, value]]
    if (key === 'custom-components') return [[`${prototype}#/properties/custom-components`, value]]
    if (key === 'images') return [[`${prototype}#/properties/custom-components/additionalProperties/properties/images`, value]]
    if (value.components) return [[`${prototype}#/$defs/screen`, value]]
    // A derivation on its own, by its name.
    if (value.lookup || value.pick || value.condition || value.filter) return [[`${prototype}#/$defs/derivation`, value]]
    throw new Error(`Don't know what ${key} is`)
  })
}
