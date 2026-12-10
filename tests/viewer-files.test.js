import { test } from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'
import { SERVED } from '../tools/serve.js'

// The service worker keeps FILES for use offline. Installing it fails outright
// if any one is missing, and the viewer breaks offline if any it loads isn't
// listed. So FILES must be exactly what the viewer loads.

const worker = readFileSync('viewer/sw.js', 'utf8')
const library = worker.match(/const LIBRARY = '([^']+)'/)[1]
const listed = [...worker.match(/const FILES = \[([^]*?)\]/)[1].matchAll(/['`]([^'`]+)['`]/g)]
  .map(match => match[1].replace('${LIBRARY}', library))
  .map(file => file === './' ? 'viewer/' : normalize(join('viewer', file)))

/**
 * Every file `file` loads, and those they load in turn: a script's imports and
 * the files it names with new URL(…, import.meta.url), and a stylesheet's
 * url(…)s. The prototypes and the schema are loaded by name, so they're
 * listed apart.
 */
function loads(file, found = new Set()) {
  if (found.has(file)) return found
  found.add(file)
  const source = readFileSync(file, 'utf8')
  const references = file.endsWith('.js')
    ? [...source.matchAll(/^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm), ...source.matchAll(/new URL\(\s*['"]([^'"]+)['"],\s*import\.meta\.url\s*\)/g)]
    : file.endsWith('.css') ? [...source.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)] : []
  for (const [, reference] of references) {
    // Another site's, a data: URL, or something in the page, such as an SVG filter.
    if (/^[a-z]+:|^#/.test(reference)) continue
    loads(normalize(join(dirname(file), reference)), found)
  }
  return found
}

// The sandbox's runtime is fetched, to write into each frame, not imported.
const viewer = ['viewer/', 'viewer/index.html', 'viewer/viewer.css', 'viewer/looks.css', 'viewer/manifest.webmanifest', 'viewer/icon.svg', 'viewer/sandbox/runtime.js']
// Loaded by name, not by an import: every prototype, the bank's tables, and the schema's files.
const loadedByName = [
  ...readdirSync('prototypes').map(file => `prototypes/${file}`),
  ...readdirSync('bank').filter(file => file.endsWith('.json')).map(file => `bank/${file}`),
  ...readdirSync('schema/0').map(file => `schema/0/${file}`),
]

test('every file the service worker keeps exists', () => {
  for (const file of listed) assert.ok(existsSync(file === 'viewer/' ? 'viewer/index.html' : file), file)
})

test('the service worker keeps exactly what the viewer loads', () => {
  const expected = [...new Set([...viewer, ...loadedByName, ...loads('viewer/main.js'), ...loads('viewer/looks.css')])].sort()
  assert.deepEqual([...listed].sort(), expected)
})

test('the component library is pinned to a tag', () => {
  const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.match(dependencies['govuk-mobile-prototype-components'], /^github:alphagov\/govuk-mobile-prototype-components#v\d+\.\d+\.\d+$/)
})

test('it is the only dependency, and the docs site\'s builder the only ones for development', () => {
  const { dependencies = {}, devDependencies = {} } = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.deepEqual(Object.keys(dependencies), ['govuk-mobile-prototype-components'])
  assert.deepEqual(Object.keys(devDependencies).sort(), ['@11ty/eleventy', '@x-govuk/govuk-eleventy-plugin'])
})

test('the viewer\'s policy lets the sandbox\'s runtime run inline, by its hash, and no other inline script', () => {
  const runtime = readFileSync('viewer/sandbox/runtime.js', 'utf8')
  const hash = `'sha256-${createHash('sha256').update(runtime).digest('base64')}'`
  const policy = readFileSync('viewer/index.html', 'utf8').match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1]
  const scripts = policy.split(';').map(directive => directive.trim()).find(directive => directive.startsWith('script-src ')).split(/\s+/).slice(1)
  assert.deepEqual(scripts, ["'self'", hash, 'blob:'], 'after changing runtime.js, put its new hash in viewer/index.html')
})

// A release is installed from GitHub at its tag, by the server in
// govuk-mobile-prototype-system, which serves the viewer from it. npm gives it
// only what `files` lists: every directory the viewer reads, and nothing for
// working on this repository, such as tests, tools and docs. The skills a
// designer's agent uses are govuk-mobile-prototype-system's, not this
// package's: see AGENTS.md.
test('a release installs every directory the viewer reads, and nothing else', () => {
  const { files } = JSON.parse(readFileSync('package.json', 'utf8'))
  const served = SERVED.filter(([top]) => top !== 'node_modules').map(path => path.join('/'))
  assert.deepEqual([...files].sort(), served.sort())
})

// npm runs these when it installs from GitHub, and they'd need the
// development dependencies. Installing a release runs nothing.
test('installing it runs nothing', () => {
  const { scripts = {} } = JSON.parse(readFileSync('package.json', 'utf8'))
  const run = ['preinstall', 'install', 'postinstall', 'prepare', 'prepack', 'postpack'].filter(name => scripts[name])
  assert.deepEqual(run, [])
})
