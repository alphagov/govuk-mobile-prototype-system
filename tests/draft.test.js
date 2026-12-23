// A prototype's draft, which an agent edits on the server, a piece at a time,
// through the API, with the designer's token: viewing it, replacing a piece,
// inserting lines, saving it as a version, and starting it again. And
// starting a prototype from a template, which a draft needs first. Against
// the server as `npm start` runs it.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EDITS_A_MINUTE, MAX_LINES_SHOWN } from '../src/domain/draft.js'
import { MAX_BYTES, titled } from '../src/domain/prototype.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, runToken, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let ada
let grace

before(async () => {
  ada = (await runToken({ STORE: store }, 'ada@dsit.gov.uk')).token
  grace = (await runToken({ STORE: store }, 'grace@dsit.gov.uk')).token
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
})

after(() => {
  running.stop()
  removeStore(store)
})

const hello = '{\n  "version": "0",\n  "id": "hello",\n  "title": "Hello",\n  "start": "home",\n  "screens": {\n    "home": {\n      "components": [\n        { "type": "text", "text": "Hello" }\n      ]\n    }\n  }\n}\n'

function api(method, path, { token = ada, body, type = 'application/json' } = {}) {
  const headers = { Authorization: `Bearer ${token}` }
  if (body !== undefined) headers['Content-Type'] = type
  return fetch(`${running.base}/api/prototypes${path}`, { method, headers, body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body) })
}

const create = (text = hello) => startPrototype(store, 'ada@dsit.gov.uk', text)

async function view(id, query = '', token = ada) {
  const response = await api('GET', `/${id}/draft${query}`, { token })
  return { status: response.status, type: response.headers.get('content-type'), text: await response.text() }
}

const replace = (id, old, replacement, token = ada) => api('POST', `/${id}/draft/replace`, { token, body: { old, new: replacement } })
const insert = (id, after, text, token = ada) => api('POST', `/${id}/draft/insert`, { token, body: { after, text } })
const save = (id, token = ada) => api('POST', `/${id}/draft/save`, { token })
const reset = (id, token = ada) => api('DELETE', `/${id}/draft`, { token })
const latest = async (id, token = ada) => (await api('GET', `/${id}`, { token })).text()

test('a draft starts as the latest version, shown as numbered lines', async () => {
  const id = await create()
  const { status, type, text } = await view(id)
  assert.equal(status, 200)
  assert.equal(type, 'text/plain; charset=utf-8')
  assert.equal(text, hello.trimEnd().split('\n').map((line, index) => `${String(index + 1).padStart(2)}\t${line}`).join('\n') + '\n')
})

test('some of the draft\'s lines, asked for by from and to, saying which they are', async () => {
  const id = await create()
  assert.equal((await view(id, '?from=3&to=4')).text, '3\t  "id": "hello",\n4\t  "title": "Hello",\n\nThese are lines 3 to 4 of 13. Ask from=5 for the next.\n')
  const bad = await view(id, '?from=99')
  assert.equal(bad.status, 422)
  assert.deepEqual(JSON.parse(bad.text), { errors: ['from must be a line of the draft, from 1 to 13'] })
})

test('at most so many lines are shown at once', async () => {
  const id = await create(titled(readFileSync(`${ROOT}templates/app.json`, 'utf8'), 'Renew a passport'))
  const { text } = await view(id)
  assert.match(text, new RegExp(`\\n${MAX_LINES_SHOWN}\\t[^\\n]*\\n\\nThese are lines 1 to ${MAX_LINES_SHOWN} of \\d+\\. Ask from=${MAX_LINES_SHOWN + 1} for the next\\.\\n$`))
})

test('replacing a piece changes the draft, not the latest version, and answers what the checks say of it now', async () => {
  const id = await create()
  const response = await replace(id, '"text": "Hello"', '"text": "Hello, world"')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { lines: 13, changed: { from: 9, to: 9 }, errors: [] })
  assert.match((await view(id, '?from=9&to=9')).text, /^9\t {8}\{ "type": "text", "text": "Hello, world" \}\n/)
  assert.equal(await latest(id), hello)

  const broken = await replace(id, '"start": "home"', '"start": "away"')
  assert.equal(broken.status, 200)
  const { errors } = await broken.json()
  assert.ok(errors.length > 0, 'a draft that fails the checks says why')
  assert.ok(errors.some(error => error.includes('away')), errors.join('\n'))
})

test('a screen\'s name can be too long, and what\'s wrong is said in short, however long it is', async () => {
  const shown = `${'a'.repeat(100)}…`
  for (const length of [101, 60_000]) {
    const id = await create()
    const response = await insert(id, 6, `    "${'a'.repeat(length)}": { "components": [7] },`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      lines: 14,
      changed: { from: 7, to: 7 },
      errors: [`/screens: property name "${shown}" is longer than 100 characters`, `/screens/${shown}/components/0: expected object, got number`],
    }, `${length} characters`)
  }
})

