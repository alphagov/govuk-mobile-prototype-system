// The MCP server, at /mcp, which agents change prototypes through with
// tools, rather than requests to the API. Real JSON-RPC messages, as an MCP
// client sends them, against the server as `npm start` runs it.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EDITS_A_MINUTE } from '../src/domain/draft.js'
import { MESSAGES_A_MINUTE } from '../src/domain/conversation.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, runToken, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let base
const ada = {}
const grace = {}

before(async () => {
  ada.token = (await runToken({ STORE: store }, 'ada@dsit.gov.uk')).token
  grace.token = (await runToken({ STORE: store }, 'grace@dsit.gov.uk')).token
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  base = running.base
  ada.cookie = await signIn(running, 'ada@dsit.gov.uk')
})

after(() => {
  running.stop()
  removeStore(store)
})

const hello = '{\n  "version": "0",\n  "id": "hello",\n  "title": "Hello",\n  "start": "home",\n  "screens": {\n    "home": {\n      "components": [\n        { "type": "text", "text": "Hello" }\n      ]\n    }\n  }\n}\n'

/** A new prototype of Ada's: its id. */
const fresh = (text = hello) => startPrototype(store, 'ada@dsit.gov.uk', text)

/** Sends `body`, a message or text, to /mcp, as an MCP client does. */
function post(body, { token = ada.token, headers = {} } = {}) {
  return fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

let ids = 0

/** Asks `method`, with `params`. Returns the answer, a JSON-RPC response, after checking it's one, to this request. */
async function ask(method, params, options) {
  const id = ++ids
  const response = await post({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) }, options)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('mcp-session-id'), null)
  const answer = await response.json()
  assert.equal(answer.jsonrpc, '2.0')
  assert.equal(answer.id, id)
  return answer
}

/** Calls the tool `name` with `args`. Returns its result. */
async function call(name, args, options) {
  const answer = await ask('tools/call', { name, arguments: args }, options)
  assert.ok(answer.result, JSON.stringify(answer))
  return answer.result
}

/** What a 2026-07-28 client says of itself on every request, in `_meta`. */
const MODERN_META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
}

/**
 * Sends `method`, with `params`, as a 2026-07-28 client does: its version,
 * who it is and what it can do in `_meta`, and the version, method and
 * tool's name in headers too. `meta` and `headers` change or take out
 * (with undefined) any of them.
 */
function postModern(method, params = {}, { meta = {}, headers = {}, ...options } = {}) {
  const id = ++ids
  const sent = {
    'MCP-Protocol-Version': '2026-07-28',
    'Mcp-Method': method,
    ...(method === 'tools/call' ? { 'Mcp-Name': params.name } : {}),
    ...headers,
  }
  const response = post(
    { jsonrpc: '2.0', id, method, params: { ...params, _meta: without({ ...MODERN_META, ...meta }) } },
    { ...options, headers: without(sent) },
  )
  return { id, response }
}

/** `object`, without what's undefined in it. */
const without = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined))

