// Images in the chat on the Build page: the designer's page is allowed to
// upload one straight to a private bucket, names it in a message, and the
// server checks it, gives it to Claude, and shows it again. Against the
// server as it's really run, with fakes of the bucket
// (tests/helpers/bucket.js) and of Amazon Bedrock (tests/helpers/model.js),
// and only synthetic images. The page's own part is in
// chat-images-page.test.js.
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { IMAGE_GONE, WHY } from '../src/domain/built-in-agent.js'
import { costOf } from '../src/domain/cost.js'
import { UPLOADS_A_MINUTE } from '../src/domain/image.js'
import { MAX_IMAGE_BYTES, visualTokens } from '../viewer/image.js'
import { BUCKET, bucketSettings, startBucket, upload } from './helpers/bucket.js'
import { finished } from './helpers/claude.js'
import { jpeg, png } from './helpers/images.js'
import { ID, SECRET, TOKEN, agentSettings, says, startModel, using } from './helpers/model.js'
import { inviteTo, startPrototype } from './helpers/prototypes.js'
import { nightlyOf, removeStore, signIn, startServer, testStore } from './helpers/run.js'

const PROTOTYPE = { version: '0', id: 'licence', title: 'Fishing licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } }
const DAY = 24 * 60 * 60 * 1000

const store = testStore()
const ada = { email: 'ada@dsit.gov.uk' }
const bob = { email: 'bob@dsit.gov.uk' }
const admin = { email: 'admin@dsit.gov.uk' }
let model
let bucket
let running
let logged = ''

async function start(more = {}) {
  running = await startServer({ STORE: store, ROOT_ADMIN: admin.email, ...agentSettings(model), ...bucketSettings(bucket), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '', ...more })
  bucket.origin = running.base
}
async function restart(more = {}) {
  running.signal('SIGTERM')
  logged += (await running.exited).output
  model.requests.length = 0
  await start(more)
}

before(async () => {
  model = await startModel()
  bucket = await startBucket()
  await start()
  for (const who of [ada, bob, admin]) who.cookie = await signIn(running, who.email)
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  bucket.stop()
  removeStore(store)
})

// The real API would have taken every request.
afterEach(() => {
  bucket.fails = undefined
  bucket.ahead = 0
  model.answer = () => says('Hello')
  assert.deepEqual(model.wrong.splice(0), [])
})

const fresh = (who = ada) => { model.requests.length = 0; return startPrototype(store, who.email, PROTOTYPE) }
const post = (path, who, { origin = running.base, body, base = running.base } = {}) => fetch(`${base}${path}`, {
  method: 'POST',
  redirect: 'manual',
  headers: { ...(origin ? { Origin: origin } : {}), ...(who ? { Cookie: who.cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body && JSON.stringify(body),
})
const get = (path, who, headers = {}) => fetch(`${running.base}${path}`, { redirect: 'manual', headers: { ...(who ? { Cookie: who.cookie } : {}), ...headers } })
const ask = (id, who = ada, type = 'image/png', more) => post(`/build/${id}/images`, who, { body: { type }, ...more })
const keyOf = (id, image) => `images/${id}/${image}`

/** Asks to add an image to the chat on `id`, and uploads `file`, as the page does. Returns the image's id. */
async function add(id, file = png(), type = 'image/png') {
  const response = await ask(id, ada, type)
  assert.equal(response.status, 201)
  const ticket = await response.json()
  assert.equal((await upload(ticket, file, { origin: running.base })).status, 204)
  return ticket.id
}
const say = (id, text, images, who = ada, more) => post(`/build/${id}/messages`, who, { body: { text, ...(images ? { images } : {}) }, ...more })
const errorsOf = async response => (await response.json()).errors

/** What a Build page open on `id` is sent as it opens, by name. */
async function opened(id, who = ada) {
  const controller = new AbortController()
  const response = await fetch(`${running.base}/build/${id}/events`, { headers: { Cookie: who.cookie }, signal: controller.signal })
  let text = ''
  const late = setTimeout(() => controller.abort(), 300)
  try {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) text += chunk
  } catch {
    // Everything it's sent as it opens has come.
  } finally {
    clearTimeout(late)
  }
  const events = [...text.matchAll(/^event: (\w+)\ndata: (.*)$/gm)].map(([, event, data]) => ({ event, data: JSON.parse(data) }))
  return name => events.filter(({ event }) => event === name).map(({ data }) => data)
}

const lastSent = () => model.requests.at(-1).body.messages.at(-1).content
const block = (bytes, type = 'image/png') => ({ type: 'image', source: { type: 'base64', media_type: type, data: bytes.toString('base64') } })
const unmarked = blocks => blocks.map(({ cache_control, ...rest }) => rest)
/** Says `text` with `images`, and waits for Claude to finish. */
async function sayAndWait(id, text, images) {
  const response = await say(id, text, images)
  assert.equal(response.status, 201, JSON.stringify(await response.clone().json()))
  await finished(store, id)
  return (await response.json()).id
}
/** Has the store say what's been used on `id` today comes to this many US dollars. */
function spend(dollars, id) {
  const file = new DatabaseSync(storePath(store))
  const day = new Date().toISOString().slice(0, 10)
  const used = file.prepare('SELECT model, input, cache_write AS cacheWrite, cache_read AS cacheRead, output FROM model_usage WHERE prototype = ? AND day = ?').all(id, day)
  // Output tokens, at $11 for a million.
  const more = Math.round((dollars - costOf(used).dollars) / 11 * 1_000_000)
  file.prepare('UPDATE model_usage SET output = output + ? WHERE prototype = ? AND day = ?').run(more, id, day)
  file.close()
}

test('a designer adds an image to a message: uploaded straight to the bucket, checked, given to Claude before their words, and shown again through the site', async () => {
  const id = fresh()
  const response = await ask(id)
  assert.equal(response.status, 201)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const { id: image, url, fields } = await response.json()
  // One key, chosen by the server, of one type and up to one size, for five minutes.
  assert.match(image, /^g[a-z2-7]{26}$/)
  assert.equal(url, `${bucket.url}/`)
  assert.equal(fields.key, keyOf(id, image))
  const { expiration, conditions } = JSON.parse(Buffer.from(fields.policy, 'base64').toString('utf8'))
  const left = Date.parse(expiration) - Date.now()
  assert.ok(left > 4 * 60_000 && left <= 5 * 60_000, `${left}`)
  for (const condition of [{ bucket: BUCKET }, { key: fields.key }, { 'Content-Type': 'image/png' }, ['content-length-range', 1, MAX_IMAGE_BYTES]]) {
    assert.ok(conditions.some(each => JSON.stringify(each) === JSON.stringify(condition)), JSON.stringify(condition))
  }
  // What a role's credentials can be used with alone is never given away.
  assert.ok(!JSON.stringify(fields).includes(SECRET))

  const bytes = png()
  assert.equal((await upload({ url, fields }, bytes, { origin: running.base })).status, 204)
  const said = await sayAndWait(id, 'Make it like this sketch', [image])
  assert.deepEqual(unmarked(lastSent()), [block(bytes), { type: 'text', text: 'Make it like this sketch' }])

  const events = await opened(id)
  assert.deepEqual(events('images'), [{ add: true }])
  assert.deepEqual(events('message')[0], { ...events('message')[0], id: said, from: 'designer', text: 'Make it like this sketch', images: [image] })
  const shown = await get(`/build/${id}/images/${image}`, ada)
  assert.equal(shown.status, 200)
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), bytes)
  assert.deepEqual(['content-type', 'cache-control', 'x-content-type-options', 'cross-origin-resource-policy'].map(name => shown.headers.get(name)), ['image/png', 'no-store', 'nosniff', 'same-origin'])
})

test('a JPEG is taken too, up to three images in a message, in the order they were added', async () => {
  const id = fresh()
  const files = [[png(100, 200), 'image/png'], [jpeg(200, 100), 'image/jpeg'], [png(300, 300), 'image/png']]
  const images = []
  for (const file of files) images.push(await add(id, ...file))
  await sayAndWait(id, 'These three', images)
  assert.deepEqual(unmarked(lastSent()), [...files.map(file => block(...file)), { type: 'text', text: 'These three' }])
  assert.equal((await get(`/build/${id}/images/${images[1]}`, ada)).headers.get('content-type'), 'image/jpeg')

  const four = await say(id, 'And four', ['a', 'b', 'c', 'd'].map(letter => `g${letter.repeat(26)}`))
  assert.deepEqual([four.status, await errorsOf(four)], [422, ['A message may have up to 3 images']])
  for (const wrong of ['nonsense', [images[0], images[0]], [`${images[0]}/../x`], [7], null]) {
    assert.equal((await say(id, 'Wrong', wrong ?? {})).status, 422, JSON.stringify(wrong))
  }
  assert.equal((await say(id, ' ', [images[0]])).status, 422)
})

test('only the prototype\'s designer, signed in, on this site, may add an image', async () => {
  const id = fresh()
  const nothing = await (await ask(`p${'a'.repeat(20)}`)).text()
  for (const [who, as] of [['another designer', bob], ['an admin, who only watches', admin], ['no one', null]]) {
    const response = await ask(id, as)
    assert.equal(response.status, 404, who)
    assert.equal(await response.text(), nothing, who)
  }
  for (const origin of [null, 'https://elsewhere.example', 'null']) {
    const response = await ask(id, ada, 'image/png', { origin })
    assert.equal(response.status, 403, String(origin))
    assert.deepEqual(await errorsOf(response), ['This site takes images only from its own pages'])
  }
  for (const type of ['image/svg+xml', 'image/gif', 'text/html', 'image/png, image/jpeg', '', 7, null]) {
    assert.equal((await ask(id, ada, type)).status, 422, String(type))
  }
  assert.equal((await get(`/build/${id}/images`, ada)).status, 405)
  assert.deepEqual(bucket.asked.filter(asked => asked.includes(id)), [])
})

test('an image is shown only to those who may open the prototype, and only one that\'s in its chat', async () => {
  const id = fresh()
  const image = await add(id)
  // Uploaded, but in no message yet.
  assert.equal((await get(`/build/${id}/images/${image}`, ada)).status, 404)
  await sayAndWait(id, 'Like this', [image])
  assert.equal((await get(`/build/${id}/images/${image}`, admin)).status, 200)
  const { key } = inviteTo(store, ada.email, id)
  // The same as for a prototype that doesn't exist.
  const nothing = await get(`/build/p${'a'.repeat(20)}/images/${image}`, ada)
  const words = await nothing.text()
  for (const [who, as] of [['another designer', bob], ['no one', null]]) {
    const response = await get(`/build/${id}/images/${image}`, as)
    assert.deepEqual([response.status, await response.text(), response.headers.get('content-type')], [404, words, nothing.headers.get('content-type')], who)
  }
  for (const path of [`/build/${key}/images/${image}`, `/build/${id}/images/${image}/more`, `/build/${id}/images/g${'a'.repeat(26)}`, `/build/${id}/images/nonsense`, `/images/${id}/${image}`]) {
    assert.equal((await get(path, ada)).status, 404, path)
  }
  assert.equal((await post(`/build/${id}/images/${image}`, ada, { body: {} })).status, 405)
  const signedOut = { cookie: await signIn(running, ada.email) }
  assert.equal((await get(`/build/${id}/images/${image}`, signedOut)).status, 200)
  await post('/sign-out', signedOut)
  assert.equal((await get(`/build/${id}/images/${image}`, signedOut)).status, 404)
})

test('an image from another prototype isn\'t found under this one, though the same designer added it', async () => {
  const [one, other] = [fresh(), fresh()]
  const image = await add(one)
  await sayAndWait(one, 'Mine', [image])
  const response = await say(other, 'Theirs', [image])
  assert.deepEqual([response.status, await errorsOf(response)], [422, ['An image is no longer kept. Add it again']])
  assert.equal((await get(`/build/${other}/images/${image}`, ada)).status, 404)
  assert.deepEqual((await opened(other))('message'), [])
})

test('the bucket takes only what the server allowed: that key, that type, that size, within five minutes', async () => {
  const id = fresh()
  const ticket = await (await ask(id)).json()
  const refused = async (what, file, more) => {
    const response = await upload(ticket, file, { origin: running.base, more })
    assert.ok([400, 403].includes(response.status), `${what}: ${response.status}`)
    return bucket.refused.at(-1)
  }
  assert.match(await refused('too big', Buffer.alloc(MAX_IMAGE_BYTES + 1)), /^EntityTooLarge/)
  assert.match(await refused('empty', Buffer.alloc(0)), /^EntityTooSmall/)
  assert.match(await refused('another type', png(), { 'Content-Type': 'text/html' }), /Content-Type/)
  assert.match(await refused('another key', png(), { key: keyOf(id, `g${'a'.repeat(26)}`) }), /key/)
  assert.match(await refused('another field', png(), { acl: 'public-read' }), /Extra input fields: acl/)
  bucket.ahead = 5 * 60_000 + 1000
  assert.match(await refused('too late', png()), /expired/)
  assert.equal(bucket.kept.size, [...bucket.kept.keys()].filter(key => !key.includes(id)).length)
})

test('what\'s uploaded is checked from its own bytes, whatever the browser called it, and nothing\'s said if it\'s wrong', async () => {
  const id = fresh()
  const huge = png(8, 8)
  // Says it's 30,000 by 30,000 pixels.
  huge.writeUInt32BE(30_000, 16)
  huge.writeUInt32BE(30_000, 20)
  for (const [what, file, error] of [
    ['a page', Buffer.from('<!doctype html><script>alert(1)</script>'), /must be a PNG or JPEG/],
    ['a drawing', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), /must be a PNG or JPEG/],
    ['a GIF', Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1'), /must be a PNG or JPEG/],
    ['only a PNG\'s first bytes', png().subarray(0, 12), /must be a PNG or JPEG/],
    ['half a PNG', png().subarray(0, 60), /must be a PNG or JPEG/],
    ['more pixels than the model uses', huge, /too big/],
    ['one pixel', png(1, 1), /too small/],
  ]) {
    const response = await say(id, 'Look', [await add(id, file)])
    const [said] = await errorsOf(response)
    assert.equal(response.status, 422, what)
    assert.match(said, error, what)
  }
  assert.deepEqual(model.requests, [])
  assert.deepEqual((await opened(id))('message'), [])
})

test('an image changed after it was checked is checked again, each time it\'s read, and never more of it than allowed', async () => {
  const id = fresh()
  const image = await add(id)
  await sayAndWait(id, 'Like this', [image])
  const kept = bucket.kept.get(keyOf(id, image))
  // The last is a whole PNG, so only its size is wrong.
  for (const bytes of [Buffer.from('<script>'), Buffer.concat([png(), Buffer.alloc(100)]), png(100, 100, { noise: MAX_IMAGE_BYTES })]) {
    bucket.kept.set(keyOf(id, image), { ...kept, bytes })
    assert.equal((await get(`/build/${id}/images/${image}`, ada)).status, 404)
    assert.equal((await say(id, 'Again', [image])).status, 422)
  }
})

test('a day after it was uploaded, an image is gone, though the bucket may not have deleted it yet, and Claude goes on without it', async () => {
  const id = fresh()
  const [image, unsent] = [await add(id), await add(id)]
  await sayAndWait(id, 'Like this', [image])
  bucket.kept.get(keyOf(id, image)).at = Date.now() - DAY - 1000
  bucket.kept.get(keyOf(id, unsent)).at = Date.now() - DAY - 1000
  const shown = await get(`/build/${id}/images/${image}`, ada)
  assert.deepEqual([shown.status, shown.headers.get('cache-control')], [404, 'no-store'])
  const response = await say(id, 'And this', [unsent])
  assert.deepEqual([response.status, await errorsOf(response)], [422, ['An image is no longer kept. Add it again']])
  // Its message is still there, naming it, so the page can say it's gone.
  assert.deepEqual((await opened(id))('message')[0].images, [image])

  // Started again, Claude is told what was said, and that there was an image.
  await restart()
  await sayAndWait(id, 'Carry on')
  const [first] = model.requests.at(-1).body.messages
  assert.deepEqual(unmarked(first.content), [{ type: 'text', text: IMAGE_GONE }, { type: 'text', text: 'Like this' }])
})

test('once an image Claude was given is a day old, it isn\'t sent it again, though the conversation goes on', async () => {
  const id = fresh()
  const image = await add(id)
  // S3 says when to the second.
  const gone = Date.now() + 2500
  bucket.kept.get(keyOf(id, image)).at = gone - DAY
  await sayAndWait(id, 'Like this', [image])
  assert.equal(lastSent()[0].type, 'image')
  await until(() => Date.now() > gone, 'a day passing')
  await sayAndWait(id, 'Now in green')
  const { messages } = model.requests.at(-1).body
  assert.deepEqual(unmarked(messages[0].content), [{ type: 'text', text: IMAGE_GONE }, { type: 'text', text: 'Like this' }])
  assert.ok(!JSON.stringify(messages).includes('"image"'))
})

test('an image deleted between being sent and being read is said to be gone, and the words still reach Claude', async () => {
  const id = fresh()
  const image = await add(id)
  // Claude's busy, so the message waits to be read.
  const working = Promise.withResolvers()
  const asked = Promise.withResolvers()
  model.answer = () => { model.answer = () => says('Done'); asked.resolve(); return working.promise }
  await say(id, 'First')
  await asked.promise
  assert.equal((await say(id, 'Like this', [image])).status, 201)
  bucket.kept.delete(keyOf(id, image))
  working.resolve(using(['view_draft', {}]))
  await finished(store, id)
  const texts = lastSent().filter(({ type }) => type === 'text').map(({ text }) => text)
  assert.equal(texts[0], IMAGE_GONE)
  assert.match(texts[1], /Like this$/)
  assert.ok(!lastSent().some(({ type }) => type === 'image'))
})

test('an image sent while Claude is working comes after its tools\' results, before the words sent with it', async () => {
  const id = fresh()
  const bytes = png(56, 56)
  const image = await add(id, bytes)
  const working = Promise.withResolvers()
  const asked = Promise.withResolvers()
  model.answer = () => { model.answer = () => says('Done'); asked.resolve(); return working.promise }
  await say(id, 'First')
  await asked.promise
  assert.equal((await say(id, 'Like this', [image])).status, 201)
  working.resolve(using(['view_draft', {}]))
  await finished(store, id)
  assert.deepEqual(lastSent().map(({ type }) => type), ['tool_result', 'image', 'text'])
  assert.deepEqual(unmarked(lastSent())[1], block(bytes))
})

test('later turns send the same image again, exactly, so the cache is still of use', async () => {
  const id = fresh()
  const image = await add(id, png(2576, 1400))
  await sayAndWait(id, 'Like this', [image])
  const [before] = model.requests.at(-1).body.messages
  await sayAndWait(id, 'Now in green')
  const { messages } = model.requests.at(-1).body
  assert.deepEqual(unmarked(messages[0].content), unmarked(before.content))
  // It was read from the bucket to be checked, then given to Claude, and not since.
  assert.equal(bucket.asked.filter(asked => asked === `GET ${keyOf(id, image)}`).length, 2)
  const file = new DatabaseSync(storePath(store), { readOnly: true })
  const { cache_write: written, cache_read: read } = file.prepare('SELECT cache_write, cache_read FROM model_usage WHERE prototype = ?').get(id)
  file.close()
  // The image is counted as it's first sent, and read from the cache after.
  assert.ok(written > visualTokens(2576, 1400) && read > visualTokens(2576, 1400), `${written} written, ${read} read`)
})

test('once a conversation has all the images it may, Claude starts afresh from what was said, and is given the new one', async () => {
  const id = fresh()
  // Six of them are more than one conversation may have.
  const big = () => png(100, 100, { noise: MAX_IMAGE_BYTES - 1000 })
  const first = [await add(id, big()), await add(id, big()), await add(id, big())]
  await sayAndWait(id, 'Three', first)
  const second = [await add(id, big()), await add(id, big()), await add(id, big())]
  model.requests.length = 0
  await sayAndWait(id, 'And three more', second)
  const { messages } = model.requests.at(-1).body
  assert.deepEqual(messages.map(({ role }) => role), ['user', 'assistant', 'user'])
  assert.deepEqual(messages[0].content.map(({ text }) => text), [IMAGE_GONE, IMAGE_GONE, IMAGE_GONE, 'Three'])
  assert.equal(messages[2].content.filter(({ type }) => type === 'image').length, 3)
  assert.ok(messages[2].content.at(-1).text.endsWith('And three more'))
})

test('an image\'s cost is counted before Claude is asked: one that would reach the daily budget isn\'t sent', async () => {
  const cat = { email: 'cat@dsit.gov.uk' }
  cat.cookie = await signIn(running, cat.email)
  const say = (id, text, images) => post(`/build/${id}/messages`, cat, { body: { text, ...(images ? { images } : {}) } })
  const [id, other] = [fresh(cat), fresh(cat)]
  await say(id, 'Just words')
  await finished(store, id)
  assert.equal(model.requests.length, 1)
  // This image would cost 1.26 cents, and there's 1.2 left of the $5.
  assert.equal((visualTokens(2576, 1400) * 2.75 / 10_000).toFixed(2), '1.26')
  spend(4.988, id)

  const ticket = await (await ask(id, cat)).json()
  await upload(ticket, png(2576, 1400), { origin: running.base })
  assert.equal((await say(id, 'And this', [ticket.id])).status, 201)
  await finished(store, id)
  assert.equal(model.requests.length, 1)
  assert.equal((await opened(id, cat))('message').at(-1).text, WHY.today(5))
  // It was the image: words are still answered, where there isn't one.
  await say(other, 'Just words')
  await finished(store, other)
  assert.equal(model.requests.length, 2)
})

test('once an image has been sent, it\'s counted once, by what it used, and not again', async () => {
  const dee = { email: 'dee@dsit.gov.uk' }
  dee.cookie = await signIn(running, dee.email)
  const id = fresh(dee)
  const ticket = await (await ask(id, dee)).json()
  await upload(ticket, png(2576, 1400), { origin: running.base })
  const say = (text, images) => post(`/build/${id}/messages`, dee, { body: { text, ...(images ? { images } : {}) } })
  await say('Like this', [ticket.id])
  await finished(store, id)
  // Less is left of the $5 than the image would cost to send.
  spend(4.99, id)
  await say('Just words')
  await finished(store, id)
  assert.equal(model.requests.length, 2)
})

test('clearing the chat deletes its images at once, sent and unsent, and only its own', async () => {
  const [id, other] = [fresh(), fresh()]
  const [sent, unsent, others] = [await add(id), await add(id), await add(other)]
  await sayAndWait(id, 'Like this', [sent])
  assert.equal((await post(`/build/${id}/clear`, ada)).status, 200)
  await until(() => !bucket.kept.has(keyOf(id, sent)) && !bucket.kept.has(keyOf(id, unsent)), 'the images being deleted')
  assert.ok(bucket.kept.has(keyOf(other, others)))
  assert.equal((await get(`/build/${id}/images/${sent}`, ada)).status, 404)
  assert.equal((await say(id, 'Like this', [sent])).status, 422)
  // Nor does Claude still have it.
  model.requests.length = 0
  await sayAndWait(id, 'Hello again')
  assert.ok(!JSON.stringify(model.requests.at(-1).body.messages).includes('"image"'))
})

test('deleting the prototype deletes its images at once, even after a restart', async () => {
  const id = fresh()
  const image = await add(id)
  await sayAndWait(id, 'Like this', [image])
  await restart()
  assert.equal((await post(`/account/prototypes/${id}/delete`, ada)).status, 303)
  await until(() => !bucket.kept.has(keyOf(id, image)), 'the image being deleted')
  assert.equal((await get(`/build/${id}/images/${image}`, ada)).status, 404)
})

test('if the bucket isn\'t working, the message isn\'t sent, and the chat can still be cleared', async () => {
  const id = fresh()
  const [image, sent] = [await add(id), await add(id)]
  await sayAndWait(id, 'Like this', [sent])
  bucket.fails = 500
  const response = await say(id, 'And this', [image])
  assert.deepEqual([response.status, await errorsOf(response)], [503, ['Your images cannot be checked at the moment. Wait a minute, then try again']])
  assert.equal((await get(`/build/${id}/images/${sent}`, ada)).status, 503)
  const before = running.output().length
  assert.equal((await post(`/build/${id}/clear`, ada)).status, 200)
  await until(() => running.output().slice(before).includes('Couldn\'t delete'), 'the log saying so')
  assert.equal((await say(id, 'Words alone')).status, 201)
  await finished(store, id)
})

test('only so many images may be added a minute, on each prototype, and clearing the chat doesn\'t allow more', async () => {
  const id = fresh()
  for (let count = 0; count < UPLOADS_A_MINUTE; count++) assert.equal((await ask(id)).status, 201)
  await post(`/build/${id}/clear`, ada)
  const response = await ask(id)
  assert.equal(response.status, 429)
  assert.deepEqual(await errorsOf(response), [`You have added ${UPLOADS_A_MINUTE} images in the last minute. Wait a moment, then try again`])
  assert.equal((await ask(fresh())).status, 201)
})

test('only the Build page may connect to the bucket: every other page of the viewer keeps to this site', async () => {
  const id = fresh()
  const { key } = inviteTo(store, ada.email, id)
  const navigating = { 'Sec-Fetch-Mode': 'navigate' }
  const policies = async (path, who) => {
    const response = await get(path, who, navigating)
    const html = await response.text()
    const stated = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1]
    return { sent: response.headers.get('content-security-policy'), stated }
  }
  const connects = policy => policy.split('; ').find(directive => directive.startsWith('connect-src '))
  const building = await policies(`/viewer/?prototype=${id}&build=on`, ada)
  for (const policy of Object.values(building)) assert.equal(connects(policy), `connect-src 'self' ${bucket.url}`)
  for (const [path, who] of [[`/viewer/?prototype=${key}`], [`/viewer/?prototype=${key}&build=on`, ada], [`/viewer/?prototype=${id}`, ada], [`/preview/viewer/?prototype=${id}&build=on`, ada], ['/preview/viewer/?prototype=app']]) {
    const other = await policies(path, who)
    for (const policy of Object.values(other)) assert.equal(connects(policy), "connect-src 'self'", path)
    // They differ in nothing else.
    assert.equal(building.sent.replace(` ${bucket.url}`, ''), other.sent, path)
    assert.equal(building.stated.replace(` ${bucket.url}`, ''), other.stated, path)
  }
})

