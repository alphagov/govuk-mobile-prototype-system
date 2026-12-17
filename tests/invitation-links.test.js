// A prototype's invitations, on its page in the account, in a browser, Chrome
// and Firefox, as a designer sees them: each live one's link, with a button
// to copy it, as there may be several on the page, and the table as narrow as
// a phone.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { needs } from './helpers/browsers.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, askForLink, removeStore, startServer, testStore } from './helpers/run.js'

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

/** Makes an invitation from the form on the page, with a note, and waits for the page it goes back to. */
async function invite(page, label) {
  await page.evaluate(`(() => {
    document.getElementById('label').value = ${JSON.stringify(label)}
    setTimeout(() => document.querySelector('form[action$="/invitations"]').submit())
    return true
  })()`)
  const started = Date.now()
  while (Date.now() - started < 15_000) {
    try {
      if (await page.evaluate(`document.querySelector('.govuk-notification-banner__heading')?.textContent.includes(${JSON.stringify(label)})`)) break
    } catch {
      // The page is going somewhere else: ask the next one.
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  await page.settle()
}

let people = 0
for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, each live invitation's link has a button of its own to copy it, named for it, on a page as narrow as a phone`, needs(browser, path), async () => {
    const email = `sharer-${++people}@dsit.gov.uk`
    const id = startPrototype(store, email, readFileSync(`${ROOT}templates/empty-screen.json`, 'utf8'))
    const { page, close } = await launch({ width: 320, height: 800 })
    try {
      await page.open(await askForLink(running, email))
      assert.equal(await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => new URL(response.url).pathname)`), '/account/prototypes/')
      await page.open(`${running.base}/account/prototypes/${id}`)
      await invite(page, 'Team')
      await invite(page, 'Research')

      const buttons = await page.evaluate(`JSON.stringify([...document.querySelectorAll('.app-invitation-link button[type="button"]')].map(button => ({
        text: button.textContent,
        after: button.closest('td').querySelector('textarea').id,
        beside: [...button.parentElement.querySelectorAll('button')].map(each => each.textContent.split(' ')[0]),
      })))`)
      const fields = await page.evaluate(`JSON.stringify([...document.querySelectorAll('.app-invitation-link textarea')].map(field => field.id))`)
      assert.equal(JSON.parse(fields).length, 2)
      // Where there's no clipboard to copy to, there are no buttons, and the links are there to select.
      if (await page.evaluate('Boolean(navigator.clipboard)')) {
        assert.deepEqual(JSON.parse(buttons), [
          { text: 'Copy link for the invitation with the note Research', after: JSON.parse(fields)[0], beside: ['Copy', 'Withdraw'] },
          { text: 'Copy link for the invitation with the note Team', after: JSON.parse(fields)[1], beside: ['Copy', 'Withdraw'] },
        ])
        // Each says whether it copied, by its own link, and only there.
        await page.evaluate(`document.querySelectorAll('.app-invitation-link button[type="button"]')[1].click()`)
        const started = Date.now()
        while (Date.now() - started < 5000 && !(await page.evaluate(`document.querySelectorAll('.app-invitation-link [role="status"]')[1].textContent`))) await new Promise(resolve => setTimeout(resolve, 100))
        assert.ok(['Link copied', 'The link could not be copied. Select it, then copy it.'].includes(await page.evaluate(`document.querySelectorAll('.app-invitation-link [role="status"]')[1].textContent`)))
        assert.equal(await page.evaluate(`document.querySelectorAll('.app-invitation-link [role="status"]')[0].textContent`), '')
      }

      // As narrow as a phone, the table, with its links, fits the page.
      assert.ok(await page.evaluate(`document.querySelector('.govuk-table').getBoundingClientRect().right <= document.documentElement.clientWidth`), 'the table is wider than the page')
      assert.ok(await page.evaluate(`[...document.querySelectorAll('.govuk-table button')].every(button => button.getBoundingClientRect().right <= document.documentElement.clientWidth)`), 'a button is off the page')
      assert.ok(await page.evaluate(`[...document.querySelectorAll('.app-invitation-link textarea')].every(field => field.getBoundingClientRect().width > 200)`), 'a link has too little room')
      // The row with the link is joined to its invitation's: no line between them.
      assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('.app-invitation-link').previousElementSibling.firstElementChild).borderBottomStyle`), 'none')
    } finally {
      await close()
    }
  })
}
