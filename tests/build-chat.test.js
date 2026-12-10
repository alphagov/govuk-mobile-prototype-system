// The conversation on the Build page, against the server as `npm start`
// runs it: the designer says something on the page, their agent, waiting
// with its token, hears it, and replies, and every page open on the
// prototype sees both. Each test on a prototype of its own, so their
// conversations are apart.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ROOT, removeStore, runToken, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let base
const ada = {}
const bob = {}

before(async () => {
  ada.token = (await runToken({ STORE: store }, 'ada@dsit.gov.uk')).token
  bob.token = (await runToken({ STORE: store }, 'bob@dsit.gov.uk')).token
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  base = running.base
  ada.cookie = await signIn(running, 'ada@dsit.gov.uk')
  bob.cookie = await signIn(running, 'bob@dsit.gov.uk')
})

after(() => {
  running.stop()
  removeStore(store)
})

/** A new prototype of Ada's: its id. */
async function fresh() {
  const prototype = readFileSync(`${ROOT}templates/empty-screen.json`, 'utf8')
  return (await (await fetch(`${base}/api/prototypes`, { method: 'POST', headers: { Authorization: `Bearer ${ada.token}`, 'Content-Type': 'application/json' }, body: prototype })).json()).id
}

/** The designer says something, from the Build page, as its script sends it: with the site's Origin and their session. */
const say = (id, body, { who = ada, origin = base, type = 'application/json' } = {}) => fetch(`${base}/build/${id}/messages`, {
  method: 'POST',
  headers: { ...(origin ? { Origin: origin } : {}), ...(who ? { Cookie: who.cookie } : {}), 'Content-Type': type },
  body: typeof body === 'string' ? body : JSON.stringify(body),
})

/** The agent says something, with its token. */
const reply = (id, body, who = ada) => fetch(`${base}/api/prototypes/${id}/messages`, {
  method: 'POST',
  headers: { ...(who ? { Authorization: `Bearer ${who.token}` } : {}), 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
})

/** The agent asks what's been said, with its token, with `query`, such as `?after=1&wait=10`. */
const hear = (id, query = '', { who = ada, signal } = {}) => fetch(`${base}/api/prototypes/${id}/messages${query}`, { headers: who ? { Authorization: `Bearer ${who.token}` } : {}, signal })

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
        return { event: field('event'), data: JSON.parse(field('data')) }
      }
      const { value, done } = await reader.read()
      if (done) return { ended: true }
      text += value
    }
  }
  // First, that the designer may talk to their agent.
  assert.deepEqual(await next(), { event: 'talk', data: { talk: true } })
  return { next, close: () => controller.abort() }
}

const within = (seconds, promise) => Promise.race([promise, new Promise((resolve, reject) => setTimeout(() => reject(new Error(`Nothing came in ${seconds} seconds`)), seconds * 1000))])
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/

test('the designer\'s message reaches their agent, waiting for it, and every page open', async () => {
  const id = await fresh()
  const page = await listen(id)
  try {
    assert.equal((await page.next()).event, 'version')
    assert.equal((await page.next()).event, 'agent')
    const started = Date.now()
    const waiting = hear(id, '?wait=20')
    // The page hears the agent is listening.
    assert.deepEqual(await within(5, page.next()), { event: 'agent', data: { listening: true, working: false, delivered: 0 } })

    const said = await say(id, { text: '  Make the button green  ' })
    assert.equal(said.status, 201)
    assert.equal(said.headers.get('cache-control'), 'no-store')
    const { id: message } = await said.json()
    assert.ok(Number.isInteger(message))

    const heard = await within(5, waiting)
    assert.ok(Date.now() - started < 5000, 'the agent waited the whole time')
    assert.equal(heard.status, 200)
    assert.equal(heard.headers.get('cache-control'), 'no-store')
    const { messages, next, watching } = await heard.json()
    assert.equal(messages.length, 1)
    assert.deepEqual({ ...messages[0], at: undefined }, { id: message, from: 'designer', text: 'Make the button green', at: undefined })
    assert.match(messages[0].at, ISO)
    assert.equal(next, message)
    assert.equal(watching, 1)
    assert.deepEqual(await within(5, page.next()), { event: 'message', data: messages[0] })
  } finally {
    page.close()
  }
})

