// Claude, built in to the Build page, says who it is and what to do next,
// when a designer who has it opens the page and nothing's been said yet. In
// what the server sends, and as a designer sees it, in Chrome and Firefox.
// The model is a fake.
import { test, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { INTRODUCTION } from '../src/domain/built-in-agent.js'
import { needs, shown } from './helpers/browsers.js'
import { agentSettings, says, startModel } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, runToken, signIn, startServer, testStore } from './helpers/run.js'

const PROTOTYPE = { version: '0', id: 'licence', title: 'Fishing licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } }
const store = testStore()
let model
let running
const ada = { email: 'ada@dsit.gov.uk' }
// Not on the list of those who have it.
const cat = { email: 'cat@dsit.gov.uk' }
const admin = { email: 'admin@dsit.gov.uk' }

const start = port => startServer({ STORE: store, PORT: port, ADMINS: admin.email, ...agentSettings(model, `${ada.email},${admin.email}`), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })

before(async () => {
  model = await startModel()
  for (const who of [ada, cat]) who.token = (await runToken({ STORE: store }, who.email)).token
  running = await start('0')
  for (const who of [ada, cat, admin]) who.cookie = await signIn(running, who.email)
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  removeStore(store)
})

beforeEach(() => { model.requests.length = 0 })
afterEach(() => assert.deepEqual(model.wrong.splice(0), []))

const fresh = who => startPrototype(store, who.email, PROTOTYPE)
const say = (id, who, text) => fetch(`${running.base}/build/${id}/messages`, { method: 'POST', headers: { Origin: running.base, Cookie: who.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })
const api = (id, who, path, body) => fetch(`${running.base}/api/prototypes/${id}/${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${who.token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })

/** What a page that opens is sent at once, by the name of each event. */
async function opened(id, who) {
  const response = await fetch(`${running.base}/build/${id}/events`, { headers: { Cookie: who.cookie }, signal: AbortSignal.timeout(500) })
  let text = ''
  try {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) text += chunk
  } catch { /* That was all of it. */ }
  return [...text.matchAll(/^event: (\w+)\ndata: (.*)$/gm)].map(([, event, data]) => [event, JSON.parse(data)])
}

test('a designer who has it is sent its introduction, last, until something\'s said, and it\'s in no conversation', async () => {
  const id = fresh(ada)
  const events = await opened(id, ada)
  assert.deepEqual(events.map(([event]) => event), ['talk', 'version', 'draft', 'look', 'cost', 'agent', 'introduction'])
  assert.deepEqual(events.at(-1)[1], { text: INTRODUCTION })
  // An agent of theirs doesn't hear it said, and the model isn't asked for it.
  assert.deepEqual((await (await api(id, ada, 'messages?wait=0')).json()).messages, [])
  assert.equal(model.requests.length, 0)

  const other = fresh(ada)
  model.answer = () => says('Hello yourself')
  await say(other, ada, 'Hello')
  assert.ok(!(await opened(other, ada)).some(([event]) => event === 'introduction'), 'it was sent with a conversation')
  assert.deepEqual(model.requests[0].body.messages.map(({ role, content }) => [role, content.map(({ text }) => text)]), [['user', ['Hello']]])
})

test('nobody else is sent it: a designer who hasn\'t the agent, or an admin watching one who has', async () => {
  assert.deepEqual((await opened(fresh(cat), cat)).map(([event]) => event), ['talk', 'version', 'draft', 'look', 'agent'])
  assert.deepEqual((await opened(fresh(ada), admin)).map(([event]) => event), ['talk', 'version', 'draft', 'look', 'cost', 'agent'])
})

/** Waits until `expression` is true in the page, for up to 15 seconds. */
async function until(page, expression, what) {
  const found = await page.evaluate(`new Promise(resolve => {
    const started = Date.now()
    const check = () => (${expression}) ? resolve(true) : Date.now() - started > 15000 ? resolve(false) : setTimeout(check, 50)
    check()
  })`)
  assert.ok(found, `${what} didn't happen`)
}

/** Signs in, in the browser. */
async function signInTo(page, who) {
  await page.open(await askForLink(running, who.email))
  await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => response.status)`)
}

const said = `[...document.querySelectorAll('.viewer-build__message')].map(item => item.querySelector('.viewer-build__who').textContent + ': ' + item.querySelector('.viewer-build__text').textContent)`
const introductions = `[...document.querySelectorAll('.viewer-build__message')].filter(item => item.textContent.includes('I’m Claude')).length`
const answers = who => `document.querySelector('.viewer-build__status').textContent === '${who} is connected'`

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, a designer starts a prototype, and Claude introduces itself on its Build page, once, and only while it's who answers`, needs(browser, path), async () => {
    const { page, close } = await launch()
    try {
      await signInTo(page, ada)
      await page.open(`${running.base}/account/prototypes/new`)
      await page.evaluate(`(() => {
        document.querySelector('#template').checked = true
        document.querySelector('#title').value = 'Fishing licence ${browser}'
        document.querySelector('form[action="/account/prototypes/new"] button').click()
      })()`)
      // The page goes, so asking it something can fail as it does.
      let id
      for (let tries = 0; id === undefined && tries < 100; tries++) {
        await new Promise(resolve => setTimeout(resolve, 100))
        id = await page.evaluate(`new URLSearchParams(location.search).get('build') === 'on' ? new URLSearchParams(location.search).get('prototype') : null`).catch(() => null) ?? undefined
      }
      assert.ok(id, 'it didn\'t go to the Build page')
      await until(page, `document.querySelector('.viewer-build__message') !== null`, 'the introduction')

      // It's a message from Claude, the first thing in the conversation, with its examples a list.
      assert.deepEqual(await page.evaluate(`(() => {
        const log = document.querySelector('.viewer-build__messages')
        const first = log.firstElementChild
        return [log.getAttribute('role'), first.querySelector('.viewer-build__who').textContent, first.querySelectorAll('ul.govuk-list--bullet > li').length, log.children.length, log.scrollTop]
      })()`), ['log', 'Claude', 3, 1, 0])
      assert.equal(await page.evaluate(introductions), 1)

      // An agent of theirs connects, so Claude won't answer, and it's gone. Once it's not there, it's back.
      const waiting = api(id, ada, 'messages?wait=1')
      await until(page, answers('Your agent'), 'their agent connecting')
      assert.equal(await page.evaluate(introductions), 0)
      await waiting
      await until(page, answers('Claude'), 'their agent going')
      assert.equal(await page.evaluate(introductions), 1)

      // Once there's a conversation, it stays first.
      model.answer = () => says('Hello yourself')
      await say(id, ada, 'Hello')
      await until(page, `document.querySelectorAll('.viewer-build__message').length === 3`, 'the reply')
      assert.deepEqual((await page.evaluate(said)).map(text => text.slice(0, 18)), ['Claude: Hello, I’m', 'You: Hello', 'Claude: Hello your'])

      // The server restarts, and the page's stream opens again: it's said no
      // more than once. Opened again, the page has the conversation, which
      // has started, so it isn't said.
      const { port } = new URL(running.base)
      running.stop()
      await running.exited
      await until(page, `document.querySelector('.viewer-build__connection').textContent === 'Reconnecting…'`, 'the stream closing')
      running = await start(port)
      await until(page, `document.querySelector('.viewer-build__connection').textContent === '' && ${answers('Claude')}`, 'the stream opening again')
      await page.settle()
      assert.equal(await page.evaluate(introductions), 1)
      assert.equal(await page.evaluate(`document.querySelectorAll('.viewer-build__message').length`), 3)
      await shown(page, `${running.base}/build/${id}`)
      await until(page, `document.querySelectorAll('.viewer-build__message').length === 2`, 'the conversation')
      assert.equal(await page.evaluate(introductions), 0)

      // How to use an agent of their own is out of the way, behind "About this page".
      assert.deepEqual(await page.evaluate(`(() => {
        const own = document.querySelector('.viewer-build__about .viewer-build__own-agent')
        return [own.hidden, own.querySelector('a').getAttribute('href'), document.querySelector('.viewer-build__about').open]
      })()`), [false, '/account/agents', false])
    } finally {
      await close()
    }
  })
}
