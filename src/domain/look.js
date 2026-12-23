/**
 * How rough a prototype looks, to everyone it's shown to: its designer's
 * choice, on its Build page, kept with the prototype, not in it. The looks
 * there are, are the viewer's, in viewer/look.js, so there's one list.
 *
 * Pure.
 */
import { LOOKS, lookNamed } from '../../viewer/look.js'

const names = Object.keys(LOOKS).map(name => JSON.stringify(name))

/**
 * Reads what the Build page sent, `{ look }`: the name of a look, or null
 * for the app's own. Returns `{ look }`, or `{ errors }`.
 */
export function readLook(asked) {
  const look = asked?.look
  if (look === null || lookNamed(look)) return { look }
  return { errors: [`Send a look: ${names.slice(0, -1).join(', ')} or ${names.at(-1)}, or null for the app's own`] }
}
