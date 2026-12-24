// Claude, on the Build page, is the one way to change a prototype, as David
// decided on 24 December 2026. Until then, a designer could bring an agent of
// their own, with a link, an API, an MCP server and skills this site
// published. This holds what's left of that: the old addresses say what to
// do, a token made before does nothing, and what an agent of theirs said is
// still in the chat. As a browser and an agent find it, against the server as
// `npm start` runs it.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { hash } from '../src/adapters/secrets.js'
import { openStore, storePath } from '../src/adapters/sqlite.js'
import { agentSettings, startModel } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
const email = 'ada@dsit.gov.uk'
const TEMPLATE = readFileSync(`${ROOT}templates/empty-screen.json`, 'utf8')
let model, running, cookie

before(async () => {
  model = await startModel()
  running = await startServer({ STORE: store, ...agentSettings(model), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  cookie = await signIn(running, email)
})

after(() => {
  running.stop()
  model.stop()
  removeStore(store)
})

/** A request as it's written, going nowhere else. */
const send = (path, options = {}) => fetch(`${running.base}${path}`, { redirect: 'manual', ...options })

/** The first events of a Build page's stream, up to the last it sends as it opens. */
async function opened(id, { base = running.base, session = cookie, last } = {}) {
  const controller = new AbortController()
  const { body } = await fetch(`${base}/build/${id}/events`, { headers: { Cookie: session }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) })
  const events = []
  let text = ''
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    text += chunk
    const blocks = text.split('\n\n')
    text = blocks.pop()
    for (const block of blocks) {
      const [, event, data] = /^event: (.*)\ndata: (.*)$/.exec(block) ?? []
      if (event) events.push([event, JSON.parse(data)])
    }
    if (events.some(([event]) => event === last)) break
  }
  controller.abort()
  return events
}

