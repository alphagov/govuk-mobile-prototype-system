// Saving prototypes through the API, as a designer's agent does: with a token
// made by `npm run token`, against the server as `npm start` runs it.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { SECURITY_HEADERS } from '../src/adapters/http.js'
import { MAX_BYTES, MAX_DEPTH, MAX_VALUES } from '../src/domain/prototype.js'
import { storePath } from '../src/adapters/sqlite.js'
import { ROOT, removeStore, runToken, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let api
let ada
let grace

before(async () => {
  ada = (await runToken({ STORE: store }, 'ada@example.gov.uk', 'Claude Code')).token
  grace = (await runToken({ STORE: store }, 'grace@example.gov.uk')).token
  running = await startServer({ STORE: store })
  api = `${running.base}/api/prototypes`
})

after(() => {
  running.stop()
  removeStore(store)
})

const hello = (title = 'Hello') => ({
  version: '0',
  id: 'hello',
  title,
  start: 'hello',
  screens: { hello: { components: [{ type: 'text', text: 'Hello' }] } },
})

function send(method, url, { token, body, type = 'application/json' } = {}) {
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = type
  return fetch(url, { method, headers, body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body) })
}

async function create(token, prototype = hello()) {
  const response = await send('POST', api, { token, body: prototype })
  assert.equal(response.status, 201)
  return response.json()
}

test('saves a new prototype, as its first version, under an id the server makes', async () => {
  const saved = await create(ada)
  assert.match(saved.id, /^p[a-z2-7]{20}$/)
  assert.equal(saved.version, 1)

  const response = await send('GET', `${api}/${saved.id}`, { token: ada })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), hello())
})

test('gives every prototype an id of its own', async () => {
  const first = await create(ada)
  const second = await create(ada)
  assert.notEqual(first.id, second.id)
})

test('keeps the prototype exactly as it was sent', async () => {
  const text = `{"version":"0",  "id":"hello", "title":"Spaced",   "start":"hello", "screens":${JSON.stringify(hello().screens)}}\n`
  const saved = await (await send('POST', api, { token: ada, body: text })).json()
  assert.equal(await (await send('GET', `${api}/${saved.id}`, { token: ada })).text(), text)
})

test('saves each change as a new version, and gives back the latest', async () => {
  const { id } = await create(ada)
  const response = await send('PUT', `${api}/${id}`, { token: ada, body: hello('Hello again') })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { id, version: 2 })
  assert.equal((await (await send('GET', `${api}/${id}`, { token: ada })).json()).title, 'Hello again')
})

test('lists a designer\'s prototypes, most recently saved first, and only theirs', async () => {
  const older = await create(grace, hello('Older'))
  const newer = await create(grace, hello('Newer'))
  await create(ada, hello('Ada\'s'))

  const listed = await (await send('GET', api, { token: grace })).json()
  assert.deepEqual(listed.map(({ id, version, title }) => ({ id, version, title })), [
    { id: newer.id, version: 1, title: 'Newer' },
    { id: older.id, version: 1, title: 'Older' },
  ])
  assert.match(listed[0].savedAt, /^\d{4}-\d\d-\d\dT/)
})

test('answers someone else\'s prototype as one that doesn\'t exist', async () => {
  const { id } = await create(ada)
  const missing = await send('GET', `${api}/p${'a'.repeat(20)}`, { token: grace })
  const theirs = await send('GET', `${api}/${id}`, { token: grace })
  assert.equal(theirs.status, 404)
  assert.deepEqual(await theirs.json(), await missing.json())

  const saving = await send('PUT', `${api}/${id}`, { token: grace, body: hello('Not mine') })
  assert.equal(saving.status, 404)
  assert.equal((await (await send('GET', `${api}/${id}`, { token: ada })).json()).title, 'Hello')
})

test('refuses anyone without a token that\'s been made', async () => {
  for (const token of [undefined, 'not-a-token', `${ada}x`]) {
    for (const [method, url] of [['GET', api], ['POST', api]]) {
      const response = await send(method, url, { token, body: method === 'POST' ? hello() : undefined })
      assert.equal(response.status, 401, `${method} with ${token}`)
      assert.equal(response.headers.get('www-authenticate'), 'Bearer')
    }
  }
})

test('says what\'s wrong with a prototype it won\'t keep', async () => {
  const deep = JSON.parse(`${'{"a":'.repeat(MAX_DEPTH)}{}${'}'.repeat(MAX_DEPTH)}`)
  const refused = {
    '{"title": ': "It isn't JSON",
    '[1, 2]': "It isn't a JSON object",
    '"Hello"': "It isn't a JSON object",
    null: "It isn't a JSON object",
    [JSON.stringify(deep)]: `It's nested more than ${MAX_DEPTH} deep`,
    [JSON.stringify({ ...hello(), personas: Array(MAX_VALUES).fill('ada') })]: `It has more than ${MAX_VALUES} values. Make it smaller, perhaps as more than one prototype`,
  }
  for (const [body, error] of Object.entries(refused)) {
    const response = await send('POST', api, { token: ada, body })
    assert.equal(response.status, 422, body.slice(0, 20))
    assert.deepEqual(await response.json(), { errors: [error] })
  }
  const notText = await fetch(api, { method: 'POST', headers: { Authorization: `Bearer ${ada}`, 'Content-Type': 'application/json' }, body: new Uint8Array([0x7b, 0xff, 0x7d]) })
  assert.deepEqual(await notText.json(), { errors: ["It isn't text in UTF-8"] })
})

