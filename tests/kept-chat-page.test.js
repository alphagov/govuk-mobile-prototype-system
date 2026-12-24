// The chat on the Build page, kept, as a designer sees it, in Chrome and
// Firefox: there when they come back after the server has restarted, with
// what became of Claude's work, and cleared once they're sure. The model is a
// fake.
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { storePath } from '../src/adapters/sqlite.js'
import { WHY } from '../src/domain/built-in-agent.js'
import { needs, shown } from './helpers/browsers.js'
import { agentSettings, says, startModel } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, signIn, startServer, testStore } from './helpers/run.js'

const PROTOTYPE = { version: '0', id: 'licence', title: 'Fishing licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } }
const ADA = 'ada@dsit.gov.uk'
const ADMIN = 'admin@dsit.gov.uk'
let model

before(async () => { model = await startModel() })
after(() => model.stop())
afterEach(() => assert.deepEqual(model.wrong.splice(0), []))

/** Waits until `expression` is true in the page, for up to 15 seconds. */
async function until(page, expression, what) {
  const found = await page.evaluate(`new Promise(resolve => {
    const started = Date.now()
    const check = () => (${expression}) ? resolve(true) : Date.now() - started > 15000 ? resolve(false) : setTimeout(check, 50)
    check()
  })`)
  assert.ok(found, `${what} didn't happen`)
}

/** What's said on the page, by whom, with anything it says of a message under it. */
const chat = `[...document.querySelectorAll('.viewer-build__messages > *')].map(item => [...item.children].map(each => each.textContent.slice(0, 60)).join(': '))`
const isSaid = text => `document.querySelector('.viewer-build__messages').textContent.includes(${JSON.stringify(text)})`
const press = (page, selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
const sure = `document.querySelector('.viewer-build__sure').open`
const say = (page, text) => page.evaluate(`(() => {
  document.querySelector('.viewer-build__box').value = ${JSON.stringify(text)}
  document.querySelector('.viewer-build__send').click()
})()`)

/** Runs `run` with a server and a store of its own, and a browser signed in as `email`. */
async function using(launch, email, run) {
  const store = testStore()
  const start = port => startServer({ STORE: store, PORT: port, ROOT_ADMIN: ADMIN, ...agentSettings(model), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  let running = await start('0')
  const { page, close } = await launch()
  try {
    const site = {
      store,
      base: running.base,
      restart: async () => {
        running.signal('SIGTERM')
        await running.exited
        model.requests.length = 0
        running = await start(new URL(running.base).port)
      },
      signIn: who => signIn(running, who),
    }
    await page.open(await askForLink(running, email))
    await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => response.status)`)
    await run(page, site)
  } finally {
    await close()
    running.stop()
    await running.exited
    removeStore(store)
  }
}

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, a designer comes back to their chat after a restart, and clears it once they're sure`, needs(browser, path), () => using(launch, ADA, async (page, site) => {
    const id = startPrototype(site.store, ADA, PROTOTYPE)
    const url = `${site.base}/build/${id}`
    await shown(page, url)
    model.answer = () => says('It says Welcome now.')
    await say(page, 'Say Welcome')
    await until(page, isSaid('It says Welcome now.'), 'the reply')
    // The server restarts while Claude works on the next.
    model.answer = () => new Promise(() => {})
    await say(page, 'And in Welsh')
    await until(page, `document.querySelector('.viewer-build__working') !== null`, 'Claude working')
    await site.restart()

    // The page, still open, hears Claude stopped, and one opened again has it all.
    const all = ['You: Say Welcome: Read', 'The agent: It says Welcome now.', 'You: And in Welsh: Read', `The agent: ${WHY.restarted.slice(0, 60)}`]
    await until(page, isSaid(WHY.restarted), 'the page hearing')
    assert.deepEqual((await page.evaluate(chat)).slice(1), all)
    await shown(page, url)
    await until(page, isSaid(WHY.restarted), 'the chat coming back')
    assert.deepEqual(await page.evaluate(chat), all)
    assert.equal(await page.evaluate(`document.querySelector('.viewer-build__working')`), null)

    // Clearing it is behind "About this page", and asks first.
    assert.equal(await page.evaluate(`document.querySelector('.viewer-build__clear').checkVisibility()`), false)
    await press(page, '.viewer-build__about summary')
    await until(page, `document.querySelector('.viewer-build__clear').checkVisibility()`, 'the button showing')
    assert.match(await page.evaluate(`document.querySelector('.viewer-build__chat').textContent`), /^This chat is kept, .* Do not put real personal details in it\./)
    await press(page, '.viewer-build__clear')
    assert.deepEqual(await page.evaluate(`[${sure}, document.activeElement.textContent, document.querySelector('.viewer-build__sure h2').textContent]`), [true, 'No, keep it', 'Are you sure you want to clear this chat?'])
    await press(page, '.viewer-build__sure .govuk-button--secondary')
    assert.equal(await page.evaluate(sure), false)
    assert.deepEqual(await page.evaluate(chat), all)

    // If it can't be done, it says so, and nothing goes.
    const writing = new DatabaseSync(storePath(site.store))
    try {
      writing.exec('BEGIN IMMEDIATE')
      await press(page, '.viewer-build__clear')
      await press(page, '.viewer-build__sure .govuk-button--warning')
      await until(page, `document.querySelector('.viewer-build__sure .govuk-error-message').textContent.startsWith('The chat could not be cleared.')`, 'saying it couldn\'t')
      assert.deepEqual(await page.evaluate(chat), all)
    } finally {
      writing.close()
    }

    await press(page, '.viewer-build__sure .govuk-button--warning')
    await until(page, `!${sure} && ${isSaid('I’m the AI agent')}`, 'Claude introducing itself')
    assert.equal((await page.evaluate(chat)).length, 1)
    assert.deepEqual(await page.evaluate(`[document.activeElement.id, document.querySelector('.viewer-build__about').open]`), ['viewer-build-message', false])
    model.requests.length = 0
    model.answer = () => says('Hello again.')
    await say(page, 'Hello')
    await until(page, isSaid('Hello again.'), 'the reply')
    assert.deepEqual((await page.evaluate(chat)).slice(1), ['You: Hello: Read', 'The agent: Hello again.'])
  }))

  test(`in ${browser}, a page that was cut off while the chat was cleared elsewhere doesn't go on showing it, and a reply that isn't kept says so`, needs(browser, path), () => using(launch, ADA, async (page, site) => {
    const id = startPrototype(site.store, ADA, PROTOTYPE)
    await shown(page, `${site.base}/build/${id}`)
    model.answer = () => says('It says Welcome now.')
    await say(page, 'Say Welcome')
    await until(page, isSaid('It says Welcome now.'), 'the reply')
    const cookie = await site.signIn(ADA)
    await site.restart()
    assert.equal((await fetch(`${site.base}/build/${id}/clear`, { method: 'POST', headers: { Origin: site.base, Cookie: cookie } })).status, 200)
    await until(page, `document.querySelector('.viewer-build__connection').textContent === '' && !${isSaid('It says Welcome now.')}`, 'the old chat going')
    await until(page, isSaid('I’m the AI agent'), 'Claude introducing itself')
    assert.equal((await page.evaluate(chat)).length, 1)

    const writing = new DatabaseSync(storePath(site.store))
    try {
      model.answer = () => { writing.exec('BEGIN IMMEDIATE'); return says('Not kept.') }
      await say(page, 'Go on')
      await until(page, isSaid('Not kept.'), 'the reply')
      assert.equal((await page.evaluate(chat)).at(-1), 'The agent: Not kept.: This could not be saved, so it will not be here when you com')
      // What they say is refused, and still in the box.
      await say(page, 'And again')
      await until(page, `document.querySelector('.viewer-build__error').textContent === 'Error: Your message could not be sent. Try again.'`, 'saying it wasn\'t sent')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__box').value`), 'And again')
    } finally {
      writing.close()
    }
  }))
}

test('in Chrome, an admin watching has nothing to clear the chat with', needs('Chrome', CHROME), () => using(chrome, ADMIN, async (page, site) => {
  const id = startPrototype(site.store, ADA, PROTOTYPE)
  await shown(page, `${site.base}/build/${id}`)
  await until(page, `document.querySelector('.viewer-build__watching').checkVisibility()`, 'the page knowing')
  await press(page, '.viewer-build__about summary')
  assert.deepEqual(await page.evaluate(`['version', 'chat', 'clear'].map(name => document.querySelector('.viewer-build__' + name).checkVisibility())`), [true, false, false])
}))