/** Asks `method` as a 2026-07-28 client does. Returns the answer, after checking it's one, to this request. */
async function askModern(method, params, options) {
  const { id, response } = postModern(method, params, options)
  const answered = await response
  assert.equal(answered.status, 200)
  assert.equal(answered.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(answered.headers.get('cache-control'), 'no-store')
  assert.equal(answered.headers.get('mcp-session-id'), null)
  const answer = await answered.json()
  assert.equal(answer.jsonrpc, '2.0')
  assert.equal(answer.id, id)
  return answer
}

/** A tool's result's first text, and whether it's an error. */
const said = result => ({ text: result.content[0].text, isError: result.isError === true })

/** A tool's result's first text, as JSON, checking it isn't an error. */
function answered(result) {
  const { text, isError } = said(result)
  assert.equal(isError, false, text)
  return JSON.parse(text)
}

/** What the designer said, carried with a tool's result, if anything: the messages, each `{ id, text, at }`. */
function carried(result) {
  const block = result.content.slice(1).find(({ text }) => text.startsWith('The designer said'))
  return block ? JSON.parse(block.text.slice(block.text.indexOf('\n') + 1)) : []
}

/** The designer says something on the Build page, as its script sends it. */
async function say(id, text) {
  const response = await fetch(`${base}/build/${id}/messages`, {
    method: 'POST',
    headers: { Origin: base, Cookie: ada.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
  assert.equal(response.status, 201)
  return (await response.json()).id
}

/** What the Build page hears the agent is doing, as it opens: `{ listening, working, delivered }`. */
async function agent(id) {
  const controller = new AbortController()
  const response = await fetch(`${base}/build/${id}/events`, { headers: { Cookie: ada.cookie }, signal: controller.signal })
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  try {
    for (;;) {
      const found = /event: agent\ndata: (.*)\n/.exec(text)
      if (found) return JSON.parse(found[1])
      const { value, done } = await reader.read()
      if (done) throw new Error('The stream ended before saying what the agent is doing')
      text += value
    }
  } finally {
    controller.abort()
  }
}

const within = (seconds, promise) => Promise.race([promise, new Promise((resolve, reject) => setTimeout(() => reject(new Error(`Nothing came in ${seconds} seconds`)), seconds * 1000))])

test('without a token, or with one the site didn\'t make, or withdrawn, it answers 401, asking for one', async () => {
  const withdrawn = (await runToken({ STORE: store }, 'ada@dsit.gov.uk', 'To withdraw')).token
  assert.equal((await runToken({ STORE: store }, '--withdraw', withdrawn)).code, 0)
  for (const token of [null, 'not-one-of-ours', withdrawn]) {
    const response = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { token })
    assert.equal(response.status, 401)
    assert.equal(response.headers.get('www-authenticate'), 'Bearer')
    const answer = await response.json()
    assert.equal(answer.jsonrpc, '2.0')
    assert.equal(answer.id, null)
    assert.match(answer.error.message, /Authorization: Bearer <token>/)
  }
  // Never a cookie.
  const response = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { token: null, headers: { Cookie: ada.cookie } })
  assert.equal(response.status, 401)
})

test('it takes only POST: anything else is a 405, as it has no stream to open', async () => {
  for (const method of ['GET', 'DELETE', 'PUT']) {
    const response = await fetch(`${base}/mcp`, { method, headers: { Authorization: `Bearer ${ada.token}`, Accept: 'text/event-stream' } })
    assert.equal(response.status, 405, method)
    assert.equal(response.headers.get('allow'), 'POST')
    await response.body?.cancel()
  }
})

test('initialising agrees a version of the protocol, says it has tools, and starts no session', async () => {
  for (const asked of ['2025-11-25', '2025-06-18']) {
    const { result } = await ask('initialize', { protocolVersion: asked, capabilities: {}, clientInfo: { name: 'test', version: '1' } })
    assert.equal(result.protocolVersion, asked)
    assert.deepEqual(result.capabilities, { tools: {} })
    assert.equal(result.serverInfo.name, 'govuk-prototypes')
    assert.equal(typeof result.serverInfo.version, 'string')
    assert.match(result.instructions, new RegExp(`${base}/agents\\.md`))
  }
  // A version it doesn't know is answered with the latest it does.
  const { result } = await ask('initialize', { protocolVersion: '1999-01-01', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  assert.equal(result.protocolVersion, '2025-11-25')
})

test('a notification, such as that it\'s initialised, is accepted with a 202, and nothing else', async () => {
  const response = await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
  assert.equal(response.status, 202)
  assert.equal(await response.text(), '')
})

test('it answers a ping', async () => {
  assert.deepEqual((await ask('ping')).result, {})
})

test('it lists its tools, each described in plain words, with what it takes', async () => {
  const { result } = await ask('tools/list')
  assert.deepEqual(result.tools.map(({ name }) => name), ['list_prototypes', 'view_draft', 'replace_text', 'insert_lines', 'save_draft', 'restart_draft', 'show', 'send_message', 'wait_for_message'])
  for (const tool of result.tools) {
    assert.ok(tool.description.length > 40, tool.name)
    assert.equal(tool.inputSchema.type, 'object', tool.name)
    assert.equal(tool.inputSchema.additionalProperties, false, tool.name)
    if (tool.name !== 'list_prototypes') assert.deepEqual(tool.inputSchema.required.slice(0, 1), ['prototype'], tool.name)
  }
})

test('what isn\'t a message it takes is refused, with JSON-RPC\'s own errors', async () => {
  const refused = async (body, status, code, options) => {
    const response = await post(body, options)
    assert.equal(response.status, status, JSON.stringify(body))
    const answer = await response.json()
    assert.equal(answer.error.code, code, JSON.stringify(answer))
    assert.equal(typeof answer.error.message, 'string')
    return answer
  }
  await refused('{ not json', 400, -32700)
  await refused([{ jsonrpc: '2.0', id: 1, method: 'ping' }], 400, -32600)
  await refused({ jsonrpc: '1.0', id: 1, method: 'ping' }, 400, -32600)
  await refused({ jsonrpc: '2.0', id: { an: 'object' }, method: 'ping' }, 400, -32600)
  assert.equal((await refused({ jsonrpc: '2.0', id: 7, method: 'resources/list' }, 200, -32601)).id, 7)
  await refused({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'delete_everything', arguments: {} } }, 200, -32602)
  // A version of the protocol it doesn't speak.
  const answer = await refused({ jsonrpc: '2.0', id: 9, method: 'server/discover' }, 400, -32022, { headers: { 'MCP-Protocol-Version': '2099-01-01' } })
  assert.deepEqual(answer.error.data, { supported: ['2026-07-28', '2025-11-25', '2025-06-18'], requested: '2099-01-01' })
  // One it does is fine.
  assert.equal((await post({ jsonrpc: '2.0', id: 10, method: 'ping' }, { headers: { 'MCP-Protocol-Version': '2025-06-18' } })).status, 200)
})

test('it takes JSON alone, of at most 64 KB, as the API takes an edit', async () => {
  const notJson = await post('ping', { headers: { 'Content-Type': 'text/plain' } })
  assert.equal(notJson.status, 415)
  assert.equal((await notJson.json()).error.code, -32600)
  const id = fresh()
  const big = await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'replace_text', arguments: { prototype: id, old: 'Hello', new: 'x'.repeat(64 * 1024) } } })
  assert.equal(big.status, 413)
  assert.match((await big.json()).error.message, /at most 65536 bytes/)
})