test('the agent\'s reply reaches every page open, and it hears how many', async () => {
  const id = await fresh()
  const pages = [await listen(id), await listen(id)]
  try {
    for (const page of pages) { await page.next(); await page.next() }
    const answer = await reply(id, { text: 'Done: it\'s green now' })
    assert.equal(answer.status, 201)
    const { id: message, watching } = await answer.json()
    assert.equal(watching, 2)
    for (const page of pages) {
      const { event, data } = await within(5, page.next())
      assert.equal(event, 'message')
      assert.deepEqual({ ...data, at: undefined }, { id: message, from: 'agent', text: 'Done: it\'s green now', at: undefined })
    }
  } finally {
    for (const page of pages) page.close()
  }
})

test('a page opened later is sent what\'s been said so far, and the agent can ask for it all', async () => {
  const id = await fresh()
  const first = await (await say(id, { text: 'One' })).json()
  const second = await (await reply(id, { text: 'Two' })).json()
  const third = await (await say(id, { text: 'Three' })).json()
  // Each bigger than the one before.
  assert.ok(first.id < second.id && second.id < third.id)

  const page = await listen(id)
  try {
    await page.next()
    await page.next()
    for (const [message, from, text] of [[first, 'designer', 'One'], [second, 'agent', 'Two'], [third, 'designer', 'Three']]) {
      const { event, data } = await within(5, page.next())
      assert.equal(event, 'message')
      assert.deepEqual([data.id, data.from, data.text], [message.id, from, text])
    }
  } finally {
    page.close()
  }

  const all = await (await hear(id)).json()
  assert.deepEqual(all.messages.map(({ from, text }) => [from, text]), [['designer', 'One'], ['agent', 'Two'], ['designer', 'Three']])
  assert.equal(all.next, third.id)
  // Only what's newer than `after`, both sides', without waiting.
  const since = await (await hear(id, `?after=${first.id}&wait=20`)).json()
  assert.deepEqual(since.messages.map(({ text }) => text), ['Two', 'Three'])
  assert.equal(since.next, third.id)
})

test('with nothing new from the designer, the agent waits, and is answered with nothing when the wait is over', async () => {
  const id = await fresh()
  const mine = await (await reply(id, { text: 'Anything else?' })).json()
  const started = Date.now()
  // Its own message doesn't end the wait: only the designer's does.
  const answer = await (await hear(id, `?after=${mine.id}&wait=1`)).json()
  assert.ok(Date.now() - started >= 900, 'it didn\'t wait')
  assert.deepEqual(answer, { messages: [], next: mine.id, watching: 0 })
  // Without a wait, at once.
  const at = Date.now()
  assert.deepEqual((await (await hear(id, `?after=${mine.id}`)).json()).messages, [])
  assert.ok(Date.now() - at < 900)
})

test('pages hear when the agent stops listening, a few seconds after it last asked', { timeout: 30_000 }, async () => {
  const id = await fresh()
  const page = await listen(id)
  try {
    await page.next()
    assert.deepEqual(await page.next(), { event: 'agent', data: { listening: false, working: false, delivered: 0 } })
    await hear(id, '?wait=1')
    assert.deepEqual(await within(5, page.next()), { event: 'agent', data: { listening: true, working: false, delivered: 0 } })
    const answered = Date.now()
    assert.deepEqual(await within(15, page.next()), { event: 'agent', data: { listening: false, working: false, delivered: 0 } })
    assert.ok(Date.now() - answered > 8000, 'it stopped listening as soon as the agent was answered, not after a moment to ask again')
  } finally {
    page.close()
  }
})

/** Reads a page's events until an `agent` event, skipping others, and returns its data. */
async function agent(page) {
  for (;;) {
    const { event, data, ended } = await within(5, page.next())
    if (ended) throw new Error('The stream ended')
    if (event === 'agent') return data
  }
}

