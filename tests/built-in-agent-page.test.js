// The agent built in to the Build page, as a designer sees it, in Chrome
// and Firefox: the panel names the agent, they ask for a change and watch it
// happen, and they stop it. The model is a fake.
import { test, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { WHY } from '../src/domain/built-in-agent.js'
import { needs, shown } from './helpers/browsers.js'
import { agentSettings, says, startModel, using } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, startServer, testStore } from './helpers/run.js'

const PROTOTYPE = `{
  "version": "0", "id": "licence", "title": "Fishing licence", "start": "home",
  "screens": { "home": { "components": [{ "type": "text", "text": "Home" }] } }
}`

const store = testStore()
let model
let running

before(async () => {
  model = await startModel()
  running = await startServer({ STORE: store, ROOT_ADMIN: 'admin@dsit.gov.uk', ...agentSettings(model), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  removeStore(store)
})

// The fake tells conversations apart by how they start, which is the same in each browser.
beforeEach(() => { model.requests.length = 0 })
afterEach(() => assert.deepEqual(model.wrong.splice(0), []))

/** Waits until `expression` is true in the page, for up to 10 seconds. */
async function until(page, expression, what) {
  const found = await page.evaluate(`new Promise(resolve => {
    const started = Date.now()
    const check = () => (${expression}) ? resolve(true) : Date.now() - started > 10000 ? resolve(false) : setTimeout(check, 50)
    check()
  })`)
  assert.ok(found, `${what} didn't happen`)
}

/** Opens the Build page of the prototype `id`, signed in as `email`. */
async function open(page, email, id, site = running) {
  await page.open(await askForLink(site, email))
  await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => response.status)`)
  await shown(page, `${site.base}/build/${id}`)
}

/** What the panel says, and whether it shows a Stop button. */
const panel = page => page.evaluate(`({
  label: document.querySelector('.viewer-build label').textContent,
  status: document.querySelector('.viewer-build__status').textContent,
  told: getComputedStyle(document.querySelector('.viewer-build__to-claude')).display !== 'none',
  stop: getComputedStyle(document.querySelector('.viewer-build__stop')).display !== 'none',
})`)

const say = (page, text) => page.evaluate(`(() => {
  const box = document.querySelector('.viewer-build__box')
  box.value = ${JSON.stringify(text)}
  document.querySelector('.viewer-build__send').click()
})()`)

const lastMessage = `[...document.querySelectorAll('.viewer-build__message--agent')].at(-1)?.querySelector('.viewer-build__text').textContent`

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, a designer asks Claude for a change, watches it happen, and can stop it`, needs(browser, path), async () => {
    const id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
    const { page, close } = await launch()
    try {
      await open(page, 'ada@dsit.gov.uk', id)
      await until(page, `document.querySelector('.viewer-build__status').textContent === 'The agent is connected'`, 'Claude being there')
      assert.deepEqual(await panel(page), { label: 'Message the agent', status: 'The agent is connected', told: true, stop: false })

      let release
      const answers = [
        using(['replace_text', { old: '"text": "Home"', new: '"text": "Welcome"' }]),
        () => new Promise(resolve => { release = () => resolve(says('The home screen says Welcome now.')) }),
      ]
      model.answer = () => {
        const answer = answers.shift()
        return typeof answer === 'function' ? answer() : answer
      }
      await say(page, 'Say Welcome')
      // The phone changes while Claude is still working.
      await until(page, `document.querySelector('#app').textContent.includes('Welcome')`, 'the change on the phone')
      await until(page, `document.querySelector('.viewer-build__working')?.textContent === 'The agent is working'`, 'Claude working')
      assert.equal((await panel(page)).stop, true)
      release()
      await until(page, `${lastMessage} === 'The home screen says Welcome now.'`, 'Claude\'s reply')
      await until(page, `!document.querySelector('.viewer-build__working')`, 'Claude finishing')
      assert.equal((await panel(page)).stop, false)

      model.answer = () => new Promise(() => {})
      await say(page, 'Say it in Welsh')
      await until(page, `getComputedStyle(document.querySelector('.viewer-build__stop')).display !== 'none'`, 'the Stop button')
      await page.evaluate(`document.querySelector('.viewer-build__stop').click()`)
      await until(page, `${lastMessage} === ${JSON.stringify(WHY.asked)}`, 'Claude stopping')
      await until(page, `getComputedStyle(document.querySelector('.viewer-build__stop')).display === 'none'`, 'the Stop button going')
    } finally {
      await close()
    }
  })
}

test('in Chrome, without a model, the page says Claude isn\'t set up, and has no box, so nobody waits for an answer', needs('Chrome', CHROME), async () => {
  const id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
  const without = await startServer({ STORE: store, ROOT_ADMIN: 'admin@dsit.gov.uk', NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  const { page, close } = await chrome()
  try {
    for (const email of ['ada@dsit.gov.uk', 'admin@dsit.gov.uk']) {
      await open(page, email, id, without)
      await until(page, `document.querySelector('.viewer-build__status').textContent === 'The agent is not set up on this site'`, 'the panel saying so')
      assert.deepEqual(await page.evaluate(`({
        light: document.querySelector('.viewer-build__status').dataset.agent,
        box: document.querySelector('.viewer-build__say').checkVisibility(),
        why: document.querySelector('.viewer-build__watching').checkVisibility() && document.querySelector('.viewer-build__watching').textContent,
        said: document.querySelectorAll('.viewer-build__message').length,
        sentToClaude: !document.querySelector('.viewer-build__to-claude').hidden,
      })`), { light: 'not-connected', box: false, why: 'Nothing here can change this prototype.', said: 0, sentToClaude: false }, email)
    }
  } finally {
    await close()
    without.stop()
    await without.exited
  }
})

test('in Chrome, an admin watches Claude work, with no way to talk to it or stop it', needs('Chrome', CHROME), async () => {
  const id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
  const { page, close } = await chrome()
  const { page: watching, close: closeWatching } = await chrome()
  try {
    await open(page, 'ada@dsit.gov.uk', id)
    await open(watching, 'admin@dsit.gov.uk', id)
    model.answer = () => new Promise(() => {})
    await until(page, `document.querySelector('.viewer-build__status').textContent === 'The agent is connected'`, 'Claude being there')
    await say(page, 'Say it in Welsh')
    await until(watching, `document.querySelector('.viewer-build__working')?.textContent === 'The agent is working'`, 'the admin seeing Claude work')
    assert.deepEqual(await watching.evaluate(`['say', 'send', 'stop'].map(name => getComputedStyle(document.querySelector('.viewer-build__' + name)).display)`), ['none', 'none', 'none'])
  } finally {
    await close()
    await closeWatching()
  }
})
