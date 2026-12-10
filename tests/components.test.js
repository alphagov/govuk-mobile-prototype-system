// The viewer defines every component the schema allows, as it imports the
// schema's src/adapters/components.js rather than listing them itself. A
// full-screen cover is the one no viewer imported before v0.6.0. Since
// v0.7.0, a prototype shows one as it does a sheet, with history: "cover",
// and the engine draws it in place of the screen, so it can be seen.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch } from '../tools/chrome.js'
import { needs, shown } from './helpers/browsers.js'
import { startPrototype } from './helpers/prototypes.js'
import { removeStore, runToken, startServer, testStore } from './helpers/run.js'

const covered = JSON.stringify({
  version: '0', id: 'covered', title: 'Covered', start: 'start',
  screens: {
    start: {
      components: [
        { type: 'button', text: 'Add account', action: { go: 'add-account', history: 'cover' } },
      ],
    },
    'add-account': {
      attributes: { background: 'green' },
      components: [
        { type: 'nav-bar', children: [{ type: 'nav-bar-item', slot: 'leading', attributes: { icon: 'close' }, text: 'Close', action: 'dismiss' }] },
        { type: 'text', text: 'Under the cover' },
      ],
    },
  },
})

const store = testStore()
let server
let link

before(async () => {
  const { token } = await runToken({ STORE: store }, 'ada@example.gov.uk')
  server = await startServer({ STORE: store })
  const send = (path, body) => fetch(`${server.base}/api/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body })
  const id = startPrototype(store, 'ada@example.gov.uk', covered)
  link = (await (await send(`prototypes/${id}/invitations`, '{}')).json()).url
})

after(async () => {
  server.stop()
  await server.exited
  removeStore(store)
})

/**
 * The prototype's cover, once Add account has opened it: whether it's
 * defined, whether it drew its screen in its own body, and the height of the
 * box its template draws, as the library's elements are display: contents,
 * against the app's.
 */
async function cover() {
  const { page, close } = await launch()
  try {
    await shown(page, link)
    await page.tap('Add account')
    return await page.evaluate(`(() => {
      const cover = document.querySelector('#app govuk-app-full-screen-cover')
      const box = cover?.querySelector(':scope > .govuk-app-full-screen-cover')
      return {
        defined: cover?.matches(':defined') ?? false,
        // Its template, drawn around what's put in it: the library draws in
        // the light DOM, not a shadow root.
        drawn: box?.querySelector(':scope > .govuk-app-full-screen-cover__body')?.textContent.includes('Under the cover') ?? false,
        height: box?.getBoundingClientRect().height ?? 0,
        app: document.getElementById('app').getBoundingClientRect().height,
      }
    })()`)
  } finally {
    await close()
  }
}

test('in a browser, a prototype with a full-screen cover draws it', needs('Chrome', CHROME), async () => {
  const { defined, drawn } = await cover()
  assert.equal(defined, true, 'the viewer doesn\'t define govuk-app-full-screen-cover')
  assert.equal(drawn, true, 'the cover didn\'t draw its screen in its own body')
})

test('in a browser, a full-screen cover can be seen, as tall as the app', needs('Chrome', CHROME), async () => {
  const { height, app } = await cover()
  assert.ok(app > 400, `the app is only ${app}px tall`)
  assert.ok(Math.abs(height - app) < 1, `the cover is ${height}px tall, in an app ${app}px tall`)
})