test('a message waits for the agent to read it, and once an agent\'s request returns it, every page hears it\'s delivered', async () => {
  const id = await fresh()
  const page = await listen(id)
  try {
    assert.equal((await page.next()).event, 'version')
    assert.deepEqual(await page.next(), { event: 'agent', data: { listening: false, working: false, delivered: 0 } })
    const first = await (await say(id, { text: 'One' })).json()
    const second = await (await say(id, { text: 'Two' })).json()
    assert.equal((await page.next()).event, 'message')
    assert.equal((await page.next()).event, 'message')

    // The agent reads them: they're delivered, up to the last, and it's at work on them.
    assert.deepEqual((await (await hear(id, `?after=${first.id - 1}`)).json()).messages.map(({ text }) => text), ['One', 'Two'])
    assert.deepEqual(await agent(page), { listening: false, working: true, delivered: second.id })
  } finally {
    page.close()
  }
  // A page opened later hears it as it is.
  const later = await listen(id)
  try {
    assert.equal((await later.next()).event, 'version')
    const { event, data } = await later.next()
    assert.equal(event, 'agent')
    assert.equal(data.delivered, (await (await hear(id)).json()).next)
  } finally {
    later.close()
  }
})

test('while the agent works on the prototype, every page hears it\'s working, until it replies; waiting for a message isn\'t working', async () => {
  const id = await fresh()
  const page = await listen(id)
  try {
    await page.next()
    assert.equal((await agent(page)).working, false)

    // Saving, or getting it, is working on it.
    const latest = await (await fetch(`${base}/api/prototypes/${id}`, { headers: { Authorization: `Bearer ${ada.token}` } })).text()
    assert.equal((await fetch(`${base}/api/prototypes/${id}`, { method: 'PUT', headers: { Authorization: `Bearer ${ada.token}`, 'Content-Type': 'application/json' }, body: latest })).status, 200)
    assert.deepEqual(await agent(page), { listening: false, working: true, delivered: 0 })

    // Replying is done working.
    await reply(id, { text: 'Saved it' })
    assert.deepEqual(await agent(page), { listening: false, working: false, delivered: 0 })

    // Waiting for a message is listening, not working.
    await hear(id, '?wait=1')
    assert.deepEqual(await agent(page), { listening: true, working: false, delivered: 0 })

    // Someone else's agent does nothing to it.
    const next = agent(page)
    let came = false
    next.then(() => { came = true }, () => {})
    assert.equal((await fetch(`${base}/api/prototypes/${id}`, { headers: { Authorization: `Bearer ${bob.token}` } })).status, 404)
    await new Promise(resolve => setTimeout(resolve, 500))
    assert.equal(came, false, 'someone else\'s agent made it working')
    // Asking without waiting, between steps, is working.
    await hear(id, '?wait=0')
    assert.deepEqual(await next, { listening: true, working: true, delivered: 0 })
  } finally {
    page.close()
  }
})

test('an agent may wait three times at once on a prototype, and one that goes away stops waiting', async () => {
  const id = await fresh()
  const controllers = [new AbortController(), new AbortController(), new AbortController()]
  const waits = controllers.map(({ signal }) => hear(id, '?wait=50', { signal }).catch(() => undefined))
  await new Promise(resolve => setTimeout(resolve, 200))
  const fourth = await hear(id, '?wait=50')
  assert.equal(fourth.status, 429)
  assert.deepEqual(await fourth.json(), { errors: ['You\'re already waiting for messages about this prototype 3 times. Wait for one of those to answer'] })
  for (const controller of controllers) controller.abort()
  await Promise.all(waits)
  await new Promise(resolve => setTimeout(resolve, 200))
  // They've gone, so another may wait.
  const again = new AbortController()
  const waiting = hear(id, '?wait=50', { signal: again.signal })
  const said = await say(id, { text: 'Hello' })
  assert.equal(said.status, 201)
  assert.equal((await within(5, waiting)).status, 200)
})

test('a message from the page is taken only from this site, from the prototype\'s designer', async () => {
  const id = await fresh()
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
  assert.deepEqual((await (await hear(id)).json()).messages, [])
})

