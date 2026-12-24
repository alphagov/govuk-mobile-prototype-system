// A Build page that's open as an admin turns images in the chat off, and on
// again, in Chrome and Firefox: what the designer sees and can do, with
// nothing reloaded. By what a person would notice, not how the control's
// made, so it holds however images are added. The images are synthetic.
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { bucketSettings, startBucket } from './helpers/bucket.js'
import { needs, shown } from './helpers/browsers.js'
import { agentSettings, says, startModel } from './helpers/model.js'
import { ROOT, onSite } from './helpers/people.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, startServer, testStore } from './helpers/run.js'

const PROTOTYPE = { version: '0', id: 'licence', title: 'Fishing licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } }
// What the agent answers, which nothing else on the page says.
const REPLY = 'It is blue now.'
const store = testStore()
let model, bucket, running
const { post, join } = onSite(() => running, store)

before(async () => {
  model = await startModel()
  model.answer = () => says(REPLY)
  bucket = await startBucket()
  running = await startServer({ STORE: store, ROOT_ADMIN: ROOT.email, ...agentSettings(model), ...bucketSettings(bucket), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  bucket.origin = running.base
  await join(ROOT)
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  bucket.stop()
  removeStore(store)
})

afterEach(async () => {
  bucket.holds = undefined
  model.answer = () => says(REPLY)
  assert.deepEqual(model.wrong.splice(0), [])
  await turn('on')
})

const turn = async value => assert.equal((await post('/admin/images', { value }, ROOT)).status, 303)

/** Waits until `expression` is true in the page, for up to 10 seconds. */
async function until(page, expression, what) {
  const found = await page.evaluate(`new Promise(resolve => {
    const started = Date.now()
    const check = () => (${expression}) ? resolve(true) : Date.now() - started > 10000 ? resolve(false) : setTimeout(check, 50)
    check()
  })`)
  assert.ok(found, `${what} didn't happen`)
}

/** Whether there's anything to press, or choose a file with, that adds an image. */
const OFFERED = `[...document.querySelectorAll('button, label, input[type=file]')].some(each => each.checkVisibility() && /\\badd (an )?images?\\b/i.test([each.textContent, each.getAttribute('aria-label') ?? '', ...[...(each.labels ?? [])].map(label => label.textContent)].join(' ')))`
/** Whether the page says this, where it can be seen. */
const seen = words => `document.body.innerText.includes(${JSON.stringify(words)})`
const TAKEN_OUT = 'Images have been turned off for everyone on this site. The ones you chose have been taken out, so you can send your message without them.'
const box = `document.querySelector('textarea')`

/** Chooses an image, as a person would with the browser's own dialog. */
const choose = (page, name) => page.evaluate(`(async () => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 300 })
  canvas.getContext('2d').fillRect(0, 0, 300, 300)
  const chosen = new DataTransfer()
  chosen.items.add(new File([await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))], ${JSON.stringify(name)}, { type: 'image/png' }))
  const input = document.querySelector('input[type=file]')
  input.files = chosen.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
})()`)
const write = (page, text) => page.evaluate(`(() => { const box = ${box}; box.focus(); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event('input', { bubbles: true })) })()`)
const send = page => page.evaluate(`[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Send').click()`)

let designers = 0
/** Opens the Build page of a new designer's prototype, in a browser of its own. */
async function open(launch) {
  // The fake tells one conversation from another by how it starts.
  model.requests.length = 0
  const email = `designer${++designers}@dsit.gov.uk`
  const id = startPrototype(store, email, PROTOTYPE)
  const { page, close } = await launch()
  await page.open(await askForLink(running, email))
  await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => response.status)`)
  await shown(page, `${running.base}/build/${id}`)
  await page.evaluate('window.notReloaded = true')
  return { page, close, id }
}

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, an open Build page loses the way to add images as they're turned off, and gets it back, without a reload`, needs(browser, path), async () => {
    const { page, close } = await open(launch)
    try {
      await until(page, OFFERED, 'images being offered')
      await write(page, 'Half a message')
      await turn('off')
      await until(page, `!(${OFFERED})`, 'the way to add images going')
      // With none chosen, nothing's wrong, and nothing's lost.
      assert.equal(await page.evaluate(seen('turned off')), false)
      assert.equal(await page.evaluate(`${box}.value`), 'Half a message')
      await send(page)
      await until(page, seen(REPLY), 'the agent answering words alone')
      await turn('on')
      await until(page, OFFERED, 'images being offered again')
      await choose(page, 'sketch.png')
      await until(page, seen('sketch.png'), 'the image being chosen')
      model.answer = () => says('I can see it.')
      await write(page, 'Like this')
      await send(page)
      await until(page, seen('I can see it.'), 'the agent answering')
      assert.ok(JSON.stringify(model.requests.at(-1).body.messages).includes('"image"'))
      assert.equal(await page.evaluate('window.notReloaded'), true)
    } finally {
      await close()
    }
  })

  test(`in ${browser}, an image chosen and not sent is taken out as they're turned off, and the page says so, and keeps what's written`, needs(browser, path), async () => {
    const { page, close, id } = await open(launch)
    try {
      await until(page, OFFERED, 'images being offered')
      await choose(page, 'sketch.png')
      await until(page, seen('sketch.png'), 'the image being chosen')
      await write(page, 'Make it blue')
      await turn('off')
      await until(page, seen(TAKEN_OUT), 'the page saying so')
      assert.equal(await page.evaluate(OFFERED), false)
      assert.equal(await page.evaluate(seen('sketch.png')), false)
      assert.equal(await page.evaluate(`${box}.value`), 'Make it blue')
      await send(page)
      await until(page, `${seen(REPLY)} && !${seen(TAKEN_OUT)}`, 'the words being sent')
      assert.ok(![...bucket.kept.keys()].some(key => key.includes(id)))
      // On again, nothing chosen before comes back.
      await turn('on')
      await until(page, OFFERED, 'images being offered again')
      assert.equal(await page.evaluate(seen('sketch.png')), false)
      assert.equal(await page.evaluate(seen('turned off')), false)
    } finally {
      await close()
    }
  })
}

test('in Chrome, turned off as a message\'s images are on their way, the message isn\'t sent, and the page says why', needs('Chrome', CHROME), async () => {
  const { page, close, id } = await open(chrome)
  try {
    await until(page, OFFERED, 'images being offered')
    for (const name of ['sketch.png', 'screen.png']) {
      await choose(page, name)
      await until(page, seen(name), 'the image being chosen')
    }
    await write(page, 'Make it blue')
    // One's uploaded, and the bucket's slow to say so, so the other isn't yet.
    const slow = Promise.withResolvers()
    bucket.holds = slow.promise
    await send(page)
    for (let tries = 0; ![...bucket.kept.keys()].some(key => key.includes(id)); tries++) {
      assert.ok(tries < 500, 'nothing was uploaded')
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    await turn('off')
    await until(page, `!(${OFFERED})`, 'the way to add images going')
    slow.resolve()
    await until(page, seen('Images have been turned off for everyone on this site'), 'the page saying so')
    await until(page, `![...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Send').disabled`, 'it being over')
    assert.equal(await page.evaluate(`${box}.value`), 'Make it blue')
    await send(page)
    await until(page, seen(REPLY), 'the words being sent')
    assert.ok(!JSON.stringify(model.requests.at(-1).body.messages).includes('"image"'))
    await turn('on')
    await until(page, OFFERED, 'images being offered again')
    assert.equal(await page.evaluate(seen('turned off')), false)
  } finally {
    await close()
  }
})

test('in Chrome, someone adding an image by keyboard is put back in the box as they\'re turned off, not lost', needs('Chrome', CHROME), async () => {
  const { page, close } = await open(chrome)
  try {
    await until(page, OFFERED, 'images being offered')
    await page.evaluate(`[...document.querySelectorAll('button, input[type=file]')].find(each => each.checkVisibility() && /\\badd (an )?images?\\b/i.test([each.textContent, each.getAttribute('aria-label') ?? '', ...[...(each.labels ?? [])].map(label => label.textContent)].join(' '))).focus()`)
    await turn('off')
    await until(page, `!(${OFFERED})`, 'the way to add images going')
    assert.equal(await page.evaluate(`document.activeElement === ${box}`), true)
  } finally {
    await close()
  }
})
