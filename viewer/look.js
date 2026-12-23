/**
 * How rough the prototype looks: the app as it is, or drawn lower-fidelity,
 * so people looking at an early idea comment on the idea, not the polish.
 *
 * A look is only how the phone's screen is drawn (viewer/looks.css, and the
 * crayon filter in viewer/index.html): the same screens, the same components
 * and the same journey, so every press, field and choice works as it does
 * without one. It isn't in the prototype: nothing in the language says how
 * rough one is.
 *
 * It's the designer's to choose, on the Build page, for everyone they share
 * the prototype with. The server keeps it, and sends the page with it, as a
 * class on its root (src/adapters/viewer.js), so it's right from the first
 * paint. Nobody with a link can choose another: there's no control, and
 * nothing in the address says one.
 */

/** The looks there are, besides the app's own, by the name each is kept as. The server takes no others. */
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

/** The class on the page's root that viewer/looks.css draws `look` by. */
export const lookClass = look => `viewer--look-${look}`

/**
 * The look the phone is drawn in: at first, the one the server sent the page
 * with. Returns `{ look(), draw(look) }`: its name, or undefined for the
 * app's own, and what changes it.
 *
 * Changing it draws nothing again: the screen, and whatever was typed,
 * focused or chosen on it, stay as they are.
 */
export function createLook(document) {
  const root = document.documentElement
  let current = Object.keys(LOOKS).find(name => root.classList.contains(lookClass(name)))
  return {
    look: () => current,
    draw(look) {
      current = lookNamed(look)
      for (const name of Object.keys(LOOKS)) root.classList.toggle(lookClass(name), name === current)
    },
  }
}

/**
 * The Build page's control, over the window's corner, for choosing the look.
 *
 * - `look` is the look on show, and `draw(look)` changes it
 * - `save(look)` keeps it, for everyone, null for the app's own, and resolves
 *   to whether it could
 *
 * What's chosen is drawn at once, and then kept. If it can't be, it says so,
 * and goes back to what is kept: what the server last said. Choices made
 * while one is being kept wait for it, and only the last of them is sent, so
 * they're never kept in another order.
 *
 * Returns `heard(look)`, for the server to say what's kept, as it does when
 * it changes, on this page or another.
 */
export function createLookControl(document, { look, draw, save }) {
  const make = (name, className, text) => {
    const element = document.createElement(name)
    element.className = className
    if (text !== undefined) element.textContent = text
    return element
  }

  // A choice of four: GOV.UK's small radios, in a fieldset, so it's a
  // choice to the keyboard and a screen reader without any script of ours.
  // One above another, so it fits beside the phone.
  const control = make('div', 'viewer-look')
  const fieldset = make('fieldset', 'govuk-fieldset')
  fieldset.setAttribute('aria-describedby', 'viewer-look-hint')
  const legend = make('legend', 'govuk-fieldset__legend govuk-fieldset__legend--s viewer-look__legend', 'Look')
  const hint = make('p', 'govuk-hint viewer-look__hint', 'What people with the link see')
  hint.id = 'viewer-look-hint'
  const problem = make('p', 'govuk-error-message viewer-look__error')
  problem.setAttribute('role', 'alert')
  const radios = make('div', 'govuk-radios govuk-radios--small viewer-look__options')
  fieldset.append(legend, hint, problem, radios)
  control.append(fieldset)
  const options = [[null, 'App'], ...Object.entries(LOOKS)].map(([name, label]) => {
    const item = make('div', 'govuk-radios__item')
    const input = make('input', 'govuk-radios__input')
    input.type = 'radio'
    input.name = 'viewer-look'
    input.value = name ?? ''
    input.id = `viewer-look-${name ?? 'app'}`
    input.addEventListener('change', () => { if (input.checked) choose(name) })
    const option = make('label', 'govuk-label govuk-radios__label viewer-look__option', label)
    option.htmlFor = input.id
    item.append(input, option)
    radios.append(item)
    return input
  })

  let kept = look ?? null
  let wanted
  let saving = false
  // Whether the server has said what's kept since the last choice was sent.
  let told = false

  function show(look) {
    for (const input of options) input.checked = input.value === (look ?? '')
    draw(look)
  }

  async function choose(look) {
    show(look)
    problem.textContent = ''
    wanted = look
    if (saving) return
    saving = true
    let sent
    let could
    do {
      sent = wanted
      told = false
      could = await save(sent)
    } while (wanted !== sent)
    saving = false
    if (could && !told) kept = sent
    if (!could) problem.textContent = 'Not saved. Try again.'
    show(kept)
  }

  show(kept)
  document.body.append(control)
  return {
    heard(look) {
      kept = look
      told = true
      if (!saving) show(kept)
    },
  }
}
