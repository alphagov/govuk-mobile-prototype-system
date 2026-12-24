// The pages of people and what Claude costs, in a browser, Chrome and
// Firefox: each fits a page as narrow as a phone, however long someone's
// address and however much has been used, with any table that's wider
// scrolling by itself.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { needs } from './helpers/browsers.js'
import { MODEL } from './helpers/model.js'
import { ROOT, onSite } from './helpers/people.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
const { change, join, withStore } = onSite(() => running, store)
const long = { email: `${'someone-with-a-very-long-name-'.repeat(2)}indeed@dsit.gov.uk` }

before(async () => {
  running = await startServer({ STORE: store, ROOT_ADMIN: ROOT.email, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  await join(ROOT)
  await join(long, 'manager')
  for (const [what, value] of [['budget', '100'], ['claude', 'off'], ['sign-in', 'off']]) assert.equal((await change(ROOT, long, what, value)).status, 303)
  const prototype = startPrototype(store, long.email, { version: '0', id: 'a', title: 'Licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } })
  const used = { prototype, model: MODEL, input: 12_345_678, cacheWrite: 12_345_678, cacheRead: 123_456_789, output: 12_345_678 }
  for (const day of [new Date().toISOString().slice(0, 10), '2026-01-31']) withStore(file => file.addUsage({ ...used, day }))
})

after(async () => {
  running.stop()
  await running.exited
  removeStore(store)
})

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  for (const width of [320, 1200]) {
    test(`in ${browser}, ${width} pixels wide, each page fits, with what's wider scrolling by itself`, needs(browser, path), async () => {
      const { page, close } = await launch({ width, height: 900 })
      try {
        // With the one to join, as many links as an address is sent in an hour.
        await page.open(await askForLink(running, ROOT.email))
        assert.equal(await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => new URL(response.url).pathname)`), '/account/prototypes/')
        for (const at of ['/account/', '/account/people/', `/account/people/${long.id}?changed=budget`, `/account/people/${long.id}/role`, `/account/people/${long.id}/budget`, '/account/people/changes', '/account/costs/', '/account/costs/2026-01', '/account/costs/limit', '/account/all-prototypes/']) {
          await page.open(`${running.base}${at}`)
          const seen = JSON.parse(await page.evaluate(`JSON.stringify({
            title: document.querySelector('h1').textContent,
            wide: document.documentElement.scrollWidth,
            room: document.documentElement.clientWidth,
            past: [...document.querySelectorAll('main *:not(.govuk-visually-hidden)')].filter(each => !each.closest('.app-scrolls') && each.getBoundingClientRect().right > document.documentElement.clientWidth + 1).map(each => each.outerHTML.slice(0, 200)),
            over: [...document.querySelectorAll('td, th')].filter(each => each.scrollWidth > each.clientWidth + 1).map(each => each.textContent),
          })`))
          assert.notEqual(seen.title, 'Page not found', at)
          assert.ok(seen.wide <= seen.room, `${at} scrolls sideways: ${seen.wide} in ${seen.room}`)
          assert.deepEqual([seen.past, seen.over], [[], []], at)
        }
      } finally {
        await close()
      }
    })
  }
}
