// The Admin section, in a browser, Chrome and Firefox: its navigation and
// forms work, and each page fits one as narrow as a phone, however long
// someone's address and however much has been used, with any table that's
// wider scrolling by itself.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { needs } from './helpers/browsers.js'
import { bucketSettings, startBucket } from './helpers/bucket.js'
import { MODEL, agentSettings, startModel } from './helpers/model.js'
import { ROOT, onSite } from './helpers/people.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running, model, bucket
const { change, join, withStore } = onSite(() => running, store)
const long = { email: `${'someone-with-a-very-long-name-'.repeat(2)}indeed@dsit.gov.uk` }

before(async () => {
  model = await startModel()
  bucket = await startBucket()
  running = await startServer({ STORE: store, ...agentSettings(model), ...bucketSettings(bucket), ROOT_ADMIN: ROOT.email, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  await join(ROOT)
  await join(long, 'manager')
  for (const [what, value] of [['budget', '100'], ['claude', 'off'], ['sign-in', 'off']]) assert.equal((await change(ROOT, long, what, value)).status, 303)
  const prototype = startPrototype(store, long.email, { version: '0', id: 'a', title: 'Licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } })
  const used = { prototype, model: MODEL, input: 12_345_678, cacheWrite: 12_345_678, cacheRead: 123_456_789, output: 12_345_678 }
  for (const day of [new Date().toISOString().slice(0, 10), '2026-01-31']) withStore(file => file.addUsage({ ...used, day }))
})

/** Waits for what `expression` says of the page to be so, while it may be going to another. */
async function until(page, expression, what) {
  for (let tries = 0; tries < 100; tries++) {
    if (await page.evaluate(`Boolean(${expression})`).catch(() => false)) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error(`Waited 10 seconds for ${what}`)
}

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  bucket.stop()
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
        for (const at of ['/', '/get-started/', '/account/', '/admin/', '/admin/?changed=images', '/admin/images', '/admin/people/', `/admin/people/${long.id}?changed=budget`, `/admin/people/${long.id}/role`, `/admin/people/${long.id}/budget`, '/admin/people/changes', '/admin/costs/', '/admin/costs/2026-01', '/admin/costs/limit', '/admin/prototypes/']) {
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

        // The navigation, with its four places: on a phone, behind Menu, which opens it.
        const places = `[...document.querySelectorAll('.govuk-service-navigation__link')].filter(link => link.checkVisibility()).map(link => link.textContent.trim()).join()`
        if (width === 320) {
          assert.equal(await page.evaluate(places), '')
          await page.evaluate(`document.querySelector('.govuk-service-navigation__toggle').click()`)
        }
        assert.equal(await page.evaluate(places), 'Get started,Prototypes,Admin,Your account')
        assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.govuk-service-navigation__link[aria-current]')].map(link => link.textContent.trim())`), ['Admin'])
        assert.ok(await page.evaluate(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`), 'the navigation makes the page scroll sideways')

        // A form the browser sends itself, so with the Origin it gives, is taken.
        await page.open(`${running.base}/admin/people/${long.id}/budget`)
        await page.evaluate(`document.querySelector('main form button').click()`)
        await until(page, `document.querySelector('.govuk-notification-banner')`, 'the banner saying it was changed')
        assert.equal(await page.evaluate(`location.pathname + location.search`), `/admin/people/${long.id}?changed=budget`)
      } finally {
        await close()
      }
    })
  }
}
