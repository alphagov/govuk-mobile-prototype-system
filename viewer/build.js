/**
 * The Build page: the viewer, on a designer's own prototype, as Claude works
 * on it. A panel beside the phone is mostly their conversation with Claude.
 * Above it, a link back to the list of prototypes, the prototype's title,
 * whether Claude is connected, and what it's cost on the prototype so far. In
 * it, between the messages, a short notice of each version saved, and what
 * Claude shows them: its caption. While Claude works, the conversation ends
 * with it working, with dots, as in any chat, until it replies, and a button
 * stops it. Each message is drawn in paragraphs, with its addresses as links,
 * and Claude's from a little Markdown (message.js). Below it, whether Claude
 * has changed the prototype since the latest version, and the box to write
 * in. What's useful only now and then, such as when the latest version was
 * saved, is behind "About this page". So is clearing the conversation, which
 * is kept until the designer does: it asks first, in a dialog of the
 * browser's own.
 *
 * The phone runs the prototype's draft, as Claude edits it: each change
 * that passes the checks appears in place, on the same screen, keeping
 * what's been typed. One that doesn't is Claude part-way through a
 * change, and the phone keeps the last that did. Claude can open a
 * screen, scroll to a component on it, and say something about it, in a
 * caption. Nothing is drawn over the component, for now: an outline that
 * stayed until dismissed looked broken.
 *
 * It's on only when the server says so, in the page, which it does only to
 * the designer whose prototype it is, signed in: never on an invitation's
 * link, or under /preview/ (src/adapters/viewer.js).
 *
 * What happens comes from the server as Server-Sent Events, from
 * /build/<id>/events (src/adapters/build.js), each named: `talk`, first,
 * `images`, `version`, `draft`, `look`, `cost`, `show`, `message`, `cleared`,
 * `agent` and `introduction`. Any other is ignored, so more can be added. They're
 * handled one at a time, in the order they came, so a screen shown in a new
 * draft is shown once that draft is.
 *
 * The box to talk to Claude shows only once `talk` says they may: an admin,
 * on someone else's prototype, only watches, and reads what's said. Nor does
 * it on a server with no model, where Claude isn't, and the panel says so.
 * One box holds all of it: the text, Send, Stop while Claude works, and, while
 * `images` says they may add images, those, and a button to (add-images.js).
 *
 * What the designer says is sent to /build/<id>/messages, and appears once
 * the server sends it back, as every message does, so each page open shows
 * the same conversation. They can always send one. Until Claude reads it, it
 * says it's not read yet; then that it's been read. Where nothing's been said
 * yet, the server sends what Claude says first, `introduction`, to a designer.
 *
 * While Claude works, a button stops it. What it's cost on the prototype so
 * far, `cost`, is under whether it's connected, and changes as it works.
 *
 * Everything here is the viewer's own, outside <govuk-app>, so nothing
 * styles the library's components.
 */
