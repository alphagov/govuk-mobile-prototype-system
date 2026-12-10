// The viewer's service worker, viewer/sw.js, run as it is, with fakes for
// what a browser gives it: the caches, the network and its own events.
// Moved here from the schema repo's tests, with the app.
//
// It matters most as this server gives a prototype only to the people it
// has invited: once an invitation is withdrawn, nothing kept on a phone may
// still open it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { ROOT } from './helpers/run.js'

const SITE = 'https://viewer.example'
const source = readFileSync(`${ROOT}viewer/sw.js`, 'utf8')

/**
 * The worker, started. `caches` is what the site has kept already, as
 * `{ [name]: { [address]: body } }`. `network(url, request)` answers each
 * request, or throws when there's no connection.
 */
function start({ caches: kept = {}, network = () => new Response('from the network') } = {}) {
  const stores = new Map(Object.entries(kept).map(([name, entries]) =>
    [name, new Map(Object.entries(entries).map(([address, body]) => [address, new Response(body)]))]))
  const location = new URL('/viewer/sw.js', SITE)
  const fetched = []
  const fetch = async request => {
    const url = new URL(request.url ?? request, location).href
    fetched.push(url)
    return network(url, request)
  }
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map())
      const store = stores.get(name)
      return {
        // As a browser's does: all of them, or none.
        async addAll(files) {
          const responses = await Promise.all(files.map(file => fetch(file)))
          files.forEach((file, index) => store.set(new URL(file, location).href, responses[index]))
        },
        put: async (address, response) => { store.set(String(address), response) },
        match: async address => store.get(String(address))?.clone(),
      }
    },
    keys: async () => [...stores.keys()],
    delete: async name => stores.delete(name),
  }
  const listeners = {}
  const self = { location, addEventListener: (type, listener) => { listeners[type] = listener }, skipWaiting: async () => {}, clients: { claim: async () => {} } }
  runInNewContext(source, { self, caches, fetch, URL, Response })

  /** What's kept, as `{ [name]: [address, …] }`. */
  const keeps = () => Object.fromEntries([...stores].map(([name, store]) => [name, [...store.keys()]]))

  /** Sends the worker an event, and waits for all it does about it. */
  async function send(type, event = {}) {
    const waits = []
    listeners[type]({ ...event, waitUntil: promise => waits.push(promise) })
    while (waits.length > 0) await waits.shift()
  }

  /**
   * What the worker answers a request with, once it has done all it does
   * about it, or undefined if it leaves the request to the browser.
   */
  async function request(path, { method = 'GET' } = {}) {
    let answer
    await send('fetch', { request: new Request(new URL(path, location), { method }), respondWith: promise => { answer = promise } })
    return answer && { status: (await answer).status, body: await (await answer).text() }
  }

  return { send, request, keeps, fetched }
}

const offline = () => { throw new TypeError('Failed to fetch') }

/** The worker's own cache, whatever number it's at. */
const own = keeps => Object.keys(keeps).find(name => name.startsWith('viewer-'))

test('installing keeps every file it lists, and only those', async () => {
  const worker = start()
  await worker.send('install')
  const keeps = worker.keeps()
  assert.deepEqual(Object.keys(keeps), [own(keeps)])
  assert.ok(keeps[own(keeps)].includes(`${SITE}/viewer/`))
  assert.ok(keeps[own(keeps)].includes(`${SITE}/prototypes/app.json`))
  assert.deepEqual(keeps[own(keeps)], worker.fetched)
})

test('activating drops what earlier versions kept, and nothing of any other site\'s', async () => {
  const worker = start({
    caches: {
      'viewer-6': { [`${SITE}/prototypes/invited.json`]: 'kept by the version before' },
      'viewer-1': {},
      'another-site-1': { [`${SITE}/another-site/`]: 'theirs' },
      viewers: {},
    },
  })
  await worker.send('install')
  await worker.send('activate')
  const keeps = worker.keeps()
  assert.deepEqual(Object.keys(keeps).sort(), ['another-site-1', own(keeps), 'viewers'].sort())
  assert.notEqual(own(keeps), 'viewer-6')
  assert.deepEqual(keeps['another-site-1'], [`${SITE}/another-site/`])
})

test('a prototype it doesn\'t list is left to the browser, and never kept', async () => {
  const worker = start()
  await worker.send('install')
  const before = worker.keeps()
  for (const path of ['/prototypes/invited.json', '/prototypes/invited.json?x=1', '/viewer/other.js', '/another-site/']) {
    assert.equal(await worker.request(path), undefined, path)
  }
  assert.deepEqual(worker.keeps(), before)
})

