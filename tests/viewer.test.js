// The viewer: the app, this repo's, in viewer/, and the engine it runs, the
// schema's, served from its package, with everything they load, and a
// designer's prototype opened in it through an invitation.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { request } from 'node:http'
import { SECURITY_HEADERS } from '../src/adapters/http.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, runToken, startServer, testStore } from './helpers/run.js'

const SCHEMA = `${ROOT}node_modules/govuk-mobile-prototype-schema/`
const APP = `${ROOT}viewer/`
const store = testStore()
// The designer whose prototypes these are.
const EMAIL = 'ada@example.gov.uk'
let running
let base
let token

before(async () => {
  token = (await runToken({ STORE: store }, EMAIL)).token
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
  assert.equal(await response.text(), readFileSync(`${APP}index.html`, 'utf8'))

  const stated = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(readFileSync(`${APP}index.html`, 'utf8'))[1]
  assert.equal(response.headers.get('content-security-policy'), `${stated}; frame-ancestors 'none'`)
  for (const name of ['X-Content-Type-Options', 'Referrer-Policy', 'X-Robots-Tag']) {
    assert.equal(response.headers.get(name), SECURITY_HEADERS[name], name)
  }
})

test('serves the app from this repo, and the engine, with the sandbox\'s runtime, from the schema\'s package', async () => {
  // Fetched, as the viewer and its service worker fetch them, not gone to.
  for (const file of readdirSync(APP, { recursive: true }).filter(file => !file.endsWith('index.html') && file.includes('.'))) {
    const response = await fetch(`${base}/viewer/${file}`)
    assert.equal(response.status, 200, file)
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(readFileSync(`${APP}${file}`)), file)
  }
  for (const path of ['viewer/sandbox/runtime.js', 'src/domain/check.js', 'src/adapters/dom.js', 'components/chat-remembered/chat-remembered.js', 'schema/0/prototype.schema.json', 'bank/councils.json']) {
    assert.equal((await go(`/${path}`, 'cors')).body, readFileSync(`${SCHEMA}${path}`, 'utf8'), path)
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
  const worker = readFileSync(`${APP}sw.js`, 'utf8')
  const library = /const LIBRARY = '([^']+)'/.exec(worker)[1]
  const list = /const FILES = \[([\s\S]*?)\n\]/.exec(worker)[1]
  const files = [...list.matchAll(/^\s*(?:'([^']+)'|`\$\{LIBRARY\}([^`]+)`),?$/gm)].map(([, plain, inLibrary]) => plain ?? `${library}${inLibrary}`)
  assert.ok(files.length > 50, `found only ${files.length} files in the service worker's list`)
  for (const file of files) {
    const response = await fetch(new URL(file, `${base}/viewer/sw.js`))
    assert.equal(response.status, 200, file)
  }
})

test('this site\'s templates are what the viewer gets, and none of the schema\'s own examples', async () => {
  const templates = readdirSync(`${ROOT}templates`)
  for (const file of templates) {
    const response = await fetch(`${base}/prototypes/${file}`)
    assert.equal(response.status, 200, file)
    assert.equal(await response.text(), readFileSync(`${ROOT}templates/${file}`, 'utf8'), file)
  }
  const others = readdirSync(`${SCHEMA}prototypes`).filter(file => !templates.includes(file))
  assert.ok(others.length > 0, 'the schema has no examples this site hasn\'t')
  for (const file of others) {
    assert.equal((await fetch(`${base}/prototypes/${file}`)).status, 404, file)
    assert.equal((await fetch(`${base}/preview/prototypes/${file}`)).status, 404, `/preview/prototypes/${file}`)
  }
})

test('serves nothing of the packages but what the viewer reads', async () => {
  const library = '/node_modules/govuk-mobile-prototype-components/src'
  for (const path of ['/package.json', '/node_modules/govuk-mobile-prototype-schema/package.json', '/node_modules/govuk-mobile-prototype-components/package.json', '/tests/check.test.js', '/tools/serve.js', '/schema/components.base.json', `${library}/starter/server.js`, `${library}/starter/CLAUDE.md`, `${library}/templates/chat/index.html`, `${library}/patterns/`, `${library}/schemas/`]) {
    assert.equal((await go(path, 'cors')).status, 404, path)
  }
  for (const path of ['/viewer/../package.json', '/src/../package.json']) {
    assert.notEqual((await go(path, 'cors')).status, 200, path)
  }
})

