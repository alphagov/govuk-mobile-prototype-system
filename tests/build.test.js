// The Build page, against the server as `npm start` runs it: a designer's
// own prototype, opened for them alone, signed in; its stream of events,
// which hears each change to its draft and each version saved through the
// API, and what the designer's agent shows them; the draft it runs; and
// the address the agent shows things through.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { readFileSync } from 'node:fs'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, runToken, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let base
// Ada's prototype, and Bob, another designer.
const ada = {}
const bob = {}
let id

/** A prototype with two screens, one with a group, and a field to type in. */
const PROTOTYPE = {
  version: '0', id: 'details', title: 'Your details', start: 'home',
  screens: {
    home: {
      components: [
        { type: 'text', text: 'Home' },
        { type: 'group', children: [{ type: 'text', text: 'In a group' }, { type: 'button', text: 'Your details', action: { go: 'details' } }] },
      ],
    },
    details: {
      components: [
        { type: 'nav-bar', attributes: { back: true } },
        { type: 'text-field', attributes: { label: 'Full name' }, name: 'name' },
      ],
    },
  },
}

before(async () => {
  ada.token = (await runToken({ STORE: store }, 'ada@dsit.gov.uk')).token
  bob.token = (await runToken({ STORE: store }, 'bob@dsit.gov.uk')).token
  // Without GOV.UK Notify, so the links to sign in are printed.
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  base = running.base
  ada.cookie = await signIn(running, 'ada@dsit.gov.uk')
  bob.cookie = await signIn(running, 'bob@dsit.gov.uk')
  id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
})

after(() => {
  running.stop()
  removeStore(store)
})

/** A request to the API, as `who`'s agent, with their token. */
const api = (who, method, path, body, type = 'application/json') => fetch(`${base}${path}`, {
  method,
  headers: { ...(who ? { Authorization: `Bearer ${who.token}` } : {}), ...(body !== undefined ? { 'Content-Type': type } : {}) },
  body,
})
const showing = (who, asked, prototype = id) => api(who, 'POST', `/api/prototypes/${prototype}/show`, JSON.stringify(asked))

/**
 * Asks for an address as a browser going to it does, as `who`, signed in,
 * or no one. Not with fetch, which says it isn't going to a page.
 */