import { createImages, drawImages } from './add-images.js'
import { blocksOf, paragraphsOf } from './message.js'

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

  // At its top: the prototype's title, and whether Claude is connected,
  // with a dot, green or red: for sight, as its words say it.
  const header = make('div', 'viewer-build__header')
  // Back to the list it was opened from: the designer's own, or, for an
  // admin, everyone's, in the Admin section.
  const back = make('a', 'govuk-back-link viewer-build__back', 'Your prototypes')
  back.href = '/account/prototypes/'
  const name = make('h2', 'govuk-heading-m viewer-build__title', prototype.title)
  const status = make('p', 'govuk-body-s viewer-build__status')
  status.setAttribute('role', 'status')
  const light = make('span', 'viewer-build__light')
  light.setAttribute('aria-hidden', 'true')
  const connected = make('span')
  status.append(light, connected)
  // What Claude has cost on the prototype so far, once the server says. It
  // changes as Claude works, so it's in nothing that's announced each time.
  const cost = make('p', 'govuk-body-s viewer-build__cost')
  cost.hidden = true
  // Only when something's wrong with the connection.
  const connection = make('p', 'govuk-body-s viewer-build__connection', 'Connecting…')
  connection.setAttribute('role', 'status')
  header.append(back, name, status, cost, connection)

  // The conversation fills the rest, with what's happened to the prototype
  // between its messages: each version saved, and what Claude shows.
  const chatTitle = make('h3', 'govuk-visually-hidden', 'Your conversation with the agent')
  chatTitle.id = 'viewer-build-chat'
  const log = make('ol', 'govuk-body-s viewer-build__messages')
  log.setAttribute('role', 'log')
  log.setAttribute('aria-labelledby', 'viewer-build-chat')
  log.tabIndex = 0

  // Claude working: last in the conversation, while it is, where its
  // reply will be. Dots bounce: for sight, as its words say it.
  const working = make('li', 'viewer-build__working')
  const dots = make('span', 'viewer-build__dots')
  dots.setAttribute('aria-hidden', 'true')
  dots.append(make('span', 'viewer-build__dot'), make('span', 'viewer-build__dot'), make('span', 'viewer-build__dot'))
  working.append(dots, make('span', 'viewer-build__doing', 'The agent is working'))

  // Whether Claude has changed it since the latest version, and whether
  // what's on show is the latest change.
  const changing = make('p', 'govuk-body-s viewer-build__draft')
  changing.setAttribute('role', 'status')
  changing.hidden = true

  const form = make('form', 'govuk-form-group viewer-build__say')
  form.id = 'viewer-build-say'
  form.noValidate = true
  form.hidden = true
  const label = make('label', 'govuk-label govuk-label--s viewer-build__label', 'Message the agent')
  label.htmlFor = 'viewer-build-message'
  const box = make('textarea', 'govuk-textarea viewer-build__box')
  box.id = 'viewer-build-message'
  box.name = 'text'
  box.rows = 1
  // What's wrong, and the note beside any images, are empty while there's nothing to say.
  box.setAttribute('aria-describedby', 'viewer-build-hint viewer-build-note viewer-build-error')
  const hint = make('span', 'govuk-visually-hidden', 'Enter sends it. Shift and Enter starts a new line.')
  hint.id = 'viewer-build-hint'
  // For what's written, and for images.
  const problem = make('p', 'govuk-error-message viewer-build__error')
  problem.id = 'viewer-build-error'
  problem.setAttribute('role', 'alert')
  problem.hidden = true
  const send = make('button', 'govuk-button viewer-build__send', 'Send')
  send.type = 'submit'
  // Stops Claude, while it's working.
  const stop = make('button', 'govuk-button govuk-button--secondary viewer-build__stop', 'Stop')
  stop.type = 'button'
  stop.hidden = true
  // The box as a whole, looking like GOV.UK's textarea, with the images above
  // the text, and the buttons under it.
  const field = make('div', 'viewer-build__field')
  const images = createImages(document, { id, make, field, box, wrong })
  const buttons = make('div', 'viewer-build__buttons')
  buttons.append(images.button, stop, send)
  field.append(images.list, images.note, box, buttons)
  // Pressing any of it that's not something else is pressing the text.
  field.addEventListener('click', event => {
    if (event.target === field || event.target === buttons) box.focus()
  })
  form.append(label, hint, problem, field, ...images.hidden)
  // In the box's place, why there isn't one: for an admin, or without Claude.
  const watching = make('p', 'govuk-body-s viewer-build__watching')
  watching.hidden = true

  // What's useful only now and then: GOV.UK's details component.
  const about = make('details', 'govuk-details viewer-build__about')
  const aboutSummary = make('summary', 'govuk-details__summary')
  aboutSummary.append(make('span', 'govuk-details__summary-text', 'About this page'))
  const aboutText = make('div', 'govuk-details__text')
  const version = make('p', 'govuk-body-s viewer-build__version')
  aboutText.append(version,
    make('p', 'govuk-body-s', 'Each change the agent makes appears on the phone as it makes it. The agent saves a version when a piece of work is done.'),
    make('p', 'govuk-body-s', 'Enter sends a message. Shift and Enter starts a new line.'))
  const toClaude = make('p', 'govuk-body-s viewer-build__to-claude', 'Your messages and this prototype are sent to an AI model on Amazon Bedrock, in London.')
  toClaude.hidden = true
  // For the designer alone, as only they can clear it.
  const chat = make('div', 'viewer-build__chat')
  const clear = make('button', 'govuk-button govuk-button--secondary viewer-build__clear', 'Clear this chat')
  clear.type = 'button'
  chat.append(make('p', 'govuk-body-s', 'This chat is kept, so it’s here when you come back. Do not put real personal details in it.'), clear)
  chat.hidden = true
  const aboutImages = make('p', 'govuk-body-s viewer-build__about-images', 'Images you add are sent there too. They are shown for a day, then deleted.')
  aboutImages.hidden = true
  aboutText.prepend(toClaude, aboutImages, chat)
  about.append(aboutSummary, aboutText)

  // Asks if they're sure: the browser's own dialog, so Escape closes it, and
  // nothing behind it can be used while it's open.
  const sure = make('dialog', 'viewer-build__sure')
  sure.setAttribute('aria-labelledby', 'viewer-build-sure')
  const sureTitle = make('h2', 'govuk-heading-m', 'Are you sure you want to clear this chat?')
  sureTitle.id = 'viewer-build-sure'
  const sureClaude = make('p', 'govuk-body', 'The agent will forget the chat, and stop if it is working.')
  const sureImages = make('p', 'govuk-body', 'Every image will be deleted too. They are never in the backups.')
  sureImages.hidden = true
  const sureProblem = make('p', 'govuk-error-message')
  sureProblem.setAttribute('role', 'alert')
  const sureButtons = make('div', 'viewer-build__sure-buttons')
  const yes = make('button', 'govuk-button govuk-button--warning', 'Yes, clear it')
  yes.type = 'button'
  const no = make('button', 'govuk-button govuk-button--secondary', 'No, keep it')
  no.type = 'button'
  no.autofocus = true
  sureButtons.append(yes, no)
  sure.append(sureTitle,
    make('p', 'govuk-body', 'Every message will be deleted. This site’s backups will still have them for about 5 weeks.'),
    sureImages,
    sureClaude,
    make('p', 'govuk-body', 'Your prototype will stay as it is.'),
    sureProblem, sureButtons)

  const footer = make('div', 'viewer-build__footer')
  footer.append(about)
  panel.append(header, chatTitle, log, changing, form, watching, footer)

  document.body.append(panel, sure)
  document.documentElement.classList.add('viewer--build')

  // The draft on show, as JSON, to tell a new one from it.
  let running = JSON.stringify(prototype)
  // The latest version's number, once it's known, to tell a new one from it.
  let latestVersion

  /** The elements drawn for the component written at `pointer`: its own, or, for a group, which is drawn as nothing of its own, those inside it. */
  function drawn(pointer) {
    const marked = [...app.querySelectorAll('[data-viewer-at]')]
    const own = marked.filter(element => element.dataset.viewerAt === pointer)
    if (own.length > 0) return own
    const inside = marked.filter(element => element.dataset.viewerAt.startsWith(`${pointer}/`))
    return inside.filter(element => !inside.some(other => other !== element && other.contains(element)))
  }

  /** Scrolls the component written at `pointer` to where it can be seen. */
  function scrollTo(pointer) {
    // Its first part that's drawn with a box of its own: a component is
    // drawn as its contents. In the middle, not just in sight, as a tab bar
    // can float over the bottom of the screen.
    const first = drawn(pointer).flatMap(element => [element, ...element.querySelectorAll('*')]).find(element => element.getClientRects().length > 0)
    first?.scrollIntoView({ block: 'center' })
  }

  /** Adds `item` to the conversation, before the agent working, if it is, and scrolls to it. */
  function add(item) {
    if (working.isConnected) log.insertBefore(item, working)
    else log.append(item)
    log.scrollTop = log.scrollHeight
    atEnd = true
  }

  // Whether the conversation's end is in sight, so it can be kept there as the box grows.
  // Only scrolling up leaves it: an image can grow before the page hears it's
  // been scrolled there, which puts the end further away, but moves nothing.
  let atEnd = true
  let top = 0
  const seesEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 2
  log.addEventListener('scroll', () => {
    if (seesEnd()) atEnd = true
    else if (log.scrollTop < top) atEnd = false
    top = log.scrollTop
  })
  // An image in it can take more room once it's loaded.
  log.addEventListener('load', () => {
    if (atEnd) log.scrollTop = log.scrollHeight
  }, true)

  /**
   * What a message says, drawn, as text and elements, never HTML: its
   * blocks (message.js), each paragraph keeping its line breaks. Its links
   * open in a new tab, so the Build page stays open. Its headings come under
   * the conversation's own, h3, whatever their level, so the page's are in
   * order.
   */
  function drawText(blocks) {
    const drawn = make('div', 'viewer-build__text')
    drawn.append(...blocks.map(drawBlock))
    return drawn
  }

  function drawBlock({ paragraph, heading, code, list, start }) {
    if (code !== undefined) {
      const block = make('pre', 'viewer-build__code')
      block.append(make('code', '', code))
      return block
    }
    if (list) {
      const drawn = make(start === undefined ? 'ul' : 'ol', `govuk-list govuk-list--${start === undefined ? 'bullet' : 'number'}`)
      if (start > 1) drawn.start = start
      for (const blocks of list) {
        const item = make('li')
        item.append(...blocks.map(drawBlock))
        drawn.append(item)
      }
      return drawn
    }
    const drawn = heading ? make('h4', 'govuk-heading-s') : make('p')
    drawn.append(...(heading ?? paragraph).flatMap(drawPiece))
    return drawn
  }

  /** A piece of a paragraph or a heading, as the nodes it's drawn as. */
  function drawPiece({ text, code, link, words, bold, italic }) {
    let nodes = [text]
    if (code !== undefined) nodes = [make('code', 'viewer-build__code', code)]
    if (link !== undefined) {
      const drawn = make('a', 'govuk-link viewer-build__link')
      drawn.append(...(words?.flatMap(drawPiece) ?? [link]), make('span', 'govuk-visually-hidden', ' (opens in new tab)'))
      drawn.href = link
      drawn.target = '_blank'
      drawn.rel = 'noopener noreferrer'
      nodes = [drawn]
      if (words) {
        // Where it goes, for all to see, as its words can say anything. Kept
        // apart, in a <bdi>, so nothing before it can turn it back to front.
        const address = make('span', 'viewer-build__address', ' (')
        address.append(make('bdi', '', link), ')')
        nodes.push(address)
      }
    }
    for (const [is, name] of [[italic, 'em'], [bold, 'strong']]) {
      if (!is) continue
      const around = make(name)
      around.append(...nodes)
      nodes = [around]
    }
    return nodes
  }

  // Who's who in the conversation, as the person on the page reads it: the
  // designer, or an admin watching.
  let designer = 'You'

  /** An item in the conversation: who says it, for a screen reader, and what. */
  function drawMessage(from, name, blocks) {
    const item = make('li', `viewer-build__message viewer-build__message--${from}`)
    item.append(make('span', 'viewer-build__who govuk-visually-hidden', name), drawText(blocks))
    return item
  }

  // Whether what Claude says first is shown: a stream opened again sends it
  // again, until something's been said.
  let introduced = false

  // The messages shown, by their ids: a stream opened again sends them again.
  const said = new Set()
  // The designer's messages shown, by their ids, each saying whether it's been read, and the last Claude has read.
  const theirs = new Map()
  let delivered = 0

  /** Says whether the designer's message `number` has been read. */
  function mark(number, state) {
    const read = number <= delivered
    state.textContent = read ? 'Read' : 'Not read yet'
    state.classList.toggle('viewer-build__state--waiting', !read)
  }

  /** Says what's wrong, by the box, or nothing. `written` is whether it's what's written that is, not an image. */
  function wrong(text, { written = false } = {}) {
    // As GOV.UK's error message: "Error:" before it, for a screen reader.
    problem.replaceChildren(...(text === undefined ? [] : [make('span', 'govuk-visually-hidden', 'Error: '), text]))
    problem.hidden = text === undefined
    form.classList.toggle('govuk-form-group--error', text !== undefined)
    field.classList.toggle('viewer-build__field--wrong', text !== undefined)
    if (written) box.setAttribute('aria-invalid', 'true')
    else box.removeAttribute('aria-invalid')
  }

  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (box.value.trim() === '') return wrong('Write a message', { written: true })
    send.disabled = true
    try {
      const uploaded = await images.upload()
      if (uploaded === undefined) return
      const response = await fetch(`/build/${id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: box.value, ...(uploaded.length > 0 ? { images: uploaded } : {}) }),
      })
      if (response.ok) {
        box.value = ''
        images.clear()
        fit()
        wrong(undefined)
      } else {
        const { errors } = await response.json().catch(() => ({}))
        // One of them may be what's wrong, or gone.
        if (response.status === 422) images.again()
        wrong(errors?.join('. ') ?? 'Your message could not be sent. Try again.', { written: true })
      }
    } catch {
      wrong('Your message could not be sent. Check your connection, then try again.', { written: true })
    } finally {
      send.disabled = false
      box.focus()
    }
  })
  stop.addEventListener('click', async () => {
    stop.disabled = true
    const response = await fetch(`/build/${id}/stop`, { method: 'POST' }).catch(() => undefined)
    stop.disabled = false
    wrong(response?.ok ? undefined : 'The agent could not be stopped. Check your connection, then try again.')
    box.focus()
  })

  clear.addEventListener('click', () => {
    sureProblem.textContent = ''
    sure.showModal()
  })
  no.addEventListener('click', () => sure.close())
  yes.addEventListener('click', async () => {
    yes.disabled = true
    const response = await fetch(`/build/${id}/clear`, { method: 'POST' }).catch(() => undefined)
    yes.disabled = false
    if (!response?.ok) {
      sureProblem.textContent = 'The chat could not be cleared. Check your connection, then try again.'
      return
    }
    sure.close()
    about.open = false
    box.focus()
  })

  /**
   * Fits the text's box to what's written in it, as it's written: one line
   * empty, and growing a line at a time, up to its max-height (viewer.css),
   * after which it scrolls. In a short window, or with images above it, it
   * stops sooner, though never at less than two lines, so the conversation
   * keeps its least height, in sight.
   */
  function fit() {
    const [written, said] = [box.scrollTop, log.scrollTop]
    box.style.height = 'auto'
    box.style.height = `${box.scrollHeight}px`
    const over = panel.scrollHeight - panel.clientHeight
    if (over > 0) box.style.height = `${Math.max(Math.min(box.offsetHeight, 60), box.offsetHeight - over)}px`
    box.scrollTop = written
    log.scrollTop = atEnd ? log.scrollHeight : said
  }
  box.addEventListener('input', fit)
  // And as what's around it changes, none of which this does.
  const around = new ResizeObserver(fit)
  for (const part of [panel, header, changing, problem, images.list, images.note, footer]) around.observe(part)

  // Enter sends it, as in any chat; Shift and Enter starts a new line.
  box.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      form.requestSubmit()
    }
  })

  const handlers = {
    /**
     * Whether they may talk to Claude: the designer may; an admin only
     * watches. And whether Claude is here, as it isn't on a server with no
     * model, where nothing would answer.
     */
    talk({ talk, claude }) {
      const box = talk && claude
      form.hidden = !box
      watching.hidden = box
      watching.textContent = claude ? 'Only the designer can talk to the agent.' : 'Nothing here can change this prototype.'
      chat.hidden = !talk
      toClaude.hidden = !claude
      sureClaude.hidden = !claude
      status.dataset.agent = claude ? 'connected' : 'not-connected'
      connected.textContent = claude ? 'The agent is connected' : 'The agent is not set up on this site'
      designer = talk ? 'You' : 'The designer'
      chatTitle.textContent = talk ? 'Your conversation with the agent' : 'The designer and the agent'
      back.textContent = talk ? 'Your prototypes' : 'All prototypes'
      back.href = talk ? '/account/prototypes/' : '/admin/prototypes/'
    },

    /** Whether they may add images to what they say. An admin can turn them off, or on, while the page is open. */
    images({ add: may }) {
      images.allow(may)
      aboutImages.hidden = !may
      // There may be some in the chat, even once they're off.
      sureImages.hidden = false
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
     * pass, Claude is part-way through a change, and what's on show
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

    /** What Claude has cost on the prototype so far, in words. */
    cost({ text }) {
      cost.textContent = text
      cost.hidden = false
    },

    /**
     * The designer or Claude said something. Who said it is for
     * screen readers: where it is, and its colour, say it for sight.
     */
    message({ id: number, from, text, images: added = [], kept }) {
      if (said.has(number)) return
      said.add(number)
      const item = from === 'designer'
        ? drawMessage('designer', designer, paragraphsOf(text).map(paragraph => ({ paragraph })))
        : drawMessage('agent', 'The agent', blocksOf(text))
      if (added.length > 0) item.append(drawImages(id, added, { make, whose: designer === 'You' ? 'you added' : 'the designer added' }))
      if (from === 'designer') {
        const state = make('span', 'viewer-build__state')
        item.append(state)
        theirs.set(number, state)
        mark(number, state)
      }
      // The site couldn't keep it, so it's said, rather than lost without a word.
      if (kept === false) item.append(make('span', 'viewer-build__state', 'This could not be saved, so it will not be here when you come back.'))
      add(item)
    },

    /**
     * The chat has been cleared, up to the message `upTo`: just now, or, as
     * the stream opens, some time ago, when a page opened since then has
     * only messages after that.
     */
    cleared({ upTo }) {
      if (said.size > 0 && Math.min(...said) > upTo) return
      log.replaceChildren(...(working.isConnected ? [working] : []))
      said.clear()
      theirs.clear()
      introduced = false
    },

    /** What Claude is doing: whether it's working on the prototype, and the last of the designer's messages it's read. */
    agent({ working: busy, delivered: upTo }) {
      stop.hidden = !busy || form.hidden
      if (busy && !working.isConnected) add(working)
      if (!busy) working.remove()
      delivered = Math.max(delivered, upTo)
      for (const [number, state] of theirs) mark(number, state)
    },

    /**
     * What Claude says first, as nothing's been said: sent each time the
     * stream opens, and once the chat's cleared, and shown once, first.
     */
    introduction({ text }) {
      if (introduced || said.size > 0) return
      introduced = true
      const alone = log.childElementCount === 0
      log.prepend(drawMessage('agent', 'The agent', blocksOf(text)))
      // From its start, if it's longer than there's room for.
      if (alone) {
        log.scrollTop = 0
        atEnd = seesEnd()
      }
    },

    /**
     * Claude is showing the designer something: its screen opens, its
     * component is scrolled to, and its caption goes in the conversation.
     */
    show({ screen, component, caption: words }) {
      const { screens } = JSON.parse(running)
      if (screen !== undefined && Object.hasOwn(screens, screen)) open(screen)
      if (component !== undefined) scrollTo(component)
      if (words === undefined && component === undefined) return
      const item = make('li', 'govuk-inset-text viewer-build__shown')
      item.append(
        make('span', 'viewer-build__who', `The agent is showing ${designer === 'You' ? 'you' : 'them'}:`),
        make('p', 'viewer-build__caption', words ?? 'This, on the screen'),
      )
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
    // Whether Claude is connected isn't known until the stream is back.
    delete status.dataset.agent
    connected.textContent = ''
    connection.textContent = events.readyState === events.CLOSED
      ? 'New changes can\'t be shown. Sign in again, then reload the page.'
      : 'Reconnecting…'
  })
}
