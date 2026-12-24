// Adding images to a message on the Build page, as a designer does it, in
// Chrome and Firefox: chosen, pasted or dropped in the box, drawn again,
// uploaded straight to a fake of the bucket, across origins, under the page's
// real policy, and shown again in the chat. The images are synthetic, drawn in
// the page.
import { test, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { checkImage } from '../src/domain/image.js'
import { MAX_IMAGE_BYTES } from '../viewer/image.js'
import { bucketSettings, startBucket } from './helpers/bucket.js'
import { needs, shown } from './helpers/browsers.js'
import { png } from './helpers/images.js'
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
 * Gives the box files, `how` a person would: 'choose', with the browser's own
 * dialog, 'paste' or 'drop'. Each is `{ name, type, width, height, noisy }`,
 * an image drawn in the page, with, if it's a JPEG, a part that says where it
 * was taken, as a camera's has; or `{ name, type, text }`, which isn't one.
 * `words` come with them, as they can from a document. Returns whether the
 * page took them, not leaving them to the browser.
 */
const give = (page, how, files, words) => page.evaluate(`(async () => {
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
  const words = ${JSON.stringify(words)}
  if (words) chosen.setData('text/plain', words)
  if (${JSON.stringify(how)} === 'choose') {
    const input = document.querySelector('#viewer-build-images')
    input.files = chosen.files
    return input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  // Made by hand, as Firefox makes neither with files in it.
  const send = (type, holder) => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, holder, { value: chosen })
    document.querySelector('.viewer-build__box').dispatchEvent(event)
    return event.defaultPrevented
  }
  return ${JSON.stringify(how)} === 'paste' ? send('paste', 'clipboardData') : send('dragover', 'dataTransfer') && send('drop', 'dataTransfer')
})()`)
const choose = (page, ...files) => give(page, 'choose', files)

/** What's in the box: whether there's a way to add images, those added, by the names their buttons give them, the note, what's wrong, and what a screen reader says of the text. */
const control = page => page.evaluate(`(() => {
  const text = selector => document.querySelector(selector).textContent
  return {
    button: document.querySelector('.viewer-build__add').checkVisibility(),
    names: [...document.querySelectorAll('.viewer-build__field .viewer-build__remove')].map(button => button.textContent.replace('Remove ', '')),
    note: text('.viewer-build__note'),
    error: text('#viewer-build-error'),
    described: document.querySelector('.viewer-build__box').getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id).textContent).filter(words => words !== '').slice(1),
  }
})()`)
const NOTE = 'Do not add screenshots with real people’s details.'
const EMPTY = { button: true, names: [], note: '', error: '', described: [] }
const picked = async (page, count) => {
  await until(page, `document.querySelectorAll('.viewer-build__remove').length === ${count} || document.querySelector('#viewer-build-error').textContent !== ''`, `${count} images being added`)
  const { names, error } = await control(page)
  assert.equal(names.length, count, error)
}
const saysWrong = (page, error) => until(page, `document.querySelector('#viewer-build-error').checkVisibility() && document.querySelector('#viewer-build-error').textContent === ${JSON.stringify(`Error: ${error}`)}`, error)
const canAdd = page => until(page, `document.querySelector('.viewer-build__add').checkVisibility()`, 'the button to add images')
const announced = page => page.evaluate(`document.querySelector('.viewer-build__added[role=status]').textContent`)
const small = name => ({ name, type: 'image/png', width: 300, height: 300 })
const focused = page => page.evaluate('document.activeElement.textContent || document.activeElement.id')
const send = (page, text) => page.evaluate(`(() => {
  document.querySelector('.viewer-build__box').value = ${JSON.stringify(text)}
  document.querySelector('.viewer-build__send').click()
})()`)

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, a designer adds images to a message, which are drawn again to fit, uploaded, and shown in the chat`, needs(browser, path), async () => {
    const email = designer()
    const id = startPrototype(store, email, PROTOTYPE)
    const { page, close } = await launch()
    try {
      await open(page, email, id)
      await canAdd(page)
      assert.deepEqual(await control(page), EMPTY)
      assert.deepEqual(await page.evaluate(`(() => {
        const input = document.querySelector('#viewer-build-images')
        const button = document.querySelector('.viewer-build__add')
        const field = button.closest('.viewer-build__field')
        return { name: button.textContent, type: input.type, accept: input.accept, multiple: input.multiple, input: input.checkVisibility(), inside: field.contains(document.querySelector('.viewer-build__box')) && field.contains(document.querySelector('.viewer-build__send')) }
      })()`), { name: 'Add images', type: 'file', accept: 'image/png,image/jpeg', multiple: true, input: false, inside: true })

      // A photo from a phone, too big, a screenshot, and one taken out again.
      await choose(page, { name: 'photo.jpg', type: 'image/jpeg', width: 4032, height: 3024, noisy: true })
      await picked(page, 1)
      assert.equal(await announced(page), 'photo.jpg added')
      assert.deepEqual(await control(page), { ...EMPTY, names: ['photo.jpg'], note: NOTE, described: [NOTE] })
      assert.equal(await give(page, 'paste', [{ name: 'image.png', type: 'image/png', width: 1024, height: 1024, noisy: true }]), true)
      await picked(page, 2)
      // Every screenshot pasted has the same name.
      assert.equal(await give(page, 'drop', [{ name: 'image.png', type: 'image/png', width: 390, height: 844 }]), true)
      await picked(page, 3)
      assert.deepEqual((await control(page)).names, ['photo.jpg', 'image.png', 'image.png (2)'])
      await page.evaluate(`[...document.querySelectorAll('.viewer-build__remove')].find(button => button.textContent === 'Remove image.png').click()`)
      await picked(page, 2)
      assert.equal(await focused(page), 'Remove image.png (2)')
      assert.equal(await announced(page), 'image.png removed')
      // Nothing leaves until it's sent.
      assert.equal(bucket.kept.size, 0)

      await send(page, 'Make it like these')
      await until(page, `document.querySelectorAll('.viewer-build__message--designer img').length === 2 && [...document.querySelectorAll('.viewer-build__message--designer img')].every(image => image.complete && image.naturalWidth > 0)`, 'the images in the chat')
      assert.deepEqual(await control(page), EMPTY)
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

  test(`in ${browser}, what's wrong with an image is said by the box, and what was written stays`, needs(browser, path), async () => {
    const email = designer()
    const id = startPrototype(store, email, PROTOTYPE)
    const { page, close } = await launch()
    try {
      await open(page, email, id)
      await canAdd(page)
      for (const [how, file, error] of [
        ['choose', { name: 'notes.pdf', type: 'application/pdf', text: '%PDF' }, 'The selected file must be a PNG or JPEG'],
        ['paste', { name: 'broken.png', type: 'image/png', text: 'not a picture' }, 'The selected file could not be opened. Choose another'],
        ['drop', { name: 'moving.gif', type: 'image/gif', text: 'GIF89a' }, 'The selected file must be a PNG or JPEG'],
        ['choose', { name: 'dot.png', type: 'image/png', width: 2, height: 2 }, 'The selected file is too small to see. Choose a bigger image'],
      ]) {
        await give(page, how, [file])
        await saysWrong(page, error)
        assert.deepEqual(await control(page), { ...EMPTY, error: `Error: ${error}`, described: [`Error: ${error}`] })
        assert.equal(await page.evaluate(`document.querySelector('#viewer-build-error').getAttribute('role')`), 'alert')
      }
      await choose(page, small('1.png'), small('2.png'), small('3.png'))
      await picked(page, 3)
      assert.equal(await announced(page), '1.png, 2.png, 3.png added')
      for (const how of ['choose', 'paste', 'drop']) {
        await give(page, how, [small('4.png')])
        await saysWrong(page, 'You can only add up to 3 images to a message')
        assert.deepEqual((await control(page)).names, ['1.png', '2.png', '3.png'])
        await page.evaluate(`document.querySelector('.viewer-build__remove').click()`)
        assert.equal((await control(page)).error, '')
        await choose(page, small('1.png'))
        await picked(page, 3)
        for (const name of ['2.png', '3.png']) {
          await page.evaluate(`[...document.querySelectorAll('.viewer-build__remove')].find(button => button.textContent === 'Remove ${name}').click()`)
          await choose(page, small(name))
          await picked(page, 3)
        }
      }

      const LONG = 'Make it like these\n'.repeat(40)
      bucket.fails = 503
      await send(page, LONG)
      await saysWrong(page, 'Your images could not be sent. Check your connection, then try again.')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__box').value`), LONG)
      assert.equal((await control(page)).names.length, 3)
      assert.equal(await page.evaluate(`document.querySelectorAll('.viewer-build__message--designer').length`), 0)
      bucket.fails = undefined
      await page.evaluate(`document.querySelector('.viewer-build__send').click()`)
      await until(page, `[...document.querySelectorAll('.viewer-build__message--designer img')].filter(image => image.naturalWidth > 0).length === 3`, 'it being sent')
      await until(page, `document.querySelectorAll('.viewer-build__message--agent').length === 2`, 'the reply')
      // Opened again, its end is in sight once the images are, which take more room than was kept for them.
      await shown(page, `${running.base}/build/${id}`)
      await until(page, `[...document.querySelectorAll('.viewer-build__message--designer img')].filter(image => image.naturalWidth > 0).length === 3`, 'the images')
      await page.settle()
      assert.equal(await page.evaluate(`(({ scrollHeight, scrollTop, clientHeight }) => scrollHeight - scrollTop - clientHeight < 2)(document.querySelector('.viewer-build__messages'))`), true, 'the end of the conversation is out of sight')
      // And if an image grows before the page hears it's been scrolled there, unless they've scrolled up themselves.
      const grown = (to, height) => page.evaluate(`(async () => {
        const log = document.querySelector('.viewer-build__messages')
        const image = log.querySelector('.viewer-build__message--designer img')
        const frames = async () => { for (let count = 0; count < 3; count++) await new Promise(requestAnimationFrame) }
        image.style.height = '${height / 2}px'
        log.scrollTop = ${to}
        image.style.height = '${height}px'
        await frames()
        image.dispatchEvent(new Event('load'))
        await frames()
        return log.scrollHeight - log.scrollTop - log.clientHeight < 2
      })()`)
      assert.equal(await grown('log.scrollHeight', 900), true, 'the end is out of sight once an image has grown')
      assert.equal(await grown('10', 1200), false, 'it was scrolled to the end from where they were reading')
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

  test(`in ${browser}, pasting or dragging words is still the browser's to do, even with a picture of them`, needs(browser, path), async () => {
    const email = designer()
    const id = startPrototype(store, email, PROTOTYPE)
    const { page, close } = await launch()
    try {
      await open(page, email, id)
      await canAdd(page)
      assert.equal(await give(page, 'paste', [], 'Make it shorter'), false)
      assert.equal(await give(page, 'drop', [], 'Make it shorter'), false)
      assert.equal(await give(page, 'paste', [small('image.png')], 'Name\tDate\nA\tB'), false)
      assert.deepEqual(await control(page), EMPTY)
      // A file copied from a folder comes with its name.
      assert.equal(await give(page, 'paste', [small('screen.png')], 'screen.png'), true)
      await picked(page, 1)
    } finally {
      await close()
    }
  })

  test(`in ${browser}, images can be added and removed with a keyboard alone, and Enter still sends`, needs(browser, path), async () => {
    const email = designer()
    const id = startPrototype(store, email, PROTOTYPE)
    const { page, close } = await launch()
    try {
      await open(page, email, id)
      await canAdd(page)
      // The browser's own dialog can't be driven, so what's looked for is that it's asked for.
      await page.evaluate(`document.querySelector('#viewer-build-images').addEventListener('click', event => { event.preventDefault(); window.asked = (window.asked ?? 0) + 1 })`)
      const tip = `getComputedStyle(document.querySelector('.viewer-build__tip')).clipPath === 'none'`
      await page.evaluate(`document.querySelector('.viewer-build__add').focus()`)
      await page.press('Tab', { shift: true })
      assert.equal(await focused(page), 'viewer-build-message')
      // The focus style is on the whole box.
      assert.deepEqual(await page.evaluate(`['.viewer-build__field', '.viewer-build__box'].map(part => getComputedStyle(document.querySelector(part)).outlineStyle)`), ['solid', 'none'])
      assert.equal(await page.evaluate(tip), false)
      await page.press('Tab')
      assert.equal(await focused(page), 'Add images')
      assert.deepEqual([await page.evaluate(tip), await page.evaluate(`getComputedStyle(document.activeElement).outlineStyle`)], [true, 'solid'])
      await page.press(' ')
      await page.press('Enter')
      assert.equal(await page.evaluate('window.asked'), 2)
      await choose(page, small('one.png'), small('two.png'), small('three.png'))
      await picked(page, 3)

      await page.press('Tab', { shift: true })
      assert.equal(await focused(page), 'viewer-build-message')
      await page.press('Tab', { shift: true })
      assert.equal(await focused(page), 'Remove three.png')
      await page.press('Tab', { shift: true })
      assert.equal(await focused(page), 'Remove two.png')
      // The next takes its place, then the last there is, then the text.
      await page.press(' ')
      assert.equal(await focused(page), 'Remove three.png')
      await page.press('Enter')
      assert.equal(await focused(page), 'Remove one.png')
      assert.equal(await announced(page), 'three.png removed')
      await page.press(' ')
      assert.equal(await focused(page), 'viewer-build-message')
      assert.deepEqual(await control(page), EMPTY)

      await choose(page, small('one.png'))
      await picked(page, 1)
      await page.evaluate(`document.querySelector('.viewer-build__box').value = 'Like this'`)
      await page.press('Enter', { shift: true })
      assert.match(await page.evaluate(`document.querySelector('.viewer-build__box').value`), /\n/)
      await page.press('Enter')
      await until(page, `document.querySelector('.viewer-build__message--designer img')?.naturalWidth > 0`, 'it being sent')
      assert.deepEqual(await control(page), EMPTY)
    } finally {
      await close()
    }
  })

  test(`in ${browser}, the button comes and goes as images are switched on and off, and any added are taken out, saying so`, needs(browser, path), async () => {
    const email = designer()
    const id = startPrototype(store, email, PROTOTYPE)
    const { page, close } = await launch()
    try {
      await open(page, email, id)
      // The page's own panel, started again, with events this test sends.
      await page.evaluate(`import('/viewer/build.js').then(({ createBuild }) => {
        for (const part of document.querySelectorAll('.viewer-build, .viewer-build__sure')) part.remove()
        window.events = new EventTarget()
        createBuild(document, { id: ${JSON.stringify(id)}, prototype: ${JSON.stringify(PROTOTYPE)}, app: document.getElementById('app'), reload: async () => true, open() {}, events: window.events })
        window.tell = (name, data) => events.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data) }))
        tell('talk', { talk: true, claude: true })
      })`)
      await until(page, `document.querySelector('.viewer-build__say').checkVisibility()`, 'the box')
      const tell = add => page.evaluate(`tell('images', { add: ${add} })`)
      const OFF = { ...EMPTY, button: false }
      assert.deepEqual(await control(page), OFF)
      await tell(true)
      await canAdd(page)
      await choose(page, small('one.png'), small('two.png'))
      await picked(page, 2)
      await page.evaluate(`document.querySelector('.viewer-build__box').value = 'Like these'`)
      await page.evaluate(`document.querySelector('.viewer-build__remove').focus()`)
      // Said again, it changes nothing.
      await tell(true)
      await page.settle()
      assert.equal((await control(page)).names.length, 2)

      await tell(false)
      await until(page, `!document.querySelector('.viewer-build__add').checkVisibility()`, 'the button going')
      const said = 'Images have been turned off for everyone on this site, so yours have been removed.'
      assert.deepEqual(await control(page), { ...OFF, note: said, described: [said] })
      assert.deepEqual(await page.evaluate(`[document.querySelector('.viewer-build__note').getAttribute('role'), document.querySelector('.viewer-build__note').checkVisibility(), document.querySelector('.viewer-build__box').value, document.activeElement.id]`), ['status', true, 'Like these', 'viewer-build-message'])
      assert.equal(await give(page, 'paste', [small('three.png')]), false)
      assert.equal(await give(page, 'drop', [small('three.png')]), false)
      assert.equal((await control(page)).names.length, 0)

      await tell(true)
      await canAdd(page)
      assert.deepEqual(await control(page), EMPTY)
      // Off with none added, there's nothing to say.
      await tell(false)
      await until(page, `!document.querySelector('.viewer-build__add').checkVisibility()`, 'the button going again')
      assert.deepEqual(await control(page), OFF)
    } finally {
      await close()
    }
  })

  test(`in ${browser}, with three images and a long message, in a short window, the conversation and the buttons stay in sight`, needs(browser, path), async () => {
    const email = designer()
    const id = startPrototype(store, email, PROTOTYPE)
    const { page, close } = await launch({ width: 1280, height: 640 })
    try {
      await open(page, email, id)
      await canAdd(page)
      await send(page, 'Make it longer\n'.repeat(40))
      await until(page, `[...document.querySelectorAll('.viewer-build__message--agent')].length === 2 && !document.querySelector('.viewer-build__working')`, 'the reply')
      const write = lines => page.evaluate(`(() => {
        const box = document.querySelector('.viewer-build__box')
        box.value = Array.from({ length: ${lines} }, (_, line) => 'Line ' + line).join('\\n')
        box.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      const measure = () => page.evaluate(`(() => {
        const [panel, log, box, send] = ['.viewer-build', '.viewer-build__messages', '.viewer-build__box', '.viewer-build__send'].map(part => document.querySelector(part))
        return { over: panel.scrollHeight - panel.clientHeight, log: log.clientHeight, end: Math.round(log.scrollHeight - log.scrollTop - log.clientHeight), box: box.offsetHeight, inSight: send.getBoundingClientRect().bottom <= innerHeight }
      })()`)
      await write(100)
      const without = await measure()
      await choose(page, small('1.png'), small('2.png'), small('3.png'))
      await picked(page, 3)
      await page.settle()
      const { over, log, end, box, inSight } = await measure()
      assert.ok(over <= 0 && log >= 160 && inSight, JSON.stringify({ over, log, inSight }))
      assert.ok(end < 2, `the end of the conversation is ${end}px out of sight`)
      assert.ok(box >= 60 && box < without.box, `the text is ${box}px, and was ${without.box}px without images`)
      // Wherever it's scrolled to, it makes nothing else longer.
      await page.evaluate(`document.querySelector('.viewer-build__messages').scrollTop = 0`)
      assert.ok((await measure()).over <= 0, 'the panel scrolls')
      // Taken out, the text has the room again.
      for (let count = 0; count < 3; count++) await page.evaluate(`document.querySelector('.viewer-build__remove').click()`)
      await page.settle()
      assert.equal((await measure()).box, without.box)
    } finally {
      await close()
    }
  })

  test(`in ${browser}, an admin watching sees the images, and has no way to add one, and without a bucket nor has the designer`, needs(browser, path), async () => {
    const email = designer()
    const id = startPrototype(store, email, PROTOTYPE)
    const without = await startServer({ STORE: store, ROOT_ADMIN: 'admin@dsit.gov.uk', ...agentSettings(model), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
    const { page, close } = await launch()
    const addsNothing = async () => {
      assert.equal((await control(page)).button, false)
      assert.equal(await give(page, 'paste', [small('two.png')]), false)
      assert.equal(await give(page, 'drop', [small('two.png')]), false)
      assert.deepEqual((await control(page)).names, [])
    }
    try {
      await open(page, email, id)
      await canAdd(page)
      await choose(page, small('one.png'))
      await picked(page, 1)
      await send(page, 'Like this')
      await until(page, `document.querySelector('.viewer-build__message--designer img')?.naturalWidth > 0`, 'it being sent')

      await open(page, 'admin@dsit.gov.uk', id)
      await until(page, `document.querySelector('.viewer-build__message--designer img')?.naturalWidth > 0`, 'the admin seeing it')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__message--designer img').alt`), 'Image the designer added')
      await addsNothing()

      await open(page, email, id, without)
      await until(page, `document.querySelector('.viewer-build__status').textContent === 'The agent is connected'`, 'the agent being there')
      await addsNothing()
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__say').checkVisibility()`), true)
    } finally {
      await close()
      without.stop()
      await without.exited
    }
  })
}

