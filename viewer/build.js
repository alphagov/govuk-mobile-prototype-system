/**
 * The Build page: the viewer, on a designer's own prototype, as their agent
 * works on it. A panel beside the phone says what the agent is doing: the
 * latest version, and whether one has just been saved, and what the agent
 * is showing them. Each version saved appears in place, on the same screen,
 * keeping what's been typed. The agent can open a screen, outline a
 * component on it, and say something about it, in a caption.
 *
 * It's on only when the server says so, in the page, which it does only to
 * the designer whose prototype it is, signed in: never on an invitation's
 * link, or under /preview/ (src/adapters/viewer.js).
 *
 * What happens comes from the server as Server-Sent Events, from
 * /build/<id>/events (src/adapters/build.js), each named: `version` and
 * `show`. Any other is ignored, so more can be added, such as a
 * conversation with the agent, which will have its room at the bottom of
 * the panel. They're handled one at a time, in the order they came, so a
 * screen shown in a new version is shown once that version is.
 *
 * Everything here is the viewer's own, outside <govuk-app>: the outline is
 * on top of the phone, where the component is drawn, as the notes' are, so
 * nothing styles the library's components.
 */
import { boxOf } from './notes.js'

/**
 * Marks where each component on a screen the display is about to draw is
 * written in the prototype, `view`, the engine's description of it, so it
 * can be found once it's drawn: an attribute, `data-viewer-at`, with its
 * `at`, the JSON pointer the engine gives it, such as
 * /screens/home/components/1/children/0. Returns `view`, marked.
 */
export function markWhere(view) {
  const mark = components => {
    for (const component of components ?? []) {
      if (component.at !== undefined) component.attributes = { ...component.attributes, 'data-viewer-at': component.at }
      mark(component.children)
    }
  }
  mark(view.components)
  return view
}

/** `sandbox`, whose frames are marked as `markWhere` marks the rest, as the display draws them itself. */
export function markFrames(sandbox) {
  return (component, journey) => {
    const frame = sandbox(component, journey)
    if (component.at !== undefined) frame.dataset.viewerAt = component.at
    return frame
  }
}

/**
 * Starts the Build page for the prototype `id`, whose first version,
 * `prototype`, is on show in `app`, the <govuk-app>.
 *
 * - `reload(prototype)` runs a new version, in place of the one on show,
 *   and resolves to whether it could
 * - `open(screen)` shows a screen of the version on show, by its name
 * - `events` is where the server's events come from: an EventSource
 */
