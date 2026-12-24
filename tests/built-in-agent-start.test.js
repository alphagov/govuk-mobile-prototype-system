// When the agent built in to the Build page is there, for every designer,
// and when it isn't: only without a model to ask. And that the server stops
// cleanly while it's working.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MODEL, SECRET, TOKEN, agentSettings, startModel } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { removeStore, signIn, startServer, testStore } from './helpers/run.js'

const email = 'ada@dsit.gov.uk'
const NO_NOTIFY = { NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' }
const PROTOTYPE = { version: '0', id: 'a', title: 'A', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } }
let model
const store = testStore()

before(async () => { model = await startModel() })
after(() => {
  model.stop()
  removeStore(store)
})

const post = (running, path, cookie, body) => fetch(`${running.base}${path}`, { method: 'POST', headers: { Origin: running.base, Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })

/** What a Build page that opens is sent at once: each event, and what's in it. */
async function opened(running, id, cookie) {
  const response = await fetch(`${running.base}/build/${id}/events`, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(500) })
  let text = ''
  try {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) text += chunk
  } catch { /* That was all of it. */ }
  return [...text.matchAll(/^event: (\w+)\ndata: (.*)$/gm)].map(([, event, data]) => [event, JSON.parse(data)])
}

test('without a model, there\'s no Claude: a message is refused, as nothing would answer it, and there\'s nothing to stop', async () => {
  const running = await startServer({ STORE: store, ...agentSettings(model), AGENT_MODEL: '', ...NO_NOTIFY })
  try {
    const cookie = await signIn(running, email)
    const id = startPrototype(store, email, PROTOTYPE)
    // Neither its introduction nor its cost, and the page is told it isn't here.
    const events = await opened(running, id, cookie)
    assert.deepEqual(events.map(([event]) => event), ['talk', 'version', 'draft', 'look', 'agent'])
    assert.deepEqual([events[0][1], events.at(-1)[1]], [{ talk: true, claude: false }, { working: false, delivered: 0 }])
    assert.equal((await post(running, `/build/${id}/messages`, cookie, { text: 'Hello?' })).status, 503)
    assert.deepEqual(await (await post(running, `/build/${id}/stop`, cookie)).json(), { stopped: false })
    await new Promise(resolve => setTimeout(resolve, 300))
    assert.equal(model.requests.length, 0)
  } finally {
    running.stop()
    await running.exited
  }
})

/** Checks the server won't start with these settings, and that it says why, without anything secret. */
async function refuses(settings, why) {
  const started = startServer({ STORE: store, ...NO_NOTIFY, ...settings }).then(running => { running.stop(); return 'it started' })
  await assert.rejects(started, ({ message }) => {
    assert.match(message, why)
    for (const secret of [SECRET, TOKEN]) assert.ok(!message.includes(secret))
    return true
  })
}

test('with settings that can\'t be right, the server won\'t start, and says why', async () => {
  const right = agentSettings(model)
  await Promise.all([
    // An inference profile, which could send what designers say outside London.
    refuses({ ...right, AGENT_MODEL: 'eu.anthropic.claude-sonnet-5-5' }, /AGENT_MODEL must be one of Claude's own names/),
    // Not in an ECS task, so there's no role to sign in as.
    refuses({ ...right, AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '' }, /AWS_CONTAINER_CREDENTIALS_RELATIVE_URI isn't set to a path/),
    // Anywhere but this machine, in place of AWS.
    ...['https://bedrock.example', 'http://127.0.0.1@bedrock.example:80', 'http://127.0.0.1:80@bedrock.example', 'http://127.0.0.1.example:80'].map(url =>
      refuses({ ...right, AGENT_TEST_URL: url }, /AGENT_TEST_URL is only for tests/)),
    // Nor for the bucket images in the chat are in, whose name must be one.
    refuses({ ...right, IMAGE_BUCKET: 'example', IMAGE_TEST_URL: 'https://bucket.example' }, /IMAGE_TEST_URL is only for tests/),
    refuses({ ...right, IMAGE_BUCKET: 'example; script-src *' }, /IMAGE_BUCKET must be a bucket's name/),
  ])
})

test('what\'s set here for AWS, or the agent, never reaches a server a test starts', async () => {
  // As it would be on the machine of someone signed in to AWS.
  const here = { AWS_ACCESS_KEY_ID: 'not-real', AWS_SECRET_ACCESS_KEY: 'not-real', AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '/not-real' }
  Object.assign(process.env, here)
  try {
    await refuses({ AGENT_MODEL: MODEL }, /AWS_CONTAINER_CREDENTIALS_RELATIVE_URI isn't set to a path/)
  } finally {
    for (const name of Object.keys(here)) delete process.env[name]
  }
})

test('with a model, a designer has it, over HTTPS too, and a list of designers left over from before is ignored', async () => {
  const running = await startServer({ STORE: store, ...agentSettings(model), AGENT_DESIGNERS: 'bob@dsit.gov.uk', ...NO_NOTIFY })
  try {
    const cookie = await signIn(running, email)
    const id = startPrototype(store, email, PROTOTYPE)
    assert.deepEqual((await opened(running, id, cookie)).find(([event]) => event === 'talk')[1], { talk: true, claude: true })
  } finally {
    running.stop()
    await running.exited
  }
  const hosted = await startServer({ STORE: store, ORIGIN: 'https://prototypes.example', ...agentSettings(model), ...NO_NOTIFY })
  hosted.stop()
  await hosted.exited
})

test('the server stops at once, cleanly, while it\'s working', async () => {
  const running = await startServer({ STORE: store, ...agentSettings(model), ...NO_NOTIFY })
  try {
    const cookie = await signIn(running, email)
    const id = startPrototype(store, email, PROTOTYPE)
    const asked = new Promise(resolve => { model.answer = () => { resolve(); return new Promise(() => {}) } })
    await post(running, `/build/${id}/messages`, cookie, { text: 'Hello?' })
    await Promise.race([asked, new Promise((resolve, reject) => setTimeout(reject, 5000, new Error('the model was never asked')).unref())])
  } catch (error) {
    running.stop()
    throw error
  }
  const started = Date.now()
  running.signal('SIGTERM')
  const { code } = await running.exited
  assert.equal(code, 0)
  assert.ok(Date.now() - started < 5000, 'it waited for the model')
})
