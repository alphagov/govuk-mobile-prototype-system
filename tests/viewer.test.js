// The schema's viewer, served here as it is, with everything it loads, and
// a designer's prototype opened in it through an invitation.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SECURITY_HEADERS } from '../src/adapters/http.js'
import { ROOT, removeStore, runToken, startServer, testStore } from './helpers/run.js'

const SCHEMA = `${ROOT}node_modules/govuk-mobile-prototype-schema/`
const store = testStore()
let running
let base
let token

before(async () => {
  token = (await runToken({ STORE: store }, 'ada@example.gov.uk')).token
  running = await startServer({ STORE: store })
  base = running.base
})

after(() => {
  running.stop()
  removeStore(store)
})

test('serves the viewer, with the policy its page states, and framing refused', async () => {
  const response = await fetch(`${base}/viewer/?prototype=app`)
  assert.equal(response.status, 200)
  assert.equal(await response.text(), readFileSync(`${SCHEMA}viewer/index.html`, 'utf8'))

  const stated = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(readFileSync(`${SCHEMA}viewer/index.html`, 'utf8'))[1]
  assert.equal(response.headers.get('content-security-policy'), `${stated}; frame-ancestors 'none'`)
  for (const name of ['X-Content-Type-Options', 'Referrer-Policy', 'X-Robots-Tag']) {
    assert.equal(response.headers.get(name), SECURITY_HEADERS[name], name)
  }
})

test('the viewer\'s address without its slash goes to the one with it, keeping the prototype', async () => {
  const response = await fetch(`${base}/viewer?prototype=app`, { redirect: 'manual' })
  assert.equal(response.status, 301)
  assert.equal(response.headers.get('location'), '/viewer/?prototype=app')
})

test('serves every file the viewer keeps for use offline', async () => {
  // The service worker lists every file the viewer loads, and installing it
  // fails if any one can't be fetched. So each must be served, from here.
  const worker = readFileSync(`${SCHEMA}viewer/sw.js`, 'utf8')
  const library = /const LIBRARY = '([^']+)'/.exec(worker)[1]
  const list = /const FILES = \[([\s\S]*?)\n\]/.exec(worker)[1]
  const files = [...list.matchAll(/^\s*(?:'([^']+)'|`\$\{LIBRARY\}([^`]+)`),?$/gm)].map(([, plain, inLibrary]) => plain ?? `${library}${inLibrary}`)
  assert.ok(files.length > 50, `found only ${files.length} files in the service worker's list`)
  for (const file of files) {
    const response = await fetch(new URL(file, `${base}/viewer/sw.js`))
    assert.equal(response.status, 200, file)
  }
})

test('the schema\'s own examples are public, as templates', async () => {
  const response = await fetch(`${base}/prototypes/app.json`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), JSON.parse(readFileSync(`${SCHEMA}prototypes/app.json`, 'utf8')))
})

test('serves nothing of the packages but what the viewer reads', async () => {
  for (const path of ['/package.json', '/node_modules/govuk-mobile-prototype-schema/package.json', '/node_modules/govuk-mobile-prototype-components/package.json', '/tests/check.test.js', '/tools/serve.js', '/schema/components.base.json', '/viewer/../package.json', '/src/../package.json']) {
    assert.equal((await fetch(`${base}${path}`)).status, 404, path)
  }
})

test('an invitation opens the designer\'s prototype in the viewer', async () => {
  const prototype = readFileSync(`${SCHEMA}prototypes/app.json`, 'utf8')
  const saved = await (await fetch(`${base}/api/prototypes`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: prototype })).json()
  const made = await (await fetch(`${base}/api/prototypes/${saved.id}/invitations`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' })).json()

  const opened = await fetch(made.url, { redirect: 'manual' })
  const location = opened.headers.get('location')
  assert.equal(location, `/viewer/?prototype=${saved.id}`)
  assert.equal((await fetch(new URL(location, base))).status, 200)

  // Where the viewer loads it from: ../prototypes/<id>.json, from /viewer/.
  const cookie = opened.headers.get('set-cookie').split(';')[0]
  const loaded = await fetch(new URL(`../prototypes/${saved.id}.json`, new URL(location, base)), { headers: { Cookie: cookie } })
  assert.equal(await loaded.text(), prototype)
})
