// The skills a designer's agent builds prototypes with, in skills/, in the
// Agent Skills format: a directory each, with a SKILL.md, and references it
// reads when it needs them, served as written at /skills/. An agent writes
// what a skill shows it, so every example in one must pass the checks a
// prototype has to, with the schema's checker as pinned: moving the pin to a
// release that changes the language fails here until the skill follows.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

import { SCHEMA_FILES, TABLES, checkPrototype, checkTables, createChecker } from 'govuk-mobile-prototype-schema/src/domain/check.js'
import { createValidator } from 'govuk-mobile-prototype-schema/src/domain/validate.js'
import { examples, parse, parts } from './helpers/examples.js'
import { ROOT, removeStore, startServer, testStore } from './helpers/run.js'

// Paths here are from the repository's root, as the skills' own are.
process.chdir(ROOT)
const SCHEMA = 'node_modules/govuk-mobile-prototype-schema/'
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const schemas = SCHEMA_FILES.map(name => read(`${SCHEMA}schema/0/${name}.schema.json`))
const { validate, validateTable } = createChecker(schemas)
const validatePart = createValidator(schemas)
const bank = Object.fromEntries(TABLES.map(name => [name, read(`${SCHEMA}bank/${name}.json`)]))

const skills = readdirSync('skills')
const markdown = readdirSync('skills', { recursive: true }).filter(file => file.endsWith('.md')).map(file => join('skills', file))

const store = testStore()
let running

before(async () => {
  running = await startServer({ STORE: store })
})

after(() => {
  running.stop()
  removeStore(store)
})

test('the site serves every file of every skill, as written, to anyone', async () => {
  assert.ok(markdown.length > 5)
  for (const file of markdown) {
    const response = await fetch(`${running.base}/${file}`)
    assert.equal(response.status, 200, file)
    assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8', file)
    assert.equal(await response.text(), readFileSync(file, 'utf8'), file)
  }
})

/**
 * What's wrong with a skill's examples, each `{ file, marked, source }`. One
 * opened ```json is a whole prototype, and gets every check the viewer makes.
 * One opened ```json fragment is a piece of one, checked as what it is.
 * Nothing is skipped: an example that can't be checked is wrong.
 */
function wrong(given) {
  const errors = []
  for (const { file, marked, source } of given) {
    const fail = message => errors.push(`${file}: ${message}:\n${source}`)
    if (marked === '') {
      let prototype
      try { prototype = JSON.parse(source) } catch { fail('isn\'t JSON. If it\'s a piece of a prototype, open it ```json fragment'); continue }
      if (prototype?.version === undefined) { fail('isn\'t a whole prototype. If it\'s a piece of one, open it ```json fragment'); continue }
      const found = checkPrototype(prototype, validate)
      const all = found.length > 0 ? found : checkTables(prototype, bank, validateTable)
      // Each says where it is, so without the prototype, which is long.
      if (all.length > 0) errors.push(`${file}: in the prototype "${prototype.id}":\n${all.join('\n')}`)
    } else if (marked === 'fragment') {
      const fragment = parse(source)
      if (fragment === undefined) { fail('isn\'t a piece of JSON'); continue }
      let pieces
      try { pieces = parts(fragment) } catch (error) { fail(error.message); continue }
      for (const [id, part] of pieces) {
        const found = validatePart(id, part)
        if (found.length > 0) fail(JSON.stringify(found))
      }
    } else {
      fail(`is opened \`\`\`json ${marked}, which isn't a kind of example`)
    }
  }
  return errors
}

test('every example in the skills passes the checks', () => {
  const all = examples('skills')
  assert.deepEqual(wrong(all), [])
  assert.ok(all.some(({ marked }) => marked === ''), 'no whole prototype among them')
  assert.ok(all.length >= 20, `only ${all.length} examples checked`)
})

