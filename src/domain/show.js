/**
 * What a designer's agent can ask the Build page to show them: a screen of
 * the prototype, a component on it, scrolled to, and a caption, a sentence
 * saying what to look at. Nothing is kept: it's shown on the pages open
 * at the time, and that's all.
 *
 * Pure.
 */

/** The longest a caption may be, in characters: a sentence or two. */
export const MAX_CAPTION = 280

/**
 * Where a component is written in a prototype, as the schema's guide and
 * its checks name one: a JSON pointer, such as
 * /screens/home/components/1/children/0. Group 1 is its screen.
 */
const COMPONENT = /^\/screens\/([a-z][a-z0-9-]*)\/components\/(?:0|[1-9]\d*)(?:\/children\/(?:0|[1-9]\d*))*$/

/**
 * Reads what an agent asked to show, against `prototype`, its draft, as
 * the Build page shows it: `{ screen, component, caption }`, each optional, but at least
 * one. Returns `{ show }`, with only what was given, and the screen a
 * component is on when only the component was, or `{ errors }`, each a
 * sentence an agent can act on.
 */
export function readShow(asked, prototype) {
  if (asked === null || typeof asked !== 'object' || Array.isArray(asked)) {
    return { errors: ['Send a JSON object, such as { "screen": "home", "caption": "This is where you start" }'] }
  }
  const errors = []
  for (const key of Object.keys(asked)) {
    if (!['screen', 'component', 'caption'].includes(key)) errors.push(`Send a screen, a component and a caption, not ${JSON.stringify(key)}`)
  }
  const { screen, component, caption } = asked
  if (screen === undefined && component === undefined && caption === undefined) {
    errors.push('Send at least one of a screen, a component and a caption')
  }

  const screens = Object.keys(prototype.screens)
  if (screen !== undefined && (typeof screen !== 'string' || !Object.hasOwn(prototype.screens, screen))) {
    errors.push(`screen must be one of the prototype's screens, in its draft: ${screens.join(', ')}`)
  }

  let on
  if (component !== undefined) {
    on = typeof component === 'string' ? COMPONENT.exec(component)?.[1] : undefined
    if (on === undefined) {
      errors.push('component must be where a component is written, as a JSON pointer, such as /screens/home/components/1/children/0')
    } else if (!isComponent(prototype, component)) {
      errors.push(`There's no component at ${component} in the prototype's draft`)
    } else if (screen !== undefined && on !== screen) {
      errors.push(`The component at ${component} is on the screen ${on}, not ${screen}. Send that screen, or no screen`)
    }
  }

  if (caption !== undefined && (typeof caption !== 'string' || caption.trim() === '' || [...caption].length > MAX_CAPTION)) {
    errors.push(`caption must be text, of 1 to ${MAX_CAPTION} characters`)
  }

  if (errors.length > 0) return { errors }
  return {
    show: {
      ...(screen !== undefined || on !== undefined ? { screen: screen ?? on } : {}),
      ...(component !== undefined ? { component } : {}),
      ...(caption !== undefined ? { caption: caption.trim() } : {}),
    },
  }
}

/** Whether there's a component at `pointer`, one COMPONENT matches, in `prototype`. */
function isComponent(prototype, pointer) {
  let at = prototype
  for (const step of pointer.split('/').slice(1)) {
    if (at === null || typeof at !== 'object' || !Object.hasOwn(at, step)) return false
    at = at[step]
  }
  return at !== null && typeof at === 'object' && !Array.isArray(at)
}