test('going to any page of the packages but the viewer\'s finds nothing, as none is one to be seen', async () => {
  // Every HTML file in what's served, such as a component's template: the
  // viewer fetches them, and only the viewer's page is ever gone to.
  const { files } = JSON.parse(readFileSync(`${SCHEMA}package.json`, 'utf8'))
  const pages = [
    ...files.filter(directory => directory !== 'viewer').flatMap(directory => readdirSync(`${SCHEMA}${directory}`, { recursive: true }).map(file => `/${directory}/${file}`)),
    ...readdirSync(`${SCHEMA}viewer/sandbox`, { recursive: true }).map(file => `/viewer/sandbox/${file}`),
    ...readdirSync(APP, { recursive: true }).map(file => `/viewer/${file}`),
    ...['components', 'foundation', 'frame'].flatMap(directory => readdirSync(`${ROOT}node_modules/govuk-mobile-prototype-components/src/${directory}`, { recursive: true }).map(file => `/node_modules/govuk-mobile-prototype-components/src/${directory}/${file}`)),
  ].filter(path => path.endsWith('.html') && path !== '/viewer/index.html')
  assert.ok(pages.length > 30, `found only ${pages.length} pages`)
  for (const path of pages) {
    assert.equal((await go(path)).status, 404, path)
    assert.equal((await go(`/preview${path}`)).status, 404, `/preview${path}`)
    assert.equal((await go(path, 'cors')).status, 200, `${path}, fetched`)
  }
})

test('an address written any way but the plain one is refused, before anything else sees it', async () => {
  // Each reaches a page that's gated, if the address is tidied after the
  // gate has judged it.
  for (const path of [
    '/viewer/index%2Ehtml?prototype=app',
    '/viewer/%69ndex.html?prototype=app',
    '//viewer/preview/viewer/?prototype=app',
    '//icons/get-started/',
    '/icons/%2e%2e/get-started/',
    '/icons/../get-started/',
    '/icons\\..\\get-started/',
    '/./viewer/?prototype=app',
    '/viewer//',
    '/preview//',
    '//',
    'http://elsewhere.example/viewer/?prototype=app',
  ]) {
    for (const mode of ['navigate', null, 'cors']) {
      const response = await go(path, mode)
      assert.equal(response.status, 400, `${mode ?? 'a crawler'}: ${path}`)
      assert.doesNotMatch(response.body, /GOV\.UK|<input|<form/)
    }
  }
})

