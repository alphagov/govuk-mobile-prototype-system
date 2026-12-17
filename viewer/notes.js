/**
 * The notes beside the phone: a prototype's comments for the people looking
 * at it, which the app never shows. Switched on, they're listed beside the
 * phone, or in a sheet over it on a window as narrow as a phone's, and each
 * is marked, by its number, on the component it's about.
 *
 * Everything here is the viewer's own, outside <govuk-app>: the markers are
 * on a layer of their own over the phone, placed where each component is
 * drawn, so nothing styles the library's components.
 *
 * `app` is the <govuk-app> the screens are drawn in. `actions` is where
 * their button goes, with the others over the window. `on` is whether notes
 * start switched on, and `remember(on)` is told when they're switched.
 * Returns `show({ screen, items })`, for the display's notes port, and
 * `toggle()`, to switch them by something other than their button, such as
 * shaking the phone, where the app fills the window and the button would
 * cover it, and `offerShaking()`, which says so.
 */
export function createNotes(document, { app, actions, on = false, remember = () => {} }) {
  const make = (name, className, text) => {
    const element = document.createElement(name)
    if (className) element.className = className
    if (text !== undefined) element.textContent = text
    return element
  }

  const toggle = make('button', 'govuk-button govuk-button--secondary viewer-notes-toggle', 'Notes')
  toggle.type = 'button'
  toggle.setAttribute('aria-controls', 'viewer-notes')

  const panel = make('aside', 'viewer-notes')
  panel.id = 'viewer-notes'
  panel.setAttribute('aria-labelledby', 'viewer-notes-title')
  const header = make('div', 'viewer-notes__header')
  const title = make('h2', 'govuk-heading-m viewer-notes__title', 'Notes')
  title.id = 'viewer-notes-title'
  const close = make('button', 'govuk-button govuk-button--secondary viewer-notes__close', 'Hide')
  close.type = 'button'
  header.append(title, close)
  const about = make('p', 'govuk-body viewer-notes__about')
  const list = make('ol', 'govuk-body viewer-notes__list')
  const none = make('p', 'govuk-body viewer-notes__none', 'No notes on this screen.')
  panel.append(header, about, list, none)

  // The markers, and the outline of the component a note is about while it's
  // pointed at, over the phone. Only for sight: the list says the same.
  const layer = make('div', 'viewer-notes-layer')
  layer.setAttribute('aria-hidden', 'true')
  const outline = make('div', 'viewer-notes-outline')

  document.body.append(layer, panel)
  actions.append(toggle)

  let items = []
  let markers = []
  let pointed

  function switchTo(next) {
    on = next
    document.documentElement.classList.toggle('viewer--notes', on)
    toggle.setAttribute('aria-expanded', String(on))
    toggle.hidden = on
    panel.hidden = !on
    layer.hidden = !on
    remember(on)
    if (on) follow()
  }
  toggle.addEventListener('click', () => {
    switchTo(true)
    close.focus()
  })
  close.addEventListener('click', () => {
    switchTo(false)
    toggle.focus()
  })

  /** Follows each component as the screen scrolls, redraws or resizes: once a frame, while notes are on. */
  function follow() {
    if (!on) return
    place()
    requestAnimationFrame(follow)
  }

  function place() {
    const bounds = app.getBoundingClientRect()
    // Beside the phone, as a flag pointing at its component, where there's
    // room. On a window as narrow as a phone, the app fills it, so on the
    // component's top left corner instead.
    const beside = !phoneSized.matches
    // Each flag no higher than the one before's bottom, so none overlap.
    let below = -Infinity
    items.forEach((item, index) => {
      const box = boxOf(document, item.elements)
      // Not on the screen, such as scrolled out of sight, or not drawn yet.
      const seen = box !== undefined && box.bottom > bounds.top && box.top < bounds.bottom
      if (markers[index].classList.contains('viewer-notes-marker--flag') !== beside) markers[index].classList.toggle('viewer-notes-marker--flag', beside)
      if (!seen) return update(markers[index], false)
      if (beside) {
        // Level with the middle of the field its component holds, if it holds
        // one, as a note on a field is about the field; or of its first line
        // of text; or of the component itself.
        const level = field(item.elements) ?? firstLine(document, item.elements) ?? box.top + box.height / 2
        const top = Math.max(Math.min(level, bounds.bottom - FLAG / 2), bounds.top + FLAG / 2, below)
        below = top + FLAG + 4
        return update(markers[index], true, { left: `${bounds.right + 12}px`, top: `${top}px` })
      }
      update(markers[index], true, {
        left: `${Math.min(Math.max(box.left, bounds.left + 12), bounds.right - 12)}px`,
        top: `${Math.min(Math.max(box.top, bounds.top + 12), bounds.bottom - 12)}px`,
      })
    })
    const box = pointed === undefined ? undefined : boxOf(document, items[pointed].elements)
    update(outline, box !== undefined, box && { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })
  }

  function point(index) {
    pointed = index
    markers.forEach((marker, each) => marker.classList.toggle('viewer-notes-marker--pointed', each === index))
    if (on) place()
  }

  switchTo(on)

  function show({ screen, items: next }) {
    items = next.filter(item => item.text.trim() !== '')
    about.textContent = screen ?? ''
    about.hidden = !screen
    none.hidden = items.length > 0 || Boolean(screen)
    pointed = undefined
    list.replaceChildren(...items.map((item, index) => {
      const entry = make('li', 'viewer-notes__item')
      entry.tabIndex = 0
      entry.append(make('span', 'viewer-notes__number', String(index + 1)), make('span', 'viewer-notes__text', item.text))
      for (const type of ['mouseenter', 'focus']) entry.addEventListener(type, () => point(index))
      for (const type of ['mouseleave', 'blur']) entry.addEventListener(type, () => point(undefined))
      return entry
    }))
    markers = items.map((item, index) => make('span', 'viewer-notes-marker', String(index + 1)))
    layer.replaceChildren(outline, ...markers)
    update(outline, false)
    if (on) place()
  }

  /**
   * Tells the person they can shake the phone to show the notes, over the
   * top of the app. With `allow`, which asks for the phone's motion, it has
   * a button that asks: the tap iOS needs, at a moment they expect it, not
   * in the middle of the journey. Resolves when they've answered.
   */
  function offerShaking({ allow } = {}) {
    const card = make('div', 'viewer-shake')
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-labelledby', 'viewer-shake-text')
    const text = make('p', 'govuk-body viewer-shake__text', 'This prototype has notes. Shake your phone to show them, and again to hide them.')
    text.id = 'viewer-shake-text'
    const actions = make('div', 'viewer-shake__actions')
    const button = (label, main) => {
      const element = make('button', `govuk-button${main ? '' : ' govuk-button--secondary'} viewer-shake__button`, label)
      element.type = 'button'
      return element
    }
    card.append(text, actions)
    document.body.append(card)
    return new Promise(resolve => {
      if (allow) {
        const later = button('Not now')
        const yes = button('Allow shaking', true)
        actions.append(later, yes)
        later.addEventListener('click', () => { card.remove(); resolve(false) })
        // Asked straight from the tap: iOS turns down a request that isn't.
        yes.addEventListener('click', () => { const answer = allow(); card.remove(); answer.then(resolve) })
        yes.focus({ preventScroll: true })
      } else {
        const ok = button('OK', true)
        actions.append(ok)
        ok.addEventListener('click', () => { card.remove(); resolve(true) })
        ok.focus({ preventScroll: true })
      }
    })
  }

  return { show, toggle: () => switchTo(!on), offerShaking }
}

