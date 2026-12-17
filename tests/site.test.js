// The site, as built into _site/ by `npm test` and served: its pages, the
// templates, and nothing inline that its policy doesn't allow.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { isDesigners } from '../src/adapters/guests.js'
import { SECURITY_HEADERS } from '../src/adapters/http.js'
import { ROOT, removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running

before(async () => {
  running = await startServer({ STORE: store })
})

after(() => {
  running.stop()
  removeStore(store)
})

/** Every page in the built site. */
function pages() {
  return readdirSync(`${ROOT}_site`, { recursive: true }).filter(file => file.endsWith('.html')).map(file => [file, readFileSync(`${ROOT}_site/${file}`, 'utf8')])
}

test('has its pages', async () => {
  for (const [path, says] of [['/', /Prototype the GOV\.UK app/], ['/get-started/', /Get started/], ['/agents/', /Instructions for agents/], ['/home-screen/', /Add a prototype to your phone.s home screen/]]) {
    const response = await fetch(`${running.base}${path}`)
    assert.equal(response.status, 200, path)
    assert.match(await response.text(), says, path)
  }
})

test('the navigation has the three places designers go, and the footer the rest, on every page and the account\'s shell', () => {
  const links = html => [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href)
  const navigations = []
  for (const [file, html] of pages()) {
    const navigation = /<ul class="govuk-service-navigation__list"[^>]*>([\s\S]*?)<\/ul>/.exec(html)?.[1]
    if (navigation === undefined) continue
    navigations.push(file)
    // David replaced Templates with Prototypes, a designer's own, on 17
    // December 2026.
    assert.deepEqual(links(navigation), ['/get-started/', '/account/prototypes/', '/account/'], file)
    assert.deepEqual([...navigation.matchAll(/<a [^>]*>\s*(?:<strong[^>]*>)?([^<]+?)\s*</g)].map(([, text]) => text), ['Get started', 'Prototypes', 'Your account'], file)
    const footer = /<ul class="govuk-footer__inline-list">([\s\S]*?)<\/ul>/.exec(html)[1]
    assert.deepEqual(links(footer).slice(0, 2), ['/agents/', '/home-screen/'], file)
    assert.equal(links(footer).length, 5, file)
  }
  assert.ok(navigations.includes('account/shell.html'))
  assert.ok(navigations.includes('account/prototypes/shell.html'))
  assert.ok(navigations.includes('agents/index.html'))
})

test('the navigation marks the page it\'s on, and nothing on a page it doesn\'t list', () => {
  const marked = file => {
    const navigation = /<ul class="govuk-service-navigation__list"[^>]*>([\s\S]*?)<\/ul>/.exec(readFileSync(`${ROOT}_site/${file}`, 'utf8'))[1]
    return [...navigation.matchAll(/href="([^"]+)" aria-current="true"/g)].map(([, href]) => href)
  }
  assert.deepEqual(marked('get-started/index.html'), ['/get-started/'])
  assert.deepEqual(marked('account/shell.html'), ['/account/'])
  assert.deepEqual(marked('account/prototypes/shell.html'), ['/account/prototypes/'])
  assert.deepEqual(marked('agents/index.html'), [])
  assert.deepEqual(marked('home-screen/index.html'), [])
  assert.deepEqual(marked('index.html'), [])
})

test('the shell for a designer\'s prototypes is the account\'s, but for what its navigation marks', () => {
  const unmarked = file => readFileSync(`${ROOT}_site/${file}`, 'utf8').replace(/<ul class="govuk-service-navigation__list"[^>]*>[\s\S]*?<\/ul>/, '')
  assert.equal(unmarked('account/prototypes/shell.html'), unmarked('account/shell.html'))
})

test('the instructions for agents are served as they\'re written, and as a page', async () => {
  const response = await fetch(`${running.base}/agents.md`)
  assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8')
  assert.equal(await response.text(), readFileSync(`${ROOT}site/agents.md`, 'utf8'))
  assert.match(await (await fetch(`${running.base}/agents/`)).text(), /<h2[^>]*>Rules/)
})

test('lists this site\'s templates, each of which opens, and has no page of its own', async () => {
  const listed = await (await fetch(`${running.base}/templates.json`)).json()
  // The GOV.UK app, then the empty screen, and no other: David decided on
  // 16 December 2026 that these are the only two. The page to start a
  // prototype lists them as this does.
  assert.deepEqual(listed.map(({ name }) => name), ['app', 'empty-screen'])
  assert.deepEqual(readdirSync(`${ROOT}templates`).sort(), ['app.json', 'empty-screen.json'])
  for (const template of listed) {
    assert.equal((await fetch(`${running.base}${template.json}`)).status, 200, template.json)
    assert.equal((await fetch(`${running.base}${template.viewer}`)).status, 200, template.viewer)
  }
  // The page that listed them went on 17 December 2026: its address goes to
  // a designer's prototypes, where they start one from a template.
  const response = await fetch(`${running.base}/templates/`, { redirect: 'manual' })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/account/prototypes/')
})

test('every inline script in the site is one its policy allows, by its hash', () => {
  const allowed = [...SECURITY_HEADERS['Content-Security-Policy'].matchAll(/'(sha256-[^']+)'/g)].map(([, hash]) => hash)
  let found = 0
  for (const [file, html] of pages()) {
    for (const [, script] of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
      found++
      const hash = `sha256-${createHash('sha256').update(script).digest('base64')}`
      assert.ok(allowed.includes(hash), `${file} has an inline script the policy doesn't allow, ${hash}: ${script.slice(0, 80)}`)
    }
  }
  assert.ok(found > 0, 'GOV.UK Frontend\'s script should be on every page')
})

test('every page has one main heading', () => {
  // The shells the server puts the account pages in have none of their own:
  // each page it makes has one, which tests/sign-in.test.js checks.
  for (const [file, html] of pages()) {
    if (!file.endsWith('shell.html')) assert.equal(html.match(/<h1[\s>]/g)?.length, 1, file)
  }
})

test('nothing in the site is styled inline or has an event handler in its markup', () => {
  for (const [file, html] of pages()) {
    assert.doesNotMatch(html, /<style[\s>]/, file)
    assert.doesNotMatch(html, /\sstyle="/, file)
    assert.doesNotMatch(html, /\son[a-z]+="/, file)
  }
})

test('this site\'s templates each pass the schema\'s checks, and are named for their ids', async () => {
  const { SCHEMA_FILES, createChecker, checkPrototype, checkTables } = await import('govuk-mobile-prototype-schema/src/domain/check.js')
  const schema = `${ROOT}node_modules/govuk-mobile-prototype-schema/`
  const { validate, validateTable } = createChecker(SCHEMA_FILES.map(name => JSON.parse(readFileSync(`${schema}schema/0/${name}.schema.json`, 'utf8'))))
  for (const file of readdirSync(`${ROOT}templates`)) {
    assert.match(file, /^[a-z][a-z0-9-]*\.json$/, file)
    const template = JSON.parse(readFileSync(`${ROOT}templates/${file}`, 'utf8'))
    assert.deepEqual(checkPrototype(template, validate), [], file)
    const bank = Object.fromEntries(Object.keys(template.uses ?? {}).map(name => [name, JSON.parse(readFileSync(`${schema}bank/${name}.json`, 'utf8'))]))
    assert.deepEqual(checkTables(template, bank, validateTable), [], `${file}'s tables`)
    assert.equal(template.id, file.replace('.json', ''), `${file}'s id is its name`)
  }
})

test('no template has a name a designer\'s prototype could have', () => {
  // /prototypes/<name>.json is a designer's prototype if its name looks
  // like an invitation's key or a prototype's id, before it's a template.
  for (const file of readdirSync(`${ROOT}templates`)) {
    assert.ok(!isDesigners(file.replace(/\.json$/, '')), `${file} looks like a designer's prototype's name`)
  }
  assert.ok(isDesigners(`p${'a'.repeat(20)}`) && isDesigners(`k${'a'.repeat(52)}`))
})