test('in Chrome, a file dragged from a folder and dropped on the box is added, and one dragged away isn\'t', needs('Chrome', CHROME), async () => {
  const email = designer()
  const id = startPrototype(store, email, PROTOTYPE)
  const folder = mkdtempSync(join(tmpdir(), 'chat-images-'))
  const file = join(folder, 'screen.png')
  writeFileSync(file, png(390, 844))
  const { page, close } = await chrome()
  const dropping = `document.querySelector('.viewer-build__field').matches('.viewer-build__field--dropping')`
  try {
    await open(page, email, id)
    await canAdd(page)
    const { x, y } = await page.evaluate(`(() => { const { x, y } = document.querySelector('.viewer-build__box').getBoundingClientRect(); return { x: x + 50, y: y + 20 } })()`)
    const drag = (type, x, y) => page.send('Input.dispatchDragEvent', { type, x, y, data: { items: [], files: [file], dragOperationsMask: 1 } })
    await drag('dragEnter', x, y)
    await drag('dragOver', x, y)
    await until(page, dropping, 'the box saying it can be dropped there')
    await drag('dragOver', 700, 20)
    await until(page, `!(${dropping})`, 'the box not saying so once it\'s dragged away')
    await drag('dragOver', x, y)
    await drag('drop', x, y)
    await picked(page, 1)
    assert.deepEqual((await control(page)).names, ['screen.png'])
    assert.equal(await page.evaluate(dropping), false)
  } finally {
    await close()
    rmSync(folder, { recursive: true })
  }
})
