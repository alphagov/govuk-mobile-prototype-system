// Inviting people to see a prototype, as a designer's agent does it and as
// the people invited follow the link: against the server as `npm start` runs
// it, with tokens from `npm run token`.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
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

const prototype = title => ({ version: '0', title, start: 'home', screens: { home: { components: [] } } })

function call(method, path, token, body) {
  const headers = { Authorization: `Bearer ${token}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return fetch(`${base}/api/prototypes${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
}

async function saved(token, title = 'Hello') {
  return (await (await call('POST', '', token, prototype(title))).json()).id
}

async function invitation(token, id, asked = {}) {
  const response = await call('POST', `/${id}/invitations`, token, asked)
  assert.equal(response.status, 201)
  return response.json()
}

/** Follows an invitation's link as a browser would, keeping its cookie. */
async function follow(url) {
  const response = await fetch(url, { redirect: 'manual' })
  const cookie = response.headers.get('set-cookie')
  return { response, cookie: cookie?.split(';')[0] }
}

function guest(id, cookie) {
  return fetch(`${base}/prototypes/${id}.json`, { headers: cookie ? { Cookie: cookie } : {} })
}

test('makes an invitation, with a link to send that\'s shown only now', async () => {
  const id = await saved(ada)
  const made = await invitation(ada, id, { label: 'Research, 3 December', endsAt: '2027-01-01T00:00:00Z' })
  assert.match(made.url, new RegExp(`^${base}/invitations/[A-Za-z0-9_-]{43}$`))
  assert.match(made.invitation.id, /^i[a-z2-7]{16}$/)
  assert.deepEqual({ ...made.invitation, id: undefined, createdAt: undefined }, {
    id: undefined, createdAt: undefined, label: 'Research, 3 December', endsAt: '2027-01-01T00:00:00.000Z', withdrawnAt: null, live: true,
  })

  const listed = await (await call('GET', `/${id}/invitations`, ada)).json()
  assert.deepEqual(listed, [made.invitation])
  assert.ok(!JSON.stringify(listed).includes(made.url.split('/').at(-1)))
})

test('the link lets anyone see the prototype, without an account, and takes the secret out of the address', async () => {
  const id = await saved(ada, 'For research')
  const { url } = await invitation(ada, id)
  const { response, cookie } = await follow(url)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), `/view/?prototype=${id}`)
  assert.match(response.headers.get('set-cookie'), new RegExp(`^invitation-${id}=[A-Za-z0-9_-]{43}; Path=/; Max-Age=\\d+; HttpOnly; SameSite=Lax$`))

  const seen = await guest(id, cookie)
  assert.equal(seen.status, 200)
  assert.equal(seen.headers.get('cache-control'), 'no-store')
  assert.equal((await seen.json()).title, 'For research')
})

test('people invited see the latest version as it\'s saved', async () => {
  const id = await saved(ada, 'First')
  const { cookie } = await follow((await invitation(ada, id)).url)
  await call('PUT', `/${id}`, ada, prototype('Second'))
  assert.equal((await (await guest(id, cookie)).json()).title, 'Second')
})

test('nobody sees a prototype without an invitation to it', async () => {
  const id = await saved(ada)
  const other = await saved(ada)
  const { cookie } = await follow((await invitation(ada, other)).url)
  const [name, value] = cookie.split('=')

  assert.equal((await guest(id)).status, 404)
  assert.equal((await guest(id, `invitation-${id}=${value}`)).status, 404, 'another prototype\'s secret')
  assert.equal((await guest(id, `invitation-${id}=${'a'.repeat(43)}`)).status, 404, 'a made-up secret')
  assert.equal((await guest(id, `${name}=${value}`)).status, 404, 'a cookie for another prototype')
  // The owner's own token isn't a way in here: they see it through the API.
  assert.equal((await fetch(`${base}/prototypes/${id}.json`, { headers: { Authorization: `Bearer ${ada}` } })).status, 404)
})