test('a request from a page on another site is refused, so no page can use a token a browser has', async () => {
  const response = await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { Origin: 'https://elsewhere.example' } })
  assert.equal(response.status, 403)
  assert.equal((await response.json()).error.code, -32600)
  // From the site itself, it's fine.
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { headers: { Origin: base } })).status, 200)
})

test('list_prototypes lists the designer\'s prototypes, newest first, as the API does', async () => {
  const id = fresh()
  const listed = answered(await call('list_prototypes', {}))
  assert.deepEqual(listed[0].id, id)
  assert.deepEqual(listed, await (await fetch(`${base}/api/prototypes`, { headers: { Authorization: `Bearer ${ada.token}` } })).json())
  const extra = said(await call('list_prototypes', { all: true }))
  assert.equal(extra.isError, true)
})

test('view_draft shows the draft\'s lines, numbered, all of them or from and to', async () => {
  const id = fresh()
  const { text, isError } = said(await call('view_draft', { prototype: id }))
  assert.equal(isError, false)
  assert.ok(text.startsWith(' 1\t{\n 2\t  "version": "0",\n'), text)
  const some = said(await call('view_draft', { prototype: id, from: 3, to: 4 })).text
  assert.ok(some.startsWith('3\t  "id": "hello",\n4\t  "title": "Hello",\n'), some)
  assert.match(some, /lines 3 to 4/)
  const wrong = said(await call('view_draft', { prototype: id, from: 0 }))
  assert.equal(wrong.isError, true)
  assert.match(wrong.text, /from must be a line of the draft/)
})

