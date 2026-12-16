// A designer's prototypes through the API, as their agent sees them: with a
// token made by `npm run token`, against the server as `npm start` runs it.
// A prototype is started in the designer's account, and changed by editing
// its draft (tests/draft.test.js), never sent whole.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { SECURITY_HEADERS } from '../src/adapters/http.js'
import { MAX_DEPTH, MAX_VALUES } from '../src/domain/prototype.js'
import { storePath } from '../src/adapters/sqlite.js'
import { startPrototype } from './helpers/prototypes.js'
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

const EMAILS = () => ({ [ada]: 'ada@example.gov.uk', [grace]: 'grace@example.gov.uk' })

/** Starts a prototype for the designer whose token is `token`, as they would in their account. */
async function create(token, prototype = hello()) {
  return { id: startPrototype(store, EMAILS()[token] ?? 'ada@example.gov.uk', prototype) }
}

/** Replaces the whole of a prototype's draft with `text`, as an agent can, a piece at a time. */
async function draft(token, id, text) {
  await send('DELETE', `${api}/${id}/draft`, { token })
  const latest = await (await send('GET', `${api}/${id}`, { token })).text()
  return send('POST', `${api}/${id}/draft/replace`, { token, body: { old: latest, new: text } })
}

test('gives back a prototype\'s latest version, exactly as it was kept, under an id the server made', async () => {
  const text = `{"version":"0",  "id":"hello", "title":"Spaced",   "start":"hello", "screens":${JSON.stringify(hello().screens)}}\n`
  const { id } = await create(ada, text)
  assert.match(id, /^p[a-z2-7]{20}$/)
  const response = await send('GET', `${api}/${id}`, { token: ada })
  assert.equal(response.status, 200)
  assert.equal(await response.text(), text)
})

test('an agent can\'t start a prototype, save one whole, or check one whole: each says how to work now, and nothing is kept', async () => {
  const { id } = await create(ada)
  const before = await (await send('GET', api, { token: ada })).json()
  const gone = [
    [await send('POST', api, { token: ada, body: hello('Sent whole') }), 'Prototypes are started in the designer\'s account, not through the API. Ask the designer to start one, at /account/prototypes/new, and to give you the link it gives them. Then edit its draft, as /agents.md says'],
    [await send('PUT', `${api}/${id}`, { token: ada, body: hello('Sent whole') }), 'A prototype isn\'t saved whole any more. Edit its draft, at /api/prototypes/<id>/draft, then save it, with POST /api/prototypes/<id>/draft/save, as /agents.md says'],
    [await send('POST', `${running.base}/api/check`, { token: ada, body: hello() }), 'There\'s no checking a whole prototype any more. Each edit to a prototype\'s draft answers what the checks say of it, as /agents.md says'],
  ]
  for (const [response, why] of gone) {
    assert.equal(response.status, 410, why)
    assert.deepEqual(await response.json(), { errors: [why] })
  }
  assert.deepEqual(await (await send('GET', api, { token: ada })).json(), before)
  assert.equal((await (await send('GET', `${api}/${id}`, { token: ada })).json()).title, 'Hello')
})

test('lists a designer\'s prototypes, most recently saved first, and only theirs', async () => {
  const older = await create(grace, hello('Older'))
  await new Promise(resolve => setTimeout(resolve, 5))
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
})

test('refuses anyone without a token that\'s been made', async () => {
  const { id } = await create(ada)
  for (const token of [undefined, 'not-a-token', `${ada}x`]) {
    for (const [method, url] of [['GET', api], ['GET', `${api}/${id}/draft`], ['POST', `${api}/${id}/draft/save`]]) {
      const response = await send(method, url, { token })
      assert.equal(response.status, 401, `${method} with ${token}`)
      assert.equal(response.headers.get('www-authenticate'), 'Bearer')
    }
  }
})

test('says what\'s wrong with a draft it won\'t save, and saves nothing', async () => {
  const { id } = await create(ada)
  const deep = JSON.parse(`${'{"a":'.repeat(MAX_DEPTH)}{}${'}'.repeat(MAX_DEPTH)}`)
  const refused = {
    '{"title": ': "It isn't JSON",
    '[1, 2]': "It isn't a JSON object",
    '"Hello"': "It isn't a JSON object",
    null: "It isn't a JSON object",
    [JSON.stringify(deep)]: `It's nested more than ${MAX_DEPTH} deep`,
  }
  for (const [text, error] of Object.entries(refused)) {
    const edited = await draft(ada, id, text)
    assert.equal(edited.status, 200, text.slice(0, 20))
    assert.deepEqual((await edited.json()).errors, [error], text.slice(0, 20))
    const saved = await send('POST', `${api}/${id}/draft/save`, { token: ada })
    assert.equal(saved.status, 422, text.slice(0, 20))
    assert.deepEqual(await saved.json(), { errors: [error] })
  }
  assert.equal((await (await send('GET', `${api}/${id}`, { token: ada })).json()).title, 'Hello')
})

test('a prototype may have so many values, and no more', async () => {
  const { id } = await create(ada, { ...hello(), personas: [] })
  const edited = await send('POST', `${api}/${id}/draft/replace`, { token: ada, body: { old: '"personas":[]', new: `"personas":[${Array(MAX_VALUES).fill('1').join(',')}]` } })
  assert.deepEqual((await edited.json()).errors, [`It has more than ${MAX_VALUES} values. Make it smaller, perhaps as more than one prototype`])
})