test('without a bucket, there\'s no way to add an image, and everything else works', async () => {
  const id = fresh()
  const image = await add(id)
  await restart({ IMAGE_BUCKET: '', IMAGE_TEST_URL: '' })
  try {
    assert.deepEqual((await opened(id))('images'), [])
    const response = await ask(id)
    assert.deepEqual([response.status, await errorsOf(response)], [503, ['Images cannot be added on this site']])
    assert.equal((await say(id, 'Like this', [image])).status, 503)
    const page = await get(`/viewer/?prototype=${id}&build=on`, ada, { 'Sec-Fetch-Mode': 'navigate' })
    assert.match(page.headers.get('content-security-policy'), /connect-src 'self';/)
    await sayAndWait(id, 'Words alone')
    assert.deepEqual(unmarked(lastSent()), [{ type: 'text', text: 'Words alone' }])
    assert.equal((await post(`/build/${id}/clear`, ada)).status, 200)
  } finally {
    await restart()
  }
})

test('an image is never in the store, its nightly copy, or the log, and nor is its id in the log, or a credential', async () => {
  const id = fresh()
  const image = await add(id)
  await sayAndWait(id, 'Like this', [image])
  await restart()
  await until(() => existsSync(storePath(nightlyOf(store))), 'the nightly copy')
  const bytes = png()
  // The end of its picture, which is in every one of these.
  const part = bytes.subarray(33, 60)
  for (const name of [store, `${store}-wal`, nightlyOf(store)]) {
    const path = storePath(store).replace(store, name)
    if (!existsSync(path)) continue
    const kept = readFileSync(path)
    for (const each of [part, bytes.toString('base64').slice(40, 80), TOKEN, SECRET, ID]) assert.ok(!kept.includes(each), name)
  }
  const log = logged + running.output()
  for (const each of [image, id, `g${image.slice(1, 10)}`, bytes.toString('base64').slice(40, 80), TOKEN, SECRET, 'x-amz-', bucket.url, BUCKET]) assert.ok(!log.includes(each), each)
})

/** Waits until `test()` is true, for up to 10 seconds. */
async function until(test, what) {
  const late = Date.now() + 10_000
  while (!test()) {
    assert.ok(Date.now() < late, `${what} didn't happen`)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}
