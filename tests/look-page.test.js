// Choosing how rough a prototype looks, on the Build page, in Chrome and
// Firefox: it's drawn at once, on every Build page open on the prototype,
// and is what someone with its link sees, with no control of their own.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { needs, shown } from './helpers/browsers.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, signIn, startServer, testStore } from './helpers/run.js'

const PROTOTYPE = {
  version: '0', id: 'details', title: 'Your details', start: 'details',
  screens: {
    details: {
      components: [
        { type: 'heading', attributes: { level: '1' }, text: 'Your details' },
        { type: 'text-field', attributes: { label: 'Full name' }, name: 'name' },
        { type: 'custom', component: 'badge' },
      ],
    },
  },
  'custom-components': { badge: { html: '<p>A badge</p>', css: 'p { color: rgb(200, 0, 0) }', js: '' } },
}

const store = testStore()
let running
let cookie

before(async () => {
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  cookie = await signIn(running, 'ada@dsit.gov.uk')
})

after(async () => {
  running.stop()
  await running.exited
  removeStore(store)
})

const post = (id, what, body = {}, who = cookie) => fetch(`${running.base}/build/${id}/${what}`, {
  method: 'POST', headers: { Origin: running.base, Cookie: who, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

/** Waits until `expression` is true in the page, for up to 10 seconds. */
async function until(page, expression, what) {
  const found = await page.evaluate(`new Promise(resolve => {
    const started = Date.now()
    const check = () => (${expression}) ? resolve(true) : Date.now() - started > 10000 ? resolve(false) : setTimeout(check, 50)
    check()
  })`)
  assert.ok(found, `${what} didn't happen`)
}

/** In a page: the look the phone is drawn in, and the one the control says, each '' for the app's own. */
const drawn = `(['grayscale', 'crayon', 'sketch'].find(name => document.documentElement.classList.contains('viewer--look-' + name)) ?? '')`
const chosen = `document.querySelector('input[name="viewer-look"]:checked')?.value`
const is = look => `${drawn} === '${look}' && ${chosen} === '${look}'`

/** Chooses a look, by its label, as a person does. */
const press = (page, label) => page.evaluate(`[...document.querySelectorAll('.viewer-look__option')].find(option => option.textContent === ${JSON.stringify(label)}).click()`)

/** In a page: whether the control is clear of the phone, the panel and the buttons in the other corner. */
const clear = `(() => {
  const box = selector => document.querySelector(selector).getBoundingClientRect()
  const look = box('.viewer-look')
  return ['#app', '.viewer-build', '.viewer-actions'].filter(selector => {
    const other = box(selector)
    return !(other.right <= look.left || look.right <= other.left || other.bottom <= look.top || look.bottom <= other.top)
  })
})()`

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, the designer chooses the look on the Build page, and everyone with the link sees it, with no control`, needs(browser, path), async () => {
    const id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
    const { url } = await (await post(id, 'invitations')).json()
    const { page, close } = await launch({ width: 1280, height: 800 })
    try {
      await page.open(await askForLink(running, 'ada@dsit.gov.uk'))
      await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => response.status)`)
      // An old link's ?look= does nothing here either.
      await shown(page, `${running.base}/viewer/?prototype=${id}&build=on&look=crayon`)
      await until(page, is(''), 'opening in the app\'s own look')
      assert.deepEqual(await page.evaluate(`[
        document.querySelector('.viewer-look legend').textContent,
        document.getElementById(document.querySelector('.viewer-look fieldset').getAttribute('aria-describedby')).textContent,
        [...document.querySelectorAll('.viewer-look__option')].map(option => option.textContent).join(),
      ]`), ['Look', 'What people with the link see', 'App,Grayscale,Crayon,Sketch'])
      assert.deepEqual(await page.evaluate(clear), [], 'the control is over something')

      // Chosen, it's drawn at once, keeping what was typed, and kept.
      await page.evaluate(`(() => {
        const input = document.querySelector('#app input')
        input.value = 'Ada Lovelace'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        window.before = { input, frame: document.querySelector('#app iframe') }
      })()`)
      await press(page, 'Crayon')
      assert.equal(await page.evaluate(is('crayon')), true, 'not drawn at once')
      assert.equal(await page.evaluate(`document.querySelector('#app input') === before.input && before.input.value`), 'Ada Lovelace')
      assert.doesNotMatch(await page.evaluate('location.search'), /look=crayon.*look=/)
      await until(page, `fetch(location.href).then(response => response.text()).then(html => html.includes('class="viewer--look-crayon"'))`, 'keeping it')

      // Sketch makes a custom component's frame grey from inside, so its
      // screen is drawn again, with what was typed, and out of sketch too.
      await press(page, 'Sketch')
      assert.equal(await page.evaluate(`${is('sketch')} && document.querySelector('#app iframe') !== before.frame && document.querySelector('#app input').value`), 'Ada Lovelace')

      // Chosen on another Build page, it's drawn on this one.
      await page.settle()
      assert.equal((await post(id, 'look', { look: 'grayscale' })).status, 200)
      await until(page, is('grayscale'), 'hearing it was changed elsewhere')

      // Opened again, it's as it was left.
      await shown(page, `${running.base}/build/${id}`)
      await until(page, is('grayscale'), 'opening in the look that\'s kept')

      // Someone with the link sees it from the first, with no control, and a
      // change when they next reload it.
      await shown(page, `${url}&look=sketch`)
      assert.deepEqual(await page.evaluate(`[${drawn}, document.querySelector('.viewer-look, [name="viewer-look"]')]`), ['grayscale', null])
      assert.equal((await post(id, 'look', { look: 'crayon' })).status, 200)
      await shown(page, url)
      assert.equal(await page.evaluate(drawn), 'crayon')
    } finally {
      await close()
    }
  })

  test(`in ${browser}, a look that can't be saved says so, and the Build page shows what's really kept`, needs(browser, path), async () => {
    const id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
    await post(id, 'look', { look: 'grayscale' })
    const { page, close } = await launch({ width: 1280, height: 800 })
    try {
      await page.open(await askForLink(running, 'ada@dsit.gov.uk'))
      await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => response.status)`)
      await shown(page, `${running.base}/build/${id}`)
      await until(page, is('grayscale'), 'opening in the look that\'s kept')
      const failing = answer => page.evaluate(`(() => {
        window.realFetch ??= window.fetch
        window.fetch = (address, options) => String(address).endsWith('/look') ? ${answer} : realFetch(address, options)
      })()`)
      const said = `document.querySelector('.viewer-look [role="alert"]').textContent`
      for (const answer of [`Promise.reject(new TypeError('No connection'))`, `Promise.resolve(new Response('{}', { status: 404 }))`]) {
        await failing(answer)
        await press(page, 'Sketch')
        await until(page, `${said} === 'Not saved. Try again.' && ${is('grayscale')}`, 'saying it wasn\'t saved, and going back to what\'s kept')
        assert.deepEqual(await page.evaluate(clear), [], 'the control is over something')
      }

      // While one is being saved, only the last of those chosen since is
      // sent, after it: however slow, what's shown is what's kept.
      await failing(`(window.sent = [...(window.sent ?? []), JSON.parse(options.body).look], new Promise(resolve => setTimeout(resolve, 200)).then(() => realFetch(address, options)))`)
      for (const label of ['Sketch', 'App', 'Crayon']) await press(page, label)
      await until(page, `window.sent.length === 2 && ${said} === ''`, 'sending the last')
      await page.settle()
      await until(page, is('crayon'), 'showing the last')
      assert.deepEqual(await page.evaluate('window.sent'), ['sketch', 'crayon'])
      assert.match(await (await fetch(`${running.base}/viewer/?prototype=${id}`, { headers: { Cookie: cookie } })).text(), /class="viewer--look-crayon"/)
    } finally {
      await close()
    }
  })
}

test('in Chrome, on a window as narrow as a phone\'s, the Build page has no control, but the look that\'s kept', needs('Chrome', CHROME), async () => {
  // Bob's, as an address is sent only 5 links an hour.
  const id = startPrototype(store, 'bob@dsit.gov.uk', PROTOTYPE)
  assert.equal((await post(id, 'look', { look: 'sketch' }, await signIn(running, 'bob@dsit.gov.uk'))).status, 200)
  const { page, close } = await chrome({ width: 390, height: 844 })
  try {
    await page.open(await askForLink(running, 'bob@dsit.gov.uk'))
    await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => response.status)`)
    await shown(page, `${running.base}/build/${id}`)
    assert.deepEqual(await page.evaluate(`[${drawn}, getComputedStyle(document.querySelector('.viewer-look')).display]`), ['sketch', 'none'])
  } finally {
    await close()
  }
})
