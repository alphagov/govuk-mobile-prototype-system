/**
 * What a saved prototype must be, before the schema's own checker looks at
 * it: JSON, an object, no bigger and no deeper than we'll keep.
 *
 * Pure: no I/O, so it runs anywhere and is tested directly.
 */

/**
 * The most a prototype may be, in bytes of JSON. A custom component's images
 * may be up to about 1MB each, so this allows a few.
 */
export const MAX_BYTES = 5 * 1024 * 1024

/** How deeply it may nest. The schema's validator follows no deeper. */
export const MAX_DEPTH = 64

/**
 * A prototype's id, as the server makes them: `p` and 20 letters and digits
 * of base 32. It's what the viewer loads, `?prototype=<id>`, and the viewer
 * takes only ids of lower-case letters, digits and hyphens, starting with a
 * letter.
 */
export const PROTOTYPE_ID = /^p[a-z2-7]{20}$/

/**
 * Reads the text of a prototype. Returns `{ prototype }`, or `{ errors }`,
 * each error a sentence saying what's wrong.
 */
export function readPrototype(text) {
  let prototype
  try {
    prototype = JSON.parse(text)
  } catch {
    return { errors: ["It isn't JSON"] }
  }
  if (prototype === null || typeof prototype !== 'object' || Array.isArray(prototype)) {
    return { errors: ["It isn't a JSON object"] }
  }
  if (depth(prototype) > MAX_DEPTH) {
    return { errors: [`It's nested more than ${MAX_DEPTH} deep`] }
  }
  return { prototype }
}

/**
 * The prototype's title, as the list of a designer's prototypes shows it, or
 * undefined if it has none that's text.
 */
export function titleOf(prototype) {
  return typeof prototype.title === 'string' ? prototype.title : undefined
}

/**
 * The version of the schema the prototype says it's written to, kept with
 * each version saved, so we know which a new schema could break.
 */
export function schemaVersionOf(prototype) {
  return typeof prototype.version === 'string' ? prototype.version : undefined
}

/**
 * How deeply a value nests, counting without recursion, so a value nested
 * deeper than the stack can't stop it.
 */
function depth(value) {
  let deepest = 0
  const stack = [[value, 1]]
  while (stack.length > 0) {
    const [current, level] = stack.pop()
    if (current === null || typeof current !== 'object') continue
    deepest = Math.max(deepest, level)
    if (deepest > MAX_DEPTH) return deepest
    for (const inner of Object.values(current)) stack.push([inner, level + 1])
  }
  return deepest
}
