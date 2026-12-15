/**
 * The Build page: the viewer, on a designer's own prototype, as their agent
 * works on it. A panel beside the phone is mostly their conversation with
 * the agent. Above it, a link back to the list of prototypes, the
 * prototype's title, and whether the agent is connected: listening for a message, or working. In it, between the messages, a
 * short notice of each version saved, and what the agent shows them: its
 * caption, with a button to stop outlining it. While the agent works, the
 * conversation ends with it working, with dots, as in any chat, until it
 * replies. Each message is drawn in paragraphs, with its addresses as
 * links. Below it, whether the agent has changed the prototype since
 * the latest version, and the box to write to the agent in. What's useful
 * only now and then, such as when the latest version was saved, is behind
 * "About this page".
 *
 * The phone runs the prototype's draft, as the agent edits it: each change
 * that passes the checks appears in place, on the same screen, keeping
 * what's been typed. One that doesn't is the agent part-way through a
 * change, and the phone keeps the last that did. The agent can open a
 * screen, outline a component on it, and say something about it, in a
 * caption.
 *
 * It's on only when the server says so, in the page, which it does only to
 * the designer whose prototype it is, signed in: never on an invitation's
 * link, or under /preview/ (src/adapters/viewer.js).
 *
 * What happens comes from the server as Server-Sent Events, from
 * /build/<id>/events (src/adapters/build.js), each named: `talk`, first,
 * `version`, `draft`, `show`, `message` and `agent`. Any other is ignored,
 * so more can be added. They're handled one at a time, in the order they
 * came, so a screen shown in a new draft is shown once that draft is.
 *
 * The box to talk to the agent shows only once `talk` says they may: an
 * admin, on someone else's prototype, only watches, and reads what the
 * designer and their agent say.
 *
 * What the designer says is sent to /build/<id>/messages, and appears once
 * the server sends it back, as every message does, so each page open shows
 * the same conversation. They can always send one. Until an agent reads
 * it, it says it's not read yet; then that it's been read.
 *
 * Everything here is the viewer's own, outside <govuk-app>: the outline is
 * on top of the phone, where the component is drawn, as the notes' are, so
 * nothing styles the library's components.
 */
