// Turning images in the chat on and off for everyone, in the Admin section,
// against the server as it's really run, with fakes of the bucket and of
// Amazon Bedrock, and only synthetic images: who may, what the page says,
// the record of it, and that, off, no image is taken, or reaches Claude. What
// an open Build page does is in images-switch-page.test.js.
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { IMAGES_OFF } from '../src/domain/image.js'
import { IMAGE_WITHHELD } from '../src/domain/built-in-agent.js'
import { assertGovukPage } from './helpers/browser.js'
import { bucketSettings, startBucket, upload } from './helpers/bucket.js'
import { finished } from './helpers/claude.js'
import { png } from './helpers/images.js'
import { agentSettings, says, startModel, using } from './helpers/model.js'
import { ROOT as root, onSite, rowsOf, summaryOf, textOf } from './helpers/people.js'
import { startPrototype } from './helpers/prototypes.js'
import { removeStore, startServer, testStore } from './helpers/run.js'

const PROTOTYPE = { version: '0', id: 'licence', title: 'Fishing licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } }
const ADDRESS = '/admin/images'
const ROW = 'Images in the chat'

const store = testStore()
let model, bucket, running
const { get, post, page, change, join, withStore } = onSite(() => running, store)
const admin = { email: 'admin@dsit.gov.uk' }
const manager = { email: 'manager@dsit.gov.uk' }
const ada = { email: 'ada@dsit.gov.uk' }

async function start(more = {}) {
  running = await startServer({ STORE: store, ROOT_ADMIN: root.email, ...agentSettings(model), ...bucketSettings(bucket), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '', ...more })
  bucket.origin = running.base
}
async function restart(more) {
  running.signal('SIGTERM')
  await running.exited
  await start(more)
}

before(async () => {
  model = await startModel()
  bucket = await startBucket()
  await start()
  await join(root)
  await join(admin, 'admin')
  await join(manager, 'manager')
  await join(ada)
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  bucket.stop()
  removeStore(store)
})

afterEach(async () => {
  model.answer = () => says('Hello')
  assert.deepEqual(model.wrong.splice(0), [])
  // On again, for the next, whatever this one left.
  assert.equal((await turn('on')).status, 303)
})

const turn = (value, who = admin) => post(ADDRESS, { value }, who)
const setting = async who => summaryOf(await page('/admin/', who))[ROW]
const changes = () => withStore(file => file.changesBefore(Number.MAX_SAFE_INTEGER, 1000))
const fresh = () => { model.requests.length = 0; return startPrototype(store, ada.email, PROTOTYPE) }
const send = (path, body) => fetch(`${running.base}${path}`, { method: 'POST', headers: { Origin: running.base, Cookie: ada.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const ask = id => send(`/build/${id}/images`, { type: 'image/png' })
const say = (id, text, images) => send(`/build/${id}/messages`, { text, ...(images ? { images } : {}) })
const answerOf = async response => [response.status, (await response.json()).errors]
const REFUSED = [503, [IMAGES_OFF]]

/** Asks to add an image to the chat on `id`, and uploads it, as the page does. Returns its id. */
async function add(id) {
  const ticket = await (await ask(id)).json()
  assert.equal((await upload(ticket, png(), { origin: running.base })).status, 204)
  return ticket.id
}
const sent = () => model.requests.map(({ body }) => JSON.stringify(body.messages)).join()
/** Runs SQL on the store, as the server's site never would. */
function sql(text) {
  const file = new DatabaseSync(storePath(store))
  file.exec(text)
  file.close()
}
/** Has Claude wait, once it's asked. Returns `asked`, a promise of that, and `go(answer)`. */
function holding() {
  const asked = Promise.withResolvers()
  const answer = Promise.withResolvers()
  model.answer = () => { model.answer = () => says('Done'); asked.resolve(); return answer.promise }
  return { asked: asked.promise, go: answer.resolve }
}

/** Opens the stream of a Build page, `id`, as `who`. Returns what `images` events it's sent, as they come, and `close()`. */
async function watching(id, who) {
  const controller = new AbortController()
  const response = await fetch(`${running.base}/build/${id}/events`, { headers: { Cookie: who.cookie }, signal: controller.signal })
  const events = []
  let text = ''
  const reading = (async () => {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      text += chunk
      const whole = text.split('\n\n')
      text = whole.pop()
      for (const each of whole) {
        const [, event, data] = /^event: (\w+)\ndata: (.*)$/.exec(each) ?? []
        if (event) events.push({ event, data: JSON.parse(data) })
      }
    }
  })().catch(() => {})
  const images = () => events.filter(({ event }) => event === 'images').map(({ data }) => data)
  // What Claude's doing comes after whether they may add images.
  await until(() => events.some(({ event }) => event === 'agent'), 'the stream opening')
  return { images, close: () => { controller.abort(); return reading } }
}

async function until(test, what) {
  const late = Date.now() + 10_000
  while (!test()) {
    assert.ok(Date.now() < late, `${what} didn't happen`)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

test('images are on until an admin turns them off, which an admin or the root admin may, and a manager sees and can\'t change', async () => {
  for (const who of [manager, admin, root]) assert.match(await setting(who), /^On/, who.email)
  for (const [who, other] of [[admin, root], [root, admin]]) {
    for (const [value, word] of [['off', 'Off'], ['on', 'On']]) {
      const response = await turn(value, who)
      assert.equal(response.status, 303)
      const done = await get(response.headers.get('location'), who)
      const html = await assertGovukPage(done)
      assert.ok(textOf(html.match(/govuk-notification-banner--success[\s\S]*?<\/p>/)[0]).endsWith(`Images in the chat are now ${value} for everyone.`))
      for (const each of [who, other, manager]) assert.equal((await setting(each)).split(' ')[0], word)
    }
  }
  const links = async who => (await page('/admin/', who)).includes(`href="${ADDRESS}"`)
  assert.deepEqual([await links(manager), await links(admin), await links(root)], [false, true, true])
  // What an address asks to be said is said only to who could have done it.
  assert.doesNotMatch(await page('/admin/?changed=images', manager), /govuk-notification-banner/)
})

test('to a manager, a designer and anyone signed out, the address is a page that doesn\'t exist, and nothing changes', async () => {
  const before = changes().length
  for (const who of [manager, ada, null]) {
    const missing = await (await get('/admin/no-such-page', who)).text()
    for (const response of [await get(ADDRESS, who), await turn('off', who)]) {
      assert.equal(response.status, 404, who?.email ?? 'no one')
      assert.equal(await response.text(), missing, who?.email ?? 'no one')
    }
  }
  assert.match(await setting(manager), /^On/)
  assert.equal(changes().length, before)
})

test('a form from another site, or that doesn\'t say, or that asks for neither, changes nothing', async () => {
  const before = changes().length
  for (const origin of ['https://evil.example.com', 'null', false]) assert.equal((await post(ADDRESS, { value: 'off' }, root, origin)).status, 403, String(origin))
  for (const fields of [{}, { value: '' }, { value: 'maybe' }, { images: 'off' }]) {
    const response = await post(ADDRESS, fields, admin)
    assert.equal(response.status, 422)
    const html = await assertGovukPage(response)
    assert.match(html, /<title>Error: /)
    assert.match(textOf(html.match(/govuk-error-summary__list[\s\S]*?<\/ul>/)[0]), /Select whether images can be added/)
  }
  assert.match(await setting(admin), /^On/)
  assert.equal(changes().length, before)
})

test('the page that asks is a GOV.UK page, with how it is now chosen', async () => {
  for (const value of ['on', 'off']) {
    await turn(value)
    const response = await get(ADDRESS, admin)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const html = await assertGovukPage(response)
    assert.deepEqual([...html.matchAll(/<input[^>]*type="radio"[^>]*>/g)].filter(([input]) => / checked/.test(input)).map(([input]) => /value="(\w+)"/.exec(input)[1]), [value])
  }
})

test('each change is in the record, with who, from what, to what and when, and asking for what\'s so isn\'t', async () => {
  const before = changes().length
  await turn('on')
  assert.equal(changes().length, before)
  await turn('off')
  await turn('off')
  await turn('on', root)
  const rows = rowsOf(await page('/admin/people/changes', manager), 'Changes, newest first').slice(0, 2)
  assert.deepEqual(rows.map(row => row.slice(1)), [
    [root.email, 'Everyone', 'Images in the chat: off to on'],
    [admin.email, 'Everyone', 'Images in the chat: on to off'],
  ])
  assert.match(rows[0][0], /^\d{1,2} \w+ \d{4} at /)
  assert.equal(changes().length, before + 2)
})

test('off, an upload is refused, and so is a message with an image, allowed or uploaded before; words are still answered', async () => {
  const id = fresh()
  const ticket = await (await ask(id)).json()
  const image = await add(id)
  await turn('off')
  assert.deepEqual(await answerOf(await ask(id)), REFUSED)
  // Its form was signed before, so the bucket still takes it.
  assert.equal((await upload(ticket, png(), { origin: running.base })).status, 204)
  for (const each of [ticket.id, image]) assert.deepEqual(await answerOf(await say(id, 'Like this', [each])), REFUSED)
  assert.deepEqual(model.requests, [])
  assert.equal((await say(id, 'Just words')).status, 201)
  await finished(store, id)
  assert.equal(model.requests.length, 1)
  assert.ok(!sent().includes('"image"'))
  // On again, it's as it was.
  await turn('on')
  assert.equal((await say(id, 'Like this', [image])).status, 201)
  await finished(store, id)
  assert.ok(sent().includes('"image"'))
})

test('turned off while a message\'s image is being checked, the message is refused', async () => {
  const id = fresh()
  const image = await add(id)
  const reading = Promise.withResolvers()
  bucket.waits = reading.promise
  const response = say(id, 'Like this', [image])
  await until(() => bucket.asked.at(-1) === `GET images/${id}/${image}`, 'the image being read')
  await turn('off')
  bucket.waits = undefined
  reading.resolve()
  assert.deepEqual(await answerOf(await response), REFUSED)
  assert.deepEqual(model.requests, [])
})

test('turned off after a message is sent, and before Claude reads it, Claude isn\'t given its image, and is told', async () => {
  const id = fresh()
  const image = await add(id)
  const claude = holding()
  await say(id, 'First')
  await claude.asked
  assert.equal((await say(id, 'Like this', [image])).status, 201)
  await turn('off')
  claude.go(using(['view_draft', {}]))
  await finished(store, id)
  assert.ok(!sent().includes('"image"'))
  const texts = model.requests.at(-1).body.messages.at(-1).content.filter(({ type }) => type === 'text').map(({ text }) => text)
  assert.equal(texts[0], IMAGE_WITHHELD)
  assert.match(texts[1], /Like this$/)
  // It's still shown in the chat, until its day is up.
  assert.equal((await get(`/build/${id}/images/${image}`, ada)).status, 200)
})

test('turned off while Claude\'s image is being read for it, it isn\'t given it', async () => {
  const id = fresh()
  const [one, two] = [await add(id), await add(id)]
  const claude = holding()
  await say(id, 'First')
  await claude.asked
  assert.equal((await say(id, 'Like these', [one, two])).status, 201)
  // The second waits, once the first has been read.
  const reading = Promise.withResolvers()
  const readBefore = bucket.asked.length
  bucket.waitsFor = two
  bucket.waits = reading.promise
  claude.go(using(['view_draft', {}]))
  await until(() => bucket.asked.slice(readBefore).includes(`GET images/${id}/${two}`), 'the second being read')
  await turn('off')
  bucket.waits = bucket.waitsFor = undefined
  reading.resolve()
  await finished(store, id)
  assert.ok(!sent().includes('"image"'))
})

test('an image Claude never had, as a limit stopped it being asked, isn\'t given to it once they\'re off', async () => {
  const id = fresh()
  const image = await add(id)
  await say(id, 'Just words')
  await finished(store, id)
  await change(admin, ada, 'budget', '0')
  assert.equal((await say(id, 'Like this', [image])).status, 201)
  await finished(store, id)
  assert.equal(model.requests.length, 1)
  await turn('off')
  await change(admin, ada, 'budget', '100')
  assert.equal((await say(id, 'Go on')).status, 201)
  await finished(store, id)
  assert.equal(model.requests.length, 2)
  assert.ok(!sent().includes('"image"'))
  assert.ok(sent().includes(JSON.stringify(IMAGE_WITHHELD)))
  assert.ok(!sent().includes('ask them to add it again'))
})

test('what Claude has been given stays in its conversation, just as it was, so that goes on', async () => {
  const id = fresh()
  const image = await add(id)
  await say(id, 'Like this', [image])
  await finished(store, id)
  await turn('off')
  await say(id, 'Now in green')
  await finished(store, id)
  // The fake model refuses a conversation whose past has changed.
  assert.equal(model.requests.at(-1).body.messages[0].content[0].type, 'image')
})

test('off, the chat still shows the images in it, and clearing it still deletes them', async () => {
  const id = fresh()
  const image = await add(id)
  await say(id, 'Like this', [image])
  await finished(store, id)
  await turn('off')
  assert.equal((await get(`/build/${id}/images/${image}`, ada)).status, 200)
  assert.equal((await send(`/build/${id}/clear`)).status, 200)
  await until(() => !bucket.kept.has(`images/${id}/${image}`), 'it being deleted')
})

test('each Build page open hears as it changes, whichever prototype it\'s on, and one opened after is told; an admin watching never may', async () => {
  const [one, other] = [fresh(), fresh()]
  const pages = [await watching(one, ada), await watching(other, ada)]
  const watched = await watching(one, admin)
  try {
    for (const { images } of pages) assert.deepEqual(images(), [{ add: true }])
    await turn('off')
    for (const { images } of pages) await until(() => images().length === 2, 'hearing it\'s off')
    const late = await watching(one, ada)
    assert.deepEqual(late.images(), [{ add: false }])
    await late.close()
    await turn('on')
    for (const { images } of pages) {
      await until(() => images().length === 3, 'hearing it\'s on')
      assert.deepEqual(images(), [{ add: true }, { add: false }, { add: true }])
    }
    assert.deepEqual(watched.images(), [])
  } finally {
    for (const each of [...pages, watched]) await each.close()
  }
})

test('it\'s kept through a restart, and what can\'t be read is off, until an admin turns it on', async () => {
  await turn('off')
  await restart()
  assert.match(await setting(manager), /^Off/)
  await turn('on')
  const id = fresh()
  for (const [what, breaks, mend] of [
    ['a value that isn\'t one', 'UPDATE chat_images SET setting = \'yes\'', () => turn('on')],
    ['nothing at all', 'DELETE FROM chat_images', () => turn('on')],
    ['no table', 'ALTER TABLE chat_images RENAME TO elsewhere', () => sql('ALTER TABLE elsewhere RENAME TO chat_images')],
  ]) {
    sql(breaks)
    assert.match(await setting(manager), /^Off/, what)
    assert.deepEqual(await answerOf(await ask(id)), REFUSED, what)
    await mend()
    assert.match(await setting(manager), /^On/, what)
    assert.equal((await ask(id)).status, 201, what)
  }
})

test('with no bucket, the Admin page says images aren\'t set up, with nothing to change, whatever the setting', async () => {
  for (const value of ['off', 'on']) {
    await turn(value)
    await restart({ IMAGE_BUCKET: '', IMAGE_TEST_URL: '' })
    try {
      const before = changes().length
      for (const who of [manager, admin, root]) {
        assert.equal(await setting(who), 'Not set up on this site')
        assert.ok(!(await page('/admin/', who)).includes(`href="${ADDRESS}"`))
        assert.equal((await get(ADDRESS, who)).status, 404)
        assert.equal((await turn('off', who)).status, 404)
      }
      assert.equal(changes().length, before)
      const id = fresh()
      assert.deepEqual(await answerOf(await ask(id)), [503, ['Images cannot be added on this site']])
      const open = await watching(id, ada)
      assert.deepEqual(open.images(), [])
      await open.close()
    } finally {
      await restart()
    }
  }
})