test('replace_text and insert_lines edit the draft, answering its lines, what changed and what the checks say, as the API does', async () => {
  const id = fresh()
  // The JSON in it is text: nothing to escape twice.
  assert.deepEqual(answered(await call('replace_text', { prototype: id, old: '"text": "Hello"', new: '"text": "Hello, \\"world\\""' })), { lines: 13, changed: { from: 9, to: 9 }, errors: [] })
  assert.match(said(await call('view_draft', { prototype: id, from: 9, to: 9 })).text, /\{ "type": "text", "text": "Hello, \\"world\\"" \}/)

  assert.deepEqual(answered(await call('insert_lines', { prototype: id, after: 9, text: '        ,{ "type": "text", "text": "Again" }' })), { lines: 14, changed: { from: 10, to: 10 }, errors: [] })

  // A broken draft is kept, with what's wrong.
  const broken = answered(await call('replace_text', { prototype: id, old: '"start": "home"', new: '"start": "nowhere"' }))
  assert.deepEqual(broken.changed, { from: 5, to: 5 })
  assert.ok(broken.errors.length > 0)
  assert.ok(broken.errors.some(error => error.includes('nowhere')), broken.errors.join('\n'))

  // What can't be done is an error, saying why.
  const missing = said(await call('replace_text', { prototype: id, old: 'not in it', new: 'x' }))
  assert.equal(missing.isError, true)
  assert.match(missing.text, /isn't in the draft/)
  const asked = said(await call('insert_lines', { prototype: id, after: -1, text: 'x' }))
  assert.equal(asked.isError, true)
  assert.match(asked.text, /after must be the number of the line/)
})

test('save_draft saves a draft that passes as a new version, and refuses one that doesn\'t', async () => {
  const id = fresh()
  answered(await call('replace_text', { prototype: id, old: '"start": "home"', new: '"start": "nowhere"' }))
  const refused = said(await call('save_draft', { prototype: id }))
  assert.equal(refused.isError, true)
  assert.match(refused.text, /nowhere/)

  answered(await call('replace_text', { prototype: id, old: '"start": "nowhere"', new: '"start": "home"' }))
  answered(await call('replace_text', { prototype: id, old: '"title": "Hello"', new: '"title": "Hello again"' }))
  assert.deepEqual(answered(await call('save_draft', { prototype: id })), { id, version: 2 })
  const saved = await (await fetch(`${base}/api/prototypes/${id}`, { headers: { Authorization: `Bearer ${ada.token}` } })).json()
  assert.equal(saved.title, 'Hello again')
})

test('restart_draft starts the draft again from the latest version', async () => {
  const id = fresh()
  answered(await call('replace_text', { prototype: id, old: '"title": "Hello"', new: '"title": "Gone"' }))
  assert.deepEqual(answered(await call('restart_draft', { prototype: id })), { version: 1, lines: 13 })
  assert.match(said(await call('view_draft', { prototype: id, from: 4, to: 4 })).text, /"title": "Hello"/)
})

test('show shows the designer a screen, a component and a caption, answering how many Build pages saw it', async () => {
  const id = fresh()
  assert.deepEqual(answered(await call('show', { prototype: id, screen: 'home', component: '/screens/home/components/0', caption: 'Here it is' })), { watching: 0 })
  const wrong = said(await call('show', { prototype: id, screen: 'nowhere' }))
  assert.equal(wrong.isError, true)
  assert.match(wrong.text, /screen must be one of the prototype's screens/)
})

test('send_message says something on the Build page, and wait_for_message hears the designer, waiting for them', async () => {
  const id = fresh()
  const sent = answered(await call('send_message', { prototype: id, text: 'Hello, I\'m here' }))
  assert.ok(Number.isInteger(sent.id))
  assert.equal(sent.watching, 0)
  const messages = await (await fetch(`${base}/api/prototypes/${id}/messages`, { headers: { Authorization: `Bearer ${ada.token}` } })).json()
  assert.deepEqual(messages.messages.map(({ from, text }) => [from, text]), [['agent', 'Hello, I\'m here']])

  const started = Date.now()
  const waiting = call('wait_for_message', { prototype: id })
  await new Promise(resolve => setTimeout(resolve, 300))
  const message = await say(id, 'Make the heading bigger')
  const heard = answered(await within(5, waiting))
  assert.ok(Date.now() - started < 5000)
  assert.deepEqual(heard.messages.map(({ id, text }) => [id, text]), [[message, 'Make the heading bigger']])
  assert.equal(heard.watching, 0)
  // It's read, and the agent's working on it.
  assert.deepEqual(await agent(id), { listening: true, working: true, delivered: message })

  // Once read, it isn't heard again: what's unread is.
  const next = await say(id, 'And green')
  const again = answered(await within(5, call('wait_for_message', { prototype: id })))
  assert.deepEqual(again.messages.map(({ id }) => id), [next])
})

test('every tool on a prototype brings what the designer has said that the agent hasn\'t read, and reads it', async () => {
  const id = fresh()
  // Nothing unread, nothing carried.
  assert.deepEqual(carried(await call('view_draft', { prototype: id, from: 1, to: 1 })), [])

  const first = await say(id, 'Call it Hello there')
  const second = await say(id, 'Please')
  const result = await call('replace_text', { prototype: id, old: '"title": "Hello"', new: '"title": "Hello there"' })
  answered(result)
  assert.deepEqual(carried(result).map(({ id, text }) => [id, text]), [[first, 'Call it Hello there'], [second, 'Please']])
  assert.equal((await agent(id)).delivered, second)

  // Read, so not carried again.
  assert.deepEqual(carried(await call('view_draft', { prototype: id, from: 1, to: 1 })), [])

  // Even with a tool that fails.
  const third = await say(id, 'One more thing')
  const failed = await call('replace_text', { prototype: id, old: 'not in it', new: 'x' })
  assert.equal(failed.isError, true)
  assert.deepEqual(carried(failed).map(({ id }) => id), [third])
})

test('using a tool on a prototype is the agent working on it, until it replies', async () => {
  const id = fresh()
  assert.equal((await agent(id)).working, false)
  await call('view_draft', { prototype: id, from: 1, to: 1 })
  assert.equal((await agent(id)).working, true)
  await call('send_message', { prototype: id, text: 'Done' })
  assert.equal((await agent(id)).working, false)
})

test('someone else\'s prototype, or one deleted, or an id that isn\'t one, is answered as one that doesn\'t exist, by every tool', async () => {
  const id = fresh()
  const deleted = fresh()
  const removed = await fetch(`${base}/account/prototypes/${deleted}/delete`, { method: 'POST', redirect: 'manual', headers: { Origin: base, Cookie: ada.cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' })
  assert.equal(removed.status, 303)
  const tools = [
    ['view_draft', {}],
    ['replace_text', { old: 'Hello', new: 'Bye' }],
    ['insert_lines', { after: 1, text: 'x' }],
    ['save_draft', {}],
    ['restart_draft', {}],
    ['show', { screen: 'home' }],
    ['send_message', { text: 'Hello' }],
    ['wait_for_message', {}],
  ]
  for (const [prototype, token] of [[id, grace.token], [deleted, ada.token], ['p' + 'a'.repeat(20), ada.token], ['../etc', ada.token]]) {
    for (const [name, args] of tools) {
      const { text, isError } = said(await call(name, { prototype, ...args }, { token }))
      assert.equal(isError, true, `${name} on ${prototype}`)
      assert.equal(text, 'There\'s no such prototype of yours. list_prototypes lists them', `${name} on ${prototype}`)
    }
  }
  // Untouched.
  assert.match(said(await call('view_draft', { prototype: id, from: 9, to: 9 })).text, /"Hello"/)
  // A tool without one says what it needs.
  const without = said(await call('view_draft', {}))
  assert.equal(without.isError, true)
  assert.match(without.text, /prototype/)
})

test('edits are capped at 60 a minute on each prototype, as through the API', async () => {
  const id = fresh()
  for (let edit = 0; edit < EDITS_A_MINUTE; edit++) {
    answered(await call('insert_lines', { prototype: id, after: 0, text: '' + ' ' }))
  }
  const refused = said(await call('insert_lines', { prototype: id, after: 0, text: ' ' }))
  assert.equal(refused.isError, true)
  assert.match(refused.text, /changed 60 times in the last minute/)
  // Shared with the API, as it's the one prototype.
  const api = await fetch(`${base}/api/prototypes/${id}/draft/insert`, { method: 'POST', headers: { Authorization: `Bearer ${ada.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ after: 0, text: ' ' }) })
  assert.equal(api.status, 429)
})

test('messages are capped at 30 a minute from the agent, as through the API', async () => {
  const id = fresh()
  for (let message = 0; message < MESSAGES_A_MINUTE.agent; message++) {
    answered(await call('send_message', { prototype: id, text: `Message ${message}` }))
  }
  const refused = said(await call('send_message', { prototype: id, text: 'One too many' }))
  assert.equal(refused.isError, true)
  assert.match(refused.text, /30/)
})

test('a 2026-07-28 client discovers the server, lists its tools and calls one, each request standing alone', async () => {
  const { result: found } = await askModern('server/discover')
  assert.equal(found.resultType, 'complete')
  assert.deepEqual(found.supportedVersions, ['2026-07-28', '2025-11-25', '2025-06-18'])
  assert.deepEqual(found.capabilities, { tools: {} })
  assert.equal(found._meta['io.modelcontextprotocol/serverInfo'].name, 'govuk-prototypes')
  assert.equal(typeof found._meta['io.modelcontextprotocol/serverInfo'].version, 'string')
  assert.match(found.instructions, new RegExp(`${base}/agents\\.md`))
  // The instructions are the designer's, so only they may keep them.
  assert.equal(found.ttlMs, 0)
  assert.equal(found.cacheScope, 'private')

  const { result: listed } = await askModern('tools/list')
  assert.equal(listed.resultType, 'complete')
  assert.deepEqual(listed.tools, (await ask('tools/list')).result.tools)
  assert.ok(Number.isInteger(listed.ttlMs) && listed.ttlMs >= 0)
  assert.equal(listed.cacheScope, 'public')

  const id = fresh()
  await say(id, 'Hello agent')
  const { result } = await askModern('tools/call', { name: 'view_draft', arguments: { prototype: id, from: 1, to: 1 } })
  assert.equal(result.resultType, 'complete')
  assert.equal(result.isError, false)
  assert.equal(result.content[0].text.split('\n')[0], '1\t{')
  // What the designer said comes with it, as for an older client.
  assert.deepEqual(carried(result).map(({ text }) => text), ['Hello agent'])
  // A tool's name that needs it may come encoded, as 2026-07-28 says.
  const encoded = `=?base64?${Buffer.from('list_prototypes').toString('base64')}?=`
  const { result: mine } = await askModern('tools/call', { name: 'list_prototypes', arguments: {} }, { headers: { 'Mcp-Name': encoded } })
  assert.equal(answered(mine)[0].id, id)
})

test('a 2026-07-28 request without what that version asks for is refused, with its own errors, to that request', async () => {
  const refused = async (method, params, options, status, code) => {
    const { id, response } = postModern(method, params, options)
    const answer = await (await response).json()
    assert.equal((await response).status, status, JSON.stringify(answer))
    assert.equal(answer.id, id)
    assert.equal(answer.error.code, code, JSON.stringify(answer))
    assert.equal(typeof answer.error.message, 'string')
    return answer
  }
  const call = { name: 'list_prototypes', arguments: {} }
  // What _meta must say: Invalid params.
  for (const meta of [
    { 'io.modelcontextprotocol/clientCapabilities': undefined },
    { 'io.modelcontextprotocol/clientCapabilities': [] },
    { 'io.modelcontextprotocol/protocolVersion': undefined },
    { 'io.modelcontextprotocol/clientInfo': 'test' },
    { 'io.modelcontextprotocol/clientInfo': { name: 'test' } },
  ]) {
    await refused('tools/list', {}, { meta }, 400, -32602)
  }
  const bare = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { headers: { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list' } })
  assert.equal(bare.status, 400)
  assert.equal((await bare.json()).error.code, -32602)

  // Headers missing, or not saying what the message does: HeaderMismatch.
  for (const headers of [
    { 'MCP-Protocol-Version': undefined },
    { 'Mcp-Method': undefined },
    { 'Mcp-Method': 'tools/call' },
  ]) {
    await refused('tools/list', {}, { headers }, 400, -32020)
  }
  await refused('tools/list', {}, { meta: { 'io.modelcontextprotocol/protocolVersion': '2025-11-25' } }, 400, -32020)
  // _meta is what makes it 2026-07-28, whatever the header says.
  await refused('tools/list', {}, { headers: { 'MCP-Protocol-Version': '2025-11-25' } }, 400, -32020)
  await refused('tools/call', call, { headers: { 'Mcp-Name': undefined } }, 400, -32020)
  await refused('tools/call', call, { headers: { 'Mcp-Name': 'view_draft' } }, 400, -32020)
  await refused('tools/call', call, { headers: { 'Mcp-Name': `=?base64?${Buffer.from('view_draft').toString('base64')}?=` } }, 400, -32020)

  // A method it doesn't have in 2026-07-28, which has no handshake and no ping: Not Found.
  for (const method of ['resources/list', 'ping', 'initialize']) {
    await refused(method, {}, {}, 404, -32601)
  }

  // Checked only once the token and the page it's from are.
  const { response: stranger } = postModern('server/discover', {}, { token: null })
  assert.equal((await stranger).status, 401)
  const { response: elsewhere } = postModern('server/discover', {}, { headers: { Origin: 'https://elsewhere.example' } })
  assert.equal((await elsewhere).status, 403)
})

test('an older client still starts with initialize, and is answered as before', async () => {
  const { result } = await ask('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }, { headers: { 'MCP-Protocol-Version': '2025-11-25' } })
  assert.equal(result.protocolVersion, '2025-11-25')
  const { result: listed } = await ask('tools/list', undefined, { headers: { 'MCP-Protocol-Version': '2025-11-25' } })
  assert.deepEqual(Object.keys(listed), ['tools'])
  const id = fresh()
  const called = await call('view_draft', { prototype: id, from: 1, to: 1 }, { headers: { 'MCP-Protocol-Version': '2025-06-18' } })
  assert.deepEqual(Object.keys(called), ['content', 'isError'])
  // Without the header, as a client before 2025-06-18 sends it, too.
  assert.deepEqual(Object.keys((await ask('tools/list')).result), ['tools'])
})

test('a link made for a prototype started in the account names it to the agent, and connecting with it is the agent connecting', async () => {
  const started = await fetch(`${base}/account/prototypes/new`, {
    method: 'POST',
    headers: { Origin: base, Cookie: ada.cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ template: 'empty-screen', title: 'Fish for a licence' }),
  })
  assert.equal(started.status, 200)
  const page = await started.text()
  const [, token, id] = page.match(/#token=([A-Za-z0-9_-]+)&amp;prototype=(p[a-z2-7]{20})/)
  const connected = async () => (await (await fetch(`${base}/account/prototypes/${id}/agent`, { headers: { Cookie: ada.cookie } })).json()).connected
  assert.equal(await connected(), false)

  const { result } = await ask('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }, { token })
  assert.ok(result.instructions.includes(`Fish for a licence, ${id}`), result.instructions)
  assert.equal(await connected(), true)

  // The command for it is on the page, with the same token.
  assert.ok(page.includes(`claude mcp add --transport http govuk-prototypes ${base}/mcp --header &quot;Authorization: Bearer ${token}&quot;`), 'the page has no command to connect with MCP')
  // Another token names no prototype.
  const other = (await ask('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result.instructions
  assert.doesNotMatch(other, /was made for/)
  // A 2026-07-28 client is told the same, as it discovers the server.
  const discovered = (await askModern('server/discover', {}, { token })).result.instructions
  assert.ok(discovered.includes(`Fish for a licence, ${id}`), discovered)
  assert.doesNotMatch((await askModern('server/discover')).result.instructions, /was made for/)
})

test('the instructions for agents name each tool, so an agent connected knows it has them', () => {
  const instructions = readFileSync(`${ROOT}site/agents.md`, 'utf8')
  for (const name of ['list_prototypes', 'view_draft', 'replace_text', 'insert_lines', 'save_draft', 'restart_draft', 'show', 'send_message', 'wait_for_message']) {
    assert.ok(instructions.includes(`\`${name}\``), name)
  }
})
