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
  const response = await fetch(`${base}/viewer/`)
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

test('this site\'s copies of the schema\'s examples are what the viewer gets', async () => {
  const response = await fetch(`${base}/prototypes/app.json`)
  assert.equal(response.status, 200)
  assert.equal(await response.text(), readFileSync(`${ROOT}templates/app.json`, 'utf8'))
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

  const link = new URL(made.url)
  assert.equal(link.pathname, '/viewer/')
  assert.equal((await fetch(link)).status, 200)

  // Where the viewer loads it from: ../prototypes/<name>.json, from /viewer/.
  const loaded = await fetch(new URL(`../prototypes/${link.searchParams.get('prototype')}.json`, link))
  assert.equal(await loaded.text(), prototype)
})

test('a prototype\'s page links a manifest of its own, and changes nothing else', async () => {
  const page = readFileSync(`${SCHEMA}viewer/index.html`, 'utf8')
  const link = '<link rel="manifest" href="manifest.webmanifest">'
  assert.ok(page.includes(link), 'the viewer\'s page links its manifest as this expects')
  const response = await fetch(`${base}/viewer/?prototype=app`)
  assert.equal(await response.text(), page.replace(link, '<link rel="manifest" href="manifest.webmanifest?prototype=app">'))
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'$/)
})

test('added to a home screen, a template opens itself, named for its title', async () => {
  const own = await (await fetch(`${base}/viewer/manifest.webmanifest?prototype=empty-screen`)).json()
  const viewers = JSON.parse(readFileSync(`${SCHEMA}viewer/manifest.webmanifest`, 'utf8'))
  const title = JSON.parse(readFileSync(`${ROOT}templates/empty-screen.json`, 'utf8')).title
  const icons = [192, 512].map(size => ({ src: `/icons/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any maskable' }))
  assert.deepEqual(own, { ...viewers, id: './?prototype=empty-screen', start_url: './?prototype=empty-screen', name: title, short_name: title, icons: [...viewers.icons, ...icons] })
  for (const { src } of own.icons) assert.equal((await fetch(new URL(src, `${base}/viewer/manifest.webmanifest`))).status, 200, src)
})

test('added to a home screen, a designer\'s prototype opens itself, named for it while its invitation is live', async () => {
  const prototype = JSON.parse(readFileSync(`${SCHEMA}prototypes/app.json`, 'utf8'))
  const saved = await (await fetch(`${base}/api/prototypes`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...prototype, title: 'Bin collections' }) })).json()
  const made = await (await fetch(`${base}/api/prototypes/${saved.id}/invitations`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' })).json()
  const key = new URL(made.url).searchParams.get('prototype')
  const manifest = name => fetch(`${base}/viewer/manifest.webmanifest?prototype=${name}`).then(response => response.json())

  const invited = await manifest(key)
  assert.equal(invited.start_url, `./?prototype=${key}`)
  assert.equal(invited.name, 'Bin collections')

  const viewers = JSON.parse(readFileSync(`${SCHEMA}viewer/manifest.webmanifest`, 'utf8'))
  assert.equal((await manifest(saved.id)).name, viewers.name, 'by the prototype\'s id: not its title')
  await fetch(`${base}/api/prototypes/${saved.id}/invitations/${made.invitation.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })
  assert.equal((await manifest(key)).name, viewers.name, 'withdrawn: not its title')
})

test('the viewer\'s own manifest, and a page for no prototype, are as they are', async () => {
  assert.equal(await (await fetch(`${base}/viewer/manifest.webmanifest`)).text(), readFileSync(`${SCHEMA}viewer/manifest.webmanifest`, 'utf8'))
  for (const odd of ['/viewer/?prototype=', '/viewer/?prototype=..%2Fpackage', '/viewer/?prototype=App']) {
    assert.ok((await (await fetch(`${base}${odd}`)).text()).includes('href="manifest.webmanifest">'), odd)
  }
})