test('so a prototype that\'s withdrawn can\'t be opened offline', async () => {
  let connected = true
  const worker = start({ network: () => connected ? new Response('{ "secret": true }', { headers: { 'Cache-Control': 'no-store' } }) : offline() })
  await worker.send('install')
  await worker.request('/viewer/?prototype=invited')
  await worker.request('/prototypes/invited.json')
  connected = false
  // The page still opens, as it's the viewer's own…
  assert.equal((await worker.request('/viewer/?prototype=invited')).status, 200)
  // …but the prototype is the browser's to fetch, and it has no connection.
  assert.equal(await worker.request('/prototypes/invited.json'), undefined)
  assert.ok(!JSON.stringify(worker.keeps()).includes('invited'))
})

test('a designer\'s own prototype, and what its Build page fetches, are never kept, so once they sign out nothing on the device opens it', async () => {
  const id = `p${'a'.repeat(20)}`
  let signedIn = true
  const worker = start({ network: () => signedIn ? new Response('{ "secret": true }', { headers: { 'Cache-Control': 'no-store' } }) : new Response('Not found', { status: 404 }) })
  await worker.send('install')
  for (const path of [`/prototypes/${id}.json`, `/build/${id}`, `/build/${id}/events`]) {
    assert.equal(await worker.request(path), undefined, path)
  }
  await worker.request(`/viewer/?prototype=${id}&build=on`)
  signedIn = false
  assert.equal(await worker.request(`/prototypes/${id}.json`), undefined)
  assert.ok(!JSON.stringify(worker.keeps()).includes(id))
  assert.ok(!JSON.stringify(worker.keeps()).includes('build/'))
})

test('a file it lists comes from the network, and is kept for when there\'s none', async () => {
  let connected = true
  const worker = start({ network: url => connected ? new Response(`new ${url}`) : offline() })
  await worker.send('install')
  assert.deepEqual(await worker.request('/viewer/main.js'), { status: 200, body: `new ${SITE}/viewer/main.js` })
  connected = false
  assert.deepEqual(await worker.request('/viewer/main.js'), { status: 200, body: `new ${SITE}/viewer/main.js` })
  assert.deepEqual(await worker.request('/prototypes/app.json'), { status: 200, body: `new ${SITE}/prototypes/app.json` })
})

test('a query is no part of what\'s kept', async () => {
  let connected = true
  const worker = start({ network: url => connected ? new Response(`new ${url}`) : offline() })
  await worker.send('install')
  const before = worker.keeps()
  await worker.request('/viewer/?prototype=invited')
  assert.deepEqual(worker.keeps(), before)
  connected = false
  assert.equal((await worker.request('/viewer/?prototype=another')).status, 200)
})

test('what the server says not to store isn\'t kept, even of a file it lists', async () => {
  let connected = true
  const personal = url => new Response(`for ${url}`, { headers: url.includes('?') ? { 'Cache-Control': 'private, No-Store' } : {} })
  const worker = start({ network: url => connected ? personal(url) : offline() })
  await worker.send('install')
  assert.deepEqual(await worker.request('/viewer/?prototype=invited'), { status: 200, body: `for ${SITE}/viewer/?prototype=invited` })
  connected = false
  // The page kept is the one it installed, which is no one's.
  assert.deepEqual(await worker.request('/viewer/?prototype=invited'), { status: 200, body: `for ${SITE}/viewer/` })
})

test('an answer that isn\'t a file, such as a 404, is passed on and not kept', async () => {
  let network = () => new Response('found')
  const worker = start({ network: () => network() })
  await worker.send('install')
  network = () => new Response('Not found', { status: 404 })
  assert.deepEqual(await worker.request('/viewer/main.js'), { status: 404, body: 'Not found' })
  network = offline
  assert.deepEqual(await worker.request('/viewer/main.js'), { status: 200, body: 'found' })
})

test('with no connection and nothing kept, it says so', async () => {
  const worker = start({ network: offline })
  assert.deepEqual(await worker.request('/viewer/main.js'), { status: 503, body: 'Offline' })
})

test('it answers only for getting its own site\'s files', async () => {
  const worker = start()
  await worker.send('install')
  assert.equal(await worker.request('/viewer/main.js', { method: 'POST' }), undefined)
  assert.equal(await worker.request('https://elsewhere.example/viewer/main.js'), undefined)
})
