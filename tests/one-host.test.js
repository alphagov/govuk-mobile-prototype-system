// The site is served at one address, ORIGIN's. A request sent with another
// spelling of its host, such as one with a dot after gov.uk, which a
// browser treats as another site, so its forms would be refused, or with
// another host altogether, is sent to the same path on ORIGIN, before
// anything else is done. Against the server as `npm start` runs it, with
// ORIGIN set, as it's hosted.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { SECURITY_HEADERS } from '../src/adapters/http.js'
import { removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
const ORIGIN = 'https://prototypes.example.gov.uk'
let running

before(async () => {
  running = await startServer({ STORE: store, ORIGIN })
})

after(() => {
  running.stop()
  removeStore(store)
})

/** Sends a request with this Host, as fetch can't. Returns its status and headers. */
const sent = (path, host, { method = 'GET', body } = {}) => new Promise((resolve, reject) => {
  const asked = request(`${running.base}${path}`, { method, headers: { Host: host, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded', Origin: ORIGIN } : {}) } }, response => {
    response.resume()
    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers }))
  })
  asked.on('error', reject)
  asked.end(body)
})

test('a request with a dot after the host goes to the same path and query on ORIGIN, with a 308', async () => {
  const { status, headers } = await sent('/sign-in/?from=email', 'prototypes.example.gov.uk.')
  assert.equal(status, 308)
  assert.equal(headers.location, `${ORIGIN}/sign-in/?from=email`)
  assert.equal(headers['cache-control'], 'no-store')
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(headers[name.toLowerCase()], value, name)
})

test('so does one with another host altogether, and a form sent to it does nothing, as a 308 keeps it a POST', async () => {
  assert.deepEqual(
    [await sent('/viewer/?prototype=app', 'somewhere-else.example.com'), await sent('/', 'prototypes.example.gov.uk:8080')].map(({ status, headers }) => [status, headers.location]),
    [[308, `${ORIGIN}/viewer/?prototype=app`], [308, `${ORIGIN}/`]],
  )
  const posted = await sent('/sign-in/', 'prototypes.example.gov.uk.', { method: 'POST', body: 'email=someone%40dsit.gov.uk' })
  assert.equal(posted.status, 308)
  assert.equal(posted.headers.location, `${ORIGIN}/sign-in/`)
})

test('ORIGIN\'s own host is served, however it\'s capitalised', async () => {
  for (const host of ['prototypes.example.gov.uk', 'Prototypes.Example.GOV.UK']) {
    const { status, headers } = await sent('/', host)
    assert.equal(status, 200, host)
    assert.equal(headers.location, undefined)
  }
})

test('/health answers whatever the host, as the load balancer asks it by the task\'s own address', async () => {
  assert.equal((await sent('/health', '10.0.1.23:8002')).status, 200)
})

test('an address not written the plain way is refused first, whatever the host', async () => {
  assert.equal((await sent('//sign-in/', 'prototypes.example.gov.uk.')).status, 400)
})
