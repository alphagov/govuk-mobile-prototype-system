// The viewer defines every component the schema allows, as it imports the
// schema's src/adapters/components.js rather than listing them itself. A
// full-screen cover is the one no viewer imported before v0.6.0: a prototype
// could use it, and it passed the checks, but it was never drawn.
//
// It's drawn now, but can't yet be seen: the engine draws a cover inside its
// screen's content, and the library lays one out to fill the <govuk-app> it's
// put in place of a screen, so it's 0px tall. That's for the schema repo to
// fix, in how the engine draws one, so the test that it can be seen is a
// todo until it has.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch } from '../tools/chrome.js'
import { needs, shown } from './helpers/browsers.js'
import { removeStore, runToken, startServer, testStore } from './helpers/run.js'

const covered = JSON.stringify({
  version: '0', id: 'covered', title: 'Covered', start: 'start',
  screens: {
    start: {
      components: [
        { type: 'full-screen-cover', attributes: { label: 'Add an account' }, children: [{ type: 'screen', children: [{ type: 'text', text: 'Under the cover' }] }] },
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
  const saved = await (await send('prototypes', covered)).json()
  link = (await (await send(`prototypes/${saved.id}/invitations`, '{}')).json()).url
})

after(async () => {
  server.stop()
  await server.exited
  removeStore(store)
})

/** The prototype's cover, as the viewer draws it: whether it's defined, whether it drew its screen in its own body, and how tall it is. */
async function cover() {
  const { page, close } = await launch()
  try {
    await shown(page, link)
    return await page.evaluate(`(() => {
      const cover = document.querySelector('#app govuk-app-full-screen-cover')
      return {
        defined: cover.matches(':defined'),
        // Its template, drawn around what's put in it: the library draws in
        // the light DOM, not a shadow root.
        drawn: cover.querySelector(':scope > .govuk-app-full-screen-cover > .govuk-app-full-screen-cover__body')?.textContent.includes('Under the cover') ?? false,
        height: cover.getBoundingClientRect().height,
        screen: document.querySelector('#app govuk-app-screen').getBoundingClientRect().height,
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

test('in a browser, a full-screen cover can be seen, as tall as the screen it covers', { ...needs('Chrome', CHROME), todo: 'the schema draws a cover inside a screen, where it is 0px tall' }, async () => {
  const { height, screen } = await cover()
  assert.ok(height > 400 && height >= screen - 1, `the cover is ${height}px tall, on a screen ${screen}px tall`)
})