export function createBuild(document, { id, prototype, app, reload, open, events }) {
  const make = (name, className, text) => {
    const element = document.createElement(name)
    if (className) element.className = className
    if (text !== undefined) element.textContent = text
    return element
  }

  const panel = make('aside', 'viewer-build')
  panel.setAttribute('aria-labelledby', 'viewer-build-title')
  const title = make('h2', 'viewer-build__title', 'Building')
  title.id = 'viewer-build-title'
  const name = make('p', 'viewer-build__name', prototype.title)
  const connection = make('p', 'viewer-build__connection', 'Connecting…')
  connection.setAttribute('role', 'status')

  const saved = make('section', 'viewer-build__section')
  saved.setAttribute('aria-labelledby', 'viewer-build-saved')
  const savedTitle = make('h3', 'viewer-build__heading', 'Latest version')
  savedTitle.id = 'viewer-build-saved'
  const version = make('p', 'viewer-build__version')
  version.setAttribute('role', 'status')
  saved.append(savedTitle, version)

  const shown = make('section', 'viewer-build__section viewer-build__shown')
  shown.setAttribute('aria-labelledby', 'viewer-build-shown')
  shown.hidden = true
  const shownTitle = make('h3', 'viewer-build__heading', 'Your agent is showing you')
  shownTitle.id = 'viewer-build-shown'
  const caption = make('p', 'viewer-build__caption')
  caption.setAttribute('role', 'status')
  const dismiss = make('button', 'viewer-build__dismiss', 'Dismiss')
  dismiss.type = 'button'
  shown.append(shownTitle, caption, dismiss)

  panel.append(title, name, connection, saved, shown)

  // The outline of what the agent is showing, over the phone. Only for
  // sight: the caption says what it is.
  const outline = make('div', 'viewer-build-outline')
  outline.setAttribute('aria-hidden', 'true')
  outline.hidden = true

  document.body.append(outline, panel)
  document.documentElement.classList.add('viewer--build')

  // The version on show, as JSON, to tell a new one from it.
  let running = JSON.stringify(prototype)
  // Where the component being shown is written, while it's shown.
  let pointed
  // A new version's mark, until it's no longer new.
  let fresh

  /** The elements drawn for the component written at `pointer`: its own, or, for a group, which is drawn as nothing of its own, those inside it. */
  function drawn(pointer) {
    const marked = [...app.querySelectorAll('[data-viewer-at]')]
    const own = marked.filter(element => element.dataset.viewerAt === pointer)
    if (own.length > 0) return own
    const inside = marked.filter(element => element.dataset.viewerAt.startsWith(`${pointer}/`))
    return inside.filter(element => !inside.some(other => other !== element && other.contains(element)))
  }

  /** Follows the component being shown as the screen scrolls, redraws or resizes: once a frame, while one is. */
  function follow() {
    if (pointed === undefined) return
    const bounds = app.getBoundingClientRect()
    const box = boxOf(document, drawn(pointed))
    // Only what's on the screen: none of it, when it's scrolled out of
    // sight, or not on the screen on show.
    const left = Math.max(box?.left ?? 0, bounds.left)
    const top = Math.max(box?.top ?? 0, bounds.top)
    const right = Math.min(box?.right ?? 0, bounds.right)
    const bottom = Math.min(box?.bottom ?? 0, bounds.bottom)
    const seen = box !== undefined && right > left && bottom > top
    if (outline.hidden === seen) outline.hidden = !seen
    if (seen) {
      for (const [property, value] of Object.entries({ left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` })) {
        if (outline.style[property] !== value) outline.style[property] = value
      }
    }
    requestAnimationFrame(follow)
  }

  /** Outlines the component written at `pointer`, scrolled to where it can be seen, or nothing. */
  function point(pointer) {
    const following = pointed !== undefined
    pointed = pointer
    outline.hidden = true
    if (pointer === undefined) return
    // Its first part that's drawn with a box of its own: a component is
    // drawn as its contents. In the middle, not just in sight, as a tab bar
    // can float over the bottom of the screen.
    const first = drawn(pointer).flatMap(element => [element, ...element.querySelectorAll('*')]).find(element => element.getClientRects().length > 0)
    first?.scrollIntoView({ block: 'center' })
    if (!following) follow()
  }

  function clear() {
    shown.hidden = true
    caption.textContent = ''
    point(undefined)
  }
  dismiss.addEventListener('click', clear)

  /** Says which version is on show, and when it was saved, marked as new if it's just been. */
  function says({ version: number, savedAt }, isNew) {
    const at = new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    version.textContent = isNew ? `Version ${number}, saved at ${at}. It's on show now.` : `Version ${number}, saved at ${at}`
    clearTimeout(fresh)
    version.classList.toggle('viewer-build__version--new', isNew)
    if (isNew) fresh = setTimeout(() => version.classList.remove('viewer-build__version--new'), 5000)
  }

  const handlers = {
    /** A version has been saved, or the stream has just opened: fetched, and run if it isn't the one on show. */
    async version(latest) {
      const response = await fetch(`../prototypes/${id}.json`, { cache: 'no-store' })
      if (!response.ok) {
        connection.textContent = 'The latest version can\'t be loaded. Reload the page to try again.'
        return
      }
      const next = await response.json()
      const isNew = JSON.stringify(next) !== running
      if (isNew) {
        if (!(await reload(next))) return
        running = JSON.stringify(next)
        name.textContent = next.title
      }
      says(latest, isNew)
    },

    /** The agent is showing the designer something. */
    show({ screen, component, caption: words }) {
      const { screens } = JSON.parse(running)
      if (screen !== undefined && Object.hasOwn(screens, screen)) open(screen)
      point(component)
      caption.textContent = words ?? ''
      caption.hidden = words === undefined
      shown.hidden = words === undefined && component === undefined
    },
  }

  // One at a time, in the order they came.
  let queue = Promise.resolve()
  for (const [event, handle] of Object.entries(handlers)) {
    events.addEventListener(event, message => {
      queue = queue.then(() => handle(JSON.parse(message.data))).catch(error => console.error(error))
    })
  }
  events.addEventListener('open', () => {
    connection.textContent = 'Each version your agent saves appears here as it saves it.'
  })
  events.addEventListener('error', () => {
    connection.textContent = events.readyState === events.CLOSED
      ? 'New versions can\'t be shown. Sign in again, then reload the page.'
      : 'Reconnecting…'
  })
}
