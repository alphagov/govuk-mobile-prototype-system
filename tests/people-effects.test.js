// What changing someone's budget, or turning off Claude or signing in for
// them, or taking away their role, does at once, part-way through Claude's
// work too, against the server as it's really run, with a fake of Amazon
// Bedrock. And that it touches nobody else's work, nor their prototypes.
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { INTRODUCTION, WHY } from '../src/domain/built-in-agent.js'
import { finished } from './helpers/claude.js'
import { MODEL, agentSettings, says, startModel, using } from './helpers/model.js'
import { ROOT, onSite, summaryOf } from './helpers/people.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let model
const { get, post, page, change, join, withStore } = onSite(() => running, store)
const admin = { email: 'admin@dsit.gov.uk' }
let people = 0

before(async () => {
  model = await startModel()
  running = await startServer({ STORE: store, ROOT_ADMIN: ROOT.email, ...agentSettings(model), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  await join(ROOT)
  await join(admin, 'admin')
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  removeStore(store)
})

afterEach(() => assert.deepEqual(model.wrong.splice(0), []))

/** Someone new, signed in, so no test sees what another used, with a prototype. */
async function someone(role) {
  const who = await join({ email: `designer-${++people}@dsit.gov.uk` }, role)
  who.prototype = startPrototype(store, who.email, { version: '0', id: 'a', title: 'Licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } })
  return who
}

/** A Build page's stream: what it's been sent, whether it's `ended`, and `until`, which waits for something. */
async function open(id, who) {
  const response = await get(`/build/${id}/events`, who)
  assert.equal(response.status, 200)
  const stream = { events: [], ended: false }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  ;(async () => {
    let text = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      text += value
      const blocks = text.split('\n\n')
      text = blocks.pop()
      for (const block of blocks) {
        const [, event, data] = block.match(/^event: (\w+)\ndata: (.*)$/m) ?? []
        if (event) stream.events.push({ event, data: JSON.parse(data) })
      }
    }
    stream.ended = true
  })().catch(() => {})
  stream.last = event => stream.events.findLast(each => each.event === event)?.data
  stream.replies = () => stream.events.filter(({ event, data }) => event === 'message' && data.from === 'agent').map(({ data }) => data.text)
  stream.until = async (test, what) => {
    // Well under the 25 seconds after which a stream is checked anyway.
    for (let tries = 0; tries < 200; tries++) {
      if (test(stream)) return
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    assert.fail(`${what} didn't happen: ${JSON.stringify(stream.events)}`)
  }
  stream.close = () => reader.cancel()
  return stream
}

let said = 0
const say = (who, id = who.prototype) => fetch(`${running.base}/build/${id}/messages`, {
  method: 'POST',
  headers: { Origin: running.base, Cookie: who.cookie, 'Content-Type': 'application/json' },
  body: JSON.stringify({ text: `Please change it, number ${++said}` }),
})

/** Has Claude part-way through its work for someone, waiting for the model: what it does if it goes on is `answer`. Returns `release`, which has the model answer. */
async function working(who, answer) {
  let release
  let arrived
  const asked = new Promise(resolve => { arrived = resolve })
  const others = model.answer
  const text = `Please change it, number ${said + 1}`
  const released = new Promise(resolve => { release = resolve })
  model.answer = async (body, before) => {
    if (!JSON.stringify(body.messages.filter(({ role }) => role === 'user').at(-1)).includes(text)) return others(body, before)
    arrived()
    await released
    return answer
  }
  assert.equal((await say(who)).status, 201)
  await asked
  return release
}

/** Says something, and returns what Claude answers, and how many times the model was asked. */
async function told(who) {
  const stream = await open(who.prototype, who)
  await stream.until(({ last }) => last('agent')?.working === false, 'being ready')
  const [replies, requests] = [stream.replies().length, model.requests.length]
  assert.equal((await say(who)).status, 201)
  await stream.until(({ last }) => stream.replies().length > replies && last('agent').working === false, 'an answer')
  await stream.close()
  await finished(store, who.prototype)
  return [stream.replies().at(-1), model.requests.length - requests]
}

const draftOf = async (who, reader = who) => (await get(`/build/${who.prototype}/draft`, reader)).text()
const tooLate = { ...using(['replace_text', { old: '"Home"', new: '"Too late"' }]), usage: { output_tokens: 10_000 } }

test('turning off Claude stops it part-way through its work, tells them plainly, and it isn\'t asked again until it\'s on', async () => {
  const [ada, bob] = [await someone(), await someone()]
  const [adas, bobs] = [await open(ada.prototype, ada), await open(bob.prototype, bob)]
  const releaseBobs = await working(bob, says('Bob\'s answer'))
  const release = await working(ada, tooLate)
  assert.equal((await change(admin, ada, 'claude', 'off')).status, 303)
  // Without waiting for the model.
  await adas.until(() => adas.replies().length > 0 && adas.last('agent').working === false, 'being told')
  assert.deepEqual(adas.replies(), [WHY.claudeOff])
  assert.equal(adas.ended, false)
  release()
  // What it had asked for is still paid for, so it's counted, and never used.
  await adas.until(() => adas.last('cost').text === 'Estimated cost: $0.11', 'counting it')
  await finished(store, ada.prototype)
  assert.doesNotMatch(await draftOf(ada), /Too late/)
  assert.deepEqual(await told(ada), [WHY.claudeOff, 0])
  assert.match(await page('/account/prototypes/new', ada), /Claude is turned off for you/)

  // Nobody else's stops.
  releaseBobs()
  await bobs.until(() => bobs.replies().length > 0, 'Bob\'s answer')
  assert.deepEqual(bobs.replies(), ['Bob\'s answer'])
  await finished(store, bob.prototype)

  assert.equal((await change(admin, ada, 'claude', 'on')).status, 303)
  model.answer = () => says('Back again')
  assert.deepEqual(await told(ada), ['Back again', 1])
  await adas.close()
  await bobs.close()
})

test('a page with nothing said introduces Claude, or says it\'s off, as it is now', async () => {
  const ada = await someone()
  const first = async () => {
    const stream = await open(ada.prototype, ada)
    await stream.until(() => stream.last('introduction'), 'an introduction')
    await stream.close()
    return stream.last('introduction').text
  }
  assert.equal(await first(), INTRODUCTION)
  const stream = await open(ada.prototype, ada)
  await change(admin, ada, 'claude', 'off')
  assert.equal(await first(), WHY.claudeOff)
  // And on one open since before, when its chat's cleared.
  assert.deepEqual(await told(ada), [WHY.claudeOff, 0])
  assert.equal((await fetch(`${running.base}/build/${ada.prototype}/clear`, { method: 'POST', headers: { Origin: running.base, Cookie: ada.cookie } })).status, 200)
  await stream.until(() => stream.last('introduction')?.text === WHY.claudeOff, 'saying it\'s off')
  await stream.close()
})

test('turning off signing in ends every session, stream and turn at once, and their prototypes and links go on', async () => {
  const [ada, bob] = [await someone(), await someone()]
  const elsewhere = await join({ email: ada.email })
  const key = (await (await post(`/build/${ada.prototype}/invitations`, {}, ada)).json()).url.split('prototype=')[1]
  const link = await askForLink(running, ada.email)
  const [adas, second, admins, bobs] = [await open(ada.prototype, ada), await open(ada.prototype, elsewhere), await open(ada.prototype, admin), await open(bob.prototype, bob)]
  const release = await working(ada, tooLate)

  assert.equal((await change(admin, ada, 'sign-in', 'off')).status, 303)
  await adas.until(() => adas.ended && second.ended, 'both streams ending')
  for (const who of [ada, elsewhere]) {
    assert.equal((await get('/account/', who)).headers.get('location'), '/sign-in/')
    assert.equal((await get(`/build/${ada.prototype}/draft`, who)).status, 404)
    assert.equal((await say(who, ada.prototype)).status, 404)
  }
  // An admin watching it goes on, and sees why it stopped. So does everyone else.
  await admins.until(() => admins.replies().length > 0 && admins.last('agent').working === false, 'saying why')
  assert.deepEqual(admins.replies(), [WHY.signInOff])
  release()
  await admins.until(() => admins.last('cost').text === 'Estimated cost: $0.11', 'counting it')
  assert.doesNotMatch(await draftOf(ada, admin), /Too late/)
  await finished(store, ada.prototype)
  assert.deepEqual([admins.ended, bobs.ended], [false, false])
  await admins.close()
  await bobs.close()

  // Anyone with a link still sees it, and an admin still finds it.
  assert.equal((await get(`/prototypes/${key}.json`)).status, 200)
  assert.equal((await get(`/account/prototypes/${ada.prototype}`, admin)).status, 200)

  // A link to sign in, from before or after, says so, only to whoever has it.
  const again = await askForLink(running, ada.email)
  for (const url of [link, again]) {
    for (const response of [await fetch(url), await fetch(url, { method: 'POST', redirect: 'manual', headers: { Origin: running.base } })]) {
      assert.equal(response.status, 403)
      assert.deepEqual(response.headers.getSetCookie(), [])
      assert.match(await response.text(), /Signing in has been turned off for you/)
    }
  }
  // Turned on again, the sessions that ended stay ended, and the link works.
  assert.equal((await change(admin, ada, 'sign-in', 'on')).status, 303)
  assert.equal((await get('/account/', ada)).status, 303)
  assert.equal((await fetch(again, { method: 'POST', redirect: 'manual', headers: { Origin: running.base } })).status, 303)
})

test('taking away an admin\'s role ends what they\'re watching of others\' at once, and not their own', async () => {
  const [ada, leaving] = [await someone(), await someone('admin')]
  const [others, own] = [await open(ada.prototype, leaving), await open(leaving.prototype, leaving)]
  assert.equal((await change(admin, leaving, 'role', 'manager')).status, 303)
  await others.until(() => others.ended, 'its stream ending')
  assert.equal(own.ended, false)
  await own.close()
  assert.equal((await get(`/build/${ada.prototype}`, leaving)).status, 404)
  assert.equal((await get('/account/people/', leaving)).status, 200)
})

test('a budget counts from the next request: at, under and over it, and nothing at all, with their own amount said', async () => {
  const ada = await someone()
  // $19.99 and a bit, then $20 and a bit, at $11 a million.
  const use = (output, day = new Date()) => withStore(file => file.addUsage({ prototype: ada.prototype, day: day.toISOString().slice(0, 10), model: MODEL, input: 0, cacheWrite: 0, cacheRead: 0, output }))
  model.answer = () => says('Done', { usage: { output_tokens: 0 } })
  use(5_000_000, new Date(Date.now() - 24 * 60 * 60 * 1000))
  use(1_818_181)
  assert.deepEqual(await told(ada), [WHY.today(5), 0])
  await change(admin, ada, 'budget', '20')
  assert.deepEqual(await told(ada), ['Done', 1])
  use(1)
  const [words, asked] = await told(ada)
  assert.match(words, /your daily budget, an estimated \$20 /)
  assert.equal(asked, 0)
  await change(admin, ada, 'budget', '21')
  assert.deepEqual(await told(ada), ['Done', 1])
  await change(admin, ada, 'budget', '0')
  assert.deepEqual(await told(ada), [WHY.today(0), 0])
  // $0 stops someone who's used nothing, too.
  const bob = await someone()
  await change(admin, bob, 'budget', '0')
  assert.deepEqual(await told(bob), [WHY.today(0), 0])
})

test('a budget made smaller part-way through its work stops it before it asks for more', async () => {
  const ada = await someone()
  const stream = await open(ada.prototype, ada)
  const before = model.requests.length
  const release = await working(ada, { ...using(['replace_text', { old: '"Home"', new: '"In time"' }]), usage: { output_tokens: 100_000 } })
  await change(admin, ada, 'budget', '1')
  release()
  await stream.until(() => stream.replies().length > 0, 'being told')
  assert.deepEqual([stream.replies(), model.requests.length - before], [[WHY.today(1)], 1])
  assert.match(await draftOf(ada), /In time/)
  await finished(store, ada.prototype)
  await stream.close()
})

test('the month\'s limit holds over every budget, as the root admin changes it', async () => {
  const [ada, root] = [await someone(), ROOT]
  await change(admin, ada, 'budget', '100')
  model.answer = () => says('Done')
  const limit = value => post('/account/costs/limit', { value }, root)
  // Others here have used about $20 today, some of it perhaps last month.
  withStore(file => file.addUsage({ prototype: ada.prototype, day: new Date().toISOString().slice(0, 10), model: MODEL, input: 0, cacheWrite: 0, cacheRead: 0, output: 1_000_000 }))
  assert.equal((await limit('10')).status, 303)
  assert.deepEqual(await told(ada), [WHY.month(10), 0])
  await limit('0')
  assert.deepEqual(await told(ada), [WHY.month(0), 0])
  await limit('500')
  assert.deepEqual(await told(ada), ['Done', 1])
})

test('what can\'t be read gives no rights, and Claude isn\'t asked', async () => {
  const ada = await someone('admin')
  model.answer = () => says('Done')
  const spoil = sql => {
    const db = new DatabaseSync(storePath(store))
    db.exec(sql)
    db.close()
  }
  assert.equal((await get('/account/people/', ada)).status, 200)
  spoil(`UPDATE designers SET role = 'administrator', budget = 'plenty' WHERE id = ${ada.id}`)
  assert.equal((await get('/account/people/', ada)).status, 404)
  assert.deepEqual(await told(ada), [WHY.noLimit, 0])
  assert.equal(summaryOf(await page(`/account/people/${ada.id}`, admin))['Daily budget'], 'not known')
  // And it can be put right.
  await change(admin, ada, 'budget', '5')
  assert.deepEqual(await told(ada), ['Done', 1])
  spoil('DELETE FROM month_limit')
  assert.deepEqual(await told(ada), [WHY.noLimit, 0])
  assert.match(await page('/account/costs/', admin), /cannot read the monthly limit/)
  assert.equal((await post('/account/costs/limit', { value: '500' }, ROOT)).status, 303)
  assert.deepEqual(await told(ada), ['Done', 1])
})

test('a form that began to come before a role was taken away changes nothing', async () => {
  const [ada, leaving] = [await someone(), await someone('admin')]
  const { request } = await import('node:http')
  const sending = path => {
    const { promise, resolve, reject } = Promise.withResolvers()
    const body = 'value=50&label=Late'
    const req = request(`${running.base}${path}`, { method: 'POST', headers: { Origin: running.base, Cookie: leaving.cookie, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': body.length } }, response => {
      response.resume()
      resolve(response.statusCode)
    })
    req.on('error', reject)
    req.write(body.slice(0, 5))
    return { finish: () => { req.end(body.slice(5)); return promise } }
  }
  const forms = [`/account/people/${ada.id}/budget`, `/account/prototypes/${ada.prototype}/invitations`].map(sending)
  await new Promise(resolve => setTimeout(resolve, 300))
  await change(admin, leaving, 'role', 'designer')
  for (const form of forms) assert.equal(await form.finish(), 404)
  assert.equal(summaryOf(await page(`/account/people/${ada.id}`, admin))['Daily budget'], '$5')
  assert.match(await page(`/account/prototypes/${ada.prototype}`, ada), /No one has been invited yet/)
})

test('logs no address, all the while', () => {
  assert.doesNotMatch(running.output(), /@dsit\.gov\.uk/)
})
