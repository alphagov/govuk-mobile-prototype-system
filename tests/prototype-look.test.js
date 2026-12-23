// How rough a prototype looks is its designer's to choose, against the
// server as `npm start` runs it: chosen on the Build page, kept with the
// prototype, and what everyone with any of its links sees.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LOOKS } from '../viewer/look.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, runToken, signIn, startServer, testStore } from './helpers/run.js'

const SETTINGS = { ADMINS: 'admin@dsit.gov.uk', NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' }
const store = testStore()
let running
let base
const ada = {}
const bob = {}
const admin = {}

before(async () => {
  ada.token = (await runToken({ STORE: store }, 'ada@dsit.gov.uk')).token
  running = await startServer({ STORE: store, ...SETTINGS })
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

/** Chooses a look, as the Build page's control does: with the site's Origin and a session. */
const choose = (id, look, { who = ada, origin = base, body = JSON.stringify({ look }), type = 'application/json' } = {}) => fetch(`${base}/build/${id}/look`, {
  method: 'POST',
  headers: { 'Content-Type': type, ...(origin ? { Origin: origin } : {}), ...(who ? { Cookie: who.cookie } : {}) },
  body,
})

/** A request through the API, as Ada's agent. */
const api = (method, path, body) => fetch(`${base}/api/prototypes/${path}`, {
  method, headers: { Authorization: `Bearer ${ada.token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
})

/** A new link to the prototype: its address, and its invitation's id. */
async function linkTo(id) {
  const { url, invitation } = await (await api('POST', `${id}/invitations`, {})).json()
  return { url, invitation: invitation.id }
}

/** The viewer's page at `url`, asked for by `who`, or by someone signed out. */
const page = async (url, who) => (await fetch(new URL(url, base), { headers: who ? { Cookie: who.cookie } : {} })).text()

/** The look a page is sent with, already on its root, so it's right from its first paint; undefined for the app's own. */
function lookOf(html) {
  const [, classes] = /<html lang="en"(?: class="([^"]*)")?>/.exec(html) ?? assert.fail('the page has no root as this expects')
  return classes?.replace(/^viewer--look-/, '')
}

/** The look a prototype is sent with, on the link `url`, and on its Build page. */
const looks = async (id, url) => [lookOf(await page(url)), lookOf(await page(`/viewer/?prototype=${id}&build=on`, ada))]

test('until the designer chooses, a prototype has the app\'s own look, and its page says nothing of one', async () => {
  const id = fresh()
  assert.deepEqual(await looks(id, (await linkTo(id)).url), [undefined, undefined])
})

test('what the designer chooses is what every link shows, one made before and one made since, whatever ?look= says', async () => {
  const id = fresh()
  const before = await linkTo(id)
  for (const look of Object.keys(LOOKS)) {
    const response = await choose(id, look)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await response.json(), { look })
    const since = await linkTo(id)
    for (const { url } of [before, since]) {
      assert.deepEqual(await looks(id, url), [look, look])
      for (const asked of ['grayscale', 'crayon', 'sketch', 'app', '']) assert.equal(lookOf(await page(`${url}&look=${asked}`)), look, asked)
    }
  }
  // And back to the app's own.
  assert.deepEqual(await (await choose(id, null)).json(), { look: null })
  assert.deepEqual(await looks(id, before.url), [undefined, undefined])
  assert.equal(lookOf(await page(`${before.url}&look=crayon`)), undefined)
})

test('one prototype\'s look is its own', async () => {
  const [one, other] = [fresh(), fresh()]
  await choose(one, 'sketch')
  assert.equal(lookOf(await page((await linkTo(other)).url)), undefined)
})

test('a page with a look says nothing else new, and is never kept', async () => {
  const id = fresh()
  const { url } = await linkTo(id)
  const plain = await page(url)
  await choose(id, 'crayon')
  const response = await fetch(url)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(await response.text(), plain.replace('<html lang="en">', '<html lang="en" class="viewer--look-crayon">'))
})

test('it isn\'t in the prototype, and saving a version, or starting the draft again, leaves it', async () => {
  const id = fresh()
  const { url } = await linkTo(id)
  const key = new URL(url).searchParams.get('prototype')
  const before = await (await fetch(`${base}/prototypes/${key}.json`)).text()
  await choose(id, 'sketch')
  assert.equal(await (await fetch(`${base}/prototypes/${key}.json`)).text(), before)
  assert.equal(await (await api('GET', id)).text(), before)
  const { title } = JSON.parse(before)
  const retitle = () => api('POST', `${id}/draft/replace`, { old: `"title": ${JSON.stringify(title)}`, new: '"title": "Bin collections"' })
  assert.equal((await retitle()).status, 200)
  assert.equal((await api('DELETE', `${id}/draft`)).status, 200)
  assert.deepEqual(await looks(id, url), ['sketch', 'sketch'])
  assert.equal((await retitle()).status, 200)
  assert.equal((await (await api('POST', `${id}/draft/save`)).json()).version, 2)
  assert.deepEqual(await looks(id, url), ['sketch', 'sketch'])
})

test('it\'s set only from this site, by someone who may open the prototype\'s Build page', async () => {
  const id = fresh()
  const { url } = await linkTo(id)
  for (const origin of [null, 'https://elsewhere.example', 'null']) {
    const response = await choose(id, 'crayon', { origin })
    assert.equal(response.status, 403, String(origin))
    assert.deepEqual(await response.json(), { errors: ['This site takes this only from its own pages'] })
  }
  for (const who of [null, bob]) {
    const response = await choose(id, 'crayon', { who })
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), { errors: ['There\'s no such prototype of yours'] })
  }
  assert.equal((await choose(`p${'a'.repeat(20)}`, 'crayon')).status, 404)
  const got = await fetch(`${base}/build/${id}/look`, { headers: { Cookie: ada.cookie } })
  assert.equal(got.status, 405)
  assert.equal(got.headers.get('allow'), 'POST')
  assert.deepEqual(await looks(id, url), [undefined, undefined])

  // An admin may, as they may share it.
  assert.equal((await choose(id, 'crayon', { who: admin })).status, 200)
  assert.deepEqual(await looks(id, url), ['crayon', 'crayon'])
})

test('only the looks there are can be chosen', async () => {
  const id = fresh()
  const { url } = await linkTo(id)
  await choose(id, 'grayscale')
  for (const look of ['sepia', 'app', 'GRAYSCALE', '', 'constructor', '__proto__', 'crayon"><script>', 1, true, ['crayon'], { crayon: true }, undefined]) {
    const response = await choose(id, look)
    assert.equal(response.status, 422, JSON.stringify(look))
    assert.deepEqual(await response.json(), { errors: ['Send a look: "grayscale", "crayon" or "sketch", or null for the app\'s own'] })
  }
  for (const body of ['null', '[]', '"crayon"']) assert.equal((await choose(id, '', { body })).status, 422, body)
  assert.deepEqual(await (await choose(id, '', { body: '{' })).json(), { errors: ['It isn\'t JSON'] })
  assert.equal((await choose(id, 'crayon', { type: 'text/plain' })).status, 415)
  assert.equal((await choose(id, '', { body: JSON.stringify({ look: 'crayon', padding: 'a'.repeat(20_000) }) })).status, 413)
  assert.deepEqual(await looks(id, url), ['grayscale', 'grayscale'])
})

test('nobody is told a prototype\'s look who may not open it', async () => {
  const id = fresh()
  const { url, invitation } = await linkTo(id)
  await choose(id, 'sketch')
  const key = new URL(url).searchParams.get('prototype')
  // The page is given without a prototype to the viewer's own service
  // worker, for use offline, whatever name is in its address: as is
  // /preview/, to anyone.
  const asked = [`/viewer/?prototype=${id}`, `/viewer/?prototype=${id}&build=on`, `/preview/viewer/?prototype=${id}`]
  for (const who of [undefined, bob]) for (const path of asked) assert.equal(lookOf(await page(path, who)), undefined, path)
  await api('DELETE', `${id}/invitations/${invitation}`)
  for (const path of [`/viewer/?prototype=${key}`, `/preview/viewer/?prototype=${key}`]) assert.equal(lookOf(await page(path)), undefined, path)
})

test('a live link\'s look is the same under /preview/, so moving it there chooses no other, and a template has the app\'s own', async () => {
  const id = fresh()
  const { url } = await linkTo(id)
  await choose(id, 'sketch')
  assert.equal(lookOf(await page(url.replace('/viewer/', '/preview/viewer/'))), 'sketch')
  assert.equal(lookOf(await page('/preview/viewer/?prototype=app&look=sketch')), undefined)
})

test('a deleted prototype\'s look can\'t be set, or seen, and it has it again once it\'s restored', async () => {
  const id = fresh()
  const { url } = await linkTo(id)
  await choose(id, 'crayon')
  const post = (path, who) => fetch(`${base}${path}`, { method: 'POST', redirect: 'manual', headers: { Origin: base, Cookie: who.cookie } })
  assert.equal((await post(`/account/prototypes/${id}/delete`, ada)).status, 303)
  for (const who of [ada, admin]) assert.equal((await choose(id, 'sketch', { who })).status, 404)
  assert.deepEqual(await looks(id, url), [undefined, undefined])
  assert.equal((await post(`/account/all-prototypes/${id}/restore`, admin)).status, 303)
  assert.deepEqual(await looks(id, url), ['crayon', 'crayon'])
})

/** The `look` events a Build page's stream is sent, until `count` have come. */
async function heard(id, who, count, then) {
  const controller = new AbortController()
  const response = await fetch(`${base}/build/${id}/events`, { headers: { Cookie: who.cookie }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) })
  const found = []
  let text = ''
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    text += chunk
    const blocks = text.split('\n\n')
    text = blocks.pop()
    for (const block of blocks) {
      const [, event, data] = /^event: (\w+)\ndata: (.*)$/.exec(block) ?? []
      if (event !== 'look') continue
      found.push(JSON.parse(data))
      if (found.length === 1) await then?.()
    }
    if (found.length >= count) break
  }
  controller.abort()
  return found
}

test('every Build page open on the prototype hears its look as it opens, and each time it changes', async () => {
  const id = fresh()
  await choose(id, 'grayscale')
  const change = async () => {
    await choose(id, 'sepia')
    await choose(id, 'sketch')
    await choose(id, null)
  }
  assert.deepEqual(await heard(id, ada, 3, change), [{ look: 'grayscale' }, { look: 'sketch' }, { look: null }])
  assert.deepEqual(await heard(id, admin, 1), [{ look: null }])
})

// Last, as the server the others use is stopped.
test('it survives a restart of the server', async () => {
  const id = fresh()
  const { url } = await linkTo(id)
  await choose(id, 'sketch')
  const from = base
  running.stop()
  await running.exited
  running = await startServer({ STORE: store, ...SETTINGS })
  base = running.base
  assert.deepEqual(await looks(id, url.replace(from, base)), ['sketch', 'sketch'])
})
