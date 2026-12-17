// Starting a prototype in a browser, Chrome and Firefox, as a designer
// does: the page with the link for their agent says it's waiting for the
// agent to connect, and goes to the Build page by itself as soon as the
// agent first asks the API something with the link's token. And if the
// agent doesn't, it stops, after 10 minutes, saying what to do.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { needs } from './helpers/browsers.js'
import { askForLink, removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running

before(async () => {
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
})

after(async () => {
  running.stop()
  await running.exited
  removeStore(store)
})

/**
 * Waits until `expression` is true in the page, for up to 15 seconds,
 * through any page it goes to on the way. Returns its last value.
 */
async function until(page, expression, what) {
  const started = Date.now()
  while (Date.now() - started < 15_000) {
    try {
      if (await page.evaluate(expression)) return
    } catch {
      // The page is going somewhere else: ask the next one.
    }
    await wait(100)
  }
  assert.fail(`${what} didn't happen`)
}

const WAITING = 'Waiting for your agent to connect. Paste the link into your agent.'

/** Signs in, starts a prototype from the form, and returns the page's link's token and the prototype's id. */
async function started(page, email, title) {
  await page.open(await askForLink(running, email))
  assert.equal(await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => new URL(response.url).pathname)`), '/account/prototypes/')
  await page.open(`${running.base}/account/prototypes/new`)
  await page.evaluate(`(() => {
    document.querySelector('[value="empty-screen"]').checked = true
    document.getElementById('title').value = ${JSON.stringify(title)}
    setTimeout(() => document.querySelector('main form').submit())
    return true
  })()`)
  await until(page, `document.getElementById('link')?.value.includes('#token=')`, 'the link\'s page')
  await page.settle()
  const link = await page.evaluate(`document.getElementById('link').value`)
  const [, token, id] = /#token=([A-Za-z0-9_-]+)&prototype=(p[a-z2-7]{20})$/.exec(link)
  return { token, id }
}

let people = 0
for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, the link's page waits for the agent, saying so, and goes to the Build page as soon as it connects`, needs(browser, path), async () => {
    const { page, close } = await launch()
    try {
      const { token, id } = await started(page, `waiter-${++people}@dsit.gov.uk`, `Waiting in ${browser}`)
      await until(page, `document.getElementById('agent-status').textContent === ${JSON.stringify(WAITING)}`, 'saying it\'s waiting')
      assert.equal(await page.evaluate(`document.getElementById('agent-status').getAttribute('aria-live')`), 'polite')
      assert.ok(await page.evaluate(`document.querySelector('#agent-waiting .app-waiting__spinner')?.getAttribute('aria-hidden') === 'true'`))
      assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('.app-waiting__spinner')).borderRadius`), '50%')

      // It's asked more than once, and the agent hasn't connected.
      await wait(4500)
      assert.equal(await page.evaluate('location.pathname'), '/account/prototypes/new')

      // The agent's first request with the link's token.
      assert.equal((await fetch(`${running.base}/api/prototypes/${id}`, { headers: { Authorization: `Bearer ${token}` } })).status, 200)
      await until(page, `location.pathname === '/viewer/' && new URLSearchParams(location.search).get('prototype') === ${JSON.stringify(id)} && new URLSearchParams(location.search).get('build') === 'on'`, 'going to the Build page')
    } finally {
      await close()
    }
  })

  test(`in ${browser}, after 10 minutes with no agent, it stops waiting, and says what to do`, needs(browser, path), async () => {
    const { page, close } = await launch()
    try {
      await started(page, `waiter-${++people}@dsit.gov.uk`, `Not connected in ${browser}`)
      await until(page, `document.getElementById('agent-status').textContent === ${JSON.stringify(WAITING)}`, 'saying it\'s waiting')
      // Ten minutes on, as the page's clock sees it.
      await page.evaluate(`(() => { const now = Date.now; Date.now = () => now.call(Date) + 10 * 60 * 1000; return true })()`)
      await until(page, `document.getElementById('agent-status').textContent.startsWith('Your agent has not connected in 10 minutes.')`, 'giving up')
      assert.equal(await page.evaluate(`document.querySelector('.app-waiting__spinner')`), null)
      assert.equal(await page.evaluate(`document.getElementById('agent-status').textContent`), 'Your agent has not connected in 10 minutes. Check you pasted the whole link into your agent. Or open the Build page anyway.')
      assert.equal(await page.evaluate('location.pathname'), '/account/prototypes/new')
    } finally {
      await close()
    }
  })
}
