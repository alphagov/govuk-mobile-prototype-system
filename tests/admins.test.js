// Admins: the people ADMINS names. Signed in, an admin sees every designer's
// prototypes, deleted ones too, and can open any, manage its invitations,
// delete it, and restore one deleted. To anyone else, every admin address is
// a page that doesn't exist. The API stays each designer's own, admins'
// too. Against the server as `npm start` runs it, with a fake GOV.UK Notify
// to sign in through.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { assertGovukPage, browser } from './helpers/browser.js'
import { API_KEY, TEMPLATE_ID, startNotify } from './helpers/notify.js'
import { startPrototype } from './helpers/prototypes.js'
import { removeStore, runToken, startServer, testStore } from './helpers/run.js'

const store = testStore()
const ORIGIN = 'https://prototypes.example.gov.uk'
// Written as someone might, with spaces and capitals.
const ADMINS = ' Admin@DSIT.gov.uk , second-admin@dsit.gov.uk'
let running
let notify
let admin
let ada
let grace

before(async () => {
  notify = await startNotify()
  running = await startServer({ STORE: store, ORIGIN, ADMINS, NOTIFY_API_KEY: API_KEY, NOTIFY_TEMPLATE_ID: TEMPLATE_ID, NOTIFY_URL: notify.url })
  admin = await person('admin@dsit.gov.uk')
  ada = await person('ada@dsit.gov.uk')
  grace = await person('grace@dsit.gov.uk')
})

after(() => {
  running.stop()
  notify.stop()
  removeStore(store)
})

const { send, get, signIn } = browser({ origin: ORIGIN, base: () => running.base, notify: () => notify })
const db = () => new DatabaseSync(storePath(store))

/** Someone signed in, with a token for their agent. */
async function person(email) {
  const cookie = await signIn(email)
  const { token } = await runToken({ STORE: store, ORIGIN }, email)
  return { email, cookie, token }
}

