// The viewer's service worker in a real browser: the Chrome already
// installed, driven by tools/chrome.js. Skipped where there's none, as on the
// machines that run the tests for a pull request, so run it here before
// changing viewer/sw.js. tests/service-worker.test.js holds the same rules
// with fakes, everywhere.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { CHROME, launch } from '../tools/chrome.js'
import { viewerServer } from '../tools/serve.js'

const arcade = JSON.parse(readFileSync('prototypes/arcade.json', 'utf8'))

const invited = JSON.stringify({
  version: '0', id: 'invited', title: 'Invited', start: 'one',
  screens: { one: { components: [{ type: 'text', text: 'Only for the people invited' }] } },
})

/**
 * A server as the one in govuk-mobile-prototype-system is to the viewer: the
 * viewer's own files, and one prototype, `invited`, sent as not to be
 * stored, until it's withdrawn. `disconnect()` stops it, which is what
 * having no connection is to the browser.
 */
async function invitingServer() {
  const files = viewerServer()
  let withdrawn = false
  const server = createServer((request, response) => {
    if (new URL(request.url, 'http://localhost').pathname !== '/prototypes/invited.json') return files.emit('request', request, response)
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    if (withdrawn) response.writeHead(404, headers).end('Not found\n')
    else response.writeHead(200, headers).end(invited)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    address: `http://127.0.0.1:${server.address().port}/viewer/`,
    withdraw: () => { withdrawn = true },
    disconnect: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }),
  }
}

/** What the page shows: its title, and what its notice says, if it has one to show. */
const showing = page => page.evaluate(`({
  title: document.title,
  notice: document.getElementById('notice').hidden ? '' : document.getElementById('notice').textContent,
})`)

/** Everything the site has kept, in any cache, as addresses. */
const kept = page => page.evaluate(`caches.keys()
  .then(names => Promise.all(names.map(name => caches.open(name).then(cache => cache.keys()))))
  .then(lists => lists.flat().map(request => request.url))`)

test('a withdrawn prototype can\'t be opened offline, and the viewer\'s own still can', { skip: !existsSync(CHROME) && 'Chrome isn\'t installed' }, async () => {
  const server = await invitingServer()
  const { page, close } = await launch()
  try {
    // Once, for the worker to install and take the page; then again, as a
    // phone that has opened its invitation before does, with the worker
    // answering.
    await page.open(`${server.address}?prototype=invited`)
    await page.evaluate(`navigator.serviceWorker.ready.then(() => navigator.serviceWorker.controller
      ?? new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true })))
      .then(() => true)`)
    await page.open(`${server.address}?prototype=invited`)
    assert.deepEqual(await showing(page), { title: 'Invited – Prototype viewer', notice: '' })

    const addresses = await kept(page)
    assert.ok(addresses.includes(server.address), 'the viewer\'s page is kept')
    assert.deepEqual(addresses.filter(address => address.includes('invited')), [])

    server.withdraw()
    await server.disconnect()

    await page.open(`${server.address}?prototype=invited`)
    const after = await showing(page)
    assert.notEqual(after.title, 'Invited – Prototype viewer')
    assert.match(after.notice, /^This prototype can't be shown:/)
    assert.doesNotMatch(await page.evaluate('document.body.innerText'), /Only for the people invited/)

    // One of the viewer's own, which it lists, opens with no connection.
    await page.open(`${server.address}?prototype=arcade`)
    assert.deepEqual(await showing(page), { title: `${arcade.title} – Prototype viewer`, notice: '' })
  } finally {
    await close()
    await server.disconnect()
  }
})
