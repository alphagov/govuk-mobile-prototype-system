// What's said on the Build page, drawn, in Chrome and Firefox: an agent's
// Markdown as elements, never HTML, and the designer's own words as the text
// they are. For a designer without the built-in agent, whose page is
// otherwise as it was. What's drawn as what is in markdown.test.js.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { needs, shown } from './helpers/browsers.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, runToken, signIn, startServer, testStore } from './helpers/run.js'

const PROTOTYPE = { version: '0', id: 'licence', title: 'Fishing licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } }
const email = 'cat@dsit.gov.uk'
const store = testStore()
let running
let token
let cookie

before(async () => {
  token = (await runToken({ STORE: store }, email)).token
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  cookie = await signIn(running, email)
})

after(async () => {
  running.stop()
  await running.exited
  removeStore(store)
})

const send = (path, headers, text) => fetch(`${running.base}${path}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })

/** Waits until `expression` is true in the page, for up to 10 seconds. */
async function until(page, expression, what) {
  const found = await page.evaluate(`new Promise(resolve => {
    const started = Date.now()
    const check = () => (${expression}) ? resolve(true) : Date.now() - started > 10000 ? resolve(false) : setTimeout(check, 50)
    check()
  })`)
  assert.ok(found, `${what} didn't happen`)
}

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, an agent's Markdown is drawn, as elements, and the designer's isn't`, needs(browser, path), async () => {
    const id = startPrototype(store, email, PROTOTYPE)
    const { page, close } = await launch()
    try {
      await page.open(await askForLink(running, email))
      await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => response.status)`)
      await shown(page, `${running.base}/build/${id}`)
      // Without the agent built in, the page says nothing of it.
      await until(page, `document.querySelector('.viewer-build__status').textContent === 'Your agent is not connected'`, 'the panel knowing')
      assert.deepEqual(await page.evaluate(`[document.querySelectorAll('.viewer-build__message').length, document.querySelector('.viewer-build__own-agent').hidden, document.querySelector('.viewer-build__to-claude').hidden]`), [0, true, true])

      const markdown = '# Done\n\nI changed **two** *things* in `home`:\n\n1. The heading\n   - its size\n2. The [guide](https://www.gov.uk/guide)\n\n```json\n{ "a": "<b>" }\n```\n\n<img src="https://example.com/a.png" onerror="alert(1)"> ![a](https://example.com/b.png) [c](javascript:alert(1))'
      assert.equal((await send(`/build/${id}/messages`, { Origin: running.base, Cookie: cookie }, markdown)).status, 201)
      assert.equal((await send(`/api/prototypes/${id}/messages`, { Authorization: `Bearer ${token}` }, markdown)).status, 201)
      await until(page, `document.querySelectorAll('.viewer-build__message').length === 2`, 'both messages')
      const drawn = await page.evaluate(`[...document.querySelectorAll('.viewer-build__message')].map(item => {
        const text = item.querySelector('.viewer-build__text')
        const all = selector => [...text.querySelectorAll(selector)].map(element => element.textContent)
        return {
          elements: [...new Set([...text.querySelectorAll('*')].map(({ localName }) => localName))].sort(),
          headings: all('h1, h2, h3, h4, h5, h6'), strong: all('strong'), em: all('em'), code: all('code'), items: all('li').length,
          lists: [...text.querySelectorAll('ol, ul')].map(({ className }) => className),
          links: [...text.querySelectorAll('a')].map(link => [link.getAttribute('href'), link.target, link.rel]),
          where: all('.viewer-build__address'),
          last: text.lastElementChild.textContent,
        }
      })`)
      assert.deepEqual(drawn[0].elements, ['a', 'p', 'span'])
      assert.ok(drawn[0].last.startsWith('<img src="'))
      assert.deepEqual(drawn[1], {
        elements: ['a', 'bdi', 'code', 'em', 'h4', 'li', 'ol', 'p', 'pre', 'span', 'strong', 'ul'],
        headings: ['Done'], strong: ['two'], em: ['things'], code: ['home', '{ "a": "<b>" }'], items: 3,
        lists: ['govuk-list govuk-list--number', 'govuk-list govuk-list--bullet'],
        links: [['https://www.gov.uk/guide', '_blank', 'noopener noreferrer'], ['https://example.com/a.png', '_blank', 'noopener noreferrer'], ['https://example.com/b.png', '_blank', 'noopener noreferrer']],
        where: [' (https://www.gov.uk/guide)'],
        last: '<img src="https://example.com/a.png (opens in new tab)" onerror="alert(1)"> ![a](https://example.com/b.png (opens in new tab)) [c](javascript:alert(1))',
      })
      // The page's headings go down one at a time, from its title to the message's.
      assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.viewer-build :is(h1, h2, h3, h4, h5, h6)')].map(({ localName }) => localName)`), ['h2', 'h3', 'h4'])
      // There's room between each thing it says and the next, in both messages.
      assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.viewer-build__text')].flatMap(text => [...text.children].slice(1).map(element =>
        Math.round(element.getBoundingClientRect().top - element.previousElementSibling.getBoundingClientRect().bottom))).filter(gap => gap !== 10)`), [])
      // Nothing it says is wider than it, and nothing in it was fetched.
      assert.deepEqual(await page.evaluate(`[
        document.querySelector('.viewer-build__messages').scrollWidth <= document.querySelector('.viewer-build__messages').clientWidth,
        performance.getEntriesByType('resource').some(({ name }) => name.includes('example.com')),
      ]`), [true, false])
    } finally {
      await close()
    }
  })
}