test('an agent of the designer\'s own is told, in a sentence, what to do instead', async () => {
  const token = 'not-a-real-token-for-tests-only'
  const db = new DatabaseSync(storePath(store))
  const designer = db.prepare('SELECT id FROM designers WHERE email = ?').get(email).id
  const row = { id: 't00000000000000000000', hash: hash(token), designer, created_at: '2026-12-20T10:00:00.000Z' }
  db.prepare(`INSERT INTO tokens (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row))
  const id = startPrototype(store, email, TEMPLATE)
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const requests = [
    ['/api/prototypes'], ['/api/', {}], ['/api'],
    [`/api/prototypes/${id}`],
    [`/api/prototypes/${id}/draft/replace`, { method: 'POST', body: '{"old":"a","new":"b"}' }],
    [`/api/prototypes/${id}/messages?wait=50`],
    ['/mcp', { method: 'POST', body: '{"jsonrpc":"2.0","id":1,"method":"initialize"}' }], ['/mcp'],
    ['/agents.md'],
    ['/skills/prototype-build/SKILL.md'], ['/skills/prototype-live/SKILL.md'],
  ]
  for (const [path, options] of requests) {
    const answer = await send(path, { headers, ...options })
    assert.equal(answer.status, 410, path)
    assert.match(answer.headers.get('content-type'), /^text\/plain/)
    assert.equal(answer.headers.get('cache-control'), 'no-store')
    const words = await answer.text()
    assert.match(words, /^[A-Z].*\.\n$/)
    assert.ok(!words.includes(". "), "one sentence")
    assert.match(words, /the agent there/)
    assert.ok(words.includes(`${running.base}/get-started/`), 'where to go')
  }
  // Not read, and not touched.
  assert.deepEqual({ ...db.prepare('SELECT id, hash, designer, created_at FROM tokens').get() }, row)
  assert.equal(db.prepare('SELECT last_used_at FROM tokens').get().last_used_at, null)
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM drafts').get().count, 0)
  db.close()
})

test('a body too big to wait for is still answered', async () => {
  const answer = await send('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'x'.repeat(1_000_000) })
  assert.equal(answer.status, 410)
})

test('a person who opens an old page goes to Get started', async () => {
  for (const path of ['/agents', '/agents/', '/account/agents']) {
    for (const headers of [{}, { Cookie: cookie }]) {
      const answer = await send(path, { headers })
      assert.equal(answer.status, 303, path)
      assert.equal(answer.headers.get('location'), '/get-started/')
      assert.equal(answer.headers.get('cache-control'), 'no-store')
    }
  }
  assert.equal((await send('/get-started/')).status, 200)
})

test('nothing on the site sends anyone to an agent of their own', async () => {
  for (const path of ['/', '/get-started/', '/home-screen/', '/account/', '/account/prototypes/', '/account/prototypes/new', '/sign-in/']) {
    const answer = await send(path, { headers: path === '/sign-in/' ? {} : { Cookie: cookie } })
    assert.equal(answer.status, 200, path)
    const page = await answer.text()
    assert.doesNotMatch(page, /href="[^"]*(agents|\/api|\/mcp|\/skills)/, path)
    assert.doesNotMatch(page, /your (own )?agent|agent of your own/i, path)
  }
})

test('a chat with an agent of the designer\'s own still opens, with everything said, and Claude is told it wasn\'t all its own', async () => {
  const id = startPrototype(store, email, TEMPLATE)
  const opening = openStore(storePath(store))
  const said = [
    { id: 1, from: 'designer', text: 'Make it green', at: '2026-12-20T10:00:00.000Z' },
    { id: 2, from: 'agent', text: 'It\'s **green** now', at: '2026-12-20T10:01:00.000Z' },
  ]
  for (const message of said) opening.addMessage({ prototype: id, ...message, keep: 200 })
  opening.setConversation({ prototype: id, readTo: 1, clearedTo: 0, forgottenTo: 0, working: false })
  opening.close()

  const events = await opened(id, { last: 'message' })
  assert.deepEqual(events.filter(([event]) => event === 'message').map(([, message]) => message)[0], said[0])
  assert.deepEqual(events.find(([event]) => event === 'agent')[1], { working: false, delivered: 1 })

  const asked = new Promise(resolve => { model.answer = body => { resolve(body.messages); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'It is' }] } } })
  const sent = await send(`/build/${id}/messages`, { method: 'POST', headers: { Origin: running.base, Cookie: cookie, 'Content-Type': 'application/json' }, body: '{"text":"Is it?"}' })
  assert.equal(sent.status, 201)
  const messages = await asked
  assert.deepEqual(messages.slice(0, 2).map(({ role, content }) => [role, content[0].text]), [['user', 'Make it green'], ['assistant', 'It\'s **green** now']])
  assert.match(messages[2].content[0].text, /another agent/)
  assert.deepEqual(model.wrong, [])
})

test('without a model, the Build page says so, and refuses a message, rather than leave anyone waiting', async () => {
  const without = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  try {
    const session = await signIn(without, 'bob@dsit.gov.uk')
    const headers = { Origin: without.base, Cookie: session }
    const started = await fetch(`${without.base}/account/prototypes/new`, { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams({ template: 'empty-screen', title: 'Apply' }) })
    assert.equal(started.status, 303)
    const id = started.headers.get('location').match(/^\/build\/(p[a-z2-7]{20})$/)[1]
    const events = await opened(id, { base: without.base, session, last: 'agent' })
    assert.deepEqual(events[0], ['talk', { talk: true, claude: false }])
    assert.ok(!events.some(([event]) => event === 'introduction'))
    const refused = await fetch(`${without.base}/build/${id}/messages`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{"text":"Hello?"}' })
    assert.equal(refused.status, 503)
    assert.match((await refused.json()).errors[0], /The agent is not set up on this site/)
    const db = new DatabaseSync(storePath(store))
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM messages WHERE prototype = ?').get(id).count, 0)
    db.close()
  } finally {
    without.stop()
    await without.exited
  }
})
