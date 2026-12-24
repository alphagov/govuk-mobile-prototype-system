// Asking Claude on Amazon Bedrock, by itself, for what's awkward to make
// happen through the server: no answer, no network, being told to go
// elsewhere, and credentials that run out. What each answer comes to on the
// Build page is in built-in-agent.test.js.
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { WHY } from '../src/domain/built-in-agent.js'
import { bedrock } from '../src/adapters/bedrock.js'
import { taskCredentials } from '../src/adapters/task-credentials.js'
import { MODEL, says, startModel } from './helpers/model.js'

let model
before(async () => { model = await startModel() })
beforeEach(() => { model.given = 0; model.requests.length = 0; model.wrong.length = 0; model.lasts = 6 * 60 * 60 * 1000 })
after(() => model.stop())

const credentialsFrom = (more = {}) => taskCredentials({ path: model.credentialsPath, url: model.url, ...more })
const asking = (more = {}) => bedrock({ model: MODEL, url: model.url, credentials: credentialsFrom(), ...more })
const message = (role, text) => ({ role, content: [{ type: 'text', text }] })
const request = { system: 'Be brief', tools: [], messages: [message('user', 'Private words')] }
const never = () => new AbortController().signal

/** Runs a server that answers with `handle`, and gives `run` its address. */
async function serving(handle, run) {
  const server = createServer(handle).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    return await run(`http://127.0.0.1:${server.address().port}`)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

test('it answers with the content, why it stopped, and what it used, and nothing else', async () => {
  model.answer = () => says('Hello')
  const answer = await asking()(request, never())
  assert.deepEqual(Object.keys(answer), ['content', 'stop_reason', 'usage'])
  assert.deepEqual(answer.content, [{ type: 'text', text: 'Hello' }])
  assert.deepEqual(model.wrong, [])
})

test('unless a test says otherwise, it asks London\'s own address, and takes only a model\'s own name', async () => {
  const { fetch } = globalThis
  const asked = []
  globalThis.fetch = async address => { asked.push(address); throw new Error('no network here') }
  try {
    const credentials = async () => ({ id: 'a', secret: 'b', token: 'c' })
    assert.equal((await bedrock({ model: MODEL, credentials })(request, never())).failed, 'network')
  } finally {
    globalThis.fetch = fetch
  }
  assert.deepEqual(asked, ['https://bedrock-runtime.eu-west-2.amazonaws.com/model/anthropic.claude-sonnet-5-5/invoke'])
  // Each of these could be answered outside London, or somewhere else altogether.
  for (const name of [
    'eu.anthropic.claude-sonnet-5-5', 'global.anthropic.claude-sonnet-5-5', 'us.anthropic.claude-sonnet-5-5', 'claude-sonnet-5-5',
    'arn:aws:bedrock:eu-west-2:000000000000:inference-profile/eu.anthropic.claude-sonnet-5-5', 'arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-sonnet-5-5',
    'anthropic.claude-sonnet-5-5/../../elsewhere', 'anthropic.claude-sonnet-5-5\n', '',
  ]) assert.throws(() => bedrock({ model: name, credentials: async () => undefined }), /AGENT_MODEL must be one of Claude's own names/, name)
})

test('it marks what to cache in copies, and never changes the conversation', async () => {
  const messages = [message('user', 'One'), message('assistant', 'Two'), message('user', 'Three'), message('assistant', 'Four'), message('user', 'Five')]
  const before = structuredClone(messages)
  await asking()({ ...request, messages }, never())
  assert.deepEqual(messages, before)
  const { body } = model.requests[0]
  assert.deepEqual(body.messages.map(({ content }) => content[0].cache_control?.type), [undefined, undefined, 'ephemeral', undefined, 'ephemeral'])
  assert.deepEqual(model.wrong, [])
})

test('no answer in time, and no network, are each said, and never thrown', async () => {
  model.answer = () => new Promise(() => {})
  const late = await asking({ timeout: 100 })(request, never())
  assert.deepEqual(late, { failed: 'timeout', detail: 'no answer in time' })

  // A port that was in use a moment ago, and isn't now.
  const gone = await serving(() => {}, address => address)
  const credentials = credentialsFrom()
  const unreachable = await asking({ url: gone, credentials })(request, never())
  assert.deepEqual(unreachable, { failed: 'network', detail: 'ECONNREFUSED' })
  for (const { failed } of [late, unreachable]) assert.equal(typeof WHY[failed], 'string')
})

test('it\'s stopped while it waits to ask again, or before it asks, and never asks again after', async () => {
  model.answer = () => ({ status: 529, error: 'overloaded_error', headers: { 'retry-after': '15' } })
  const controller = new AbortController()
  setTimeout(() => controller.abort('asked'), 100)
  const started = Date.now()
  assert.deepEqual(await asking()(request, controller.signal), { failed: 'asked' })
  assert.ok(Date.now() - started < 2000)
  assert.equal(model.requests.length, 1)
  // While it's getting credentials.
  assert.deepEqual(await asking()(request, controller.signal), { failed: 'asked' })
  assert.equal(model.requests.length, 1)
})

test('stopped while it waits for an answer, it still gives it, so what it used can be counted', async () => {
  const controller = new AbortController()
  model.answer = () => { controller.abort('asked'); return says('Too late', { usage: { input_tokens: 5, output_tokens: 7 } }) }
  assert.deepEqual((await asking()(request, controller.signal)).usage, { input_tokens: 5, output_tokens: 7 })
  // One that would be asked again isn't.
  const another = new AbortController()
  model.answer = () => { another.abort('asked'); return { status: 529, error: 'overloaded_error', headers: { 'retry-after': '0' } } }
  assert.deepEqual(await asking()(request, another.signal), { failed: 'asked' })
  assert.equal(model.requests.length, 2)
})

test('it follows no redirect, so what was said goes nowhere else', async () => {
  let elsewhere = 0
  await serving((_, response) => { elsewhere++; response.end('{}') }, other => serving(
    (_, response) => { response.writeHead(307, { Location: other }); response.end() },
    async redirecting => {
      const credentials = credentialsFrom()
      assert.equal((await asking({ url: redirecting, credentials })(request, never())).failed, 'network')
      // Nor when asking for credentials.
      assert.equal(await credentialsFrom({ url: redirecting })(), undefined)
    },
  ))
  assert.equal(elsewhere, 0)
})

test('what it says went wrong never has what was sent in it', async () => {
  // The fake's errors quote the request, as the real API's can.
  model.answer = () => ({ status: 400, error: 'ValidationException' })
  assert.deepEqual(await asking()(request, never()), { failed: 'rejected', detail: '400 ValidationException test-request-id' })
  // Nor if the kind isn't one.
  model.answer = () => ({ status: 400, error: 'Private words' })
  assert.deepEqual(await asking()(request, never()), { failed: 'rejected', detail: '400 test-request-id' })
})

test('the role\'s credentials are asked for once, kept, and renewed before they end', async () => {
  let time = Date.now()
  const credentials = credentialsFrom({ now: () => time })
  const [one, two] = await Promise.all([credentials(), credentials()])
  assert.deepEqual(Object.keys(one), ['id', 'secret', 'token'])
  assert.deepEqual(one, two)
  await credentials()
  assert.equal(model.given, 1)
  // Six hours, less five minutes: they'd still work, but not for long.
  time += model.lasts - 5 * 60 * 1000
  assert.deepEqual(await credentials(), one)
  assert.equal(model.given, 2)
})

test('if ECS gives none, those it has are used until they end, and then there are none, which is said', async () => {
  let time = Date.now()
  let works = true
  await serving((_, response) => {
    const Expiration = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    if (works) return response.end(JSON.stringify({ AccessKeyId: 'a', SecretAccessKey: 'b', Token: 'c', Expiration }))
    response.writeHead(500)
    response.end('Sorry')
  }, async url => {
    const credentials = taskCredentials({ path: '/x', url, now: () => time })
    assert.deepEqual(await credentials(), { id: 'a', secret: 'b', token: 'c' })
    works = false
    time += 55 * 60 * 1000
    assert.deepEqual(await credentials(), { id: 'a', secret: 'b', token: 'c' })
    time += 10 * 60 * 1000
    assert.equal(await credentials(), undefined)
    assert.deepEqual(await asking({ credentials })(request, never()), { failed: 'setUp', detail: 'no credentials from the task\'s role' })
    assert.equal(model.requests.length, 0)
  })
})

test('credentials that have ended, or aren\'t whole, are none', async () => {
  const whole = { AccessKeyId: 'a', SecretAccessKey: 'b', Token: 'c', Expiration: '2999-01-01T00:00:00Z' }
  for (const given of [{ ...whole, Expiration: '2020-01-01T00:00:00Z' }, { ...whole, Expiration: undefined }, { ...whole, Token: undefined }, { ...whole, Token: 'c\nd' }, 'no', null]) {
    await serving((_, response) => response.end(JSON.stringify(given)), async url => assert.equal(await taskCredentials({ path: '/x', url })(), undefined))
  }
  // Only a path, so they're only ever asked for at ECS's own address.
  for (const path of [undefined, '', '@example.com/', 'http://example.com/', '/a b']) assert.throws(() => taskCredentials({ path }), /AWS_CONTAINER_CREDENTIALS_RELATIVE_URI isn't set to a path/)
})
