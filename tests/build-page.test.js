// The Build page in a browser, Chrome and Firefox, as a designer uses it:
// signed in, with their prototype open, while their agent saves a new
// version and shows them something on it.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { needs, shown } from './helpers/browsers.js'
import { askForLink, removeStore, runToken, startServer, testStore } from './helpers/run.js'

const PROTOTYPE = {
  version: '0', id: 'details', title: 'Your details', start: 'home',
  screens: {
    home: {
      components: [
        { type: 'text', text: 'Home' },
        { type: 'button', text: 'Your details', action: { go: 'details' } },
      ],
    },
    details: {
      components: [
        { type: 'nav-bar', attributes: { back: true } },
        { type: 'heading', attributes: { level: '1' }, text: 'Your details' },
        { type: 'text-field', attributes: { label: 'Full name' }, name: 'name' },
      ],
    },
  },
}

// The version the agent saves while the designer is looking: the same
// screens, with a new heading and a sentence under the field.
const NEXT = structuredClone(PROTOTYPE)
NEXT.screens.details.components[1].text = 'Tell us who you are'
NEXT.screens.details.components.push({ type: 'text', text: 'We use your name on your licence' })

const store = testStore()
let running
let token
let id

before(async () => {
  token = (await runToken({ STORE: store }, 'ada@dsit.gov.uk')).token
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
})

after(async () => {
  running.stop()
  await running.exited
  removeStore(store)
})

const api = (method, path, body) => fetch(`${running.base}/api/prototypes${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** Waits until `expression` is true in the page, for up to 10 seconds. */
async function until(page, expression, what) {
  const found = await page.evaluate(`new Promise(resolve => {
    const started = Date.now()
    const check = () => (${expression}) ? resolve(true) : Date.now() - started > 10000 ? resolve(false) : setTimeout(check, 50)
    check()
  })`)
  assert.ok(found, `${what} didn't happen`)
}

/** Presses the button in the app that says `text`, as a tap would. */
const press = (page, text) => page.evaluate(`[...document.querySelectorAll('#app button')].find(button => button.textContent.includes(${JSON.stringify(text)})).click()`)

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, a new version appears in place, and what the agent shows is outlined and said`, needs(browser, path), async () => {
    id = (await (await api('POST', '', PROTOTYPE)).json()).id
    const { page, close } = await launch()
    try {
      // Signed in, as a designer does, from the link's page.
      await page.open(await askForLink(running, 'ada@dsit.gov.uk'))
      assert.equal(await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => new URL(response.url).pathname)`), '/account/')
      await shown(page, `${running.base}/build/${id}`)
      await until(page, `document.querySelector('.viewer-build__version')?.textContent.startsWith('Version 1,')`, 'the panel saying version 1')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__name').textContent`), 'Your details')

      // The designer goes to a screen, and types.
      await press(page, 'Your details')
      await until(page, `document.querySelector('#app input')`, 'the details screen')
      await page.evaluate(`(() => {
        const input = document.querySelector('#app input')
        input.value = 'Ada Lovelace'
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)

      // The agent saves a new version: it's drawn in place, on the same
      // screen, with what was typed.
      assert.equal((await api('PUT', `/${id}`, NEXT)).status, 200)
      await until(page, `document.getElementById('app').textContent.includes('Tell us who you are')`, 'the new version being drawn')
      assert.equal(await page.evaluate(`document.querySelector('#app input').value`), 'Ada Lovelace')
      assert.match(await page.evaluate(`document.querySelector('.viewer-build__version').textContent`), /^Version 2, saved at .+\. It's on show now\.$/)

      // The agent shows the new sentence, from the home screen.
      await page.evaluate(`document.querySelector('#app govuk-app-nav-bar button[name="back"]').click()`)
      await until(page, `!document.querySelector('#app input')`, 'going back home')
      const answer = await (await api('POST', `/${id}/show`, { component: '/screens/details/components/3', caption: 'I added this line' })).json()
      assert.deepEqual(answer, { watching: 1 })
      await until(page, `document.querySelector('.viewer-build__caption')?.textContent === 'I added this line'`, 'the caption')
      await until(page, `document.querySelector('#app input')?.value === 'Ada Lovelace'`, 'opening the details screen, with what was typed')
      await until(page, `!document.querySelector('.viewer-build-outline').hidden`, 'the outline')
      await page.settle()
      const { outline, component } = await page.evaluate(`(() => {
        const box = element => { const { left, top, right, bottom } = element.getBoundingClientRect(); return { left, top, right, bottom } }
        const range = document.createRange()
        range.selectNodeContents([...document.querySelectorAll('#app govuk-app-text')].find(text => text.textContent.includes('licence')))
        return { outline: box(document.querySelector('.viewer-build-outline')), component: box(range) }
      })()`)
      for (const side of ['left', 'top', 'right', 'bottom']) {
        assert.ok(Math.abs(outline[side] - component[side]) < 1, `the outline's ${side} is ${outline[side]}, the component's ${component[side]}`)
      }

      // Dismissed, the caption and the outline go.
      await page.evaluate(`document.querySelector('.viewer-build__dismiss').click()`)
      await until(page, `document.querySelector('.viewer-build-outline').hidden && document.querySelector('.viewer-build__shown').hidden`, 'dismissing')
    } finally {
      await close()
    }
  })
}