test('an example that can\'t be checked fails, naming its file', () => {
  const file = 'skills/example/SKILL.md'
  const failed = (marked, source, why) => assert.match(wrong([{ file, marked, source }])[0] ?? '', why, source)
  const prototype = { version: '0', id: 'small', title: 'Small', start: 'one', screens: { one: { components: [{ type: 'text', text: 'One' }] } } }
  assert.deepEqual(wrong([{ file, marked: '', source: JSON.stringify(prototype) }]), [])
  assert.deepEqual(wrong([{ file, marked: 'fragment', source: '"next": [{ "go": "two" }]' }]), [])

  failed('', '{ "version": "0", … }', /^skills\/example\/SKILL\.md: isn't JSON/)
  failed('', '{ "type": "text", "text": "One" }', /isn't a whole prototype/)
  failed('', JSON.stringify({ ...prototype, start: 'two' }), /the prototype has no screen called "two"/)
  failed('', JSON.stringify({ ...prototype, uses: { weather: '0' } }), /no table called "weather"/)
  failed('fragment', '"components": [ … ]', /isn't a piece of JSON/)
  failed('fragment', '{ "type": "text", "words": "One" }', /^skills\/example\/SKILL\.md: /)
  failed('fragment', '"sometimes": { "go": "two" }', /Don't know what sometimes is/)
  failed('screen', '"one": { "components": [] }', /isn't a kind of example/)
})

/** A skill's front matter, as its keys and values: each on a line of its own, as `key: value`. */
function frontMatter(file) {
  const [, block] = readFileSync(file, 'utf8').match(/^---\n([^]*?)\n---\n/) ?? []
  assert.ok(block, `${file} doesn't start with front matter, between two lines of ---`)
  return Object.fromEntries(block.split('\n').map(line => {
    const [, key, value] = line.match(/^([a-z-]+): (.+)$/) ?? []
    assert.ok(key, `${file}: its front matter's line isn't "key: value": ${line}`)
    return [key, value]
  }))
}

test('each skill\'s front matter is what the Agent Skills format asks for', () => {
  assert.ok(skills.length > 0)
  for (const skill of skills) {
    const file = join('skills', skill, 'SKILL.md')
    const { name, description, ...others } = frontMatter(file)
    // Its name is its directory's: lower case letters, digits and single hyphens, up to 64.
    assert.equal(name, skill, file)
    assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/, file)
    assert.ok(name.length <= 64, file)
    // Its description is how an agent decides whether to use it: what it does, and when.
    assert.ok(description.length <= 1024, `${file}: its description is ${description.length} characters, and may be 1024`)
    assert.match(description, /\bUse (it|this) /, `${file}: its description doesn't say when to use it`)
    assert.doesNotMatch(description, /[<>]/, file)
    // A value YAML would read as anything but text must be quoted, and isn't here.
    assert.doesNotMatch(description, /^["'[{|>&*!%@`]|: | #/, `${file}: its description isn't plain YAML text`)
    assert.deepEqual(Object.keys(others).filter(key => !['license', 'compatibility', 'metadata', 'allowed-tools'].includes(key)), [], file)
  }
})

/** The files a Markdown file links to, beside it: not a page on the web, or a place in itself. */
function linked(file) {
  return [...readFileSync(file, 'utf8').matchAll(/\]\(([^)\s]+)\)/g)]
    .map(([, to]) => to.split('#')[0])
    .filter(to => to && !/^[a-z]+:/.test(to))
    .map(to => normalize(join(dirname(file), to)))
}

test('every file a skill names exists', () => {
  for (const file of markdown) {
    for (const to of linked(file)) assert.ok(existsSync(to), `${file} links to ${to}, which isn't there`)
  }
})

test('a skill names each of its references, so an agent can find it', () => {
  for (const skill of skills) {
    const named = linked(join('skills', skill, 'SKILL.md'))
    const references = readdirSync(join('skills', skill, 'references')).map(file => join('skills', skill, 'references', file))
    assert.ok(references.length > 0, skill)
    for (const reference of references) assert.ok(named.includes(reference), `skills/${skill}/SKILL.md doesn't name ${reference}`)
  }
})