/** A flag's height, which flags are kept apart by. */
const FLAG = 24

/** A window as narrow as a phone's, where the library's frame lets the app fill it. */
const phoneSized = matchMedia('(max-width: 460px)')

/**
 * Shows or hides `element`, and moves it, only where that changes anything:
 * this runs every frame, and a change to the page, even to the same value, is
 * one more for anything watching it to see.
 */
function update(element, shown, style) {
  if (element.hidden === shown) element.hidden = !shown
  for (const [property, value] of Object.entries(style || {})) {
    if (element.style[property] !== value) element.style[property] = value
  }
}

/**
 * The middle of the first field drawn in `elements`, such as a text field's
 * box, from the top of the window, or undefined if there's none to see.
 */
function field(elements) {
  for (const element of elements) {
    for (const control of element.querySelectorAll('input:not([type="hidden"]), textarea, select')) {
      const { top, width, height } = control.getBoundingClientRect()
      if (width >= 2 && height >= 2) return top + height / 2
    }
  }
  return undefined
}

/**
 * The middle of the first line of text drawn in `elements`, from the top of
 * the window, or undefined if there's none. Text drawn to be read only by a
 * screen reader, clipped to a pixel, isn't a line.
 */
function firstLine(document, elements) {
  for (const element of elements) {
    if (!element.isConnected) continue
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (text.data.trim() === '') continue
      const range = document.createRange()
      range.selectNodeContents(text)
      const line = [...range.getClientRects()].find(rect => rect.width >= 2 && rect.height >= 2)
      if (line) return line.top + line.height / 2
    }
  }
  return undefined
}

/**
 * Where `elements` are drawn, together, or undefined if nowhere. A component
 * is drawn as its contents (display: contents), with no box of its own, so
 * its contents are measured.
 */
export function boxOf(document, elements) {
  let box
  for (const element of elements) {
    if (!element.isConnected) continue
    const range = document.createRange()
    range.selectNodeContents(element)
    const { left, top, right, bottom, width, height } = range.getBoundingClientRect()
    if (width === 0 && height === 0) continue
    box = box
      ? { left: Math.min(box.left, left), top: Math.min(box.top, top), right: Math.max(box.right, right), bottom: Math.max(box.bottom, bottom) }
      : { left, top, right, bottom }
  }
  return box && { ...box, width: box.right - box.left, height: box.bottom - box.top }
}