test('the agent hears and replies with its token, about its designer\'s prototypes alone', async () => {
  const id = await fresh()
  for (const answer of [await hear(id, '', { who: null }), await reply(id, { text: 'Hi' }, null)]) {
    assert.equal(answer.status, 401)
  }
  for (const answer of [await hear(id, '', { who: bob }), await reply(id, { text: 'Hi' }, bob)]) {
    assert.equal(answer.status, 404)
    assert.deepEqual(await answer.json(), { errors: ['There\'s no such prototype of yours'] })
  }
  // Not with the session's cookie: the API never reads it.
  const cookie = await fetch(`${base}/api/prototypes/${id}/messages`, { headers: { Cookie: ada.cookie } })
  assert.equal(cookie.status, 401)
})

test('a message is text, of up to 2,000 characters, as JSON, and says what\'s wrong', async () => {
  const id = await fresh()
  const cases = [
    [[], ['Send a JSON object, such as { "text": "I\'ve made the button green" }']],
    [{}, ['text must be text, of 1 to 2000 characters']],
    [{ text: '   ' }, ['text must be text, of 1 to 2000 characters']],
    [{ text: 'a'.repeat(2001) }, ['text must be text, of 1 to 2000 characters']],
    [{ text: 3 }, ['text must be text, of 1 to 2000 characters']],
    [{ text: 'Hello', to: 'agent' }, ['A message has a text, not "to"']],
  ]
  for (const send of [say, reply]) {
    for (const [asked, errors] of cases) {
      const response = await send(id, asked)
      assert.equal(response.status, 422, `${send.name}: ${JSON.stringify(asked)}`)
      assert.deepEqual(await response.json(), { errors }, `${send.name}: ${JSON.stringify(asked)}`)
    }
    const notJson = await send(id, '{"text":')
    assert.equal(notJson.status, 422)
    assert.deepEqual(await notJson.json(), { errors: ['It isn\'t JSON'] })
    const big = await send(id, { text: 'Hello', padding: ' '.repeat(10_001) })
    assert.equal(big.status, 413)
    assert.deepEqual(await big.json(), { errors: ['A message may be at most 10000 bytes'] })
  }
  const form = await say(id, 'text=Hello', { type: 'application/x-www-form-urlencoded' })
  assert.equal(form.status, 415)
  assert.deepEqual(await form.json(), { errors: ['Send a message as application/json'] })
  // 2,000 characters, however many bytes each is, is a message.
  assert.equal((await say(id, { text: '👋'.repeat(2000) })).status, 201)
})

test('the designer may send 10 messages a minute, and the agent 30', async () => {
  const id = await fresh()
  for (let count = 0; count < 10; count++) assert.equal((await say(id, { text: `Message ${count + 1}` })).status, 201)
  const designer = await say(id, { text: 'One more' })
  assert.equal(designer.status, 429)
  assert.deepEqual(await designer.json(), { errors: ['You have sent 10 messages in the last minute. Wait a moment, then send it again'] })
  for (let count = 0; count < 30; count++) assert.equal((await reply(id, { text: `Reply ${count + 1}` })).status, 201)
  const agent = await reply(id, { text: 'One more' })
  assert.equal(agent.status, 429)
  assert.deepEqual(await agent.json(), { errors: ['You have sent 30 messages in the last minute. Wait a moment, then send it again'] })
})

test('how the agent asks is checked', async () => {
  const id = await fresh()
  for (const [query, errors] of [
    ['?after=one', ['after must be the id of the last message you have, a whole number, or 0 for them all']],
    ['?after=-1', ['after must be the id of the last message you have, a whole number, or 0 for them all']],
    ['?wait=51', ['wait must be a whole number of seconds, from 0 to 50']],
    ['?wait=1.5', ['wait must be a whole number of seconds, from 0 to 50']],
    ['?since=4', ['Ask with after and wait, not "since"']],
  ]) {
    const response = await hear(id, query)
    assert.equal(response.status, 422, query)
    assert.deepEqual(await response.json(), { errors }, query)
  }
})
