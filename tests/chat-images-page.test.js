// Adding images to a message on the Build page, as a designer does it, in
// Chrome and Firefox: chosen, drawn again, uploaded straight to a fake of the
// bucket, across origins, under the page's real policy, and shown again in
// the chat. The images are synthetic, drawn in the page.
import { test, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { checkImage } from '../src/domain/image.js'
import { MAX_IMAGE_BYTES } from '../viewer/image.js'
import { bucketSettings, startBucket } from './helpers/bucket.js'
import { needs, shown } from './helpers/browsers.js'
import { agentSettings, says, startModel } from './helpers/model.js'
import { inviteTo, startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, startServer, testStore } from './helpers/run.js'

const PROTOTYPE = { version: '0', id: 'licence', title: 'Fishing licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } }
const store = testStore()
let model, bucket, running

before(async () => {
  model = await startModel()
  bucket = await startBucket()
  running = await startServer({ STORE: store, ROOT_ADMIN: 'admin@dsit.gov.uk', ...agentSettings(model), ...bucketSettings(bucket), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  bucket.origin = running.base
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  bucket.stop()
  removeStore(store)
})

beforeEach(() => { model.requests.length = 0; model.answer = () => says('I can see it.'); bucket.kept.clear(); bucket.refused.length = 0 })
afterEach(() => { bucket.fails = undefined; assert.deepEqual(model.wrong.splice(0), []) })

// A new designer for each test, as an address is sent only so many links an hour.
let designers = 0
const designer = () => `designer${++designers}@dsit.gov.uk`

/** Waits until `expression` is true in the page, for up to 10 seconds. */
async function until(page, expression, what) {
  const found = await page.evaluate(`new Promise(resolve => {
    const started = Date.now()
    const check = () => (${expression}) ? resolve(true) : Date.now() - started > 10000 ? resolve(false) : setTimeout(check, 50)
    check()
  })`)
  assert.ok(found, `${what} didn't happen`)
}

async function open(page, email, id, site = running) {
  await page.open(await askForLink(site, email))
  await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => response.status)`)
  await shown(page, `${site.base}/build/${id}`)
}

/**
 * Chooses files, as a person would with the browser's own dialog: each
 * `{ name, type, width, height, noisy }`, an image drawn in the page, with, if
 * it's a JPEG, a part that says where it was taken, as a camera's has; or
 * `{ name, type, text }`, which isn't one.
 */
const choose = (page, ...files) => page.evaluate(`(async () => {
  const chosen = new DataTransfer()
  for (const { name, type, width, height, noisy, text } of ${JSON.stringify(files)}) {
    let parts = [text]
    if (text === undefined) {
      const canvas = Object.assign(document.createElement('canvas'), { width, height })
      const context = canvas.getContext('2d')
      context.fillStyle = '#1d70b8'
      context.fillRect(0, 0, width, height)
      if (noisy) {
        // Noise doesn't get smaller, so a PNG of it is big.
        const tile = context.createImageData(256, 256)
        for (let at = 0; at < tile.data.length; at += 65536) crypto.getRandomValues(tile.data.subarray(at, at + 65536))
        for (let at = 3; at < tile.data.length; at += 4) tile.data[at] = 255
        for (let x = 0; x < width; x += 256) for (let y = 0; y < height; y += 256) context.putImageData(tile, x, y)
      }
      const blob = await new Promise(resolve => canvas.toBlob(resolve, type))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const words = 'Exif\\0\\0TAKEN-AT-HOME'
      const part = [0xff, 0xe1, 0, words.length + 2, ...[...words].map(letter => letter.charCodeAt(0))]
      const whole = new Uint8Array(bytes.length + part.length)
      whole.set(bytes.subarray(0, 2))
      whole.set(part, 2)
      whole.set(bytes.subarray(2), 2 + part.length)
      parts = [type === 'image/jpeg' ? whole : blob]
    }
    chosen.items.add(new File(parts, name, { type }))
  }
  const input = document.querySelector('#viewer-build-images')
  input.files = chosen.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
})()`)

const control = page => page.evaluate(`({
  shown: document.querySelector('.viewer-build__images').checkVisibility(),
  names: [...document.querySelectorAll('.viewer-build__file')].map(name => name.textContent),
  error: document.querySelector('#viewer-build-images-error').hidden ? undefined : document.querySelector('#viewer-build-images-error').textContent,
  described: document.querySelector('#viewer-build-images').getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id).textContent),
})`)
const picked = async (page, count) => {
  await until(page, `document.querySelectorAll('.viewer-build__file').length === ${count} || !document.querySelector('#viewer-build-images-error').hidden`, `${count} images being chosen`)
  const { names, error } = await control(page)
  assert.equal(names.length, count, error)
}
const failed = page => until(page, `!document.querySelector('#viewer-build-images-error').hidden`, 'an error')
const send = (page, text) => page.evaluate(`(() => {
  document.querySelector('.viewer-build__box').value = ${JSON.stringify(text)}
  document.querySelector('.viewer-build__send').click()
})()`)
const HINT = 'PNG or JPEG, up to 3. Do not add screenshots with real people’s details.'

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, a designer adds images to a message, which are drawn again to fit, uploaded, and shown in the chat`, needs(browser, path), async () => {
    const email = designer()
    const id = startPrototype(store, email, PROTOTYPE)
    const { page, close } = await launch()
    try {
      await open(page, email, id)
      await until(page, `document.querySelector('.viewer-build__images').checkVisibility()`, 'the control')
      assert.deepEqual(await control(page), { shown: true, names: [], described: [HINT] })
      assert.deepEqual(await page.evaluate(`(() => {
        const input = document.querySelector('#viewer-build-images')
        return { label: input.labels[0].textContent, type: input.type, accept: input.accept, multiple: input.multiple, tab: input.tabIndex, css: getComputedStyle(input).fontFamily.includes('GDS Transport') }
      })()`), { label: 'Add images', type: 'file', accept: 'image/png,image/jpeg', multiple: true, tab: 0, css: true })

      // A photo from a phone, too big, a screenshot, and one taken out again.
      await choose(page, { name: 'photo.jpg', type: 'image/jpeg', width: 4032, height: 3024, noisy: true }, { name: 'wrong one.png', type: 'image/png', width: 1024, height: 1024, noisy: true }, { name: 'screen.png', type: 'image/png', width: 390, height: 844 })
      await picked(page, 3)
      await page.evaluate(`[...document.querySelectorAll('.viewer-build__remove')].find(button => button.textContent === 'Remove wrong one.png').click()`)
      await picked(page, 2)
      assert.equal(await page.evaluate('document.activeElement.id'), 'viewer-build-images')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__images [role=status]').textContent`), 'wrong one.png removed')
      // Nothing leaves until it's sent.
      assert.equal(bucket.kept.size, 0)

      await send(page, 'Make it like these')
      await until(page, `document.querySelectorAll('.viewer-build__message--designer img').length === 2 && [...document.querySelectorAll('.viewer-build__message--designer img')].every(image => image.complete && image.naturalWidth > 0)`, 'the images in the chat')
      assert.deepEqual(await control(page), { shown: true, names: [], described: [HINT] })
      assert.deepEqual(bucket.refused, [])
      const kept = [...bucket.kept.values()]
      assert.deepEqual(kept.map(({ bytes }) => checkImage(bytes).error), [undefined, undefined])
      const [photo, screen] = kept.map(({ bytes }) => checkImage(bytes).image)
      // Smaller, and the same shape; the screenshot just as it was.
      assert.ok(photo.type === 'image/jpeg' && photo.width < 4032 && Math.abs(photo.width / photo.height - 4 / 3) < 0.01, JSON.stringify(photo))
      assert.deepEqual(screen, { type: 'image/png', width: 390, height: 844 })
      assert.ok(kept.every(({ bytes }) => bytes.length <= MAX_IMAGE_BYTES && !bytes.includes('TAKEN-AT-HOME')))
      assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.viewer-build__pictures a')].map(link => [link.querySelector('img').alt + link.querySelector('span').textContent, link.target])`),
        [['Image 1 of 2 you added (opens in new tab)', '_blank'], ['Image 2 of 2 you added (opens in new tab)', '_blank']])
      await until(page, `[...document.querySelectorAll('.viewer-build__message--agent .viewer-build__text')].at(-1).textContent === 'I can see it.'`, 'the reply')

      // Gone from the bucket, the page says so when it's next opened.
      bucket.kept.clear()
      await shown(page, `${running.base}/build/${id}`)
      await until(page, `document.querySelectorAll('.viewer-build__gone').length === 2`, 'both being said to be gone')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__gone').textContent`), 'This image is no longer kept.')
    } finally {
      await close()
    }
  })

  test(`in ${browser}, what's wrong with an image is said by the control, and what was written stays`, needs(browser, path), async () => {
    const email = designer()
    const id = startPrototype(store, email, PROTOTYPE)
    const { page, close } = await launch()
    try {
      await open(page, email, id)
      await until(page, `document.querySelector('.viewer-build__images').checkVisibility()`, 'the control')
      const small = name => ({ name, type: 'image/png', width: 300, height: 300 })
      for (const [file, error] of [
        [{ name: 'notes.pdf', type: 'application/pdf', text: '%PDF' }, 'The selected file must be a PNG or JPEG'],
        [{ name: 'broken.png', type: 'image/png', text: 'not a picture' }, 'The selected file could not be opened. Choose another'],
        [{ name: 'dot.png', type: 'image/png', width: 2, height: 2 }, 'The selected file is too small to see. Choose a bigger image'],
      ]) {
        await choose(page, file)
        await until(page, `document.querySelector('#viewer-build-images-error').textContent === 'Error: ' + ${JSON.stringify(error)}`, error)
        assert.deepEqual(await control(page), { shown: true, names: [], error: `Error: ${error}`, described: [HINT, `Error: ${error}`] })
      }
      await choose(page, small('1.png'), small('2.png'), small('3.png'), small('4.png'))
      await failed(page)
      assert.equal((await control(page)).names.length, 3)
      assert.equal((await control(page)).error, 'Error: You can only add up to 3 images to a message')

      bucket.fails = 503
      await send(page, 'Make it like these')
      await until(page, `document.querySelector('#viewer-build-images-error').textContent.includes('could not be sent')`, 'the upload failing')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__box').value`), 'Make it like these')
      assert.equal((await control(page)).names.length, 3)
      assert.equal(await page.evaluate(`document.querySelectorAll('.viewer-build__message--designer').length`), 0)
      bucket.fails = undefined
      await page.evaluate(`document.querySelector('.viewer-build__send').click()`)
      await until(page, `document.querySelectorAll('.viewer-build__message--designer img').length === 3`, 'it being sent')
    } finally {
      await close()
    }
  })

  test(`in ${browser}, only the Build page can reach the bucket: a shared link's page can't`, needs(browser, path), async () => {
    const email = designer()
    const id = startPrototype(store, email, PROTOTYPE)
    const { key } = inviteTo(store, email, id)
    const { page, close } = await launch()
    const reaches = address => page.evaluate(`fetch(${JSON.stringify(address)}, { method: 'POST', mode: 'no-cors', body: 'x' }).then(() => true, () => false)`)
    try {
      await open(page, email, id)
      assert.deepEqual([await reaches(`${bucket.url}/`), await reaches(`${model.url}/`)], [true, false])
      await shown(page, `${running.base}/viewer/?prototype=${key}`)
      assert.deepEqual([await reaches(`${bucket.url}/`), await reaches(`${running.base}/health`)], [false, true])
    } finally {
      await close()
    }
  })
}

