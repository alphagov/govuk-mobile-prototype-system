// A designer's list of their prototypes, in a browser, Chrome and Firefox: it
// fits a page as narrow as a phone, whatever its prototypes are called and
// have cost, with links that are easy to press; and on a wider one, each
// prototype's links are on one line.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { openStore, storePath } from '../src/adapters/sqlite.js'
import { needs } from './helpers/browsers.js'
import { MODEL } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, startServer, testStore } from './helpers/run.js'

const TITLES = ['Fishing licence', 'Apply for, renew or replace a licence to fish with a rod and line in England and Wales', 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch'.repeat(2)]
const USED = { day: '2026-01-31', input: 0, cacheWrite: 0, cacheRead: 0 }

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

let people = 0
for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  for (const width of [320, 375, 1200]) {
    test(`in ${browser}, ${width} pixels wide, the list fits the page, with links that are easy to press`, needs(browser, path), async () => {
      const email = `lister-${++people}@dsit.gov.uk`
      const ids = TITLES.map(title => startPrototype(store, email, { version: '0', id: 'a', title, start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } }))
      // The widest a cost is: with a price, and without, which is never now,
      // as the model that's hosted has one, so the narrowest phones needn't fit it.
      const file = openStore(storePath(store))
      file.addUsage({ ...USED, prototype: ids[1], model: MODEL, output: 12_345_678 })
      if (width > 320) file.addUsage({ ...USED, prototype: ids[1], model: 'anthropic.claude-not-real', output: 12_345_678 })
      file.close()

      const { page, close } = await launch({ width, height: 900 })
      try {
        await page.open(await askForLink(running, email))
        assert.equal(await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => new URL(response.url).pathname)`), '/account/prototypes/')
        await page.open(`${running.base}/account/prototypes/`)
        const seen = JSON.parse(await page.evaluate(`JSON.stringify({
          text: document.querySelector('.app-prototype-list').textContent,
          wide: document.documentElement.scrollWidth,
          room: document.documentElement.clientWidth,
          past: [...document.querySelectorAll('.app-prototype-list *:not(.govuk-visually-hidden)')].filter(each => each.scrollWidth > each.clientWidth && getComputedStyle(each).display !== 'inline').map(each => each.outerHTML),
          rows: [...document.querySelectorAll('.app-prototype-list tbody tr')].map(row => [...row.querySelectorAll('a')].map(link => {
            const { left, right, top, bottom } = link.getBoundingClientRect()
            return { left, right, top, bottom }
          })),
        })`))
        assert.ok(seen.text.includes(width > 320 ? '$135.80 plus 12,345,678 tokens with no price' : '$135.80'), seen.text)
        assert.ok(seen.wide <= seen.room, `the page scrolls sideways: ${seen.wide} in ${seen.room}`)
        assert.deepEqual(seen.past, [], 'something is wider than its place')
        assert.equal(seen.rows.length, TITLES.length)
        for (const links of seen.rows) {
          assert.equal(links.length, 3)
          for (const { left, right, top, bottom } of links) {
            assert.ok(left >= 0 && right <= seen.room, 'a link is off the page')
            if (width < 640) assert.ok(bottom - top >= 44 && right - left >= 44, `a link is ${right - left} by ${bottom - top}`)
          }
          // None is over another; and where there's room, they're on one line.
          for (const [index, { left, top }] of links.slice(1).entries()) assert.ok(left >= links[index].right || top >= links[index].bottom, 'a link is over another')
          if (width >= 640) assert.equal(new Set(links.map(({ top }) => top)).size, 1, 'the links are on more than one line')
        }
      } finally {
        await close()
      }
    })
  }
}