function go(path, who) {
  return new Promise((resolve, reject) => {
    const headers = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', ...(who ? { Cookie: who.cookie } : {}) }
    const req = request(`${base}/`, { headers, path }, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { body += chunk })
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

/**
 * Opens the stream of events for `prototype`, as `who`, the designer, and
 * checks it says first that they may talk to their agent. Returns the
 * response, `next()`, the next event, as `{ event, data }`, or a comment, as
 * `{ comment }`, or, once it's ended, `{ ended }`, and `close()`. If it's
 * refused, returns the response and its `body`.
 */
async function listen(who, prototype = id) {
  const controller = new AbortController()
  const response = await fetch(`${base}/build/${prototype}/events`, { headers: who ? { Cookie: who.cookie } : {}, signal: controller.signal })
  if (response.status !== 200) return { response, body: await response.text() }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  async function next() {
    for (;;) {
      const end = text.indexOf('\n\n')
      if (end >= 0) {
        const block = text.slice(0, end)
        text = text.slice(end + 2)
        if (block.startsWith(':')) return { comment: block.slice(1).trim() }
        const field = name => block.split('\n').find(line => line.startsWith(`${name}: `))?.slice(name.length + 2)
        return { event: field('event'), data: JSON.parse(field('data')) }
      }
      const { value, done } = await reader.read()
      if (done) return { ended: true }
      text += value
    }
  }
  assert.deepEqual(await next(), { event: 'talk', data: { talk: true } })
  return { response, next, close: () => controller.abort() }
}

/** Waits for `promise`, for at most `seconds`. */
const within = (seconds, promise) => Promise.race([promise, new Promise((resolve, reject) => setTimeout(() => reject(new Error(`Nothing came in ${seconds} seconds`)), seconds * 1000))])

const SOMEONE_ELSES = () => [['no one', undefined], ['another designer', bob]]
const NOT_IN_USE = `p${'a'.repeat(20)}`

test('the Build page goes to the viewer, opened on the prototype, for its designer alone', async () => {
  const response = await go(`/build/${id}`, ada)
  assert.equal(response.status, 303)
  assert.equal(response.headers.location, `/viewer/?prototype=${id}&build=on`)
  assert.equal(response.headers['cache-control'], 'no-store')

  // To anyone else, it's a page that doesn't exist, as an id not in use is.
  const missing = await go(`/build/${NOT_IN_USE}`, ada)
  assert.equal(missing.status, 404)
  for (const [who, as] of SOMEONE_ELSES()) {
    const answer = await go(`/build/${id}`, as)
    assert.equal(answer.status, 404, who)
    assert.equal(answer.body, missing.body, who)
  }
  for (const path of [`/build/${id}/`, `/build/${id}/other`, '/build/', '/build/home']) {
    assert.equal((await go(path, ada)).status, 404, path)
  }
})

test('the viewer opens a designer\'s own prototype for them alone', async () => {
  const page = await go(`/viewer/?prototype=${id}`, ada)
  assert.equal(page.status, 200)
  assert.equal(page.headers['cache-control'], 'no-store')
  for (const [who, as] of SOMEONE_ELSES()) {
    const answer = await go(`/viewer/?prototype=${id}`, as)
    assert.equal(answer.status, 404, who)
    assert.equal(answer.body, 'This prototype isn\'t open. Open it from the invitation link you were sent.\n', who)
  }
  assert.equal((await go(`/viewer/?prototype=${NOT_IN_USE}`, ada)).status, 404)
})

test('the viewer\'s page says it\'s the Build page only to the prototype\'s designer, with build=on', async () => {
  const MARK = '<meta name="viewer-build" content="on">'
  assert.ok((await go(`/viewer/?prototype=${id}&build=on`, ada)).body.includes(MARK))
  assert.ok(!(await go(`/viewer/?prototype=${id}`, ada)).body.includes(MARK))
  // Never on an invitation's link, or under /preview/, whatever the address says.
  const { url } = await (await api(ada, 'POST', `/api/prototypes/${id}/invitations`, '{}')).json()
  const key = new URL(url).searchParams.get('prototype')
  const invited = await go(`/viewer/?prototype=${key}&build=on`, ada)
  assert.equal(invited.status, 200)
  assert.ok(!invited.body.includes(MARK))
  for (const path of [`/preview/viewer/?prototype=${id}&build=on`, '/preview/viewer/?prototype=app&build=on']) {
    const preview = await go(path, ada)
    assert.equal(preview.status, 200, path)
    assert.ok(!preview.body.includes(MARK), path)
  }
  // Only the mark is added: the page is otherwise the viewer's.
  const page = (await go(`/viewer/?prototype=${id}&build=on`, ada)).body
  assert.equal(page.replace(`${MARK}\n  `, ''), (await go(`/viewer/?prototype=${id}`, ada)).body)
})

test('a designer\'s own prototype is given to them alone, and never kept', async () => {
  const response = await fetch(`${base}/prototypes/${id}.json`, { headers: { Cookie: ada.cookie } })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), PROTOTYPE)
  const missing = await fetch(`${base}/prototypes/${NOT_IN_USE}.json`, { headers: { Cookie: ada.cookie } })
  assert.equal(missing.status, 404)
  const nothing = await missing.text()
  for (const [who, as] of SOMEONE_ELSES()) {
    const answer = await fetch(`${base}/prototypes/${id}.json`, { headers: as ? { Cookie: as.cookie } : {} })
    assert.equal(answer.status, 404, who)
    assert.equal(answer.headers.get('cache-control'), 'no-store', who)
    assert.equal(await answer.text(), nothing, who)
  }
  // Nor through its API token, which is for the API alone.
  assert.equal((await fetch(`${base}/prototypes/${id}.json`, { headers: { Authorization: `Bearer ${ada.token}` } })).status, 404)
})

test('a template is still a template to a designer, signed in', async () => {
  // A designer's prototype comes first, so a template that looked like an
  // id would be hidden by it: tests/site.test.js holds that none does.
  const template = await fetch(`${base}/prototypes/app.json`, { headers: { Cookie: ada.cookie } })
  assert.equal(template.status, 200)
  assert.equal(await template.text(), readFileSync(`${ROOT}templates/app.json`, 'utf8'))
})

test('the events are for the prototype\'s designer alone', async () => {
  const missing = await listen(ada, NOT_IN_USE)
  assert.equal(missing.response.status, 404)
  for (const [who, as] of SOMEONE_ELSES()) {
    const stream = await listen(as)
    assert.equal(stream.response.status, 404, who)
    assert.equal(stream.body, missing.body, who)
  }
  const response = await fetch(`${base}/build/${id}/events`, { method: 'POST', headers: { Cookie: ada.cookie } })
  assert.equal(response.status, 405)
})

/** The next event of this name on a stream, skipping any others, such as the agent working. */
async function nextOf(stream, name) {
  for (;;) {
    const found = await within(5, stream.next())
    if (found.event === name || found.ended) return found
  }
}

test('a stream of events opens with the latest version, and the draft, and hears each change to the draft, and each version saved through the API', async () => {
  const id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
  const edit = (old, replacement) => api(ada, 'POST', `/api/prototypes/${id}/draft/replace`, JSON.stringify({ old, new: replacement }))
  const stream = await listen(ada, id)
  try {
    assert.equal(stream.response.status, 200)
    assert.equal(stream.response.headers.get('content-type'), 'text/event-stream; charset=utf-8')
    assert.equal(stream.response.headers.get('cache-control'), 'no-store')
    const first = await within(5, stream.next())
    assert.equal(first.event, 'version')
    assert.equal(first.data.version, 1)
    assert.match(first.data.savedAt, /^\d{4}-\d\d-\d\dT/)
    // The draft, which is the latest version, until it's edited.
    assert.deepEqual(await within(5, stream.next()), { event: 'draft', data: { changedAt: first.data.savedAt, saved: true, passes: true } })
    // How rough it looks: the app's own look, until they choose another.
    assert.deepEqual(await within(5, stream.next()), { event: 'look', data: { look: null } })
    // Then what the designer's agent is doing: not listening, and nothing said yet.
    const agent = await within(5, stream.next())
    assert.equal(agent.event, 'agent')
    assert.deepEqual([agent.data.listening, agent.data.delivered], [false, 0])

    // Each edit, saying whether it passes the checks.
    assert.equal((await edit('"title":"Your details"', '"title":"Your details, again"')).status, 200)
    const edited = await nextOf(stream, 'draft')
    assert.deepEqual({ ...edited.data, changedAt: undefined }, { changedAt: undefined, saved: false, passes: true })
    assert.ok(edited.data.changedAt > first.data.savedAt)
    await edit('"start":"home"', '"start":"away"')
    assert.deepEqual({ ...(await nextOf(stream, 'draft')).data, changedAt: undefined }, { changedAt: undefined, saved: false, passes: false })

    // A save that fails reaches no one.
    assert.equal((await api(ada, 'POST', `/api/prototypes/${id}/draft/save`)).status, 422)
    await edit('"start":"away"', '"start":"home"')
    assert.equal((await nextOf(stream, 'draft')).data.passes, true)
    const saved = await (await api(ada, 'POST', `/api/prototypes/${id}/draft/save`)).json()
    const version = await nextOf(stream, 'version')
    assert.equal(version.data.version, saved.version)
    assert.deepEqual(await nextOf(stream, 'draft'), { event: 'draft', data: { changedAt: version.data.savedAt, saved: true, passes: true } })

    // Starting the draft again.
    await edit('"title":"Your details, again"', '"title":"Gone"')
    await nextOf(stream, 'draft')
    assert.equal((await api(ada, 'DELETE', `/api/prototypes/${id}/draft`)).status, 200)
    assert.deepEqual(await nextOf(stream, 'draft'), { event: 'draft', data: { changedAt: version.data.savedAt, saved: true, passes: true } })
  } finally {
    stream.close()
  }
})

test('a stream opened on a draft that\'s been edited says so, and whether it passes', async () => {
  const id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
  await api(ada, 'POST', `/api/prototypes/${id}/draft/replace`, JSON.stringify({ old: '"start":"home"', new: '"start":"away"' }))
  const stream = await listen(ada, id)
  try {
    assert.equal((await within(5, stream.next())).event, 'version')
    const draft = await within(5, stream.next())
    assert.equal(draft.event, 'draft')
    assert.equal(draft.data.saved, false)
    assert.equal(draft.data.passes, false)
  } finally {
    stream.close()
  }
})

test('the page gets the draft to run, for the prototype\'s designer alone', async () => {
  const id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
  const draft = who => fetch(`${base}/build/${id}/draft`, { headers: who ? { Cookie: who.cookie } : {} })
  const unedited = await draft(ada)
  assert.equal(unedited.status, 200)
  assert.equal(unedited.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(unedited.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await unedited.json(), PROTOTYPE)

  await api(ada, 'POST', `/api/prototypes/${id}/draft/replace`, JSON.stringify({ old: '"title":"Your details"', new: '"title":"Edited"' }))
  assert.equal((await (await draft(ada)).json()).title, 'Edited')
  const missing = await fetch(`${base}/build/${NOT_IN_USE}/draft`, { headers: { Cookie: ada.cookie } })
  assert.equal(missing.status, 404)
  for (const [who, as] of SOMEONE_ELSES()) {
    const response = await draft(as)
    assert.equal(response.status, 404, who)
    assert.equal(await response.text(), await (await fetch(`${base}/build/${NOT_IN_USE}/draft`, { headers: { Cookie: ada.cookie } })).text(), who)
  }
  assert.equal((await fetch(`${base}/build/${id}/draft`, { method: 'POST', headers: { Cookie: ada.cookie } })).status, 405)
})

test('what\'s shown is in the draft, once it passes the checks, as the page runs it', async () => {
  const id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
  const edit = (old, replacement) => api(ada, 'POST', `/api/prototypes/${id}/draft/replace`, JSON.stringify({ old, new: replacement }))
  await edit('"details":{', '"more":{"components":[{"type":"text","text":"More"}]},"details":{')
  assert.deepEqual(await (await showing(ada, { screen: 'more' }, id)).json(), { watching: 0 })
  await edit('"start":"home"', '"start":"away"')
  const refused = await showing(ada, { screen: 'more' }, id)
  assert.equal(refused.status, 422)
  assert.deepEqual(await refused.json(), { errors: ['The draft doesn\'t pass the checks, so the Build page is showing an earlier one. Fix the draft, then show it'] })
})

test('what an agent shows reaches every page open on the prototype, and it hears how many', async () => {
  const first = await listen(ada)
  const second = await listen(ada)
  try {
    for (const stream of [first, second]) {
      assert.equal((await within(5, stream.next())).event, 'version')
      assert.equal((await within(5, stream.next())).event, 'draft')
      assert.equal((await within(5, stream.next())).event, 'look')
      assert.equal((await within(5, stream.next())).event, 'agent')
    }
    const response = await showing(ada, { component: '/screens/home/components/1/children/0', caption: '  Look at this  ' })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await response.json(), { watching: 2 })
    for (const stream of [first, second]) {
      // With the screen it's on, and the caption as text, trimmed.
      assert.deepEqual(await nextOf(stream, 'show'), { event: 'show', data: { screen: 'home', component: '/screens/home/components/1/children/0', caption: 'Look at this' } })
    }
    assert.deepEqual(await (await showing(ada, { screen: 'details' })).json(), { watching: 2 })
    assert.deepEqual(await within(5, first.next()), { event: 'show', data: { screen: 'details' } })
  } finally {
    first.close()
    second.close()
  }
})

test('a page that closes is no longer told anything', async () => {
  const stream = await listen(ada)
  await within(5, stream.next())
  assert.deepEqual(await (await showing(ada, { caption: 'Still there?' })).json(), { watching: 1 })
  stream.close()
  let watching
  for (let tries = 0; tries < 50 && watching !== 0; tries++) {
    await new Promise(resolve => setTimeout(resolve, 20))
    ;({ watching } = await (await showing(ada, { caption: 'Still there?' })).json())
  }
  assert.equal(watching, 0)
})

test('show is for the designer\'s own prototype, through their agent\'s token', async () => {
  const response = await showing(undefined, { caption: 'Hello' })
  assert.equal(response.status, 401)
  assert.equal(response.headers.get('www-authenticate'), 'Bearer')
  for (const [who, prototype] of [['another designer', id], ['an id not in use', NOT_IN_USE]]) {
    const answer = await showing(who === 'another designer' ? bob : ada, { caption: 'Hello' }, prototype)
    assert.equal(answer.status, 404, who)
    assert.deepEqual(await answer.json(), { errors: ['There\'s no such prototype of yours'] }, who)
  }
  // Not with the session's cookie: the API never reads it.
  const cookie = await fetch(`${base}/api/prototypes/${id}/show`, { method: 'POST', headers: { Cookie: ada.cookie, 'Content-Type': 'application/json' }, body: '{"caption":"Hello"}' })
  assert.equal(cookie.status, 401)
})

test('show says what\'s wrong, in sentences an agent can act on', async () => {
  const cases = [
    [[], ['Send a JSON object, such as { "screen": "home", "caption": "This is where you start" }']],
    [{}, ['Send at least one of a screen, a component and a caption']],
    [{ caption: 'Hello', colour: 'red' }, ['Send a screen, a component and a caption, not "colour"']],
    [{ screen: 'away' }, ['screen must be one of the prototype\'s screens, in its draft: home, details']],
    [{ screen: 3 }, ['screen must be one of the prototype\'s screens, in its draft: home, details']],
    [{ component: 'home' }, ['component must be where a component is written, as a JSON pointer, such as /screens/home/components/1/children/0']],
    [{ component: '/screens/home/components/01' }, ['component must be where a component is written, as a JSON pointer, such as /screens/home/components/1/children/0']],
    [{ component: '/screens/home/components/9' }, ['There\'s no component at /screens/home/components/9 in the prototype\'s draft']],
    [{ component: '/screens/away/components/0' }, ['There\'s no component at /screens/away/components/0 in the prototype\'s draft']],
    [{ component: '/screens/home/components/0/children/0' }, ['There\'s no component at /screens/home/components/0/children/0 in the prototype\'s draft']],
    [{ screen: 'details', component: '/screens/home/components/0' }, ['The component at /screens/home/components/0 is on the screen home, not details. Send that screen, or no screen']],
    [{ caption: '' }, ['caption must be text, of 1 to 280 characters']],
    [{ caption: '   ' }, ['caption must be text, of 1 to 280 characters']],
    [{ caption: 'a'.repeat(281) }, ['caption must be text, of 1 to 280 characters']],
    [{ caption: ['Hello'] }, ['caption must be text, of 1 to 280 characters']],
  ]
  for (const [asked, errors] of cases) {
    const response = await showing(ada, asked)
    assert.equal(response.status, 422, JSON.stringify(asked))
    assert.deepEqual(await response.json(), { errors }, JSON.stringify(asked))
  }
  // 280 characters, however many bytes each is, is a caption.
  assert.equal((await showing(ada, { caption: '👀'.repeat(280) })).status, 200)
})

test('show takes only JSON, of a few kilobytes at most, and only by POST', async () => {
  const notJson = await api(ada, 'POST', `/api/prototypes/${id}/show`, '{"caption":', 'application/json')
  assert.equal(notJson.status, 422)
  assert.deepEqual(await notJson.json(), { errors: ['It isn\'t JSON'] })
  const form = await api(ada, 'POST', `/api/prototypes/${id}/show`, 'caption=Hello', 'application/x-www-form-urlencoded')
  assert.equal(form.status, 415)
  assert.deepEqual(await form.json(), { errors: ['Send what to show as application/json'] })
  const big = await api(ada, 'POST', `/api/prototypes/${id}/show`, JSON.stringify({ caption: 'Hello', padding: ' '.repeat(5000) }))
  assert.equal(big.status, 413)
  assert.deepEqual(await big.json(), { errors: ['What to show may be at most 4096 bytes'] })
  const get = await api(ada, 'GET', `/api/prototypes/${id}/show`)
  assert.equal(get.status, 405)
  assert.equal(get.headers.get('allow'), 'POST')
})
