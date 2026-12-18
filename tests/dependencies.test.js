// What this repo depends on, and how it's installed and run. See AGENTS.md:
// Node's risk is npm's ecosystem, so these keep it out.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json'))

/** The only packages allowed at runtime, each installed from its repository at a tag. */
const RUNTIME = ['govuk-mobile-prototype-components', 'govuk-mobile-prototype-schema']

/** The only ones allowed for development: what builds the docs site. */
const DEVELOPMENT = ['@11ty/eleventy', '@x-govuk/govuk-eleventy-plugin']

test('depends at runtime only on the component library and the schema', () => {
  for (const name of Object.keys(pkg.dependencies ?? {})) {
    assert.ok(RUNTIME.includes(name), `${name} isn't allowed as a dependency`)
  }
})

test('pins each of them to a release\'s tag', () => {
  for (const [name, version] of Object.entries(pkg.dependencies ?? {})) {
    assert.match(version, new RegExp(`^github:alphagov/${name}#v\\d+\\.\\d+\\.\\d+$`), name)
  }
})

test('develops only with what builds the docs site', () => {
  for (const name of Object.keys(pkg.devDependencies ?? {})) {
    assert.ok(DEVELOPMENT.includes(name), `${name} isn't allowed as a development dependency`)
  }
})

test('has no other kinds of dependency', () => {
  for (const kind of ['optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies']) {
    assert.equal(pkg[kind], undefined, kind)
  }
})

test('never runs a package\'s install scripts', () => {
  assert.match(read('.npmrc'), /^ignore-scripts=true$/m)
})

test('runs the server under the permission model, reading only its code, the built site, its templates, the viewer app, the two libraries and its store, writing only its store, and using the network', () => {
  // exec, so the shell npm runs it in becomes the server, and a signal to
  // stop reaches it, whichever shell that is.
  assert.match(pkg.scripts.serve, /^exec node /)
  const flags = pkg.scripts.serve.split(/\s+/).filter(word => word.startsWith('--'))
  assert.deepEqual(flags, ['--permission', '--allow-net', '--allow-fs-read=./src', '--allow-fs-read=./_site', '--allow-fs-read=./templates', '--allow-fs-read=./viewer', '--allow-fs-read=./node_modules/govuk-mobile-prototype-schema', '--allow-fs-read=./node_modules/govuk-mobile-prototype-components', '--allow-fs-read=./data', '--allow-fs-write=./data'])
})

test('lets the token and backup tools reach only their code and the store', () => {
  // Each opens the store, and node:sqlite obeys the permission model.
  for (const script of ['token', 'backup']) {
    const flags = pkg.scripts[script].split(/\s+/).filter(word => word.startsWith('--'))
    assert.deepEqual(flags, ['--permission', '--allow-fs-read=./src', '--allow-fs-read=./tools', '--allow-fs-read=./data', '--allow-fs-write=./data'], script)
  }
})

test('pins the component library the schema it pins is made for', () => {
  // The server serves the library to the viewer itself, and the viewer app
  // imports it, so it's a dependency here too, and must be the release the
  // schema's engine and checker were made with.
  const schema = JSON.parse(read('node_modules/govuk-mobile-prototype-schema/package.json'))
  assert.equal(pkg.dependencies['govuk-mobile-prototype-components'], schema.dependencies['govuk-mobile-prototype-components'])
})

/**
 * The oldest Node allowed. Every 26.x before 26.15.1 can be made to run an
 * attacker's code by malformed JSON sent to JSON.parse (CVE-2026-143945),
 * and this server parses whatever agents send. Only ever raise it.
 */
const OLDEST_NODE = '26.15.1'

test('runs one exact release of Node, the same everywhere, and none older than OLDEST_NODE', () => {
  const nvmrc = read('.nvmrc').trim()
  assert.match(nvmrc, /^\d+\.\d+\.\d+$/, '.nvmrc names one exact release')
  const parts = version => version.split('.').map(Number)
  const [major, minor, patch] = parts(nvmrc)
  const [oldestMajor, oldestMinor, oldestPatch] = parts(OLDEST_NODE)
  assert.ok(
    major > oldestMajor || (major === oldestMajor && (minor > oldestMinor || (minor === oldestMinor && patch >= oldestPatch))),
    `.nvmrc's ${nvmrc} is older than ${OLDEST_NODE}`,
  )
  const images = [...read('Dockerfile').matchAll(/^FROM (\S+)/gm)].map(match => match[1])
  assert.equal(images.length, 2, 'the Dockerfile has its two stages')
  for (const image of images) assert.equal(image, `docker.io/library/node:${nvmrc}-alpine`)
  assert.equal(pkg.engines.node, `>=${nvmrc}`)
  const lock = JSON.parse(read('package-lock.json'))
  assert.equal(lock.packages[''].engines.node, `>=${nvmrc}`)
})
