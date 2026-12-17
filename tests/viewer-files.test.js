// The service worker keeps FILES for use offline. Installing it fails outright
// if any one is missing, and the viewer breaks offline if any it loads isn't
// listed. So FILES must be exactly what the viewer loads.
//
// Moved here from the schema repo's tests/files.test.js, with the app. There,
// it followed imports through the repository's files. Here, the app's files
// are this repo's and the engine's are the schema package's, so it follows
// them through the server, as a browser does: tests/viewer.test.js checks
// each is served.
import { test, before, after } from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { ENGINE_FILES } from 'govuk-mobile-prototype-schema/src/files.js'
import { ROOT, removeStore, startServer, testStore } from './helpers/run.js'

const SCHEMA = `${ROOT}node_modules/govuk-mobile-prototype-schema/`
const store = testStore()
let running
let viewer

before(async () => {
  running = await startServer({ STORE: store })
  viewer = `${running.base}/viewer/`
})

after(() => {
  running.stop()
  removeStore(store)
})

/** FILES, each as an address on the server. */
function listed() {
  const worker = readFileSync(`${ROOT}viewer/sw.js`, 'utf8')
  const library = worker.match(/const LIBRARY = '([^']+)'/)[1]
  return [...worker.match(/const FILES = \[([^]*?)\]/)[1].matchAll(/['`]([^'`]+)['`]/g)]
    .map(match => new URL(match[1].replace('${LIBRARY}', library), viewer).href)
}

/**
 * Every file `address` loads, and those they load in turn: a script's
 * imports and the files it names with new URL(…, import.meta.url), and a
 * stylesheet's url(…)s, each fetched from the server. A font's woff, after
 * its woff2, is never fetched: every browser the viewer runs in takes woff2. The prototypes and the
 * schema are loaded by name, so they're listed apart.
 */
async function loads(address, found = new Set()) {
  if (found.has(address)) return found
  found.add(address)
  const response = await fetch(address)
  assert.equal(response.status, 200, address)
  const source = await response.text()
  const references = address.endsWith('.js')
    ? [...source.matchAll(/^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm), ...source.matchAll(/new URL\(\s*['"]([^'"]+)['"],\s*import\.meta\.url\s*\)/g)]
    : address.endsWith('.css') ? [...source.replace(/,\s*url\([^)]*\)\s*format\(['"]woff['"]\)/g, '').matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)] : []
  for (const [, reference] of references) {
    // Another site's, a data: URL, or something in the page, such as an SVG filter.
    if (/^[a-z]+:|^#/.test(reference)) continue
    await loads(new URL(reference, address).href, found)
  }
  return found
}

test('the service worker keeps exactly what the viewer loads', async () => {
  // The page and what it names, and the sandbox's runtime, which is fetched,
  // to write into each frame, not imported.
  const page = ['', 'index.html', 'viewer.css', 'looks.css', 'manifest.webmanifest', 'icon.svg', 'sandbox/runtime.js']
  // Loaded by name, not by an import: this site's templates, the bank's
  // tables, and the schema's files.
  const loadedByName = [
    ...readdirSync(`${ROOT}templates`).map(file => `../prototypes/${file}`),
    ...readdirSync(`${SCHEMA}bank`).filter(file => file.endsWith('.json')).map(file => `../bank/${file}`),
    ...readdirSync(`${SCHEMA}schema/0`).map(file => `../schema/0/${file}`),
  ]
  const imported = new Set()
  await loads(new URL('main.js', viewer).href, imported)
  await loads(new URL('looks.css', viewer).href, imported)
  // GOV.UK Frontend, which the site builds for the viewer, and its fonts.
  await loads(new URL('/assets/viewer.css', viewer).href, imported)
  const expected = [...new Set([...[...page, ...loadedByName].map(file => new URL(file, viewer).href), ...imported])].sort()
  assert.ok(expected.length > 100, `found only ${expected.length} files`)
  assert.deepEqual(listed().sort(), expected)
})

test('the service worker keeps every file the engine says a page drawing prototypes needs', () => {
  // ENGINE_FILES is the schema's own list, from its package's root, which the
  // server serves at the site's root. The worker restates it, rather than
  // importing it, as only a module worker can import, and module workers
  // came late to some browsers, Firefox especially: see AGENTS.md. This
  // holds the two together, so moving
  // the schema's pin to a release that needs another file fails until the
  // worker keeps it.
  const kept = new Set(listed())
  const missing = ENGINE_FILES.filter(file => !kept.has(new URL(`/${file}`, viewer).href))
  assert.ok(ENGINE_FILES.length > 100, `ENGINE_FILES lists only ${ENGINE_FILES.length}`)
  assert.deepEqual(missing, [], 'add these to FILES in viewer/sw.js')
})

test('the viewer\'s policy lets the sandbox\'s runtime run inline, by its hash, and no other inline script', () => {
  // The runtime is the engine's, from the schema's package; the policy is the
  // app's page's. Moving the schema's pin to a release that changes the
  // runtime fails this until the page has its new hash.
  const runtime = readFileSync(`${SCHEMA}viewer/sandbox/runtime.js`, 'utf8')
  const hash = `'sha256-${createHash('sha256').update(runtime).digest('base64')}'`
  const policy = readFileSync(`${ROOT}viewer/index.html`, 'utf8').match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1]
  const scripts = policy.split(';').map(directive => directive.trim()).find(directive => directive.startsWith('script-src ')).split(/\s+/).slice(1)
  assert.deepEqual(scripts, ["'self'", hash, 'blob:'], 'after the runtime changes, put its new hash in viewer/index.html')
})
