// Starting a prototype, for a designer who has the agent built in to the
// Build page: straight to that page, with no token made, as they need no
// agent of their own. They can still use one, with a link that names no
// prototype. For everyone else, starting one is as it was. Against the
// server as it's really run, with a fake of Amazon Bedrock.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { agentSettings, startModel } from './helpers/model.js'
import { removeStore, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
const NO_NOTIFY = { NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' }
const FOR_AN_AGENT = 'We will save it as yours, and give you a link for your agent to work on it.'
let model
let running
const ada = { email: 'ada@dsit.gov.uk' }
// Not on the list of those who have it.
const cat = { email: 'cat@dsit.gov.uk' }

before(async () => {
  model = await startModel()
  running = await startServer({ STORE: store, ...agentSettings(model, ada.email), ...NO_NOTIFY })
  for (const who of [ada, cat]) who.cookie = await signIn(running, who.email)
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  removeStore(store)
})

const get = (path, { cookie }) => fetch(`${running.base}${path}`, { redirect: 'manual', headers: { Cookie: cookie } })
const send = (path, { cookie }, fields, base = running.base) => fetch(`${base}${path}`, { method: 'POST', redirect: 'manual', headers: { Origin: base, Cookie: cookie }, body: new URLSearchParams(fields) })
const start = (who, fields = { template: 'empty-screen', title: 'Fishing licence' }, base) => send('/account/prototypes/new', who, fields, base)

/** How many tokens this designer has. */
function tokensOf({ email }) {
  const file = new DatabaseSync(storePath(store))
  try {
    return file.prepare('SELECT count(*) AS n FROM tokens JOIN designers ON designers.id = tokens.designer WHERE designers.email = ?').get(email).n
  } finally {
    file.close()
  }
}

test('a designer who has it starts one, and goes straight to its Build page, with no token made', async () => {
  const form = await (await get('/account/prototypes/new', ada)).text()
  assert.ok(form.includes('We will save it as yours, and open it with Claude, who will work on it with you.'), 'the form doesn\'t say what happens')
  assert.doesNotMatch(form, /link for your agent|your agent to work/)

  const started = await start(ada, { template: 'empty-screen', title: ' Fishing licence ' })
  assert.equal(started.status, 303)
  assert.equal(started.headers.get('cache-control'), 'no-store')
  const [, id] = started.headers.get('location').match(/^\/build\/(p[a-z2-7]{20})$/)
  assert.equal((await get(`/build/${id}`, ada)).status, 303)
  const saved = await (await get(`/prototypes/${id}.json`, ada)).json()
  assert.deepEqual([saved.title, Object.keys(saved.screens)], ['Fishing licence', ['home', 'chat', 'settings']])
  assert.equal(tokensOf(ada), 0)
  assert.match(await (await get('/account/agents', ada)).text(), /You have not made any links yet/)

  // What's wrong with the form is said as it always was, and nothing's started.
  const wrong = await start(ada, { template: 'empty-screen', title: '' })
  assert.equal(wrong.status, 422)
  assert.doesNotMatch(await wrong.text(), /link for your agent/)
})

test('a designer who hasn\'t is given a link for their agent, as before, and hears nothing of Claude', async () => {
  const form = await (await get('/account/prototypes/new', cat)).text()
  assert.ok(form.includes(FOR_AN_AGENT))
  const started = await start(cat)
  assert.equal(started.status, 200)
  const page = await started.text()
  assert.match(page, /<h1 class="govuk-heading-l">Give your agent this link<\/h1>/)
  assert.match(page, /\/agents\.md#token=[A-Za-z0-9_-]+&amp;prototype=p[a-z2-7]{20}/)
  assert.match(page, /id="agent-waiting"/)
  assert.equal(tokensOf(cat), 1)
  for (const words of [form, page]) assert.doesNotMatch(words, /with Claude|Bedrock/)
})

test('without a model, being on the list changes nothing', async () => {
  const without = await startServer({ STORE: store, ...agentSettings(model, ada.email), AGENT_MODEL: '', ...NO_NOTIFY })
  try {
    const form = await fetch(`${without.base}/account/prototypes/new`, { headers: { Cookie: ada.cookie } })
    assert.ok((await form.text()).includes(FOR_AN_AGENT))
    assert.equal((await start(ada, undefined, without.base)).status, 200)
  } finally {
    without.stop()
    await without.exited
  }
})

test('a link made in their account, for no prototype, is enough for an agent of theirs to work on one, through the API and MCP', async () => {
  const id = (await start(ada, { template: 'empty-screen', title: 'By my own agent' })).headers.get('location').split('/')[2]
  const made = await (await send('/account/agents', ada, { label: 'Mine' })).text()
  const [, token] = made.match(/\/agents\.md#token=([A-Za-z0-9_-]+)</)
  const authorization = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const api = (path, body) => fetch(`${running.base}/api/prototypes${path}`, { method: body ? 'POST' : 'GET', headers: authorization, body: body && JSON.stringify(body) })

  // It finds it by its title, changes it, and saves it.
  const listed = await (await api('')).json()
  assert.equal(listed.find(({ title }) => title === 'By my own agent').id, id)
  assert.deepEqual((await (await api(`/${id}/draft/replace`, { old: '"title": "By my own agent"', new: '"title": "By their own agent"' })).json()).errors, [])
  assert.deepEqual(await (await api(`/${id}/draft/save`, {})).json(), { id, version: 2 })

  // The designer's message is its to answer: Claude isn't asked.
  assert.equal((await fetch(`${running.base}/build/${id}/messages`, { method: 'POST', headers: { Origin: running.base, Cookie: ada.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Is it you?' }) })).status, 201)
  assert.deepEqual((await (await api(`/${id}/messages`)).json()).messages.map(({ text }) => text), ['Is it you?'])
  assert.equal(model.requests.length, 0)

  // The MCP server says to ask which prototype, and its tools work on it.
  const mcp = async (method, params) => (await (await fetch(`${running.base}/mcp`, { method: 'POST', headers: { ...authorization, Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result
  const { instructions } = await mcp('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  assert.match(instructions, /Ask the designer which prototype to work on: list_prototypes lists them\./)
  assert.match((await mcp('tools/call', { name: 'view_draft', arguments: { prototype: id } })).content[0].text, /"title": "By their own agent"/)
})
