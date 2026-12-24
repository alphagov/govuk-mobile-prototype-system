// The conversation on the Build page, against the server as `npm start`
// runs it: the designer says something on the page, Claude hears it, and
// replies, and every page open on the prototype sees both. Each test on a
// prototype of its own, so their conversations are apart. What Claude does
// between is in built-in-agent.test.js, and keeping it all in
// kept-chat.test.js.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { finished } from './helpers/claude.js'
import { agentSettings, says, startModel } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
let model
let running
let base
const ada = {}
const bob = {}

before(async () => {
  model = await startModel()
  running = await startServer({ STORE: store, ...agentSettings(model), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  base = running.base
  ada.cookie = await signIn(running, 'ada@dsit.gov.uk')
  bob.cookie = await signIn(running, 'bob@dsit.gov.uk')
})

after(() => {
  running.stop()
  model.stop()
  removeStore(store)
})

/** A new prototype of Ada's: its id. */
function fresh() {
  return startPrototype(store, 'ada@dsit.gov.uk', readFileSync(`${ROOT}templates/empty-screen.json`, 'utf8'))
}

/** The designer says something, from the Build page, as its script sends it: with the site's Origin and their session. */
const say = (id, body, { who = ada, origin = base, type = 'application/json' } = {}) => fetch(`${base}/build/${id}/messages`, {
  method: 'POST',
  headers: { ...(origin ? { Origin: origin } : {}), ...(who ? { Cookie: who.cookie } : {}), 'Content-Type': type },
  body: typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
})

/** A page's stream of events, read an event at a time with `next()`, as tests/build.test.js reads it. */
async function listen(id) {
  const controller = new AbortController()
  const response = await fetch(`${base}/build/${id}/events`, { headers: { Cookie: ada.cookie }, signal: controller.signal })
  assert.equal(response.status, 200)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  async function next() {
    for (;;) {
      const end = text.indexOf('\n\n')
      if (end >= 0) {
        const block = text.slice(0, end)
        text = text.slice(end + 2)
        if (block.startsWith(':')) continue
        const field = name => block.split('\n').find(line => line.startsWith(`${name}: `))?.slice(name.length + 2)
        // What else a page is sent isn't what these are about.
        if (!['talk', 'agent', 'message'].includes(field('event'))) continue
        return { event: field('event'), data: JSON.parse(field('data')) }
      }
      const { value, done } = await reader.read()
      if (done) return { ended: true }
      text += value
    }
  }
  // First, that the designer may talk to Claude, who's here.
  assert.deepEqual(await next(), { event: 'talk', data: { talk: true, claude: true } })
  return { next, close: () => controller.abort() }
}

const within = (seconds, promise) => Promise.race([promise, new Promise((resolve, reject) => setTimeout(() => reject(new Error(`Nothing came in ${seconds} seconds`)), seconds * 1000))])
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/

test('the designer\'s message reaches Claude, and its reply comes back, on every page open, and on one opened later', async () => {
  const id = fresh()
  let release
  const released = new Promise(resolve => { release = resolve })
  let asked
  model.answer = async body => { asked = body.messages; await released; return says('Done: it\'s green now') }
  const pages = [await listen(id), await listen(id)]
  try {
    const said = await say(id, { text: '  Make the button green  ' })
    assert.equal(said.status, 201)
    assert.equal(said.headers.get('cache-control'), 'no-store')
    const { id: message } = await said.json()
    assert.ok(Number.isInteger(message))
    const seen = []
    for (const page of pages) {
      assert.deepEqual(await page.next(), { event: 'agent', data: { working: false, delivered: 0 } })
      const { event, data } = await within(5, page.next())
      assert.equal(event, 'message')
      assert.deepEqual({ ...data, at: undefined }, { id: message, from: 'designer', text: 'Make the button green', at: undefined })
      assert.match(data.at, ISO)
      seen.push(data)
      // Claude starts, then reads it: it's delivered.
      assert.deepEqual(await within(5, page.next()), { event: 'agent', data: { working: true, delivered: 0 } })
      assert.deepEqual(await within(5, page.next()), { event: 'agent', data: { working: true, delivered: message } })
    }
    release()
    let reply
    for (const page of pages) {
      ;({ data: reply } = await within(5, page.next()))
      assert.deepEqual({ ...reply, id: undefined, at: undefined }, { id: undefined, from: 'agent', text: 'Done: it\'s green now', at: undefined })
      assert.ok(reply.id > message)
      assert.deepEqual(await within(5, page.next()), { event: 'agent', data: { working: false, delivered: message } })
    }
    assert.deepEqual(asked.map(({ role, content }) => [role, content[0].text]), [['user', 'Make the button green']])

    const later = await listen(id)
    try {
      assert.deepEqual([await later.next(), await later.next(), await later.next()], [
        { event: 'agent', data: { working: false, delivered: message } }, { event: 'message', data: seen[0] }, { event: 'message', data: reply },
      ])
    } finally {
      later.close()
    }
  } finally {
    release()
    for (const page of pages) page.close()
  }
})

test('a message from the page is taken only from this site, from the prototype\'s designer', async () => {
  const id = fresh()
  for (const origin of [null, 'https://elsewhere.example', 'null']) {
    const response = await say(id, { text: 'Hello' }, { origin })
    assert.equal(response.status, 403, String(origin))
    assert.deepEqual(await response.json(), { errors: ['This site takes messages only from its own pages'] })
  }
  const missing = await say(`p${'a'.repeat(20)}`, { text: 'Hello' })
  assert.equal(missing.status, 404)
  const nothing = await missing.text()
  for (const [who, as] of [['no one', null], ['another designer', bob]]) {
    const response = await say(id, { text: 'Hello' }, { who: as })
    assert.equal(response.status, 404, who)
    assert.equal(await response.text(), nothing, who)
  }
  const get = await fetch(`${base}/build/${id}/messages`, { headers: { Cookie: ada.cookie } })
  assert.equal(get.status, 405)
  assert.equal(get.headers.get('allow'), 'POST')
  // Nothing refused was said.
  const page = await listen(id)
  try {
    assert.equal((await page.next()).event, 'agent')
    assert.equal((await say(id, { text: 'The first' })).status, 201)
    assert.equal((await within(5, page.next())).data.text, 'The first')
  } finally {
    page.close()
  }
})

test('a message is text, of up to 2,000 characters, as JSON, and says what\'s wrong', async () => {
  const id = fresh()
  const cases = [
    [[], ['Send a JSON object, such as { "text": "Make the button green" }']],
    [{}, ['text must be text, of 1 to 2000 characters']],
    [{ text: '   ' }, ['text must be text, of 1 to 2000 characters']],
    [{ text: 'a'.repeat(2001) }, ['text must be text, of 1 to 2000 characters']],
    [{ text: 3 }, ['text must be text, of 1 to 2000 characters']],
    [{ text: 'Hello', to: 'agent' }, ['A message has a text, not "to"']],
  ]
  for (const [asked, errors] of cases) {
    const response = await say(id, asked)
    assert.equal(response.status, 422, JSON.stringify(asked))
    assert.deepEqual(await response.json(), { errors }, JSON.stringify(asked))
  }
  const notJson = await say(id, '{"text":')
  assert.equal(notJson.status, 422)
  assert.deepEqual(await notJson.json(), { errors: ['It isn\'t JSON'] })
  const notText = await say(id, new Uint8Array([0x7b, 0xff, 0x7d]))
  assert.equal(notText.status, 422)
  assert.deepEqual(await notText.json(), { errors: ['It isn\'t text in UTF-8'] })
  const big = await say(id, { text: 'Hello', padding: ' '.repeat(10_001) })
  assert.equal(big.status, 413)
  assert.deepEqual(await big.json(), { errors: ['A message may be at most 10000 bytes'] })
  const form = await say(id, 'text=Hello', { type: 'application/x-www-form-urlencoded' })
  assert.equal(form.status, 415)
  assert.deepEqual(await form.json(), { errors: ['Send a message as application/json'] })
  // 2,000 characters, however many bytes each is, is a message.
  assert.equal((await say(id, { text: '👋'.repeat(2000) })).status, 201)
  await finished(store, id)
})

test('the designer may send 10 messages a minute', async () => {
  const id = fresh()
  for (let count = 0; count < 10; count++) assert.equal((await say(id, { text: `Message ${count + 1}` })).status, 201)
  const designer = await say(id, { text: 'One more' })
  assert.equal(designer.status, 429)
  assert.deepEqual(await designer.json(), { errors: ['You have sent 10 messages in the last minute. Wait a moment, then send it again'] })
  await finished(store, id)
})
