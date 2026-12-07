// Checking a prototype without saving it, as a designer's agent does while
// it builds one: with the designer's token, against the server as
// `npm start` runs it.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MAX_BYTES } from '../src/domain/prototype.js'
import { ROOT, removeStore, runToken, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let token

before(async () => {
  token = (await runToken({ STORE: store }, 'ada@example.gov.uk')).token
  running = await startServer({ STORE: store })
})

after(() => {
  running.stop()
  removeStore(store)
})

const app = readFileSync(`${ROOT}templates/app.json`, 'utf8')
const broken = JSON.stringify({ version: '0', id: 'hello', title: 'Hello', start: 'nowhere', screens: { hello: { components: [{ type: 'text', text: 'Hello' }] } } })

function send(path, { method = 'POST', body, auth = token, type = 'application/json' } = {}) {
  const headers = {}
  if (auth) headers.Authorization = `Bearer ${auth}`
  if (body !== undefined) headers['Content-Type'] = type
  return fetch(`${running.base}${path}`, { method, headers, body })
}

test('a prototype that passes is answered with no errors', async () => {
  const response = await send('/api/check', { body: app })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { errors: [] })
})

test('one that doesn\'t is answered with the errors a save would give', async () => {
  const checked = await send('/api/check', { body: broken })
  const saving = await send('/api/prototypes', { body: broken })
  assert.equal(checked.status, 422)
  const { errors } = await checked.json()
  assert.match(errors[0], /the prototype has no screen called "nowhere"/)
  assert.deepEqual(errors, (await saving.json()).errors)
})

test('nothing checked is kept', async () => {
  await send('/api/check', { body: app })
  await send('/api/check', { body: broken })
  assert.deepEqual(await (await send('/api/prototypes', { method: 'GET' })).json(), [])
})

test('it needs a token, as saving does', async () => {
  for (const auth of [null, 'not-a-token']) {
    const response = await send('/api/check', { body: app, auth })
    assert.equal(response.status, 401, String(auth))
    assert.equal(response.headers.get('www-authenticate'), 'Bearer')
  }
})

test('it takes only JSON, no bigger than a prototype may be, and only by POST', async () => {
  assert.equal((await send('/api/check', { body: app, type: 'text/plain' })).status, 415)
  assert.equal((await send('/api/check', { body: JSON.stringify({ title: 'x'.repeat(MAX_BYTES) }) })).status, 413)
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const response = await send('/api/check', { method })
    assert.equal(response.status, 405, method)
    assert.equal(response.headers.get('allow'), 'POST')
  }
  assert.equal((await send('/api/check/more')).status, 404)
})
