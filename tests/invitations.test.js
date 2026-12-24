// Inviting people to see a prototype, through the use cases the account's
// pages and the Build page's Share button call, and as the viewer opens the
// link, against the server as `npm start` runs it. The pages themselves are
// in account-prototypes.test.js, and Share in build-share.test.js.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { invite, listInvitations, withdraw } from '../src/use-cases/invitations.js'
import { onStore, startPrototype, useTool } from './helpers/prototypes.js'
import { removeStore, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let base
const ada = 'ada@dsit.gov.uk'
const grace = 'grace@dsit.gov.uk'

before(async () => {
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  base = running.base
})

after(() => {
  running.stop()
  removeStore(store)
})

const prototype = title => ({ version: '0', id: 'hello', title, start: 'home', screens: { home: { components: [{ type: 'text', text: title }] } } })

const saved = (email, title = 'Hello') => startPrototype(store, email, prototype(title))

/** Calls a use case with the designer `email`, whose links are only their keys. */
const as = (email, useCase, ...asked) => onStore(store, email, (designer, ports) => useCase(designer, ...asked, ports))
const invitation = (email, id, asked = {}) => as(email, invite, id, asked).invitation
const list = id => as(ada, listInvitations, id).invitations

/** What the viewer gets for an invitation's key: the prototype, from where it loads it. */
function guest(key) {
  return fetch(`${base}/prototypes/${key}.json`)
}

const madeUp = `k${'a'.repeat(52)}`

test('makes an invitation, with its link, which the list gives again, as it belongs to the prototype', async () => {
  const id = saved(ada)
  const made = invitation(ada, id, { label: 'Research, 3 December' })
  assert.match(made.url, /^k[a-z2-7]{52}$/)
  assert.match(made.id, /^i[a-z2-7]{16}$/)
  assert.deepEqual({ ...made, id: undefined, createdAt: undefined }, {
    id: undefined, createdAt: undefined, label: 'Research, 3 December', withdrawnAt: null, live: true, url: made.url,
  })

  assert.deepEqual(list(id), [made])
})

test('a withdrawn invitation\'s link isn\'t given', async () => {
  const id = saved(ada)
  const made = invitation(ada, id)
  const withdrawn = as(ada, withdraw, id, made.id).withdrawn
  assert.equal(withdrawn.url, null)
  const listed = list(id)
  assert.deepEqual(listed.map(({ live, url }) => ({ live, url })), [{ live: false, url: null }])
  assert.ok(!JSON.stringify(listed).includes(made.url))
})

test('an invitation made before its key was kept still opens the prototype, but its link can\'t be given', async () => {
  const id = saved(ada)
  const made = invitation(ada, id, { label: 'Older' })
  const db = new DatabaseSync(storePath(store))
  db.prepare('UPDATE invitations SET key = NULL WHERE id = ?').run(made.id)
  db.close()
  assert.equal((await guest(made.url)).status, 200)
  const listed = list(id)
  assert.deepEqual(listed.map(({ label, live, url }) => ({ label, live, url })), [{ label: 'Older', live: true, url: null }])
})

test('the link opens the prototype in the viewer, for anyone, without an account', async () => {
  const id = saved(ada, 'For research')
  const key = invitation(ada, id).url
  assert.equal((await fetch(`${base}/viewer/?prototype=${key}`)).status, 200)

  const seen = await guest(key)
  assert.equal(seen.status, 200)
  assert.equal(seen.headers.get('cache-control'), 'no-store')
  assert.equal(seen.headers.get('set-cookie'), null)
  assert.equal((await seen.json()).title, 'For research')
})

test('each invitation has a key of its own', async () => {
  const id = saved(ada)
  const first = invitation(ada, id).url
  const second = invitation(ada, id).url
  assert.notEqual(first, second)
  assert.ok(!first.includes(id) && !second.includes(id), 'the prototype\'s id isn\'t in its links')
})

test('people invited see the latest version as it\'s saved, never the draft', async () => {
  const id = saved(ada, 'First')
  const key = invitation(ada, id).url
  assert.equal(useTool(store, ada, id, 'replace_text', { old: '"title":"First"', new: '"title":"Second"' }).isError, false)
  assert.equal((await (await guest(key)).json()).title, 'First')
  assert.equal(useTool(store, ada, id, 'save_draft').isError, false)
  assert.equal((await (await guest(key)).json()).title, 'Second')
})

test('nobody sees a designer\'s prototype without an invitation\'s key', async () => {
  const id = saved(ada)
  assert.equal((await fetch(`${base}/prototypes/${id}.json`)).status, 404, 'by its id')
  assert.equal((await fetch(`${base}/prototypes/${id}.json`, { headers: { Cookie: await signIn(running, grace) } })).status, 404, 'by its id, to another designer')
  assert.equal((await guest(madeUp)).status, 404, 'a made-up key')
  const key = invitation(ada, id).url
  assert.equal((await guest(key.toUpperCase())).status, 404, 'a key changed')
  assert.equal((await guest(key.slice(0, -1))).status, 404, 'a key cut short')
})

test('withdrawing an invitation shuts people out at once', async () => {
  const id = saved(ada)
  const made = invitation(ada, id)
  const key = (made.url)
  assert.equal((await guest(key)).status, 200)

  const { withdrawn } = as(ada, withdraw, id, made.id)
  assert.equal(withdrawn.live, false)
  assert.match(withdrawn.withdrawnAt, /^\d{4}-/)
  assert.equal((await guest(key)).status, 404)

  const twice = as(ada, withdraw, id, made.id).withdrawn
  assert.equal(twice.withdrawnAt, withdrawn.withdrawnAt, 'withdrawing again changes nothing')
})

test('an invitation given an end before they were taken out still ends then', async () => {
  const id = saved(ada)
  const ended = invitation(ada, id, { label: 'Ended' })
  const ending = invitation(ada, id, { label: 'Ending' })
  const db = new DatabaseSync(storePath(store))
  db.prepare('UPDATE invitations SET ends_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), ended.id)
  db.prepare('UPDATE invitations SET ends_at = ? WHERE id = ?').run(new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), ending.id)
  db.close()
  assert.equal((await guest(ended.url)).status, 404)
  assert.equal((await guest(ending.url)).status, 200)
  const listed = list(id)
  assert.deepEqual(listed.map(({ label, live, url }) => ({ label, live, url })), [{ label: 'Ending', live: true, url: ending.url }, { label: 'Ended', live: false, url: null }])
})

test('withdrawing one invitation leaves the others open', async () => {
  const id = saved(ada)
  const first = invitation(ada, id, { label: 'Team' })
  const second = invitation(ada, id, { label: 'Research' })
  as(ada, withdraw, id, first.id)
  assert.equal((await guest(first.url)).status, 404)
  assert.equal((await guest(second.url)).status, 200)
  const listed = list(id)
  assert.deepEqual(listed.map(({ label, live }) => ({ label, live })), [{ label: 'Research', live: true }, { label: 'Team', live: false }])
})

test('only a prototype\'s designer can invite people to it, list or withdraw its invitations', async () => {
  const id = saved(ada)
  const made = invitation(ada, id)
  for (const result of [as(grace, invite, id, {}), as(grace, listInvitations, id), as(grace, withdraw, id, made.id)]) assert.deepEqual(result, { notFound: true })
  assert.deepEqual(as(grace, withdraw, saved(grace), made.id), { notFound: true }, 'an invitation to another prototype')
  assert.equal((await guest(made.url)).status, 200, 'still open')
  assert.equal(list(id).length, 1)
})

test('keeps each invitation\'s key, so its link can be shown again, and finds it by its hash', async () => {
  const id = saved(ada)
  const key = invitation(ada, id).url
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
  const id = saved(ada)
  const key = invitation(ada, id).url
  assert.equal((await fetch(`${base}/prototypes/${key}.json`, { method: 'POST' })).status, 405)
})

test('served at another address, links start with it', async () => {
  const elsewhere = await startServer({ STORE: store, ORIGIN: 'https://prototypes.example.gov.uk/' })
  try {
    // Signing in is only by email there, so with a session from the other.
    const response = await fetch(`${elsewhere.base}/build/${saved(ada)}/invitations`, { method: 'POST', headers: { Cookie: await signIn(running, ada), Origin: 'https://prototypes.example.gov.uk' } })
    const { url } = await response.json()
    assert.match(url, /^https:\/\/prototypes\.example\.gov\.uk\/viewer\/\?prototype=k[a-z2-7]{52}$/)
  } finally {
    elsewhere.stop()
  }
})
