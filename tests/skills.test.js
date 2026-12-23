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

// The GOV.UK Design System's patterns, by the names in their addresses, as
// listed at https://design-system.service.gov.uk/patterns/ on 23 December 2026.
const PATTERNS = [
  'addresses', 'bank-details', 'check-a-service-is-suitable', 'check-answers', 'complete-multiple-tasks', 'confirm-a-phone-number',
  'confirm-an-email-address', 'confirmation-pages', 'contact-a-department-or-service-team', 'cookies-page', 'create-a-username',
  'create-accounts', 'dates', 'email-addresses', 'equality-information', 'exit-a-page-quickly', 'interruption-pages', 'names',
  'national-insurance-numbers', 'navigate-a-service', 'page-not-found-pages', 'passwords', 'payment-card-details', 'phone-numbers',
  'problem-with-the-service-pages', 'question-pages', 'service-unavailable-pages', 'start-using-a-service', 'step-by-step-navigation', 'validation',
]
const BUILD = 'skills/prototype-build/references/'

test('the guide to GOV.UK\'s patterns has each of them once, by the name in its address', () => {
  const guide = readFileSync(`${BUILD}patterns.md`, 'utf8')
  for (const name of PATTERNS) assert.equal(guide.split(`\`${name}\``).length - 1, 1, name)
  assert.ok(guide.includes('`https://design-system.service.gov.uk/patterns/<name>/`'))
})

test('what\'s from the Design System says so, as its licence asks, and when it was read', () => {
  for (const file of ['patterns', 'equality-questions']) {
    const guide = readFileSync(`${BUILD}${file}.md`, 'utf8')
    assert.match(guide, /read on \d+ [A-Z][a-z]+ \d{4}/, file)
    assert.match(guide, /Contains public sector information licensed under the \[Open Government Licence v3\.0\]\(https:\/\/www\.nationalarchives\.gov\.uk\/doc\/open-government-licence\/version\/3\/\)/, file)
  }
})

test('each reference is short, as all an agent reads stays in its conversation, and is paid for', () => {
  for (const file of markdown.filter(file => file.includes('/references/'))) {
    const size = Buffer.byteLength(readFileSync(file))
    assert.ok(size <= 12 * 1024, `${file} is ${size} bytes, and may be ${12 * 1024}: split it in two`)
  }
})

// A field that's wrong here is wrong in every prototype it's copied to, and
// the checks can't tell: any pattern passes them.
test('the fields the guide gives take an answer however it\'s typed, and refuse one that can\'t be right', () => {
  const fields = examples('skills').filter(({ file }) => file === `${BUILD}patterns.md`).flatMap(({ source }) => parse(source)).filter(({ type }) => type === 'text-field')
  const tried = {
    'full-name': [['Alex Morgan', 'Zoë O’Neill-Smith 3rd'], []],
    email: [['alex.morgan@example.com', ' alex@example.com '], ['alex.morgan', 'alex@example', 'alex morgan@example.com']],
    phone: [['07700 900123', '07700900123', '+44 7700 900123', '(020) 7946-0123', '01632 960 001'], ['07700', 'my number']],
    'ni-number': [['QQ 12 34 56 C', 'qq123456c', ' QQ-12-34-56-C '], ['QQ 12 34 56', 'QQ 12 34 56 E', '12 34 56 C']],
    'birth-day': [['31', '3', '03', ' 27 '], ['0', '32', 'x']],
    'birth-month': [['3', '03', '12', 'March', 'mar'], ['0', '13']],
    'birth-year': [['1980', ' 1980 '], ['80', '19800']],
  }
  assert.deepEqual(fields.map(({ name }) => name), Object.keys(tried))
  for (const { name, validation } of fields) {
    const takes = answer => validation.every(({ rule, value }) => rule !== 'pattern' || new RegExp(value, 'u').test(answer))
    for (const answer of tried[name][0]) assert.ok(takes(answer), `${name} refuses "${answer}"`)
    for (const answer of tried[name][1]) assert.ok(!takes(answer), `${name} takes "${answer}"`)
  }
})

test('every National Insurance and phone number in the skills is one set aside for examples', () => {
  let found = 0
  for (const file of markdown) {
    const words = readFileSync(file, 'utf8')
    for (const [number] of words.matchAll(/\b[A-Z]{2} ?\d\d ?\d\d ?\d\d ?[A-D]\b/g)) { found++; assert.match(number, /^QQ/, `${file}: ${number}`) }
    // Ofcom's: https://www.ofcom.org.uk/phones-and-broadband/phone-numbers/numbers-for-drama
    for (const [number] of words.matchAll(/\b0\d(?: ?\d){8,9}\b/g)) { found++; assert.match(number.replaceAll(' ', ''), /^(07700900|01632960|02079460)\d{3}$/, `${file}: ${number}`) }
  }
  assert.ok(found >= 6, `only ${found} found`)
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