test('lets a prototype nest as deeply as it allows, for the schema to check', async () => {
  const deepest = `${'{"a":'.repeat(MAX_DEPTH - 1)}{}${'}'.repeat(MAX_DEPTH - 1)}`
  const { errors } = await (await send('POST', api, { token: ada, body: deepest })).json()
  assert.ok(errors.length > 0)
  assert.ok(errors.every(error => !error.includes('nested')), errors.join('\n'))
})

test('takes only JSON', async () => {
  const response = await send('POST', api, { token: ada, body: JSON.stringify(hello()), type: 'text/plain' })
  assert.equal(response.status, 415)
})

test('refuses a prototype bigger than it keeps, whether or not it says how big it is', async () => {
  const big = JSON.stringify({ title: 'x'.repeat(MAX_BYTES) })
  const told = await send('POST', api, { token: ada, body: big })
  assert.equal(told.status, 413)

  // Sent in pieces, without saying its length, so only reading it finds out.
  const untold = await new Promise((resolve, reject) => {
    const req = request(api, { method: 'POST', headers: { Authorization: `Bearer ${ada}`, 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' } }, resolve)
    req.on('error', reject)
    for (let sent = 0; sent <= MAX_BYTES; sent += 64 * 1024) req.write('x'.repeat(64 * 1024))
    req.end()
  })
  assert.equal(untold.statusCode, 413)
  const listed = await (await send('GET', api, { token: ada })).json()
  assert.ok(listed.every(({ title }) => !title?.startsWith('xxx')))
})

test('answers only the methods each address has', async () => {
  const { id } = await create(ada)
  for (const [method, url, allow] of [['PUT', api, 'GET, POST'], ['DELETE', api, 'GET, POST'], ['POST', `${api}/${id}`, 'GET, PUT'], ['DELETE', `${api}/${id}`, 'GET, PUT']]) {
    const response = await send(method, url, { token: ada })
    assert.equal(response.status, 405, `${method} ${url}`)
    assert.equal(response.headers.get('allow'), allow)
  }
})

test('has nothing at any other address under /api', async () => {
  for (const path of ['/api', '/api/', '/api/designers', '/api/prototypes/hello', `/api/prototypes/p${'a'.repeat(20)}/versions`]) {
    assert.equal((await send('GET', `${running.base}${path}`, { token: ada })).status, 404, path)
  }
})

test('every answer carries the security headers, and is never cached', async () => {
  const { id } = await create(ada)
  const responses = [
    await send('GET', api, { token: ada }),
    await send('GET', `${api}/${id}`, { token: ada }),
    await send('GET', api),
    await send('POST', api, { token: ada, body: '[]' }),
  ]
  for (const response of responses) {
    assert.equal(response.headers.get('cache-control'), 'no-store')
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(response.headers.get(name), value, name)
  }
})

test('the token tool refuses what isn\'t an email address, and makes nobody', async () => {
  const result = await runToken({ STORE: store }, 'not an address')
  assert.equal(result.code, 1)
  assert.match(result.stderr, /"not an address" isn't an email address/)
})

test('a designer can have more than one token, and either works', async () => {
  const again = (await runToken({ STORE: store }, 'ADA@example.gov.uk ')).token
  const { id } = await create(again)
  assert.equal((await send('GET', `${api}/${id}`, { token: ada })).status, 200)
})

test('keeps only a hash of each token, never the token', () => {
  const db = new DatabaseSync(storePath(store), { readOnly: true })
  const kept = JSON.stringify(db.prepare('SELECT * FROM tokens').all())
  db.close()
  assert.match(kept, /"hash":"[0-9a-f]{64}"/)
  assert.ok(!kept.includes(ada) && !kept.includes(grace))
})

test('refuses a prototype the schema refuses, with the schema\'s own errors, and keeps nothing', async () => {
  const app = JSON.parse(readFileSync(`${ROOT}node_modules/govuk-mobile-prototype-schema/prototypes/app.json`, 'utf8'))
  const arcade = JSON.parse(readFileSync(`${ROOT}node_modules/govuk-mobile-prototype-schema/prototypes/arcade.json`, 'utf8'))
  const before = (await (await send('GET', api, { token: ada })).json()).length
  const refused = {
    'against the schema': [{ ...hello(), start: 7 }, /^\/start: /],
    'a start naming no screen': [{ ...hello(), start: 'nowhere' }, /the prototype has no screen called "nowhere"/],
    'a custom component it hasn\'t got': [{ ...arcade, 'custom-components': {} }, /the prototype has no custom component called/],
    'a table at another version': [{ ...app, uses: { ...app.uses, councils: '9' } }, /^bank\/councils\.json: the prototype uses version 9/],
    'a table the bank hasn\'t got': [{ ...app, uses: { ...app.uses, weather: '0' } }, /There's no table called "weather" in the bank/],
  }
  for (const [what, [prototype, error]] of Object.entries(refused)) {
    const response = await send('POST', api, { token: ada, body: prototype })
    assert.equal(response.status, 422, what)
    assert.match((await response.json()).errors[0], error, what)
  }
  assert.equal((await (await send('GET', api, { token: ada })).json()).length, before)
  assert.equal((await send('POST', api, { token: ada, body: app })).status, 201, 'the schema\'s own example')
  assert.equal((await send('POST', api, { token: ada, body: arcade })).status, 201, 'and the one with a custom component')
})
