// A prototype's draft, as Claude edits it, a piece at a time: viewing it,
// replacing a piece, inserting lines, saving it as a version, and starting it
// again. Each is one of Claude's tools, used on a real store, and what's
// checked is what Claude is told. The Build page hearing of each change is in
// build.test.js, and the server's own Claude using them in
// built-in-agent.test.js.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EDITS_A_MINUTE, MAX_LINES_SHOWN } from '../src/domain/draft.js'
import { MAX_BYTES, MAX_DEPTH, MAX_VALUES, titled } from '../src/domain/prototype.js'
import { inviteTo, onStore, startPrototype, useTool } from './helpers/prototypes.js'
import { ROOT, removeStore, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
const ada = 'ada@dsit.gov.uk'
const grace = 'grace@dsit.gov.uk'
let running
let cookie

before(async () => {
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  cookie = await signIn(running, ada)
})

after(() => {
  running.stop()
  removeStore(store)
})

const hello = '{\n  "version": "0",\n  "id": "hello",\n  "title": "Hello",\n  "start": "home",\n  "screens": {\n    "home": {\n      "components": [\n        { "type": "text", "text": "Hello" }\n      ]\n    }\n  }\n}\n'

const create = (prototype = hello) => startPrototype(store, ada, prototype)

/** What a tool found, as an object, for `ada` unless someone else is given. Fails if it went wrong. */
function use(id, name, input, email = ada) {
  const { text, isError } = useTool(store, email, id, name, input)
  assert.equal(isError, false, text)
  return JSON.parse(text)
}

/** What a tool said went wrong, as lines. Fails if nothing did. */
function wrong(id, name, input, email = ada) {
  const { text, isError } = useTool(store, email, id, name, input)
  assert.equal(isError, true, text)
  return text.split('\n')
}

const view = (id, asked = {}) => useTool(store, ada, id, 'view_draft', asked).text
const replace = (id, old, replacement) => use(id, 'replace_text', { old, new: replacement })
const insert = (id, after, text) => use(id, 'insert_lines', { after, text })
const latest = id => onStore(store, ada, (designer, ports) => ports.store.latestVersion(id))

/** Replaces the whole of a prototype's draft with `text`, a piece at a time, as any edit is. */
const rewrite = (id, text) => replace(id, onStore(store, ada, (designer, ports) => (ports.store.draft(id) ?? ports.store.latestVersion(id)).body), text)

test('a draft starts as the latest version, shown as numbered lines', () => {
  assert.equal(view(create()), hello.trimEnd().split('\n').map((line, index) => `${String(index + 1).padStart(2)}\t${line}`).join('\n') + '\n')
})

test('some of the draft\'s lines, asked for by from and to, saying which they are', () => {
  const id = create()
  assert.equal(view(id, { from: 3, to: 4 }), '3\t  "id": "hello",\n4\t  "title": "Hello",\n\nThese are lines 3 to 4 of 13. View from 5 for the next.\n')
  for (const from of [99, 0, 1.5, '3', null]) {
    assert.deepEqual(wrong(id, 'view_draft', { from }), ['from must be the number of a line of the draft, from 1 to 13'], String(from))
  }
  assert.deepEqual(wrong(id, 'view_draft', { from: 5, to: 4 }), ['to must be the number of a line of the draft, no earlier than from'])
})

test('at most so many lines are shown at once', () => {
  const id = create(titled(readFileSync(`${ROOT}templates/app.json`, 'utf8'), 'Renew a passport'))
  assert.match(view(id), new RegExp(`\\n${MAX_LINES_SHOWN}\\t[^\\n]*\\n\\nThese are lines 1 to ${MAX_LINES_SHOWN} of \\d+\\. View from ${MAX_LINES_SHOWN + 1} for the next\\.\\n$`))
})

test('replacing a piece changes the draft, not the latest version, and answers what the checks say of it now', () => {
  const id = create()
  assert.deepEqual(replace(id, '"text": "Hello"', '"text": "Hello, world"'), { lines: 13, changed: { from: 9, to: 9 }, errors: [] })
  assert.match(view(id, { from: 9, to: 9 }), /^9\t {8}\{ "type": "text", "text": "Hello, world" \}\n/)
  assert.equal(latest(id).body, hello)

  // Made, though it fails the checks, saying why.
  const { errors } = replace(id, '"start": "home"', '"start": "away"')
  assert.ok(errors.some(error => error.includes('away')), errors.join('\n'))
})

test('a screen\'s name can be too long, and what\'s wrong is said in short, however long it is', () => {
  const shown = `${'a'.repeat(100)}…`
  for (const length of [101, 60_000]) {
    assert.deepEqual(insert(create(), 6, `    "${'a'.repeat(length)}": { "components": [7] },`), {
      lines: 14,
      changed: { from: 7, to: 7 },
      errors: [`/screens: property name "${shown}" is longer than 100 characters`, `/screens/${shown}/components/0: expected object, got number`],
    }, `${length} characters`)
  }
})

test('a draft with very many things wrong answers the first hundred, and says there are more', () => {
  const button = '        { "type": "button", "text": "Next", "action": { "go": "away" } },'
  const { errors } = insert(create(), 8, Array(500).fill(button).join('\n'))
  assert.equal(errors.length, 101)
  assert.equal(errors[0], '/screens/home/components/0/action/go: the prototype has no screen called "away"')
  assert.equal(errors[100], '/: has more than 100 errors: these are the first 100')
})

test('replaces only what\'s there exactly once, saying what to do otherwise', () => {
  const id = create()
  assert.deepEqual(wrong(id, 'replace_text', { old: '"title": "Goodbye"', new: 'zz' }), ['old isn\'t in the draft. View the draft again, and copy the text exactly, with its spaces and line breaks'])
  assert.deepEqual(wrong(id, 'replace_text', { old: 'Hello', new: 'zz' }), ['old is in the draft 2 times. Make it longer, with more of the text around it, so it\'s there once'])
  assert.equal(view(id).includes('zz'), false)
})

test('what Claude sends is only ever text put in the draft, as it is', () => {
  const id = create()
  const sent = '$& ${process.exit()} `rm -rf /` $(whoami) $1'
  replace(id, '"text": "Hello"', `"text": ${JSON.stringify(sent)}`)
  assert.ok(view(id, { from: 9, to: 9 }).includes(`"text": ${JSON.stringify(sent)}`))
})

test('inserting lines puts them after the line asked, 0 for the top', () => {
  const id = create()
  assert.deepEqual(insert(id, 8, '        { "type": "text", "text": "Welcome" },'), { lines: 14, changed: { from: 9, to: 9 }, errors: [] })
  assert.match(view(id, { from: 8, to: 10 }), /^ 8\t {6}"components": \[\n 9\t {8}\{ "type": "text", "text": "Welcome" \},\n10\t {8}\{ "type": "text", "text": "Hello" \}\n/)
  assert.deepEqual(wrong(id, 'insert_lines', { after: 15, text: 'x' }), ['after must be a line of the draft, from 0, for the top, to 14, its last'])
})

test('saving the draft makes it a new version, exactly as it was written, once it passes the checks', () => {
  const id = create()
  replace(id, '"title": "Hello"', '"title":   "Hello again"')
  assert.deepEqual(use(id, 'save_draft'), { id, version: 2 })
  assert.equal(latest(id).body, hello.replace('"title": "Hello"', '"title":   "Hello again"'))
  // It's that version now, unedited, so saving it again makes nothing new.
  assert.deepEqual(use(id, 'save_draft'), { id, version: 2 })
})

test('a draft that fails the checks isn\'t saved, and Claude hears why', () => {
  const id = create()
  replace(id, '"start": "home"', '"start": "away"')
  assert.ok(wrong(id, 'save_draft').some(error => error.includes('away')))
  assert.equal(latest(id).body, hello)
  assert.match(view(id), /"start": "away"/)
})

test('what isn\'t a prototype, or nests too deeply, is said on each edit, and never saved', () => {
  const id = create()
  const deep = `${'{"a":'.repeat(MAX_DEPTH)}{}${'}'.repeat(MAX_DEPTH)}`
  for (const [text, error] of [
    ['{"title": ', 'It isn\'t JSON'],
    ['[1, 2]', 'It isn\'t a JSON object'],
    ['"Hello"', 'It isn\'t a JSON object'],
    ['null', 'It isn\'t a JSON object'],
    [deep, `It's nested more than ${MAX_DEPTH} deep`],
  ]) {
    assert.deepEqual(rewrite(id, text).errors, [error], text.slice(0, 20))
    assert.deepEqual(wrong(id, 'save_draft'), [error], text.slice(0, 20))
  }
  // As deep as it may be is for the schema to check.
  const { errors } = rewrite(id, `${'{"a":'.repeat(MAX_DEPTH - 1)}{}${'}'.repeat(MAX_DEPTH - 1)}`)
  assert.ok(errors.length > 0 && errors.every(error => !error.includes('nested')), errors.join('\n'))
  assert.deepEqual({ version: latest(id).version, body: latest(id).body }, { version: 1, body: hello })
})

test('a prototype may have so many values, and no more', () => {
  const id = create({ ...JSON.parse(hello), personas: [] })
  assert.deepEqual(replace(id, '"personas":[]', `"personas":[${Array(MAX_VALUES).fill('1').join(',')}]`).errors, [`It has more than ${MAX_VALUES} values. Make it smaller, perhaps as more than one prototype`])
})

test('refuses to save a draft the schema refuses, with the schema\'s own errors, and saves nothing', () => {
  const app = readFileSync(`${ROOT}templates/app.json`, 'utf8')
  const small = JSON.stringify(JSON.parse(hello))
  // A screen with a custom component of the prototype's own.
  const custom = JSON.stringify({
    ...JSON.parse(hello),
    screens: { home: { components: [{ type: 'custom', component: 'badge' }] } },
    'custom-components': { badge: { html: '<p>A badge</p>' } },
  })
  for (const [what, prototype, old, replacement, error] of [
    ['against the schema', small, '"start":"home"', '"start":7', /^\/start: /],
    ['a start naming no screen', small, '"start":"home"', '"start":"nowhere"', /the prototype has no screen called "nowhere"/],
    ['a custom component it hasn\'t got', custom, '"custom-components":{"badge"', '"custom-components":{"another"', /the prototype has no custom component called/],
    ['a table at another version', app, '"uses": {"councils": "0"}', '"uses": {"councils": "9"}', /^bank\/councils\.json: the prototype uses version 9/],
    ['a table the bank hasn\'t got', app, '"uses": {"councils": "0"}', '"uses": {"councils": "0", "weather": "0"}', /There's no table called "weather" in the bank/],
  ]) {
    const id = create(prototype)
    replace(id, old, replacement)
    assert.match(wrong(id, 'save_draft')[0], error, what)
    assert.equal(latest(id).version, 1, what)
  }
})

test('starting the draft again makes it the latest version, forgetting every edit', () => {
  const id = create()
  replace(id, '"title": "Hello"', '"title": "Gone"')
  assert.deepEqual(use(id, 'restart_draft'), { version: 1, lines: 13 })
  assert.equal(view(id).includes('Gone'), false)
})

test('a draft is its designer\'s alone, and closed once they delete the prototype, though it\'s kept, for it to be restored', async () => {
  const id = create()
  const tools = [['view_draft'], ['replace_text', { old: '"title": "Kept"', new: '"title": "Mine"' }], ['insert_lines', { after: 0, text: 'x' }], ['save_draft'], ['restart_draft'], ['show', { screen: 'home' }]]
  replace(id, '"title": "Hello"', '"title": "Kept"')
  for (const [name, input] of tools) assert.deepEqual(wrong(id, name, input, grace), ['The prototype has been deleted'], name)

  const deleted = await fetch(`${running.base}/account/prototypes/${id}/delete`, { method: 'POST', redirect: 'manual', headers: { Origin: running.base, Cookie: cookie } })
  assert.equal(deleted.status, 303)
  for (const [name, input] of tools) assert.deepEqual(wrong(id, name, input), ['The prototype has been deleted'], name)
  onStore(store, ada, (designer, ports) => {
    ports.store.restorePrototype(id)
    assert.equal(JSON.parse(ports.store.draft(id).body).title, 'Kept')
  })
})

test('the draft is never what guests see: an invitation, and the designer\'s own prototype, are the latest version', async () => {
  const id = create()
  const { key } = inviteTo(store, ada, id)
  replace(id, '"title": "Hello"', '"title": "Not saved"')
  assert.equal(await (await fetch(`${running.base}/prototypes/${key}.json`)).text(), hello)
  assert.equal(await (await fetch(`${running.base}/prototypes/${id}.json`, { headers: { Cookie: cookie } })).text(), hello)
  const page = await (await fetch(`${running.base}/account/prototypes/${id}`, { headers: { Cookie: cookie } })).text()
  assert.equal(page.includes('Not saved'), false)
})

test('an edit is refused, saying so, if the draft would be bigger than a prototype may be', () => {
  // A prototype as big as one may be, but for a few bytes.
  const padding = 'a'.repeat(MAX_BYTES - hello.length - 3)
  const id = create(hello.replace('"text": "Hello"', `"text": "Hello${padding}"`))
  assert.deepEqual(wrong(id, 'insert_lines', { after: 0, text: ' '.repeat(10) }), [`The draft would be more than ${MAX_BYTES} bytes, the most a prototype may be`])
  assert.equal(insert(id, 0, ' ').lines, 14)
})

test('a draft may be edited so many times a minute, then Claude is told to wait', () => {
  const id = create()
  for (let edit = 0; edit < EDITS_A_MINUTE; edit++) insert(id, 0, ' ')
  const slow = [`This draft has been changed ${EDITS_A_MINUTE} times in the last minute. Wait a moment, then send it again`]
  for (const [name, input] of [['insert_lines', { after: 0, text: ' ' }], ['replace_text', { old: '"start"', new: '"start" ' }], ['save_draft'], ['restart_draft']]) assert.deepEqual(wrong(id, name, input), slow, name)
  // Viewing it isn't an edit.
  assert.match(view(id), /"title": "Hello"/)
})
