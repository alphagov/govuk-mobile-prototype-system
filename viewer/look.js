/**
 * How rough the prototype looks: the app as it is, or drawn lower-fidelity,
 * so people looking at an early idea comment on the idea, not the polish.
 *
 * A look is only how the phone's screen is drawn (viewer/looks.css, and the
 * crayon filter in viewer/index.html): the same screens, the same components
 * and the same journey, so every press, field and choice works as it does
 * without one. It's the viewer's, not the prototype's: nothing in the
 * language says how rough a prototype is, yet.
 *
 * Chosen with ?look=grayscale or ?look=crayon, as ?notes=on is, so a link can
 * share it. Anything else is no look.
 */

/** The looks there are, besides the app's own, by the name a link gives. */
export const LOOKS = {
  grayscale: 'Grayscale',
  crayon: 'Crayon',
  sketch: 'Sketch',
}

/**
 * What a custom component's frame is given for `look`, as CSS: what
 * viewer/looks.css can't do from outside it. Chrome draws a sandboxed frame
 * with none of the filters around it once one of them is an SVG filter, as
 * sketch's is, so the frame makes itself grey. It's not wobbly, as the SVG
 * filter would have to be in its page, nor handwritten: the frame keeps the
 * viewer's policy, which lets a font load only from the viewer's origin,
 * which isn't the frame's.
 */
export function frameStyles(look) {
  return look === 'sketch' ? [':root { filter: grayscale(1) }'] : []
}

/** The look `name` asks for, or undefined for the app's own, if it's none of them. */
export function lookNamed(name) {
  return typeof name === 'string' && Object.hasOwn(LOOKS, name) ? name : undefined
}

/**
 * Draws the phone in `look`, and gives the viewer a control, beside the
 * notes' button, to change it. `remember(look)` is told when it changes.
 * Returns `{ set(look), look() }`.
 *
 * The look is a class on the page's root, `viewer--look-<name>`, which
 * viewer/looks.css draws. Changing it draws nothing again: the screen, and
 * whatever was typed, focused or chosen on it, stay as they are.
 */
export function createLook(document, { look, remember = () => {} }) {
  let current = lookNamed(look)
  const root = document.documentElement

  // A choice of four: GOV.UK's small radios, in a fieldset, so it's a
  // choice to the keyboard and a screen reader without any script of ours.
  // One above another, so it fits beside the phone.
  const control = document.createElement('div')
  control.className = 'viewer-look'
  const fieldset = document.createElement('fieldset')
  fieldset.className = 'govuk-fieldset'
  const legend = document.createElement('legend')
  legend.className = 'govuk-fieldset__legend govuk-fieldset__legend--s viewer-look__legend'
  legend.textContent = 'Look'
  const radios = document.createElement('div')
  radios.className = 'govuk-radios govuk-radios--small viewer-look__options'
  fieldset.append(legend, radios)
  control.append(fieldset)
  const options = [[undefined, 'App'], ...Object.entries(LOOKS)].map(([name, label]) => {
    const item = document.createElement('div')
    item.className = 'govuk-radios__item'
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = 'viewer-look'
    input.value = name ?? ''
    input.id = `viewer-look-${name ?? 'app'}`
    input.className = 'govuk-radios__input'
    input.addEventListener('change', () => { if (input.checked) set(name) })
    const option = document.createElement('label')
    option.className = 'govuk-label govuk-radios__label viewer-look__option'
    option.htmlFor = input.id
    option.append(label)
    item.append(input, option)
    radios.append(item)
    return input
  })
  document.body.append(control)

  function draw() {
    for (const name of Object.keys(LOOKS)) root.classList.toggle(`viewer--look-${name}`, name === current)
    for (const input of options) input.checked = input.value === (current ?? '')
  }

  function set(look) {
    const next = lookNamed(look)
    if (next === current) return
    current = next
    draw()
    remember(current)
  }

  draw()
  return { set, look: () => current }
}
