// Sharing from the Build page, against the server as `npm start` runs it:
// its Share button makes an invitation, as the account's form to invite
// people does, and is shown its link, once.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, runToken, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let base
const ada = {}
const bob = {}
const admin = {}

before(async () => {
  ada.token = (await runToken({ STORE: store }, 'ada@dsit.gov.uk')).token
  running = await startServer({ STORE: store, ADMINS: 'admin@dsit.gov.uk', NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  base = running.base
  ada.cookie = await signIn(running, 'ada@dsit.gov.uk')
  bob.cookie = await signIn(running, 'bob@dsit.gov.uk')
  admin.cookie = await signIn(running, 'admin@dsit.gov.uk')
})

after(() => {
  running.stop()
  removeStore(store)
})

/** A new prototype of Ada's: its id. */
const fresh = () => startPrototype(store, 'ada@dsit.gov.uk', readFileSync(`${ROOT}templates/empty-screen.json`, 'utf8'))

/** Asks for a link, as the Build page's Share button does: with the site's Origin and a session. */
const share = (id, { who = ada, origin = base, method = 'POST' } = {}) => fetch(`${base}/build/${id}/invitations`, {
  method,
  headers: { ...(origin ? { Origin: origin } : {}), ...(who ? { Cookie: who.cookie } : {}) },
})

/** The prototype's invitations, as its designer's agent lists them. */
const invitations = async id => (await fetch(`${base}/api/prototypes/${id}/invitations`, { headers: { Authorization: `Bearer ${ada.token}` } })).json()

test('the designer is given a new invitation\'s link, which opens the prototype, and is listed with the others', async () => {
  const id = fresh()
  const response = await share(id)
  assert.equal(response.status, 201)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const { url, invitation } = await response.json()
  const key = new URL(url).searchParams.get('prototype')
  assert.equal(url, `${base}/viewer/?prototype=${key}`)
  assert.equal(invitation.label, null)
  assert.equal('endsAt' in invitation, false)
  assert.equal(invitation.live, true)

  // It opens the prototype, to anyone, as any invitation does.
  assert.equal((await fetch(`${base}/prototypes/${key}.json`)).status, 200)
  assert.deepEqual((await invitations(id)).map(each => each.id), [invitation.id])

  // Each press makes another, so each can be withdrawn by itself.
  const again = await (await share(id)).json()
  assert.notEqual(again.url, url)
  assert.equal((await invitations(id)).length, 2)
})

test('an admin may share any designer\'s prototype, as they may invite people to it in the account', async () => {
  const id = fresh()
  assert.equal((await share(id, { who: admin })).status, 201)
  assert.equal((await invitations(id)).length, 1)
})

test('a link is made only from this site, for someone who may open the prototype', async () => {
  const id = fresh()
  for (const origin of [null, 'https://elsewhere.example', 'null']) {
    const response = await share(id, { origin })
    assert.equal(response.status, 403, String(origin))
    assert.deepEqual(await response.json(), { errors: ['This site takes invitations only from its own pages'] })
  }
  for (const who of [null, bob]) {
    const response = await share(id, { who })
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), { errors: ['There\'s no such prototype of yours'] })
  }
  assert.equal((await share('paaaaaaaaaaaaaaaaaaaa')).status, 404)
  assert.deepEqual(await invitations(id), [])
})

test('a link is made only with POST', async () => {
  const response = await share(fresh(), { method: 'GET' })
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('allow'), 'POST')
})
