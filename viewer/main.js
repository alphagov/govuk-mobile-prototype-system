// The composition root: the one place the viewer is wired together. It loads
// a prototype, and runs it through the journey, drawn in the phone by the
// component library.
//
// The engine is the schema's: its checks, its journey, and drawing screens
// with the library, from the schema's package, which the server serves at
// /src/, /schema/, /bank/ and /components/, as it was before the app moved
// here. This file is the only one of the app's that imports it. The app's
// own modules are beside it.

// The library's frame, the phone around the app, which isn't a component.
import '../node_modules/govuk-mobile-prototype-components/src/frame/frame.js'
// Every component the schema allows, the library's and those proposed for
// it, from the schema's own list, so a prototype can use whatever it checks.
import '../src/adapters/components.js'

import { SCHEMA_FILES, createChecker } from '../src/domain/check.js'
import { openPrototype } from '../src/use-cases/open-prototype.js'
import { runJourney } from '../src/use-cases/run-journey.js'
import { createSandbox } from '../src/adapters/sandbox.js'
import { createDisplay } from '../src/adapters/dom.js'
import { hasNotes } from '../src/domain/journey.js'
import { loadPrototype, loadSchemas, loadTable } from './load.js'
import { createNotes } from './notes.js'
import { onShake } from './shake.js'
import { createLook, createLookControl, frameStyles } from './look.js'
import { createBuild, markFrames, markWhere } from './build.js'
import { createShare } from './share.js'

const notice = document.getElementById('notice')

/** A link out of the prototype goes nowhere: say where it would have gone. */
function leave(url) {
  notice.textContent = `This would open ${url}`
  notice.hidden = false
}

/** Says what's wrong with a prototype, in the notice, under `heading`. */
function cantShow(heading, errors) {
  notice.replaceChildren(heading, ...errors.map(error => {
    const line = document.createElement('code')
    line.className = 'viewer-notice__error'
    line.textContent = error
    return line
  }))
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
  cantShow(`This prototype can't be shown:`, errors)
  throw new Error(`The prototype "${id}" can't be shown`)
}
document.title = `${prototype.title} – Prototype viewer`

// The Build page: the designer's own prototype, changing as their agent
// works on it. Only when the server says so (build.js).
const building = document.querySelector('meta[name="viewer-build"]') !== null
// The version on show, and the bank's tables it uses: on the Build page, a
// new one replaces it as it's saved.
let running = { prototype, tables }

// The display hands what the person does to the journey, which only exists
// once it has a display to show its first screen on.
let journey
// Notes beside the phone, for the people looking at the prototype: off until
// switched on, and on from the start with ?notes=on, so a link can share them.
const notes = createNotes(document, {
  app: document.getElementById('app'),
  actions: document.getElementById('actions'),
  on: new URLSearchParams(location.search).get('notes') === 'on',
  remember: on => {
    const url = new URL(location.href)
    if (on) url.searchParams.set('notes', 'on')
    else url.searchParams.delete('notes')
    history.replaceState(null, '', url)
  },
})
// How rough it looks: what its designer chose, which the server sent the
// page with. Only the Build page has a control to change it, below.
const look = createLook(document)
// The prototype's custom components, each in a sandboxed frame, with the
// library's foundation so they look like the app.
const LIBRARY = '../node_modules/govuk-mobile-prototype-components/src/foundation/'
const text = url => fetch(url).then(response => response.text())
// On the Build page, a version saved later can have some when this has none.
const sandbox = (prototype['custom-components'] || building) && createSandbox(document, {
  // Each is in the version on show, as text, which opening it has checked.
  load: component => running.prototype['custom-components'][component],
  // What each frame's page is written from, fetched once, so the service
  // worker keeps it.
  runtime: await text('sandbox/runtime.js'),
  styles: await Promise.all(['tokens.css', 'base.css'].map(file => text(LIBRARY + file))),
  scheme: () => document.getElementById('app').getAttribute('colour-scheme') ?? undefined,
  // Given when it starts, so a look that changes it draws its screen again.
  look: () => frameStyles(look.look()),
  stopped: (component, why) => {
    notice.textContent = `The component "${component}" was stopped: ${why}.`
    notice.hidden = false
  },
})
const display = createDisplay(document.getElementById('app'), {
  journey: {
    press: action => journey.press(action),
    back: () => journey.back(),
    change: (name, value) => journey.change(name, value),
    choose: (name, value) => journey.choose(name, value),
  },
  leave,
  frame: document.querySelector('govuk-prototype-frame'),
  notes: notes.show,
  // On the Build page, each component is marked with where it's written,
  // so the agent can point at one.
  sandbox: building && sandbox ? markFrames(sandbox) : sandbox,
})
const show = building ? view => display(markWhere(view)) : display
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

if (building) {
  const events = new EventSource(`/build/${id}/events`)
  // How rough it looks, for the designer to choose, for everyone they share
  // it with. Drawn at once. A custom component's frame, if what it's given
  // changes, only by drawing its screen again, with what's been typed.
  const lookControl = createLookControl(document, {
    look: look.look(),
    draw: chosen => {
      const before = frameStyles(look.look()).join()
      look.draw(chosen)
      if (running.prototype['custom-components'] && frameStyles(look.look()).join() !== before) journey.load(running)
    },
    save: chosen => fetch(`/build/${id}/look`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ look: chosen }),
    }).then(response => response.ok, () => false),
  })
  events.addEventListener('look', message => lookControl.heard(JSON.parse(message.data).look))
  // Share, beside the notes' button: a link to the prototype, an invitation.
  createShare(document, { actions: document.getElementById('actions'), id, clipboard: navigator.clipboard })
  createBuild(document, {
    id,
    prototype,
    app: document.getElementById('app'),
    events,
    // Checked as the first was, then run in its place, as like the journey
    // so far as it can be: on the same screen, with what's been typed.
    reload: async next => {
      const opened = await openPrototype(id, { load: async () => next, validate, loadTable: name => loadTable(fetch, name), validateTable })
      if (opened.errors) {
        cantShow(`This version can't be shown:`, opened.errors)
        return false
      }
      notice.hidden = true
      running = opened
      document.title = `${opened.prototype.title} – Prototype viewer`
      journey.load(opened)
      return true
    },
    open: screen => {
      if (journey.showing() !== screen) journey.load({ ...running, screen })
    },
  })
}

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
