// The composition root: the one place the viewer is wired together. It loads
// a prototype, and runs it through the journey, drawn in the phone by the
// component library.
//
// The engine is the schema's: its checks, its journey, and drawing screens
// with the library, from the schema's package, which the server serves at
// /src/, /schema/, /bank/ and /components/, as it was before the app moved
// here. This file is the only one of the app's that imports it. The app's
// own modules are beside it.

import '../node_modules/govuk-mobile-prototype-components/src/frame/frame.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/screen/screen.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/nav-bar/nav-bar.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/grouped-list/grouped-list.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/tab-bar/tab-bar.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/text/text.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/button-stack/button-stack.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/button/button.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/bulleted-list/bulleted-list.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/heading/heading.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/sheet/sheet.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/home-header/home-header.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/search-field/search-field.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/segmented-control/segmented-control.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/section-heading/section-heading.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/link-card/link-card.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/crown/crown.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/chat-answer/chat-answer.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/chat-example-questions/chat-example-questions.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/chat-input/chat-input.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/chat-question/chat-question.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/chat-loading/chat-loading.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/link/link.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/stack/stack.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/number-plate/number-plate.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/menu-button/menu-button.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/summary-columns/summary-columns.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/status/status.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/section/section.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/search-box/search-box.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/banner/banner.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/labelled-icon/labelled-icon.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/address/address.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/count/count.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/card-header/card-header.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/strong/strong.js'
import '../node_modules/govuk-mobile-prototype-components/src/components/text-field/text-field.js'
// Components proposed for the library, which aren't in it yet.
import '../components/chat-remembered/chat-remembered.js'
import '../components/chat-saved-details/chat-saved-details.js'

import { SCHEMA_FILES, createChecker } from '../src/domain/check.js'
import { openPrototype } from '../src/use-cases/open-prototype.js'
import { runJourney } from '../src/use-cases/run-journey.js'
import { createSandbox } from '../src/adapters/sandbox.js'
import { createDisplay } from '../src/adapters/dom.js'
import { hasNotes } from '../src/domain/journey.js'
import { loadPrototype, loadSchemas, loadTable } from './load.js'
import { createNotes } from './notes.js'
import { onShake } from './shake.js'
import { createLook, frameStyles } from './look.js'

const notice = document.getElementById('notice')

/** A link out of the prototype goes nowhere: say where it would have gone. */
function leave(url) {
  notice.textContent = `This would open ${url}`
  notice.hidden = false
}

const { validate, validateTable } = createChecker(await loadSchemas(fetch, SCHEMA_FILES))

const id = new URLSearchParams(location.search).get('prototype') ?? 'app'
const { prototype, tables, errors } = await openPrototype(id, {
  load: id => loadPrototype(fetch, id),
  validate,
  loadTable: name => loadTable(fetch, name),
  validateTable,
})
if (errors) {
  notice.replaceChildren(`This prototype can't be shown:`, ...errors.map(error => {
    const line = document.createElement('code')
    line.className = 'viewer-notice__error'
    line.textContent = error
    return line
  }))
  notice.hidden = false
  throw new Error(`The prototype "${id}" can't be shown`)
}
document.title = `${prototype.title} – Prototype viewer`

// The display hands what the person does to the journey, which only exists
// once it has a display to show its first screen on.
let journey
// Notes beside the phone, for the people looking at the prototype: off until
// switched on, and on from the start with ?notes=on, so a link can share them.
const notes = createNotes(document, {
  app: document.getElementById('app'),
  on: new URLSearchParams(location.search).get('notes') === 'on',
  remember: on => {
    const url = new URL(location.href)
    if (on) url.searchParams.set('notes', 'on')
    else url.searchParams.delete('notes')
    history.replaceState(null, '', url)
  },
})
// How rough it looks: the app's own, or lower-fidelity, with ?look=grayscale,
// ?look=crayon or ?look=sketch, so a link can share it. Anything else is the app's own.
const look = createLook(document, {
  look: new URLSearchParams(location.search).get('look') ?? undefined,
  remember: look => {
    const url = new URL(location.href)
    if (look) url.searchParams.set('look', look)
    else url.searchParams.delete('look')
    history.replaceState(null, '', url)
  },
})
// The prototype's custom components, each in a sandboxed frame, with the
// library's foundation so they look like the app.
const LIBRARY = '../node_modules/govuk-mobile-prototype-components/src/foundation/'
const text = url => fetch(url).then(response => response.text())
const sandbox = prototype['custom-components'] && createSandbox(document, {
  // Each is in the prototype, as text, which opening it has checked.
  load: component => prototype['custom-components'][component],
  // What each frame's page is written from, fetched once, so the service
  // worker keeps it.
  runtime: await text('sandbox/runtime.js'),
  styles: await Promise.all(['tokens.css', 'base.css'].map(file => text(LIBRARY + file))),
  scheme: () => document.getElementById('app').getAttribute('colour-scheme') ?? undefined,
  // Given when it starts: a look chosen later reaches it when its screen is
  // drawn again.
  look: () => frameStyles(look.look()),
  stopped: (component, why) => {
    notice.textContent = `The component "${component}" was stopped: ${why}.`
    notice.hidden = false
  },
})
const show = createDisplay(document.getElementById('app'), {
  journey: {
    press: action => journey.press(action),
    back: () => journey.back(),
    change: (name, value) => journey.change(name, value),
    choose: (name, value) => journey.choose(name, value),
  },
  leave,
  frame: document.querySelector('govuk-prototype-frame'),
  notes: notes.show,
  sandbox,
})
// Where the app fills the window, as on a phone, shaking it switches the
// notes, as there's no room for their button.
const phoneSized = matchMedia('(max-width: 460px)')
const shaking = onShake(window, () => { if (phoneSized.matches) notes.toggle() })
// ?screen= opens it on that screen, such as one of several states of a
// screen, to look at.
const screen = new URLSearchParams(location.search).get('screen') ?? undefined
if (screen !== undefined && !Object.hasOwn(prototype.screens, screen)) {
  notice.textContent = `This prototype has no screen called "${screen}"`
  notice.hidden = false
  throw new Error(`No screen called "${screen}"`)
}
journey = runJourney({ prototype, tables, screen }, { show })

// On a phone, a prototype with notes says to shake for them, once it has
// had a moment to hear from the phone's motion. If motion isn't coming, and
// the browser asks before sending it, as iPhones do, it asks, with a button,
// on every visit until it's allowed; otherwise it says so only once.
if (phoneSized.matches && hasNotes(prototype)) {
  setTimeout(async () => {
    if (!shaking.working() && shaking.asks) {
      if (await notes.offerShaking({ allow: shaking.allow })) told(true)
    } else if (shaking.working() && !told()) {
      told(await notes.offerShaking())
    }
  }, 1000)
}

/** Whether the person has been told they can shake for notes, kept in this browser; or, given `yes`, that they have. */
function told(yes) {
  try {
    if (yes) localStorage.setItem('viewer-told-to-shake', 'yes')
    return localStorage.getItem('viewer-told-to-shake') === 'yes'
  } catch {
    return false
  }
}

// Installable, and working offline once it has been opened.
navigator.serviceWorker?.register('sw.js')