test('lets a draft nest as deeply as it allows, for the schema to check', async () => {
  const { id } = await create(ada)
  const deepest = `${'{"a":'.repeat(MAX_DEPTH - 1)}{}${'}'.repeat(MAX_DEPTH - 1)}`
  const { errors } = await (await draft(ada, id, deepest)).json()
  assert.ok(errors.length > 0)
  assert.ok(errors.every(error => !error.includes('nested')), errors.join('\n'))
})

test('an edit must be text in UTF-8', async () => {
  const { id } = await create(ada)
  const notText = await fetch(`${api}/${id}/draft/replace`, { method: 'POST', headers: { Authorization: `Bearer ${ada}`, 'Content-Type': 'application/json' }, body: new Uint8Array([0x7b, 0xff, 0x7d]) })
  assert.equal(notText.status, 422)
  assert.deepEqual(await notText.json(), { errors: ["It isn't text in UTF-8"] })
})

test('refuses an edit bigger than it takes, whether or not it says how big it is', async () => {
  const { id } = await create(ada)
  // Sent in pieces, without saying its length, so only reading it finds out.
  const untold = await new Promise((resolve, reject) => {
    const req = request(`${api}/${id}/draft/insert`, { method: 'POST', headers: { Authorization: `Bearer ${ada}`, 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' } }, resolve)
    req.on('error', reject)
    for (let sent = 0; sent <= 128 * 1024; sent += 16 * 1024) req.write('x'.repeat(16 * 1024))
    req.end()
  })
  assert.equal(untold.statusCode, 413)
  assert.doesNotMatch(await (await send('GET', `${api}/${id}/draft`, { token: ada })).text(), /xxx/)
})

test('answers only the methods each address has', async () => {
  const { id } = await create(ada)
  for (const [method, url, allow] of [['PUT', api, 'GET, POST'], ['DELETE', api, 'GET, POST'], ['POST', `${api}/${id}`, 'GET, PUT'], ['DELETE', `${api}/${id}`, 'GET, PUT'], ['GET', `${api}/${id}/draft/save`, 'POST']]) {
    const response = await send(method, url, { token: ada })
    assert.equal(response.status, 405, `${method} ${url}`)
    assert.equal(response.headers.get('allow'), allow)
  }
})

test('has nothing at any other address under /api', async () => {
  for (const path of ['/api', '/api/', '/api/designers', '/api/prototypes/hello', `/api/prototypes/p${'a'.repeat(20)}/versions`, `/api/prototypes/p${'a'.repeat(20)}/draft/undo`, '/api/check/more']) {
    assert.equal((await send('GET', `${running.base}${path}`, { token: ada })).status, 404, path)
  }
})

test('every answer carries the security headers, and is never cached', async () => {
  const { id } = await create(ada)
  const responses = [
    await send('GET', api, { token: ada }),
    await send('GET', `${api}/${id}`, { token: ada }),
    await send('GET', `${api}/${id}/draft`, { token: ada }),
    await send('POST', `${api}/${id}/draft/replace`, { token: ada, body: { old: 'Hello', new: 'Hi' } }),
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
  const { id } = await create(ada)
  assert.equal((await send('GET', `${api}/${id}`, { token: again })).status, 200)
})

test('keeps only a hash of each token, never the token', () => {
  const db = new DatabaseSync(storePath(store), { readOnly: true })
  const kept = JSON.stringify(db.prepare('SELECT * FROM tokens').all())
  db.close()
  assert.match(kept, /"hash":"[0-9a-f]{64}"/)
  assert.ok(!kept.includes(ada) && !kept.includes(grace))
})

test('refuses to save a draft the schema refuses, with the schema\'s own errors, and saves nothing', async () => {
  const template = name => readFileSync(`${ROOT}templates/${name}.json`, 'utf8')
  // A screen with a custom component of the prototype's own, written as a
  // template is, so a line of it can be replaced.
  const custom = JSON.stringify({
    ...hello(),
    screens: { hello: { components: [{ type: 'custom', component: 'badge' }] } },
    'custom-components': { badge: { html: '<p>A badge</p>' } },
  }, null, 2)
  const refused = [
    ['against the schema', hello(), '"start":"hello"', '"start":7', /^\/start: /],
    ['a start naming no screen', hello(), '"start":"hello"', '"start":"nowhere"', /the prototype has no screen called "nowhere"/],
    ['a custom component it hasn\'t got', custom, '"custom-components": {\n    "badge": {', '"custom-components": {\n    "another": {', /the prototype has no custom component called/],
    ['a table at another version', template('app'), '"uses": {"councils": "0"}', '"uses": {"councils": "9"}', /^bank\/councils\.json: the prototype uses version 9/],
    ['a table the bank hasn\'t got', template('app'), '"uses": {"councils": "0"}', '"uses": {"councils": "0", "weather": "0"}', /There's no table called "weather" in the bank/],
  ]
  for (const [what, prototype, old, replacement, error] of refused) {
    const { id } = await create(ada, prototype)
    const edited = await send('POST', `${api}/${id}/draft/replace`, { token: ada, body: { old, new: replacement } })
    assert.equal(edited.status, 200, what)
    const saved = await send('POST', `${api}/${id}/draft/save`, { token: ada })
    assert.equal(saved.status, 422, what)
    assert.match((await saved.json()).errors[0], error, what)
    const [listed] = (await (await send('GET', api, { token: ada })).json()).filter(each => each.id === id)
    assert.equal(listed.version, 1, what)
  }
})