import { boxOf } from './notes.js'
import { paragraphsOf } from './message.js'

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
  panel.setAttribute('aria-label', 'Build page')

  // At its top: the prototype's title, and whether the agent is connected,
  // with a dot, green or red: for sight, as its words say it.
  const header = make('div', 'viewer-build__header')
  // Back to the list it was opened from: the designer's own, or, for an
  // admin, everyone's, as the account's pages link to.
  const back = make('a', 'viewer-build__back', 'Your prototypes')
  back.href = '/account/prototypes/'
  const name = make('h2', 'viewer-build__title', prototype.title)
  const status = make('p', 'viewer-build__status')
  status.setAttribute('role', 'status')
  const light = make('span', 'viewer-build__light')
  light.setAttribute('aria-hidden', 'true')
  const connected = make('span')
  status.append(light, connected)
  // Only when something's wrong with the connection.
  const connection = make('p', 'viewer-build__connection', 'Connecting…')
  connection.setAttribute('role', 'status')
  header.append(back, name, status, connection)

  // The conversation fills the rest, with what's happened to the prototype
  // between its messages: each version saved, and what the agent shows.
  const chatTitle = make('h3', 'viewer-build__hidden', 'Your conversation with your agent')
  chatTitle.id = 'viewer-build-chat'
  const log = make('ol', 'viewer-build__messages')
  log.setAttribute('role', 'log')
  log.setAttribute('aria-labelledby', 'viewer-build-chat')
  log.tabIndex = 0

  // The agent working: last in the conversation, while it is, where its
  // reply will be. Dots bounce: for sight, as its words say it.
  const working = make('li', 'viewer-build__working')
  const dots = make('span', 'viewer-build__dots')
  dots.setAttribute('aria-hidden', 'true')
  dots.append(make('span', 'viewer-build__dot'), make('span', 'viewer-build__dot'), make('span', 'viewer-build__dot'))
  const doing = make('span', 'viewer-build__doing')
  working.append(dots, doing)

  // Whether the agent has changed it since the latest version, and whether
  // what's on show is the latest change.
  const changing = make('p', 'viewer-build__draft')
  changing.setAttribute('role', 'status')
  changing.hidden = true

  const form = make('form', 'viewer-build__say')
  form.noValidate = true
  form.hidden = true
  const label = make('label', 'viewer-build__label', 'Message your agent')
  label.htmlFor = 'viewer-build-message'
  const box = make('textarea', 'viewer-build__box')
  box.id = 'viewer-build-message'
  box.name = 'text'
  box.rows = 2
  box.setAttribute('aria-describedby', 'viewer-build-hint')
  const hint = make('span', 'viewer-build__hidden', 'Enter sends it. Shift and Enter starts a new line.')
  hint.id = 'viewer-build-hint'
  const problem = make('p', 'viewer-build__error')
  problem.id = 'viewer-build-error'
  problem.hidden = true
  const send = make('button', 'viewer-build__send', 'Send')
  send.type = 'submit'
  form.append(label, hint, problem, box, send)
  // For an admin, in the box's place.
  const watching = make('p', 'viewer-build__watching', 'Only the designer can talk to their agent.')
  watching.hidden = true

  // What's useful only now and then.
  const about = make('details', 'viewer-build__about')
  const aboutSummary = make('summary', '', 'About this page')
  const version = make('p', 'viewer-build__version')
  about.append(aboutSummary, version,
    make('p', '', 'Each change the agent makes appears on the phone as it makes it. The agent saves a version when a piece of work is done.'),
    make('p', '', 'Enter sends a message. Shift and Enter starts a new line.'))

  panel.append(header, chatTitle, log, changing, form, watching, about)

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
  // The button that stops showing it, while it's shown.
  let dismiss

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

  /** Adds `item` to the conversation, before the agent working, if it is, and scrolls to it. */
  function add(item) {
    if (working.isConnected) log.insertBefore(item, working)
    else log.append(item)
    log.scrollTop = log.scrollHeight
  }

  /**
   * What a message says, drawn: its paragraphs, each keeping its line
   * breaks, with its addresses as links, which open in a new tab, so the
   * Build page stays open. As text and elements, never HTML.
   */
  function drawText(text) {
    const drawn = make('div', 'viewer-build__text')
    for (const pieces of paragraphsOf(text)) {
      const paragraph = make('p')
      for (const piece of pieces) {
        if (piece.text !== undefined) {
          paragraph.append(piece.text)
          continue
        }
        const link = make('a', 'viewer-build__link', piece.link)
        link.href = piece.link
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.append(make('span', 'viewer-build__hidden', ' (opens in new tab)'))
        paragraph.append(link)
      }
      drawn.append(paragraph)
    }
    return drawn
  }

  /** Stops showing what the agent showed: its outline goes, and its caption stays in the conversation. */
  function stopShowing() {
    point(undefined)
    dismiss?.remove()
    dismiss = undefined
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
    state.textContent = read ? 'Read' : 'Not read yet'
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
      watching.hidden = talk
      who = talk ? { designer: 'You', agent: 'Your agent' } : { designer: 'The designer', agent: 'Their agent' }
      chatTitle.textContent = talk ? 'Your conversation with your agent' : 'The designer and their agent'
      back.textContent = talk ? 'Your prototypes' : 'All prototypes'
      back.href = talk ? '/account/prototypes/' : '/account/all-prototypes/'
    },

    /**
     * A version has been saved, or the stream has just opened. Saving one
     * starts the draft again from it, so a draft event follows, which runs
     * it. A new one is said in the conversation.
     */
    version({ version: number, savedAt }) {
      const isNew = latestVersion !== undefined && number !== latestVersion
      latestVersion = number
      const at = new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      version.textContent = `Latest version: ${number}, saved at ${at}.`
      if (isNew) add(make('li', 'viewer-build__notice', `Saved as version ${number}`))
    },

    /**
     * The draft has changed, or the stream has just opened: fetched, and
     * run if it passes the checks and isn't the one on show. If it doesn't
     * pass, the agent is part-way through a change, and what's on show
     * stays.
     */
    async draft({ saved: isSaved, passes }) {
      changing.hidden = isSaved
      changing.textContent = isSaved ? '' : passes ? 'Not saved as a version yet' : 'Part-way through a change'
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

    /**
     * The designer or their agent said something. Who said it is for
     * screen readers: where it is, and its colour, say it for sight.
     */
    message({ id: number, from, text }) {
      if (said.has(number)) return
      said.add(number)
      const item = make('li', `viewer-build__message viewer-build__message--${from === 'designer' ? 'designer' : 'agent'}`)
      item.append(make('span', 'viewer-build__who viewer-build__hidden', from === 'designer' ? who.designer : who.agent), drawText(text))
      if (from === 'designer') {
        const state = make('span', 'viewer-build__state')
        item.append(state)
        theirs.set(number, state)
        mark(number, state)
      }
      add(item)
    },

    /**
     * What their agent is doing: listening for a message, working on the
     * prototype, and the last of the designer's messages it's read. Either
     * of the first is it connected.
     */
    agent({ listening: now, working: busy, delivered: upTo }) {
      const on = now || busy
      status.dataset.agent = on ? 'connected' : 'not-connected'
      connected.textContent = on ? `${who.agent} is connected` : `${who.agent} is not connected`
      doing.textContent = `${who.agent} is working`
      if (busy && !working.isConnected) add(working)
      if (!busy) working.remove()
      delivered = Math.max(delivered, upTo)
      for (const [number, state] of theirs) mark(number, state)
    },

    /**
     * The agent is showing the designer something: its caption goes in the
     * conversation, with a button to stop outlining it, while it's the one
     * outlined.
     */
    show({ screen, component, caption: words }) {
      const { screens } = JSON.parse(running)
      if (screen !== undefined && Object.hasOwn(screens, screen)) open(screen)
      stopShowing()
      point(component)
      if (words === undefined && component === undefined) return
      const item = make('li', 'viewer-build__shown')
      item.append(
        make('span', 'viewer-build__who', `${who.agent} is showing ${who.designer === 'You' ? 'you' : 'them'}:`),
        make('p', 'viewer-build__caption', words ?? 'This, outlined on the screen'),
      )
      if (component !== undefined) {
        dismiss = make('button', 'viewer-build__dismiss', 'Dismiss')
        dismiss.type = 'button'
        dismiss.addEventListener('click', () => {
          stopShowing()
          // Its button has gone, so focus goes where they'd go next.
          if (form.hidden) log.focus()
          else box.focus()
        })
        item.append(dismiss)
      }
      add(item)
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
    connection.textContent = ''
  })
  events.addEventListener('error', () => {
    // Whether the agent is connected isn't known until the stream is back.
    delete status.dataset.agent
    connected.textContent = ''
    connection.textContent = events.readyState === events.CLOSED
      ? 'New changes can\'t be shown. Sign in again, then reload the page.'
      : 'Reconnecting…'
  })
}