test('an invitation opens the designer\'s prototype in the viewer', async () => {
  const prototype = readFileSync(`${SCHEMA}prototypes/app.json`, 'utf8')
  const saved = { id: startPrototype(store, EMAIL, prototype) }
  const made = await (await fetch(`${base}/api/prototypes/${saved.id}/invitations`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' })).json()

  const link = new URL(made.url)
  assert.equal(link.pathname, '/viewer/')
  assert.equal((await fetch(link)).status, 200)

  // Where the viewer loads it from: ../prototypes/<name>.json, from /viewer/.
  const loaded = await fetch(new URL(`../prototypes/${link.searchParams.get('prototype')}.json`, link))
  assert.equal(await loaded.text(), prototype)
})

test('a prototype\'s page links a manifest of its own, and changes nothing else', async () => {
  const page = readFileSync(`${APP}index.html`, 'utf8')
  const link = '<link rel="manifest" href="manifest.webmanifest">'
  assert.ok(page.includes(link), 'the viewer\'s page links its manifest as this expects')
  const response = await fetch(`${base}/viewer/?prototype=app`)
  assert.equal(await response.text(), page.replace(link, '<link rel="manifest" href="manifest.webmanifest?prototype=app">'))
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'$/)
})

test('added to a home screen, a template opens itself, named for its title', async () => {
  const own = await (await fetch(`${base}/viewer/manifest.webmanifest?prototype=empty-screen`)).json()
  const viewers = JSON.parse(readFileSync(`${APP}manifest.webmanifest`, 'utf8'))
  const title = JSON.parse(readFileSync(`${ROOT}templates/empty-screen.json`, 'utf8')).title
  const icons = [192, 512].map(size => ({ src: `/icons/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any maskable' }))
  assert.deepEqual(own, { ...viewers, id: './?prototype=empty-screen', start_url: './?prototype=empty-screen', name: title, short_name: title, icons: [...viewers.icons, ...icons] })
  for (const { src } of own.icons) assert.equal((await fetch(new URL(src, `${base}/viewer/manifest.webmanifest`))).status, 200, src)
})

test('added to a home screen, a designer\'s prototype opens itself, named for it while its invitation is live', async () => {
  const prototype = JSON.parse(readFileSync(`${SCHEMA}prototypes/app.json`, 'utf8'))
  const saved = { id: startPrototype(store, EMAIL, { ...prototype, title: 'Bin collections' }) }
  const made = await (await fetch(`${base}/api/prototypes/${saved.id}/invitations`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' })).json()
  const key = new URL(made.url).searchParams.get('prototype')
  const manifest = name => fetch(`${base}/viewer/manifest.webmanifest?prototype=${name}`).then(response => response.json())

  const invited = await manifest(key)
  assert.equal(invited.start_url, `./?prototype=${key}`)
  assert.equal(invited.name, 'Bin collections')

  const viewers = JSON.parse(readFileSync(`${APP}manifest.webmanifest`, 'utf8'))
  assert.equal((await manifest(saved.id)).name, viewers.name, 'by the prototype\'s id: not its title')
  await fetch(`${base}/api/prototypes/${saved.id}/invitations/${made.invitation.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })
  assert.equal((await manifest(key)).name, viewers.name, 'withdrawn: not its title')
})

test('the viewer\'s own manifest, and a page for no prototype, are as they are', async () => {
  assert.equal(await (await fetch(`${base}/viewer/manifest.webmanifest`)).text(), readFileSync(`${APP}manifest.webmanifest`, 'utf8'))
  for (const odd of ['/viewer/?prototype=', '/viewer/?prototype=..%2Fpackage', '/viewer/?prototype=App']) {
    assert.ok((await (await fetch(`${base}${odd}`)).text()).includes('href="manifest.webmanifest">'), odd)
  }
})

/**
 * Asks for a page as a browser going to it does, or, with a mode of null, as
 * a crawler does, saying nothing of how. The address is sent exactly as
 * written: `fetch` would tidy it first, and someone trying to get round the
 * gate wouldn't.
 */
function go(path, mode = 'navigate') {
  return new Promise((resolve, reject) => {
    const headers = mode ? { 'Sec-Fetch-Mode': mode, 'Sec-Fetch-Dest': 'document' } : {}
    const req = request(`${base}/`, { headers, path }, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { body += chunk })
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

async function invited(title) {
  const prototype = JSON.parse(readFileSync(`${ROOT}templates/empty-screen.json`, 'utf8'))
  const saved = { id: startPrototype(store, EMAIL, { ...prototype, title }) }
  const made = await (await fetch(`${base}/api/prototypes/${saved.id}/invitations`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' })).json()
  return { id: saved.id, invitation: made.invitation.id, key: new URL(made.url).searchParams.get('prototype') }
}

test('going to the viewer opens it only with a live invitation\'s key', async () => {
  const { key } = await invited('Open')
  for (const mode of ['navigate', null]) {
    assert.equal((await go(`/viewer/?prototype=${key}`, mode)).status, 200, `${mode ?? 'a crawler'}, with a key`)
    for (const path of ['/viewer/', '/viewer/index.html', '/viewer/?prototype=app', '/viewer/?prototype=empty-screen', `/viewer/?prototype=k${'a'.repeat(52)}`, '/viewer/index.html?prototype=app']) {
      const response = await go(path, mode)
      assert.equal(response.status, 404, `${mode ?? 'a crawler'}: ${path}`)
      assert.equal(response.body, 'This prototype isn\'t open. Open it from the invitation link you were sent.\n')
      assert.doesNotMatch(response.body, /GOV\.UK|<input|<form/)
    }
  }
})

test('once an invitation is withdrawn, its link no longer opens the viewer', async () => {
  const { id, invitation, key } = await invited('Withdrawn')
  assert.equal((await go(`/viewer/?prototype=${key}`)).status, 200)
  await fetch(`${base}/api/prototypes/${id}/invitations/${invitation}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } })
  assert.equal((await go(`/viewer/?prototype=${key}`)).status, 404)
})

test('the viewer\'s own service worker can still keep its page for use offline', async () => {
  // What it fetches to keep, which isn't going to a page.
  const page = await go('/viewer/', 'cors')
  assert.equal(page.status, 200)
  assert.equal(page.body, readFileSync(`${APP}index.html`, 'utf8'))
})

test('under /preview/, the viewer opens any template, with everything it loads', async () => {
  const response = await go('/preview/viewer/?prototype=app')
  assert.equal(response.status, 200)
  assert.match(response.body, /href="manifest\.webmanifest\?prototype=app"/)
  assert.match(response.headers['content-security-policy'], /frame-ancestors 'none'$/)
  for (const path of ['/preview/viewer/main.js', '/preview/prototypes/app.json', '/preview/schema/0/prototype.schema.json', '/preview/node_modules/govuk-mobile-prototype-components/src/frame/frame.js']) {
    assert.equal((await fetch(`${base}${path}`)).status, 200, path)
  }
  const manifest = await (await fetch(`${base}/preview/viewer/manifest.webmanifest?prototype=app`)).json()
  assert.equal(manifest.start_url, './?prototype=app')
})

test('/preview/ is only the viewer and what it loads', async () => {
  for (const path of ['/preview', '/preview/', '/preview/templates/', '/preview/api/prototypes', '/preview/health', '/preview/agents.md']) {
    assert.equal((await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } })).status, 404, path)
  }
})
