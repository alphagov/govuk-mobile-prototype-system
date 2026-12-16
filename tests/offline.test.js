// The viewer's service worker in a real browser: the Chrome already
// installed, driven by tools/chrome.js. Skipped where there's none, as on the
// machines that run the tests for a pull request, so run it here before
// changing viewer/sw.js. tests/service-worker.test.js holds the same rules
// with fakes, everywhere.
//
// Moved here from the schema repo's tests, with the app. There, it stood in
// a small server for this one. Here, it's this server, as `npm run serve`
// runs it, and a designer's prototype opened through a real invitation.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CHROME, launch } from '../tools/chrome.js'
import { needs, shown } from './helpers/browsers.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, runToken, startServer, testStore } from './helpers/run.js'

const emptyScreen = JSON.parse(readFileSync(`${ROOT}templates/empty-screen.json`, 'utf8'))

const invited = JSON.stringify({
  version: '0', id: 'invited', title: 'Invited', start: 'one',
  screens: { one: { components: [{ type: 'text', text: 'Only for the people invited' }] } },
})

/** What the page shows: its title, and what its notice says, if it has one to show. */
const showing = page => page.evaluate(`({
  title: document.title,
  notice: document.getElementById('notice').hidden ? '' : document.getElementById('notice').textContent,
})`)

/** Everything the site has kept, in any cache, as addresses. */
const kept = page => page.evaluate(`caches.keys()
  .then(names => Promise.all(names.map(name => caches.open(name).then(cache => cache.keys()))))
  .then(lists => lists.flat().map(request => request.url))`)

test('a withdrawn prototype can\'t be opened offline, and the viewer\'s own still can', needs('Chrome', CHROME), async () => {
  // The browser first, so a server is never left running if it can't start.
  const { page, close } = await launch()
  const store = testStore()
  const { token } = await runToken({ STORE: store }, 'ada@example.gov.uk')
  const server = await startServer({ STORE: store })
  let stopped
  const stop = () => {
    stopped ??= (server.stop(), server.exited)
    return stopped
  }
  try {
    const send = (method, path, body) => fetch(`${server.base}/api/${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body })
    const saved = { id: startPrototype(store, 'ada@example.gov.uk', invited) }
    const made = await (await send('POST', `prototypes/${saved.id}/invitations`, '{}')).json()
    const link = made.url
    const viewer = new URL('./', link).href

    // Once, for the worker to install and take the page; then again, as a
    // phone that has opened its invitation before does, with the worker
    // answering.
    await shown(page, link)
    await page.evaluate(`navigator.serviceWorker.ready.then(() => navigator.serviceWorker.controller
      ?? new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true })))
      .then(() => true)`)
    await shown(page, link)
    assert.deepEqual(await showing(page), { title: 'Invited – Prototype viewer', notice: '' })

    const addresses = await kept(page)
    assert.ok(addresses.includes(viewer), 'the viewer\'s page is kept')
    const key = new URL(link).searchParams.get('prototype')
    assert.deepEqual(addresses.filter(address => address.includes(key) || address.includes(saved.id)), [])

    // Withdrawn, then no connection: the server stops, which is what having
    // none is to the browser.
    await send('DELETE', `prototypes/${saved.id}/invitations/${made.invitation.id}`)
    await stop()

    await shown(page, link)
    const after = await showing(page)
    assert.notEqual(after.title, 'Invited – Prototype viewer')
    assert.match(after.notice, /^This prototype can't be shown:/)
    assert.doesNotMatch(await page.evaluate('document.body.innerText'), /Only for the people invited/)

    // One of the viewer's own, which it lists, opens with no connection.
    await shown(page, `${viewer}?prototype=empty-screen`)
    assert.deepEqual(await showing(page), { title: `${emptyScreen.title} – Prototype viewer`, notice: '' })
  } finally {
    await close()
    await stop()
    removeStore(store)
  }
})
