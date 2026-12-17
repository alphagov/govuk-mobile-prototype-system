// Inviting people to see a prototype, as a designer's agent does it and as
// the viewer opens the link: against the server as `npm start` runs
// it, with tokens from `npm run token`.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { startPrototype } from './helpers/prototypes.js'
import { removeStore, runToken, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let base
let ada
let grace

before(async () => {
  ada = (await runToken({ STORE: store }, 'ada@example.gov.uk')).token
  grace = (await runToken({ STORE: store }, 'grace@example.gov.uk')).token
  running = await startServer({ STORE: store })
  base = running.base
})

after(() => {
  running.stop()
  removeStore(store)
})

const prototype = title => ({ version: '0', id: 'hello', title, start: 'home', screens: { home: { components: [{ type: 'text', text: title }] } } })

function call(method, path, token, body) {
  const headers = { Authorization: `Bearer ${token}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return fetch(`${base}/api/prototypes${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
}

async function saved(token, title = 'Hello') {
  return startPrototype(store, { [ada]: 'ada@example.gov.uk', [grace]: 'grace@example.gov.uk' }[token], prototype(title))
}

async function invitation(token, id, asked = {}) {
  const response = await call('POST', `/${id}/invitations`, token, asked)
  assert.equal(response.status, 201)
  return response.json()
}

/** An invitation's key, from its link. */
function keyOf(url) {
  return new URL(url).searchParams.get('prototype')
}

/** What the viewer gets for an invitation's key: the prototype, from where it loads it. */
function guest(key) {
  return fetch(`${base}/prototypes/${key}.json`)
}

const madeUp = `k${'a'.repeat(52)}`

test('makes an invitation, with its link, which the list gives again, as it belongs to the prototype', async () => {
  const id = await saved(ada)
  const made = await invitation(ada, id, { label: 'Research, 3 December' })
  assert.match(made.url, new RegExp(`^${base}/viewer/\\?prototype=k[a-z2-7]{52}$`))
  assert.match(made.invitation.id, /^i[a-z2-7]{16}$/)
  assert.deepEqual({ ...made.invitation, id: undefined, createdAt: undefined }, {
    id: undefined, createdAt: undefined, label: 'Research, 3 December', withdrawnAt: null, live: true, url: made.url,
  })

  const listed = await (await call('GET', `/${id}/invitations`, ada)).json()
  assert.deepEqual(listed, [made.invitation])
})

test('a withdrawn invitation\'s link isn\'t given', async () => {
  const id = await saved(ada)
  const made = await invitation(ada, id)
  const withdrawn = await (await call('DELETE', `/${id}/invitations/${made.invitation.id}`, ada)).json()
  assert.equal(withdrawn.url, null)
  const listed = await (await call('GET', `/${id}/invitations`, ada)).json()
  assert.deepEqual(listed.map(({ live, url }) => ({ live, url })), [{ live: false, url: null }])
  assert.ok(!JSON.stringify(listed).includes(keyOf(made.url)))
})

test('an invitation made before its key was kept still opens the prototype, but its link can\'t be given', async () => {
  const id = await saved(ada)
  const made = await invitation(ada, id, { label: 'Older' })
  const db = new DatabaseSync(storePath(store))
  db.prepare('UPDATE invitations SET key = NULL WHERE id = ?').run(made.invitation.id)
  db.close()
  assert.equal((await guest(keyOf(made.url))).status, 200)
  const listed = await (await call('GET', `/${id}/invitations`, ada)).json()
  assert.deepEqual(listed.map(({ label, live, url }) => ({ label, live, url })), [{ label: 'Older', live: true, url: null }])
})

test('the link opens the prototype in the viewer, for anyone, without an account', async () => {
  const id = await saved(ada, 'For research')
  const { url } = await invitation(ada, id)
  assert.match(url, new RegExp(`^${base}/viewer/\\?prototype=k[a-z2-7]{52}$`))
  assert.equal((await fetch(url)).status, 200)

  const seen = await guest(keyOf(url))
  assert.equal(seen.status, 200)
  assert.equal(seen.headers.get('cache-control'), 'no-store')
  assert.equal(seen.headers.get('set-cookie'), null)
  assert.equal((await seen.json()).title, 'For research')
})

test('each invitation has a key of its own', async () => {
  const id = await saved(ada)
  const first = keyOf((await invitation(ada, id)).url)
  const second = keyOf((await invitation(ada, id)).url)
  assert.notEqual(first, second)
  assert.ok(!first.includes(id) && !second.includes(id), 'the prototype\'s id isn\'t in its links')
})

test('people invited see the latest version as it\'s saved, never the draft', async () => {
  const id = await saved(ada, 'First')
  const key = keyOf((await invitation(ada, id)).url)
  await call('POST', `/${id}/draft/replace`, ada, { old: '"title":"First"', new: '"title":"Second"' })
  assert.equal((await (await guest(key)).json()).title, 'First')
  assert.equal((await call('POST', `/${id}/draft/save`, ada)).status, 200)
  assert.equal((await (await guest(key)).json()).title, 'Second')
})

test('nobody sees a designer\'s prototype without an invitation\'s key', async () => {
  const id = await saved(ada)
  assert.equal((await fetch(`${base}/prototypes/${id}.json`)).status, 404, 'by its id')
  assert.equal((await fetch(`${base}/prototypes/${id}.json`, { headers: { Authorization: `Bearer ${ada}` } })).status, 404, 'by its id, with the designer\'s token')
  assert.equal((await guest(madeUp)).status, 404, 'a made-up key')
  const key = keyOf((await invitation(ada, id)).url)
  assert.equal((await guest(key.toUpperCase())).status, 404, 'a key changed')
  assert.equal((await guest(key.slice(0, -1))).status, 404, 'a key cut short')
})

test('withdrawing an invitation shuts people out at once', async () => {
  const id = await saved(ada)
  const made = await invitation(ada, id)
  const key = keyOf(made.url)
  assert.equal((await guest(key)).status, 200)

  const response = await call('DELETE', `/${id}/invitations/${made.invitation.id}`, ada)
  assert.equal(response.status, 200)
  const withdrawn = await response.json()
  assert.equal(withdrawn.live, false)
  assert.match(withdrawn.withdrawnAt, /^\d{4}-/)
  assert.equal((await guest(key)).status, 404)

  const twice = await (await call('DELETE', `/${id}/invitations/${made.invitation.id}`, ada)).json()
  assert.equal(twice.withdrawnAt, withdrawn.withdrawnAt, 'withdrawing again changes nothing')
})

test('an invitation can\'t be given an end: asking for one is refused, saying what to do instead', async () => {
  const id = await saved(ada)
  for (const endsAt of ['2027-01-01T00:00:00Z', null]) {
    const response = await call('POST', `/${id}/invitations`, ada, { label: 'Research', endsAt })
    assert.equal(response.status, 422)
    assert.deepEqual(await response.json(), { errors: ['An invitation no longer has an end. Leave out endsAt, and withdraw the invitation when people should stop seeing the prototype'] })
  }
  assert.deepEqual(await (await call('GET', `/${id}/invitations`, ada)).json(), [])
})

test('an invitation given an end before they were taken out still ends then', async () => {
  const id = await saved(ada)
  const ended = await invitation(ada, id, { label: 'Ended' })
  const ending = await invitation(ada, id, { label: 'Ending' })
  const db = new DatabaseSync(storePath(store))
  db.prepare('UPDATE invitations SET ends_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), ended.invitation.id)
  db.prepare('UPDATE invitations SET ends_at = ? WHERE id = ?').run(new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), ending.invitation.id)
  db.close()
  assert.equal((await guest(keyOf(ended.url))).status, 404)
  assert.equal((await guest(keyOf(ending.url))).status, 200)
  const listed = await (await call('GET', `/${id}/invitations`, ada)).json()
  assert.deepEqual(listed.map(({ label, live, url }) => ({ label, live, url })), [{ label: 'Ending', live: true, url: ending.url }, { label: 'Ended', live: false, url: null }])
})

test('withdrawing one invitation leaves the others open', async () => {
  const id = await saved(ada)
  const first = await invitation(ada, id, { label: 'Team' })
  const second = await invitation(ada, id, { label: 'Research' })
  await call('DELETE', `/${id}/invitations/${first.invitation.id}`, ada)
  assert.equal((await guest(keyOf(first.url))).status, 404)
  assert.equal((await guest(keyOf(second.url))).status, 200)
  const listed = await (await call('GET', `/${id}/invitations`, ada)).json()
  assert.deepEqual(listed.map(({ label, live }) => ({ label, live })), [{ label: 'Research', live: true }, { label: 'Team', live: false }])
})

test('only a prototype\'s designer can invite people to it, list or withdraw its invitations', async () => {
  const id = await saved(ada)
  const made = await invitation(ada, id)
  assert.equal((await call('POST', `/${id}/invitations`, grace, {})).status, 404)
  assert.equal((await call('GET', `/${id}/invitations`, grace)).status, 404)
  assert.equal((await call('DELETE', `/${id}/invitations/${made.invitation.id}`, grace)).status, 404)
  assert.equal((await guest(keyOf(made.url))).status, 200, 'still open')

  const theirs = await saved(grace)
  assert.equal((await call('DELETE', `/${theirs}/invitations/${made.invitation.id}`, grace)).status, 404, 'an invitation to another prototype')
  assert.equal((await call('POST', `/${id}/invitations`, 'not-a-token', {})).status, 401)
})

test('says what\'s wrong with an invitation it won\'t make', async () => {
  const id = await saved(ada)
  for (const asked of [{ label: 'x'.repeat(101) }, { endsAt: 'next week' }, { colour: 'blue' }, []]) {
    const response = await call('POST', `/${id}/invitations`, ada, asked)
    assert.equal(response.status, 422, JSON.stringify(asked))
    assert.ok((await response.json()).errors.length > 0)
  }
  const notJson = await fetch(`${base}/api/prototypes/${id}/invitations`, { method: 'POST', headers: { Authorization: `Bearer ${ada}`, 'Content-Type': 'application/json' }, body: '{' })
  assert.deepEqual(await notJson.json(), { errors: ["It isn't JSON"] })
  const tooBig = await call('POST', `/${id}/invitations`, ada, { label: 'x'.repeat(5000) })
  assert.equal(tooBig.status, 413)
  assert.deepEqual(await (await call('GET', `/${id}/invitations`, ada)).json(), [])
})

test('keeps each invitation\'s key, so its link can be shown again, and finds it by its hash', async () => {
  const id = await saved(ada)
  const key = keyOf((await invitation(ada, id)).url)
  const db = new DatabaseSync(storePath(store), { readOnly: true })
  const kept = db.prepare('SELECT key, hash FROM invitations WHERE prototype = ?').get(id)
  db.close()
  assert.equal(kept.key, key)
  assert.match(kept.hash, /^[0-9a-f]{64}$/)
  assert.notEqual(kept.hash, key)
})

test('answers nothing but a prototype at /prototypes/, and only to GET', async () => {
  for (const path of ['/prototypes/', `/prototypes/${madeUp}`, `/prototypes/${madeUp}.json/more`, '/invitations/anything']) {
    assert.equal((await fetch(`${base}${path}`)).status, 404, path)
  }
  const id = await saved(ada)
  const key = keyOf((await invitation(ada, id)).url)
  assert.equal((await fetch(`${base}/prototypes/${key}.json`, { method: 'POST' })).status, 405)
})

test('served at another address, links start with it', async () => {
  const elsewhere = await startServer({ STORE: store, ORIGIN: 'https://prototypes.example.gov.uk/' })
  try {
    const id = await saved(ada)
    const response = await fetch(`${elsewhere.base}/api/prototypes/${id}/invitations`, { method: 'POST', headers: { Authorization: `Bearer ${ada}`, 'Content-Type': 'application/json' }, body: '{}' })
    const { url } = await response.json()
    assert.match(url, /^https:\/\/prototypes\.example\.gov\.uk\/viewer\/\?prototype=k[a-z2-7]{52}$/)
  } finally {
    elsewhere.stop()
  }
})