test('in Chrome, images can be added with a keyboard alone, straight after the box', needs('Chrome', CHROME), async () => {
  const email = designer()
  const id = startPrototype(store, email, PROTOTYPE)
  const { page, close } = await chrome()
  const press = async key => { for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, ...key }) }
  const tab = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }
  const space = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' }
  try {
    await open(page, email, id)
    await until(page, `document.querySelector('.viewer-build__images').checkVisibility()`, 'the control')
    await page.send('Page.setInterceptFileChooserDialog', { enabled: true })
    await page.evaluate(`document.querySelector('.viewer-build__box').focus()`)
    await press(tab)
    assert.equal(await page.evaluate('document.activeElement.id'), 'viewer-build-images')
    // GOV.UK's focus style shows.
    assert.notEqual(await page.evaluate(`getComputedStyle(document.activeElement).outlineStyle`), 'none')
    await choose(page, { name: 'one.png', type: 'image/png', width: 300, height: 300 })
    await picked(page, 1)
    await press(tab)
    assert.equal(await page.evaluate('document.activeElement.textContent'), 'Remove one.png')
    await press(space)
    await picked(page, 0)
    assert.equal(await page.evaluate('document.activeElement.id'), 'viewer-build-images')
  } finally {
    await close()
  }
})

test('in Chrome, an admin watching sees the images, and has no way to add one, and without a bucket nor has the designer', needs('Chrome', CHROME), async () => {
  const email = designer()
  const id = startPrototype(store, email, PROTOTYPE)
  const without = await startServer({ STORE: store, ROOT_ADMIN: 'admin@dsit.gov.uk', ...agentSettings(model), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  const { page, close } = await chrome()
  try {
    await open(page, email, id)
    await until(page, `document.querySelector('.viewer-build__images').checkVisibility()`, 'the control')
    await choose(page, { name: 'one.png', type: 'image/png', width: 300, height: 300 })
    await picked(page, 1)
    await send(page, 'Like this')
    await until(page, `document.querySelector('.viewer-build__message--designer img')?.naturalWidth > 0`, 'it being sent')

    await open(page, 'admin@dsit.gov.uk', id)
    await until(page, `document.querySelector('.viewer-build__message--designer img')?.naturalWidth > 0`, 'the admin seeing it')
    assert.equal(await page.evaluate(`document.querySelector('.viewer-build__message--designer img').alt`), 'Image the designer added')
    assert.equal((await control(page)).shown, false)

    await open(page, email, id, without)
    await until(page, `document.querySelector('.viewer-build__status').textContent === 'The agent is connected'`, 'the agent being there')
    assert.equal((await control(page)).shown, false)
    assert.equal(await page.evaluate(`document.querySelector('.viewer-build__say').checkVisibility()`), true)
  } finally {
    await close()
    without.stop()
    await without.exited
  }
})
