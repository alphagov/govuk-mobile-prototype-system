/**
 * What a saved prototype must be, before the schema's own checker looks at
 * it: JSON, an object, no bigger, no deeper and with no more values than
 * we'll keep.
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
 * How many values it may have: every object, list, string, number, true,
 * false and null in it. Checking it takes the server's one thread for as
 * long as it takes, and that grows with how many values there are, not how
 * many bytes: a 5MB image is one value. The biggest template, app.json, has
 * about 4,200. At this many, the schema's checks take well under a second.
 */
export const MAX_VALUES = 20_000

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
  const { deepest, values } = measure(prototype)
  if (deepest > MAX_DEPTH) return { errors: [`It's nested more than ${MAX_DEPTH} deep`] }
  if (values > MAX_VALUES) return { errors: [`It has more than ${MAX_VALUES} values. Make it smaller, perhaps as more than one prototype`] }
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
 * How deeply a value nests, and how many values it has, counting without
 * recursion, so a value nested deeper than the stack can't stop it. It
 * stops as soon as either is past its limit, and counts a list's values
 * before keeping any of them to look into, so a very wide list costs no
 * more than one at the limit.
 */
function measure(value) {
  let deepest = 0
  let values = 1
  const stack = [[value, 1]]
  while (stack.length > 0) {
    const [current, level] = stack.pop()
    if (current === null || typeof current !== 'object') continue
    deepest = Math.max(deepest, level)
    if (deepest > MAX_DEPTH) break
    const inner = Object.values(current)
    values += inner.length
    if (values > MAX_VALUES) break
    for (const each of inner) stack.push([each, level + 1])
  }
  return { deepest, values }
}

/**
 * Whether a designer may open a prototype, as it's kept, to see and change
 * it: it's theirs, or they're an admin, and it isn't deleted. A deleted
 * prototype is kept, marked, and answered everywhere as one that doesn't
 * exist, to admins too, until one restores it. No one signed in,
 * `undefined`, may open any. Only `admin: true` makes an admin, and only a
 * session gives it, never a token.
 */
export function mayOpen(prototype, designer) {
  if (prototype === undefined || designer === undefined || prototype.deletedAt) return false
  return prototype.designer === designer.id || isAdmin(designer)
}

/** Whether a designer, signed in, is an admin: only `admin: true` makes one. */
export function isAdmin(designer) {
  return designer?.admin === true
}