test('withdrawing an invitation shuts people out at once, link and cookie alike', async () => {
  const id = await saved(ada)
  const made = await invitation(ada, id)
  const { cookie } = await follow(made.url)

  const response = await call('DELETE', `/${id}/invitations/${made.invitation.id}`, ada)
  assert.equal(response.status, 200)
  const withdrawn = await response.json()
  assert.equal(withdrawn.live, false)
  assert.match(withdrawn.withdrawnAt, /^\d{4}-/)

  assert.equal((await guest(id, cookie)).status, 404)
  const again = await follow(made.url)
  assert.equal(again.response.status, 404)
  assert.equal(again.cookie, undefined)
  assert.match(await again.response.text(), /This invitation isn't open/)

  const twice = await (await call('DELETE', `/${id}/invitations/${made.invitation.id}`, ada)).json()
  assert.equal(twice.withdrawnAt, withdrawn.withdrawnAt, 'withdrawing again changes nothing')
})

test('an invitation ends when it says it will', async () => {
  const id = await saved(ada)
  const made = await invitation(ada, id, { endsAt: new Date(Date.now() + 1500).toISOString() })
  const { cookie } = await follow(made.url)
  assert.equal((await guest(id, cookie)).status, 200)
  await wait(1600)
  assert.equal((await guest(id, cookie)).status, 404)
  assert.equal((await follow(made.url)).response.status, 404)
  assert.equal((await (await call('GET', `/${id}/invitations`, ada)).json())[0].live, false)
})

test('withdrawing one invitation leaves the others open', async () => {
  const id = await saved(ada)
  const first = await invitation(ada, id, { label: 'Team' })
  const second = await invitation(ada, id, { label: 'Research' })
  await call('DELETE', `/${id}/invitations/${first.invitation.id}`, ada)
  assert.equal((await guest(id, (await follow(second.url)).cookie)).status, 200)
  const listed = await (await call('GET', `/${id}/invitations`, ada)).json()
  assert.deepEqual(listed.map(({ label, live }) => ({ label, live })), [{ label: 'Research', live: true }, { label: 'Team', live: false }])
})

test('only a prototype\'s designer can invite people to it, list or withdraw its invitations', async () => {
  const id = await saved(ada)
  const made = await invitation(ada, id)
  assert.equal((await call('POST', `/${id}/invitations`, grace, {})).status, 404)
  assert.equal((await call('GET', `/${id}/invitations`, grace)).status, 404)
  assert.equal((await call('DELETE', `/${id}/invitations/${made.invitation.id}`, grace)).status, 404)
  assert.equal((await guest(id, (await follow(made.url)).cookie)).status, 200, 'still open')

  const theirs = await saved(grace)
  assert.equal((await call('DELETE', `/${theirs}/invitations/${made.invitation.id}`, grace)).status, 404, 'an invitation to another prototype')
  assert.equal((await call('POST', `/${id}/invitations`, 'not-a-token', {})).status, 401)
})

test('says what\'s wrong with an invitation it won\'t make', async () => {
  const id = await saved(ada)
  for (const asked of [{ label: 'x'.repeat(101) }, { endsAt: '2020-01-01T00:00:00Z' }, { endsAt: 'next week' }, { colour: 'blue' }, []]) {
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

test('keeps only a hash of each invitation\'s secret', async () => {
  const id = await saved(ada)
  const { url } = await invitation(ada, id)
  const db = new DatabaseSync(storePath(store), { readOnly: true })
  const kept = JSON.stringify(db.prepare('SELECT * FROM invitations').all())
  db.close()
  assert.ok(!kept.includes(url.split('/').at(-1)))
  assert.match(kept, /"hash":"[0-9a-f]{64}"/)
})

test('a link that isn\'t an invitation is answered as one that\'s ended', async () => {
  for (const path of ['/invitations/', '/invitations/nonsense', `/invitations/${'a'.repeat(43)}`, `/invitations/${'a'.repeat(43)}/more`]) {
    const response = await fetch(`${base}${path}`, { redirect: 'manual' })
    assert.equal(response.status, 404, path)
    assert.equal(response.headers.get('set-cookie'), null, path)
  }
  assert.equal((await fetch(`${base}/prototypes/`)).status, 404)
  assert.equal((await fetch(`${base}/prototypes/hello.json`)).status, 404)
  assert.equal((await fetch(`${base}/prototypes/hello.json`, { method: 'POST' })).status, 405)
})

test('the page an invitation leads to is there', async () => {
  const response = await fetch(`${base}/view/?prototype=pabcdefghijklmnopqrst`)
  assert.equal(response.status, 200)
  assert.match(await response.text(), /<script type="module" src="view.js"><\/script>/)
})

test('served over HTTPS, links start with its address, and the cookie goes only over HTTPS', async () => {
  const secure = await startServer({ STORE: store, ORIGIN: 'https://prototypes.example.gov.uk/' })
  try {
    const id = await saved(ada)
    const response = await fetch(`${secure.base}/api/prototypes/${id}/invitations`, { method: 'POST', headers: { Authorization: `Bearer ${ada}`, 'Content-Type': 'application/json' }, body: '{}' })
    const { url } = await response.json()
    assert.match(url, /^https:\/\/prototypes\.example\.gov\.uk\/invitations\/[A-Za-z0-9_-]{43}$/)
    const opened = await fetch(url.replace('https://prototypes.example.gov.uk', secure.base), { redirect: 'manual' })
    assert.match(opened.headers.get('set-cookie'), /; Secure$/)
  } finally {
    secure.stop()
  }
})