test('a draft with very many things wrong answers the first hundred, and says there are more', async () => {
  const id = await create()
  const button = '        { "type": "button", "text": "Next", "action": { "go": "away" } },'
  const response = await insert(id, 8, Array(500).fill(button).join('\n'))
  assert.equal(response.status, 200)
  const { errors } = await response.json()
  assert.equal(errors.length, 101)
  assert.equal(errors[0], '/screens/home/components/0/action/go: the prototype has no screen called "away"')
  assert.equal(errors[100], '/: has more than 100 errors: these are the first 100')
})

test('an edit says when the draft isn\'t JSON', async () => {
  const id = await create()
  const response = await replace(id, '"title": "Hello",', '"title": "Hello"')
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).errors, ['It isn\'t JSON'])
})

test('replaces only what\'s there exactly once, saying what to do otherwise', async () => {
  const id = await create()
  const missing = await replace(id, '"title": "Goodbye"', 'zz')
  assert.equal(missing.status, 422)
  assert.deepEqual(await missing.json(), { errors: ['old isn\'t in the draft. View the draft again, and copy the text exactly, with its spaces and line breaks'] })
  const twice = await replace(id, 'Hello', 'zz')
  assert.equal(twice.status, 422)
  assert.deepEqual(await twice.json(), { errors: ['old is in the draft 2 times. Make it longer, with more of the text around it, so it\'s there once'] })
  assert.equal((await view(id)).text.includes('zz'), false)
})

