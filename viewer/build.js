/**
 * The Build page: the viewer, on a designer's own prototype, as their agent
 * works on it. A panel beside the phone says what the agent is doing: the
 * latest version, and whether one has just been saved, whether the agent is
 * changing it, and what the agent is showing them. At its foot, the
 * designer and their agent talk. The phone runs the prototype's draft, as
 * the agent edits it: each change that passes the checks appears in place,
 * on the same screen, keeping what's been typed. One that doesn't is the
 * agent part-way through a change, and the phone keeps the last that did.
 * The agent can open a screen, outline a component on it, and say something
 * about it, in a caption.
 *
 * It's on only when the server says so, in the page, which it does only to
 * the designer whose prototype it is, signed in: never on an invitation's
 * link, or under /preview/ (src/adapters/viewer.js).
 *
 * What happens comes from the server as Server-Sent Events, from
 * /build/<id>/events (src/adapters/build.js), each named: `talk`, first,
 * `version`, `draft`, `show`, `message` and `agent`. Any other is ignored,
 * so more can be
 * added. They're handled one at a time, in the order they came, so a
 * screen shown in a new draft is shown once that draft is.
 *
 * The box to talk to the agent shows only once `talk` says they may: an
 * admin, on someone else's prototype, only watches, and reads what the
 * designer and their agent say.
 *
 * What the designer says is sent to /build/<id>/messages, and appears once
 * the server sends it back, as every message does, so each page open shows
 * the same conversation. They can always send one. Until an agent reads
 * it, it says it's waiting to be read; then that it's been read. While the
 * agent works on the prototype, dots under the conversation say so, as in
 * any chat, until it replies, or goes quiet.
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
  // Whether the agent has changed it since, and whether what's on show is
  // the latest change.
  const changing = make('p', 'viewer-build__draft')
  changing.setAttribute('role', 'status')
  changing.hidden = true
  saved.append(savedTitle, version, changing)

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

  // The conversation with their agent, at the panel's foot, filling what's
  // left of it.
  const chat = make('section', 'viewer-build__section viewer-build__chat')
  chat.setAttribute('aria-labelledby', 'viewer-build-chat')
  const chatTitle = make('h3', 'viewer-build__heading', 'Talk to your agent')
  chatTitle.id = 'viewer-build-chat'
  const listening = make('p', 'viewer-build__listening')
  listening.setAttribute('role', 'status')
  const log = make('ol', 'viewer-build__messages')
  log.setAttribute('role', 'log')
  log.setAttribute('aria-labelledby', 'viewer-build-chat')
  log.tabIndex = 0
  // The dots while the agent works: for sight. Its words say it to anyone.
  const working = make('div', 'viewer-build__working')
  working.hidden = true
  const dots = make('span', 'viewer-build__dots')
  dots.setAttribute('aria-hidden', 'true')
  dots.append(make('span', 'viewer-build__dot'), make('span', 'viewer-build__dot'), make('span', 'viewer-build__dot'))
  const workingWords = make('span', 'viewer-build__hidden')
  const workingStatus = make('div')
  workingStatus.setAttribute('role', 'status')
  workingStatus.append(workingWords)
  working.append(dots)
  const form = make('form', 'viewer-build__say')
  form.noValidate = true
  form.hidden = true
  const label = make('label', 'viewer-build__label', 'Message')
  label.htmlFor = 'viewer-build-message'
  const box = make('textarea', 'viewer-build__box')
  box.id = 'viewer-build-message'
  box.name = 'text'
  box.rows = 3
  box.setAttribute('aria-describedby', 'viewer-build-hint')
  const hint = make('p', 'viewer-build__hint', 'Enter sends it. Shift and Enter starts a new line.')
  hint.id = 'viewer-build-hint'
  const problem = make('p', 'viewer-build__error')
  problem.id = 'viewer-build-error'
  problem.hidden = true
  const send = make('button', 'viewer-build__send', 'Send')
  send.type = 'submit'
  form.append(label, hint, problem, box, send)
  chat.append(chatTitle, listening, log, working, workingStatus, form)

  panel.append(title, name, connection, saved, shown, chat)

  // The outline of what the agent is showing, over the phone. Only for
  // sight: the caption says what it is.
  const outline = make('div', 'viewer-build-outline')
  outline.setAttribute('aria-hidden', 'true')
  outline.hidden = true

  document.body.append(outline, panel)
  document.documentElement.classList.add('viewer--build')

  // The draft on show, as JSON, to tell a new one from it.
  let running = JSON.stringify(prototype)
  // The latest version's number, once it's known, to tell a new one from it.
  let latestVersion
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

  // Who's who in the conversation, as the person on the page reads it: the
  // designer, or an admin watching.
  let who = { designer: 'You', agent: 'Your agent' }

  // The messages shown, by their ids: a stream opened again sends them again.
  const said = new Set()
  // The designer's messages shown, by their ids, each saying whether it's been read, and the last an agent has read.
  const theirs = new Map()
  let delivered = 0

  /** Says whether the designer's message `number` has been read. */
  function mark(number, state) {
    const read = number <= delivered
    state.textContent = read ? 'Read' : `Waiting for ${who.agent === 'Your agent' ? 'your' : 'their'} agent to read this`
    state.classList.toggle('viewer-build__state--waiting', !read)
  }

  /** Says what's wrong with a message, or nothing. */
  function wrong(text) {
    problem.textContent = text ?? ''
    problem.hidden = text === undefined
    if (text === undefined) box.removeAttribute('aria-invalid')
    else box.setAttribute('aria-invalid', 'true')
    box.setAttribute('aria-describedby', text === undefined ? 'viewer-build-hint' : 'viewer-build-hint viewer-build-error')
  }

  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (box.value.trim() === '') return wrong('Write a message')
    send.disabled = true
    try {
      const response = await fetch(`/build/${id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: box.value }),
      })
      if (response.ok) {
        box.value = ''
        wrong(undefined)
      } else {
        const { errors } = await response.json().catch(() => ({}))
        wrong(errors?.join('. ') ?? 'Your message could not be sent. Try again.')
      }
    } catch {
      wrong('Your message could not be sent. Check your connection, then try again.')
    } finally {
      send.disabled = false
      box.focus()
    }
  })
  // Enter sends it, as in any chat; Shift and Enter starts a new line.
  box.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      form.requestSubmit()
    }
  })

  const handlers = {
    /** Whether they may talk to the agent: the designer may; an admin only watches. */
    talk({ talk }) {
      form.hidden = !talk
      who = talk ? { designer: 'You', agent: 'Your agent' } : { designer: 'The designer', agent: 'Their agent' }
      chatTitle.textContent = talk ? 'Talk to your agent' : 'The designer and their agent'
    },

    /**
     * A version has been saved, or the stream has just opened. Saving one
     * starts the draft again from it, so a draft event follows, which runs
     * it.
     */
    version(latest) {
      const isNew = latestVersion !== undefined && latest.version !== latestVersion
      latestVersion = latest.version
      says(latest, isNew)
    },

    /**
     * The draft has changed, or the stream has just opened: fetched, and
     * run if it passes the checks and isn't the one on show. If it doesn't
     * pass, the agent is part-way through a change, and what's on show
     * stays.
     */
    async draft({ saved: isSaved, passes }) {
      changing.hidden = isSaved
      changing.textContent = isSaved ? ''
        : passes ? `${who.agent} is changing it. What's on show isn't saved as a version yet.`
          : `${who.agent} is part-way through a change. What's on show is the last change that worked.`
      if (!passes) return
      const response = await fetch(`/build/${id}/draft`, { cache: 'no-store' })
      if (!response.ok) {
        connection.textContent = 'The latest change can\'t be loaded. Reload the page to try again.'
        return
      }
      const next = await response.json()
      if (JSON.stringify(next) === running) return
      if (!(await reload(next))) return
      running = JSON.stringify(next)
      name.textContent = next.title
    },

    /** The designer or their agent said something. */
    message({ id: number, from, text }) {
      if (said.has(number)) return
      said.add(number)
      const item = make('li', `viewer-build__message viewer-build__message--${from === 'designer' ? 'designer' : 'agent'}`)
      item.append(make('span', 'viewer-build__who', from === 'designer' ? who.designer : who.agent), make('p', 'viewer-build__text', text))
      if (from === 'designer') {
        const state = make('span', 'viewer-build__state')
        item.append(state)
        theirs.set(number, state)
        mark(number, state)
      }
      log.append(item)
      log.scrollTop = log.scrollHeight
    },

    /** What their agent is doing: listening for a message, working on the prototype, and the last of the designer's messages it's read. */
    agent({ listening: now, working: busy, delivered: upTo }) {
      listening.textContent = now ? `${who.agent} is listening.` : ''
      delivered = Math.max(delivered, upTo)
      for (const [number, state] of theirs) mark(number, state)
      working.hidden = !busy
      workingWords.textContent = busy ? `${who.agent} is working on it` : ''
      if (busy) log.scrollTop = log.scrollHeight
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
    connection.textContent = 'Each change your agent makes appears here as it makes it.'
  })
  events.addEventListener('error', () => {
    connection.textContent = events.readyState === events.CLOSED
      ? 'New changes can\'t be shown. Sign in again, then reload the page.'
      : 'Reconnecting…'
  })
}