function api(method, path, token, body) {
  const headers = { Authorization: `Bearer ${token}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return fetch(`${running.base}/api/prototypes${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
}

const prototype = title => ({ version: '0', id: 'hello', title, start: 'home', screens: { home: { components: [{ type: 'text', text: title }] } } })

async function saved(who, title) {
  return startPrototype(store, who.email, prototype(title))
}

/** A browser going to an address, as `who`, or no one: with node:http, as fetch says it isn't going to a page. */
const goingTo = (path, who) => new Promise((resolve, reject) => {
  const req = request(`${running.base}${path}`, { headers: { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', ...(who ? { Cookie: who.cookie } : {}) } }, response => {
    response.resume()
    resolve(response.statusCode)
  })
  req.on('error', reject)
  req.end()
})

const page = async (path, who) => {
  const response = await get(path, { cookie: who.cookie })
  assert.equal(response.status, 200, path)
  return response.text()
}

/** Each row of a page's first table, or another: its id, if it has one, its cells' text, and its HTML. */
function rows(html, which = 0) {
  const table = [...html.matchAll(/<table class="govuk-table">[\s\S]*?<\/table>/g)][which]?.[0] ?? ''
  return [...table.matchAll(/<tr class="govuk-table__row"(?: id="([^"]+)")?>([\s\S]*?)<\/tr>/g)].slice(1).map(([, id, row]) => ({
    id,
    cells: [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(([, cell]) => cell.replace(/<button[\s\S]*<\/button>/, 'BUTTON').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim()),
    html: row,
  }))
}

const deleteAs = (who, id) => send(`/account/prototypes/${id}/delete`, {}, { cookie: who.cookie })
const restoreAs = (who, id, options) => send(`/account/all-prototypes/${id}/restore`, {}, { cookie: who?.cookie, ...options })

test('an admin\'s account links to all prototypes; no one else\'s does', async () => {
  assert.match(await page('/account/', admin), /<a class="govuk-link" href="\/account\/all-prototypes\/">See all prototypes<\/a>/)
  assert.doesNotMatch(await page('/account/', ada), /all-prototypes/)
})

test('someone who isn\'t an admin, signed in or not, gets a page that doesn\'t exist at every admin address', async () => {
  const id = await saved(ada, 'Not for them')
  await deleteAs(ada, id)
  const missing = await get('/account/no-such-page', { cookie: grace.cookie })
  assert.equal(missing.status, 404)
  const nothing = await missing.text()
  for (const who of [grace, ada, undefined]) {
    for (const response of [
      await get('/account/all-prototypes/', { cookie: who?.cookie }),
      await get('/account/all-prototypes', { cookie: who?.cookie }),
      await get(`/account/all-prototypes/?deleted=${id}`, { cookie: who?.cookie }),
      await get(`/account/all-prototypes/${id}/restore`, { cookie: who?.cookie }),
      await restoreAs(who, id),
    ]) {
      assert.equal(response.status, 404, `${who?.email}: ${response.url}`)
      assert.equal(await response.text(), nothing, `${who?.email}: ${response.url}`)
    }
  }
  const file = db()
  const { deletedAt } = file.prepare('SELECT deleted_at AS deletedAt FROM prototypes WHERE id = ?').get(id)
  file.close()
  assert.ok(deletedAt, 'restored by someone who isn\'t an admin')
})

test('all prototypes lists every designer\'s, newest first, with whose each is, deleted ones marked, with a button to restore them', async () => {
  const first = await saved(ada, 'Ada\'s first')
  const gone = await saved(grace, 'Grace\'s deleted')
  const last = await saved(admin, 'The admin\'s own')
  await deleteAs(grace, gone)

  const html = await page('/account/all-prototypes/', admin)
  assert.match(html, /<h1 class="govuk-heading-l">All prototypes<\/h1>/)
  const listed = rows(html)
  const row = id => listed.find(each => each.id === id)
  assert.deepEqual(row(last).cells, ['The admin\'s own', 'admin@dsit.gov.uk', row(last).cells[2], 'None recorded', 'Live', ''])
  assert.match(row(last).cells[2], /^\d{1,2} [A-Z][a-z]+ \d{4} at /)
  assert.deepEqual(row(gone).cells.slice(0, 2), ['Grace\'s deleted', 'grace@dsit.gov.uk'])
  assert.deepEqual(row(gone).cells.slice(4), ['Deleted', 'BUTTON'])
  assert.doesNotMatch(html, /Version/)
  assert.ok(row(first).html.includes(`<a class="govuk-link" href="/account/prototypes/${first}">Ada&#39;s first</a>`))
  // A deleted one isn't open, even to an admin, until it's restored.
  assert.doesNotMatch(row(gone).html, /href="\/account\/prototypes\//)
  assert.ok(row(gone).html.includes(`<form method="post" action="/account/all-prototypes/${gone}/restore" novalidate>`))
  const ids = listed.map(each => each.id)
  assert.ok(ids.indexOf(last) < ids.indexOf(gone) && ids.indexOf(gone) < ids.indexOf(first), 'not newest first')
})

test('an admin opens anyone\'s prototype: its page, the viewer, the prototype it loads, the Build page, and its events', async () => {
  const id = await saved(ada, 'Ada\'s to open')
  const html = await page(`/account/prototypes/${id}`, admin)
  assert.match(html, /<h1 class="govuk-heading-l">Share Ada&#39;s to open<\/h1>/)
  assert.match(html, /Made by ada@dsit\.gov\.uk\./)
  assert.match(html, /<a class="govuk-breadcrumbs__link" href="\/account\/all-prototypes\/">All prototypes<\/a>/)
  assert.equal(await goingTo(`/viewer/?prototype=${id}`, admin), 200)
  assert.equal((await fetch(`${running.base}/prototypes/${id}.json`, { headers: { Cookie: admin.cookie } })).status, 200)
  assert.equal(await goingTo(`/build/${id}`, admin), 303)
  const controller = new AbortController()
  const events = await fetch(`${running.base}/build/${id}/events`, { headers: { Cookie: admin.cookie }, signal: controller.signal })
  assert.equal(events.status, 200)
  controller.abort()

  // Someone else who isn't an admin, still not.
  assert.equal((await get(`/account/prototypes/${id}`, { cookie: grace.cookie })).status, 404)
  assert.equal(await goingTo(`/viewer/?prototype=${id}`, grace), 404)
  assert.equal((await fetch(`${running.base}/prototypes/${id}.json`, { headers: { Cookie: grace.cookie } })).status, 404)
  assert.equal(await goingTo(`/build/${id}`, grace), 404)

  // And their own list is still their own.
  assert.doesNotMatch(await page('/account/prototypes/', admin), /Ada&#39;s to open/)
})

/** The first event a Build page's stream sends `who`. */
async function firstEvent(id, who) {
  const controller = new AbortController()
  const response = await fetch(`${running.base}/build/${id}/events`, { headers: { Cookie: who.cookie }, signal: controller.signal })
  assert.equal(response.status, 200)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  while (!text.includes('\n\n')) text += (await reader.read()).value
  controller.abort()
  const block = text.slice(0, text.indexOf('\n\n')).split('\n')
  const field = name => block.find(line => line.startsWith(`${name}: `))?.slice(name.length + 2)
  return { event: field('event'), data: JSON.parse(field('data')) }
}

test('an admin watches anyone\'s Build page, but can\'t talk to their agent: the agent would take it as the designer\'s', async () => {
  const id = await saved(ada, 'Ada\'s to watch')
  assert.deepEqual(await firstEvent(id, admin), { event: 'talk', data: { talk: false } })
  assert.deepEqual(await firstEvent(id, ada), { event: 'talk', data: { talk: true } })

  const said = await fetch(`${running.base}/build/${id}/messages`, {
    method: 'POST',
    headers: { Cookie: admin.cookie, Origin: ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'From the admin' }),
  })
  assert.equal(said.status, 404)
  assert.deepEqual(await said.json(), { errors: ['There\'s no such prototype of yours'] })
  // The agent hears nothing.
  const heard = await (await fetch(`${running.base}/api/prototypes/${id}/messages`, { headers: { Authorization: `Bearer ${ada.token}` } })).json()
  assert.deepEqual(heard.messages, [])

  // On their own, an admin talks, as any designer does.
  const own = await saved(admin, 'The admin\'s to talk on')
  assert.equal((await fetch(`${running.base}/build/${own}/messages`, {
    method: 'POST',
    headers: { Cookie: admin.cookie, Origin: ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'From the admin' }),
  })).status, 201)
})

test('an admin invites people to anyone\'s prototype, and withdraws invitations, as its designer would', async () => {
  const id = await saved(ada, 'Ada\'s to share')
  const made = await send(`/account/prototypes/${id}/invitations`, { label: 'From the admin' }, { cookie: admin.cookie })
  assert.equal(made.status, 303)
  const key = (await page(made.headers.get('location'), admin)).match(/prototype=(k[a-z2-7]{52})/)[1]
  assert.equal((await fetch(`${running.base}/prototypes/${key}.json`)).status, 200)

  // The designer sees it.
  const theirs = rows(await page(`/account/prototypes/${id}`, ada))
  assert.equal(theirs[0].cells[0], 'From the admin')

  const withdrawn = await send(`/account/prototypes/${id}/invitations/${theirs[0].id}/withdraw`, {}, { cookie: admin.cookie })
  assert.equal(withdrawn.status, 303)
  assert.equal((await fetch(`${running.base}/prototypes/${key}.json`)).status, 404)
})

test('an admin deletes anyone\'s prototype, and goes back to all prototypes, where it\'s marked deleted', async () => {
  const id = await saved(ada, 'Ada\'s to delete')
  const asking = await page(`/account/prototypes/${id}/delete`, admin)
  assert.match(asking, /Are you sure you want to delete Ada&#39;s to delete\?/)
  const response = await deleteAs(admin, id)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), `/account/all-prototypes/?deleted=${id}`)
  const html = await page(`/account/all-prototypes/?deleted=${id}`, admin)
  assert.match(html, /You have deleted <strong>Ada&#39;s to delete<\/strong>\./)
  assert.equal(rows(html).find(row => row.id === id).cells[4], 'Deleted')
  assert.equal((await api('GET', `/${id}`, ada.token)).status, 404)
  assert.doesNotMatch(await page('/account/prototypes/', ada), /Ada&#39;s to delete/)
})

test('a deleted prototype is closed to admins too, until it\'s restored', async () => {
  const id = await saved(ada, 'Closed')
  await deleteAs(ada, id)
  assert.equal((await get(`/account/prototypes/${id}`, { cookie: admin.cookie })).status, 404)
  assert.equal(await goingTo(`/viewer/?prototype=${id}`, admin), 404)
  assert.equal((await fetch(`${running.base}/prototypes/${id}.json`, { headers: { Cookie: admin.cookie } })).status, 404)
  assert.equal(await goingTo(`/build/${id}`, admin), 404)
})

test('an admin restores a deleted prototype: it\'s its designer\'s again, as it was, with its invitations', async () => {
  const id = await saved(ada, 'Back again')
  const made = await send(`/account/prototypes/${id}/invitations`, { label: 'Before' }, { cookie: ada.cookie })
  const key = (await page(made.headers.get('location'), ada)).match(/prototype=(k[a-z2-7]{52})/)[1]
  await deleteAs(ada, id)
  assert.equal((await fetch(`${running.base}/prototypes/${key}.json`)).status, 404)

  const response = await restoreAs(admin, id)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), `/account/all-prototypes/?restored=${id}`)
  const html = await page(`/account/all-prototypes/?restored=${id}`, admin)
  assert.match(html, /You have restored <strong>Back again<\/strong>\. Its designer, ada@dsit\.gov\.uk, can see and change it again, and its invitations work again\./)
  const row = rows(html).find(each => each.id === id)
  assert.equal(row.cells[4], 'Live')
  assert.doesNotMatch(row.html, /<button/)

  assert.equal((await api('GET', `/${id}`, ada.token)).status, 200)
  assert.match(await page('/account/prototypes/', ada), /Back again/)
  assert.equal((await fetch(`${running.base}/prototypes/${key}.json`)).status, 200)

  // Restoring one that isn't deleted, or doesn't exist, isn't found.
  assert.equal((await restoreAs(admin, id)).status, 404)
  assert.equal((await restoreAs(admin, 'paaaaaaaaaaaaaaaaaaaa')).status, 404)
  assert.equal((await restoreAs(admin, 'nonsense')).status, 404)
})

test('a banner says nothing for a prototype that isn\'t deleted, or isn\'t restored', async () => {
  const id = await saved(ada, 'Never deleted')
  const gone = await saved(ada, 'Still deleted')
  await deleteAs(ada, gone)
  for (const query of [`?deleted=${id}`, `?restored=${gone}`, '?restored=paaaaaaaaaaaaaaaaaaaa', '?deleted=nonsense']) {
    assert.doesNotMatch(await page(`/account/all-prototypes/${query}`, admin), /govuk-notification-banner/, query)
  }
})

test('the API is each designer\'s own, admins\' too: an admin\'s token reaches only their own prototypes', async () => {
  const id = await saved(ada, 'Ada\'s, through the API')
  const own = await saved(admin, 'The admin\'s, through the API')
  for (const [method, path, body] of [
    ['GET', `/${id}`],
    ['GET', `/${id}/draft`],
    ['POST', `/${id}/draft/replace`, { old: 'Ada', new: 'The admin' }],
    ['POST', `/${id}/draft/save`],
    ['GET', `/${id}/invitations`],
    ['POST', `/${id}/invitations`, {}],
    ['POST', `/${id}/show`, { screen: 'home' }],
  ]) {
    assert.equal((await api(method, path, admin.token, body)).status, 404, `${method} ${path}`)
  }
  const listed = (await (await api('GET', '', admin.token)).json()).map(each => each.id)
  assert.ok(listed.includes(own))
  assert.ok(!listed.includes(id))
})

test('a restore from another site, or one that doesn\'t say where it\'s from, does nothing', async () => {
  const id = await saved(ada, 'Stays deleted')
  await deleteAs(ada, id)
  for (const origin of ['https://evil.example.com', 'null', false]) {
    assert.equal((await restoreAs(admin, id, { origin })).status, 403, String(origin))
  }
  assert.equal((await api('GET', `/${id}`, ada.token)).status, 404)
})

test('all prototypes is a GOV.UK page, never cached, and takes only GET; restoring only POST', async () => {
  const response = await get('/account/all-prototypes/', { cookie: admin.cookie })
  assert.equal(response.headers.get('cache-control'), 'no-store')
  await assertGovukPage(response)
  assert.equal((await get('/account/all-prototypes', { cookie: admin.cookie })).headers.get('location'), '/account/all-prototypes/')
  const posted = await send('/account/all-prototypes/', {}, { cookie: admin.cookie })
  assert.equal(posted.status, 405)
  assert.equal(posted.headers.get('allow'), 'GET')
  const restoring = await get('/account/all-prototypes/paaaaaaaaaaaaaaaaaaaa/restore', { cookie: admin.cookie })
  assert.equal(restoring.status, 405)
  assert.equal(restoring.headers.get('allow'), 'POST')
})

test('logs no address, token or key, all the while', () => {
  const logged = running.output()
  assert.doesNotMatch(logged, /@dsit\.gov\.uk/i)
  assert.doesNotMatch(logged, /k[a-z2-7]{52}|#token=/)
})