test('what an agent sends is only ever text put in the draft, as it is', async () => {
  const id = await create()
  const sent = '$& ${process.exit()} `rm -rf /` $(whoami) $1'
  await replace(id, '"text": "Hello"', `"text": ${JSON.stringify(sent)}`)
  assert.match((await view(id, '?from=9&to=9')).text, new RegExp(`"text": ${JSON.stringify(sent).replace(/[$()`{}.*+?|[\]\\/^]/g, '\\$&')}`))
  assert.equal((await fetch(`${running.base}/health`)).status, 200)
})

test('inserting lines puts them after the line asked, 0 for the top', async () => {
  const id = await create()
  const response = await insert(id, 8, '        { "type": "text", "text": "Welcome" },')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { lines: 14, changed: { from: 9, to: 9 }, errors: [] })
  assert.match((await view(id, '?from=8&to=10')).text, /^ 8\t {6}"components": \[\n 9\t {8}\{ "type": "text", "text": "Welcome" \},\n10\t {8}\{ "type": "text", "text": "Hello" \}\n/)
  const outside = await insert(id, 15, 'x')
  assert.equal(outside.status, 422)
  assert.deepEqual(await outside.json(), { errors: ['after must be a line of the draft, from 0, for the top, to 14, its last'] })
})

test('saving the draft makes it a new version, once it passes the checks', async () => {
  const id = await create()
  await replace(id, '"title": "Hello"', '"title": "Hello again"')
  const saved = await save(id)
  assert.equal(saved.status, 200)
  assert.deepEqual(await saved.json(), { id, version: 2 })
  assert.equal(await latest(id), hello.replace('"title": "Hello"', '"title": "Hello again"'))
  const [listed] = (await (await api('GET', '', { token: ada })).json()).filter(each => each.id === id)
  assert.equal(listed.title, 'Hello again')
})

test('a draft that fails the checks isn\'t saved, and the agent hears why', async () => {
  const id = await create()
  await replace(id, '"start": "home"', '"start": "away"')
  const refused = await save(id)
  assert.equal(refused.status, 422)
  assert.ok((await refused.json()).errors.some(error => error.includes('away')))
  assert.equal(await latest(id), hello)
  assert.match((await view(id)).text, /"start": "away"/)
})

test('saving a draft with nothing changed since the latest version makes nothing new', async () => {
  const id = await create()
  const saved = await save(id)
  assert.equal(saved.status, 200)
  assert.deepEqual(await saved.json(), { id, version: 1 })
})

test('starting the draft again makes it the latest version, forgetting every edit', async () => {
  const id = await create()
  await replace(id, '"title": "Hello"', '"title": "Gone"')
  const response = await reset(id)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { version: 1, lines: 13 })
  assert.equal((await view(id)).text.includes('Gone'), false)
})

test('a draft saved as a version is that version, unedited, until it\'s edited again', async () => {
  const id = await create()
  await replace(id, '"title": "Hello"', '"title": "Edited"')
  await save(id)
  assert.equal((await save(id)).status, 200)
  assert.equal(JSON.parse(await latest(id)).title, 'Edited')
  const [listed] = (await (await api('GET', '')).json()).filter(each => each.id === id)
  assert.equal(listed.version, 2, 'saving an unedited draft made nothing new')
})

test('a draft is its designer\'s alone: anyone else\'s token finds no such prototype, and changes nothing', async () => {
  const id = await create()
  const theirs = [
    await api('GET', `/${id}/draft`, { token: grace }),
    await replace(id, '"title": "Hello"', '"title": "Mine"', grace),
    await insert(id, 0, 'x', grace),
    await save(id, grace),
    await reset(id, grace),
  ]
  for (const response of theirs) {
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), { errors: ['There\'s no such prototype of yours'] })
  }
  assert.equal((await view(id)).text.includes('Mine'), false)
})

test('a deleted prototype\'s draft is answered as one that doesn\'t exist, and kept, for it to be restored', async () => {
  const id = await create()
  await replace(id, '"title": "Hello"', '"title": "Kept"')
  const cookie = await signIn(running, 'ada@dsit.gov.uk')
  const deleted = await fetch(`${running.base}/account/prototypes/${id}/delete`, { method: 'POST', redirect: 'manual', headers: { Origin: running.base, Cookie: cookie } })
  assert.equal(deleted.status, 303)
  for (const response of [await api('GET', `/${id}/draft`), await replace(id, 'Kept', 'x'), await insert(id, 0, 'x'), await save(id), await reset(id)]) {
    assert.equal(response.status, 404)
  }
})

test('the draft is never what guests see: an invitation, and the designer\'s own prototype, are the latest version', async () => {
  const id = await create()
  const invited = await (await api('POST', `/${id}/invitations`, { body: {} })).json()
  const key = new URL(invited.url).searchParams.get('prototype')
  await replace(id, '"title": "Hello"', '"title": "Not saved"')
  assert.equal(await (await fetch(`${running.base}/prototypes/${key}.json`)).text(), hello)
  const cookie = await signIn(running, 'ada@dsit.gov.uk')
  assert.equal(await (await fetch(`${running.base}/prototypes/${id}.json`, { headers: { Cookie: cookie } })).text(), hello)
  const page = await (await fetch(`${running.base}/account/prototypes/${id}`, { headers: { Cookie: cookie } })).text()
  assert.equal(page.includes('Not saved'), false)
})

test('an edit is refused, saying so, if the draft would be bigger than a prototype may be', async () => {
  // A prototype as big as one may be, but for a few bytes.
  const padding = 'a'.repeat(MAX_BYTES - hello.length - 3)
  const id = await create(hello.replace('"text": "Hello"', `"text": "Hello${padding}"`))
  const refused = await insert(id, 0, ' '.repeat(10))
  assert.equal(refused.status, 422)
  assert.deepEqual(await refused.json(), { errors: [`The draft would be more than ${MAX_BYTES} bytes, the most a prototype may be`] })
  assert.equal((await insert(id, 0, ' ')).status, 200)
})

test('an edit may be at most 64 KB, so a bigger one is refused', async () => {
  const id = await create()
  const big = await insert(id, 0, 'a'.repeat(70_000))
  assert.equal(big.status, 413)
  assert.deepEqual(await big.json(), { errors: ['An edit may be at most 65536 bytes'] })
})

test('an edit takes only JSON, by POST', async () => {
  const id = await create()
  const text = await api('POST', `/${id}/draft/replace`, { body: 'old=a', type: 'text/plain' })
  assert.equal(text.status, 415)
  const notJson = await api('POST', `/${id}/draft/replace`, { body: '{' })
  assert.equal(notJson.status, 422)
  assert.deepEqual(await notJson.json(), { errors: ['It isn\'t JSON'] })
  const wrong = await api('PUT', `/${id}/draft/replace`, { body: '{}' })
  assert.equal(wrong.status, 405)
  assert.equal(wrong.headers.get('allow'), 'POST')
  const draft = await api('PUT', `/${id}/draft`, { body: '{}' })
  assert.equal(draft.status, 405)
  assert.equal(draft.headers.get('allow'), 'GET, DELETE')
})

test('a draft may be edited so many times a minute, then the agent is told to wait', async () => {
  const id = await create()
  let last
  for (let edit = 0; edit <= EDITS_A_MINUTE; edit++) last = await insert(id, 0, ' ')
  assert.equal(last.status, 429)
  assert.deepEqual(await last.json(), { errors: [`This draft has been changed ${EDITS_A_MINUTE} times in the last minute. Wait a moment, then send it again`] })
  // Viewing it isn't an edit.
  assert.equal((await view(id)).status, 200)
})
