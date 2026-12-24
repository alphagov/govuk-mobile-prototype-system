// The Build page, against the server as `npm start` runs it: a designer's
// own prototype, opened for them alone, signed in; its stream of events,
// which hears each change Claude makes to its draft, each version it saves,
// and what it shows them; and the draft it runs. A fake of Claude does each,
// as a test says.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { readFileSync } from 'node:fs'
import { askClaude } from './helpers/claude.js'
import { agentSettings, startModel } from './helpers/model.js'
import { inviteTo, startPrototype, useTool } from './helpers/prototypes.js'
import { ROOT, removeStore, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
let model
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
  model = await startModel()
  // Without GOV.UK Notify, so the links to sign in are printed.
  running = await startServer({ STORE: store, ...agentSettings(model), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  base = running.base
  ada.cookie = await signIn(running, 'ada@dsit.gov.uk')
  bob.cookie = await signIn(running, 'bob@dsit.gov.uk')
  id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
})

after(() => {
  running.stop()
  model.stop()
  removeStore(store)
})

const fresh = () => startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
/** Claude, asked for something by Ada on a prototype, and what it does next, as a test says. */
const claudeOn = prototype => askClaude(model, { store, base, cookie: ada.cookie }, prototype)
/** What Claude is told of showing something, straight from the store, with no page open. */
const showing = asked => useTool(store, 'ada@dsit.gov.uk', id, 'show', asked)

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
 * checks it says first that they may talk to Claude, who's here. Returns the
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
  assert.deepEqual(await next(), { event: 'talk', data: { talk: true, claude: true } })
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
  const { key } = inviteTo(store, 'ada@dsit.gov.uk', id)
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

/** The next event of this name on a stream, skipping any others, such as Claude working. */
async function nextOf(stream, name) {
  for (;;) {
    const found = await within(5, stream.next())
    if (found.event === name || found.ended) return found
  }
}

test('a stream of events opens with the latest version, and the draft, and hears each change to the draft, and each version saved', async () => {
  const id = fresh()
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
    // Then what Claude is doing: nothing, and nothing said yet.
    assert.deepEqual(await nextOf(stream, 'agent'), { event: 'agent', data: { working: false, delivered: 0 } })

    const claude = await claudeOn(id)
    const edit = (old, replacement) => claude.use('replace_text', { old, new: replacement })
    // Each edit, saying whether it passes the checks.
    assert.equal((await edit('"title":"Your details"', '"title":"Your details, again"')).isError, false)
    const edited = await nextOf(stream, 'draft')
    assert.deepEqual({ ...edited.data, changedAt: undefined }, { changedAt: undefined, saved: false, passes: true })
    assert.ok(edited.data.changedAt > first.data.savedAt)
    await edit('"start":"home"', '"start":"away"')
    assert.deepEqual({ ...(await nextOf(stream, 'draft')).data, changedAt: undefined }, { changedAt: undefined, saved: false, passes: false })

    // A save that fails reaches no one.
    assert.equal((await claude.use('save_draft')).isError, true)
    await edit('"start":"away"', '"start":"home"')
    assert.equal((await nextOf(stream, 'draft')).data.passes, true)
    const saved = JSON.parse((await claude.use('save_draft')).text)
    const version = await nextOf(stream, 'version')
    assert.deepEqual([version.data.version, saved.version], [2, 2])
    assert.deepEqual(await nextOf(stream, 'draft'), { event: 'draft', data: { changedAt: version.data.savedAt, saved: true, passes: true } })

    // Starting the draft again.
    await edit('"title":"Your details, again"', '"title":"Gone"')
    await nextOf(stream, 'draft')
    assert.equal((await claude.use('restart_draft')).isError, false)
    assert.deepEqual(await nextOf(stream, 'draft'), { event: 'draft', data: { changedAt: version.data.savedAt, saved: true, passes: true } })
    await claude.reply('Done')
  } finally {
    stream.close()
  }
})

test('a stream opened on a draft that\'s been edited says so, and whether it passes', async () => {
  const id = fresh()
  useTool(store, 'ada@dsit.gov.uk', id, 'replace_text', { old: '"start":"home"', new: '"start":"away"' })
  const stream = await listen(ada, id)
  try {
    const { data } = await nextOf(stream, 'draft')
    assert.deepEqual([data.saved, data.passes], [false, false])
  } finally {
    stream.close()
  }
})

test('the page gets the draft to run, for the prototype\'s designer alone', async () => {
  const id = fresh()
  const draft = who => fetch(`${base}/build/${id}/draft`, { headers: who ? { Cookie: who.cookie } : {} })
  const unedited = await draft(ada)
  assert.equal(unedited.status, 200)
  assert.equal(unedited.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(unedited.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await unedited.json(), PROTOTYPE)

  useTool(store, 'ada@dsit.gov.uk', id, 'replace_text', { old: '"title":"Your details"', new: '"title":"Edited"' })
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

test('what\'s shown is in the draft, once it passes the checks, as the page runs it', () => {
  const id = fresh()
  const use = (name, input) => useTool(store, 'ada@dsit.gov.uk', id, name, input)
  use('replace_text', { old: '"details":{', new: '"more":{"components":[{"type":"text","text":"More"}]},"details":{' })
  assert.deepEqual(use('show', { screen: 'more' }), { text: '{"watching":0}', isError: false })
  use('replace_text', { old: '"start":"home"', new: '"start":"away"' })
  assert.deepEqual(use('show', { screen: 'more' }), { text: 'The draft doesn\'t pass the checks, so the Build page is showing an earlier one. Fix the draft, then show it', isError: true })
})

test('what Claude shows reaches every page open on the prototype, and it hears how many, until a page closes', async () => {
  const id = fresh()
  const first = await listen(ada, id)
  const second = await listen(ada, id)
  try {
    const claude = await claudeOn(id)
    const shown = async asked => JSON.parse((await claude.use('show', asked)).text)
    assert.deepEqual(await shown({ component: '/screens/home/components/1/children/0', caption: '  Look at this  ' }), { watching: 2 })
    for (const stream of [first, second]) {
      // With the screen it's on, and the caption as text, trimmed.
      assert.deepEqual(await nextOf(stream, 'show'), { event: 'show', data: { screen: 'home', component: '/screens/home/components/1/children/0', caption: 'Look at this' } })
    }
    assert.deepEqual(await shown({ screen: 'details' }), { watching: 2 })
    assert.deepEqual(await nextOf(first, 'show'), { event: 'show', data: { screen: 'details' } })

    second.close()
    let watching
    for (let tries = 0; tries < 20 && watching !== 1; tries++) {
      await new Promise(resolve => setTimeout(resolve, 20))
      ;({ watching } = await shown({ caption: 'Still there?' }))
    }
    assert.equal(watching, 1)
    await claude.reply('Done')
  } finally {
    first.close()
    second.close()
  }
})

test('show says what\'s wrong, in sentences Claude can act on', () => {
  const cases = [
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
    assert.deepEqual(showing(asked), { text: errors.join('\n'), isError: true }, JSON.stringify(asked))
  }
  // 280 characters, however many bytes each is, is a caption.
  assert.equal(showing({ caption: '👀'.repeat(280) }).isError, false)
})
