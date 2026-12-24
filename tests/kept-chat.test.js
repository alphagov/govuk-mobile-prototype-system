// The chat on a prototype's Build page, kept: there when the server has been
// stopped and started again, and told to the agent built in to the page,
// until its designer clears it, or deletes the prototype. Against the server
// as it's really run, on one store, with a fake of Amazon Bedrock
// (tests/helpers/model.js).
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { openStore, storePath } from '../src/adapters/sqlite.js'
import { CARRYING_ON, INTRODUCTION, MAX_TOKENS, WHY } from '../src/domain/built-in-agent.js'
import { KEPT, MESSAGES_A_MINUTE } from '../src/domain/conversation.js'
import { agentSettings, says, startModel, using } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { removeStore, runToken, signIn, startServer, testStore } from './helpers/run.js'

// In everything said here, so a test can find it's nowhere it shouldn't be.
const SAID = 'marmalade'
const PROTOTYPE = { version: '0', id: 'licence', title: 'Fishing licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } }

const store = testStore()
const ada = { email: 'ada@dsit.gov.uk' }
const bob = { email: 'bob@dsit.gov.uk' }
const cat = { email: 'cat@dsit.gov.uk' }
const admin = { email: 'admin@dsit.gov.uk' }
let model
let running
let logged = ''

async function start(more = {}) {
  running = await startServer({ STORE: store, ADMINS: admin.email, ...agentSettings(model), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '', ...more })
}
/** Stops the server, as a deploy does, or by killing it, and starts it again on the same store, with `more` settings. */
async function restart(signal = 'SIGTERM', more = {}) {
  running.signal(signal)
  logged += (await running.exited).output
  // Claude's side of each conversation is new now, so the fake has nothing to hold it to.
  model.requests.length = 0
  await start(more)
}

before(async () => {
  model = await startModel()
  for (const who of [ada, cat]) who.token = (await runToken({ STORE: store }, who.email)).token
  await start()
  for (const who of [ada, bob, cat, admin]) who.cookie = await signIn(running, who.email)
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  removeStore(store)
})

// The real API would have taken every request.
afterEach(() => assert.deepEqual(model.wrong.splice(0), []))

const fresh = (who = ada) => startPrototype(store, who.email, PROTOTYPE)

/** The model answers with each of these in turn. The fake tells conversations apart by how each starts, so it forgets those before. A function is called, and may return a promise. */
function script(...answers) {
  model.requests.length = 0
  model.answer = () => {
    const answer = answers.shift() ?? says(`${SAID}: nothing more was scripted`)
    return typeof answer === 'function' ? answer() : answer
  }
}

/** An answer that's held until `release()`. `asked` resolves once the model has been asked for it, or fails after 10 seconds. */
function held(answer) {
  const asked = Promise.withResolvers()
  const released = Promise.withResolvers()
  const late = setTimeout(() => asked.reject(new Error('The model wasn\'t asked')), 10_000)
  return { asked: asked.promise, release: released.resolve, answer: async () => { clearTimeout(late); asked.resolve(); await released.promise; return answer } }
}

const post = (path, who, { origin = running.base, body } = {}) => fetch(`${running.base}${path}`, {
  method: 'POST',
  redirect: 'manual',
  headers: { ...(origin ? { Origin: origin } : {}), ...(who ? { Cookie: who.cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body && JSON.stringify(body),
})
const say = (id, text, who = ada) => post(`/build/${id}/messages`, who, { body: { text } })
const clear = (id, who = ada, more) => post(`/build/${id}/clear`, who, more)
const api = async (id, query, who = ada) => (await fetch(`${running.base}/api/prototypes/${id}/messages${query}`, { headers: { Authorization: `Bearer ${who.token}` } })).json()
const draftOf = async id => (await fetch(`${running.base}/build/${id}/draft`, { headers: { Cookie: ada.cookie } })).text()

/** A Build page open on a prototype: what it's been sent, and `until`, which waits for something in it. */
async function open(id, who = ada) {
  const controller = new AbortController()
  const response = await fetch(`${running.base}/build/${id}/events`, { headers: { Cookie: who.cookie }, signal: controller.signal })
  assert.equal(response.status, 200)
  const events = []
  const reading = (async () => {
    let text = ''
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      text += chunk
      const blocks = text.split('\n\n')
      text = blocks.pop()
      for (const block of blocks) {
        const [, event, data] = block.match(/^event: (\w+)\ndata: (.*)$/m) ?? []
        if (event) events.push({ event, data: JSON.parse(data) })
      }
    }
  })().catch(() => {})
  const page = {
    events,
    sent: name => events.filter(({ event }) => event === name).map(({ data }) => data),
    /** What's been said since the chat was last cleared, as the page would show it. */
    said: () => events.slice(events.findLastIndex(({ event }) => event === 'cleared') + 1).filter(({ event }) => event === 'message').map(({ data }) => `${data.from}: ${data.text}`),
    agent: () => page.sent('agent').at(-1),
    async until(test, what) {
      const late = Date.now() + 10_000
      while (!test()) {
        assert.ok(Date.now() < late, `${what} didn't happen. The page was sent ${JSON.stringify(events)}`)
        await new Promise(resolve => setTimeout(resolve, 20))
      }
    },
    /** Waits for the last thing said to be this, by the agent, finished. */
    hears: text => page.until(() => page.said().at(-1) === `agent: ${text}` && !page.agent().working, `hearing "${text}"`),
    async close() { controller.abort(); await reading },
  }
  // Everything it's sent as it opens comes together.
  await page.until(() => events.length > 0, 'the page opening')
  await new Promise(resolve => setTimeout(resolve, 100))
  return page
}

/** Opens a Build page for `run`, and closes it after. */
async function onPage(id, run, who = ada) {
  const page = await open(id, who)
  try {
    return await run(page)
  } finally {
    await page.close()
  }
}

/** What the model was last sent, each turn's role and texts. */
const lastSent = () => model.requests.at(-1).body.messages.map(({ role, content }) => [role, content.map(({ type, text }) => text ?? type)])
/** Whether some text is anywhere in the store's file, or SQLite's log beside it. */
const inFiles = text => ['', '-wal'].some(suffix => existsSync(storePath(store) + suffix) && readFileSync(storePath(store) + suffix).includes(text))
/** Something from the store itself, as it stands. */
function fromStore(read) {
  const opened = openStore(storePath(store))
  try {
    return read(opened)
  } finally {
    opened.close()
  }
}

test('the chat is there after a restart, as it was, with what\'s been read, and Claude is told it once', async () => {
  const id = fresh()
  script(using(['view_draft', {}]), says(`One, ${SAID}`))
  const before = await onPage(id, async page => {
    await say(id, `First, ${SAID}`)
    await page.hears(`One, ${SAID}`)
    return { messages: page.sent('message'), delivered: page.agent().delivered }
  })

  await restart()
  await onPage(id, async page => {
    assert.deepEqual(page.sent('message'), before.messages)
    assert.equal(before.delivered, before.messages[0].id)
    assert.equal(page.agent().delivered, before.delivered)
    assert.deepEqual([page.sent('introduction'), page.sent('cleared')], [[], []])
    // An agent of theirs still hears only what's after what it has.
    assert.deepEqual((await api(id, `?after=${before.messages[0].id}`)).messages, [before.messages[1]])
  })
  // That was an agent working, which leaves Claude out of it: so start again.
  await restart()

  await onPage(id, async page => {
    script(using(['view_draft', {}]), says(`Two, ${SAID}`), says(`Three, ${SAID}`))
    const { id: next } = await (await say(id, `Second, ${SAID}`)).json()
    assert.ok(next > before.messages[1].id)
    await page.hears(`Two, ${SAID}`)
    const told = [['user', [`First, ${SAID}`]], ['assistant', [`One, ${SAID}`]], ['user', [CARRYING_ON, `Second, ${SAID}`]]]
    assert.deepEqual(lastSent().slice(0, 3), told)
    // From then on it's only added to, which the fake holds it to.
    await say(id, `Third, ${SAID}`)
    await page.hears(`Three, ${SAID}`)
    assert.deepEqual(lastSent(), [...told, ['assistant', ['thinking', 'tool_use']], ['user', ['tool_result']], ['assistant', [`Two, ${SAID}`]], ['user', [`Third, ${SAID}`]]])
  })
})

for (const [how, signal] of [['stopped, as a deploy does', 'SIGTERM'], ['killed', 'SIGKILL']]) {
  test(`when the server is ${how}, part-way through Claude's work, it says so, once, and waits to be asked`, async () => {
    const id = fresh()
    const working = held(using(['view_draft', {}]))
    script(using(['replace_text', { old: '"Home"', new: '"Half done"' }]), working.answer)
    await say(id, `Do a lot, ${SAID}`)
    await working.asked
    await say(id, `And this, ${SAID}`)
    // With a page open, the server takes long enough to stop for Claude to hear it's stopping.
    const page = await open(id)
    await restart(signal)
    await page.close()
    working.release()
    script(says(`Done, ${SAID}`))

    const all = [`designer: Do a lot, ${SAID}`, `designer: And this, ${SAID}`, `agent: ${WHY.restarted}`]
    await onPage(id, async page => {
      assert.deepEqual(page.said(), all)
      assert.equal(page.agent().working, false)
      await new Promise(resolve => setTimeout(resolve, 300))
      assert.equal(model.requests.length, 0)
    })
    await restart()
    await onPage(id, async page => {
      assert.deepEqual(page.said(), all)
      await say(id, 'carry on')
      await page.hears(`Done, ${SAID}`)
      // What it had read is told as said, and what it hadn't is asked now.
      assert.deepEqual(lastSent(), [['user', [`Do a lot, ${SAID}`]], ['assistant', [WHY.restarted]], ['user', [CARRYING_ON, `And this, ${SAID}`, 'carry on']]])
      assert.match(await draftOf(id), /Half done/)
    })
  })
}

test('a restart while Claude isn\'t working says nothing', async () => {
  const id = fresh()
  script(says(`One, ${SAID}`))
  await onPage(id, async page => {
    await say(id, `First, ${SAID}`)
    await page.hears(`One, ${SAID}`)
  })
  await restart()
  await onPage(id, async page => assert.deepEqual(page.said(), [`designer: First, ${SAID}`, `agent: One, ${SAID}`]))
})

test('what Claude\'s safety checks had it forget, it isn\'t told again after a restart', async () => {
  const id = fresh()
  script({ stop_reason: 'refusal', content: [] }, says(`Yes, ${SAID}`))
  await onPage(id, async page => {
    await say(id, `Something it won't do, ${SAID}`)
    await page.hears(WHY.refusal)
  })
  await restart()
  await onPage(id, async page => {
    assert.equal(page.said().length, 2)
    await say(id, `Something else, ${SAID}`)
    await page.hears(`Yes, ${SAID}`)
    assert.deepEqual(lastSent(), [['user', [`Something else, ${SAID}`]]])
  })
})

test('the designer clears the chat: it\'s deleted, Claude stops and forgets it, and introduces itself again', async () => {
  const id = fresh()
  const secret = `quince-${id}`
  const working = held(using(['replace_text', { old: '"Home"', new: '"Too late"' }]))
  script({ ...says(`One, ${secret}`), usage: { output_tokens: 100_000 } }, working.answer, says(`Afresh, ${SAID}`))
  await onPage(id, page => onPage(id, async watching => {
    await say(id, `First, ${secret}`)
    await page.hears(`One, ${secret}`)
    await say(id, `Second, ${secret}`)
    await working.asked
    const usedOn = () => fromStore(opened => opened.usageOfEach().find(({ prototype }) => prototype === id))
    const used = usedOn()
    assert.equal(used.output, 100_000)

    // Nobody else can, and nor can another site.
    for (const who of [bob, admin, null]) assert.equal((await clear(id, who)).status, 404)
    for (const origin of ['https://example.com', null]) assert.equal((await clear(id, ada, { origin })).status, 403)
    assert.equal((await fetch(`${running.base}/build/${id}/clear`, { headers: { Cookie: ada.cookie } })).status, 405)
    assert.equal(fromStore(opened => opened.messagesOf(id)).length, 3)
    assert.equal(page.agent().working, true)

    const cleared = await clear(id)
    assert.deepEqual([cleared.status, cleared.headers.get('cache-control'), await cleared.json()], [200, 'no-store', { cleared: true }])
    await page.until(() => page.sent('introduction').length > 0, 'introducing itself again')
    await watching.until(() => watching.sent('cleared').length > 0, 'the admin\'s page hearing')
    assert.deepEqual(page.events.at(-1), { event: 'introduction', data: { text: INTRODUCTION } })
    // An admin only watches, so isn't introduced.
    assert.deepEqual(watching.sent('introduction'), [])
    assert.equal(page.agent().working, false)

    // It's gone, from what an agent can read, and from the disk.
    assert.deepEqual((await api(id, '')).messages, [])
    assert.equal(inFiles(secret), false)
    working.release()
    await new Promise(resolve => setTimeout(resolve, 200))
    assert.doesNotMatch(await draftOf(id), /Too late/)
    assert.deepEqual([page.said(), page.agent().working], [[], true], 'only the agent that read it just now is working')
    // What it cost, and the limits on that, stay, and have what it was stopped in the middle of.
    assert.ok(usedOn().output > used.output)
  }, admin))

  // A page opened since, after a restart too, has none of it, and Claude starts afresh.
  await restart()
  await onPage(id, async page => {
    assert.deepEqual(page.events.map(({ event }) => event), ['talk', 'version', 'draft', 'look', 'cost', 'agent', 'cleared', 'introduction'])
    script(says(`Afresh, ${SAID}`))
    const { id: next } = await (await say(id, `Third, ${SAID}`)).json()
    assert.ok(next > page.sent('cleared')[0].upTo)
    await page.hears(`Afresh, ${SAID}`)
    assert.deepEqual(lastSent(), [['user', [`Third, ${SAID}`]]])
  })
})

test('asked again straight after clearing, Claude answers, and what it was stopped in doesn\'t end that', async () => {
  const id = fresh()
  const first = held(says(`Too late, ${SAID}`))
  const second = held(says(`Here, ${SAID}`))
  script(first.answer, second.answer)
  await onPage(id, async page => {
    await say(id, `First, ${SAID}`)
    await first.asked
    await clear(id)
    await say(id, `Second, ${SAID}`)
    await second.asked
    first.release()
    await new Promise(resolve => setTimeout(resolve, 200))
    assert.equal(page.agent().working, true)
    second.release()
    await page.hears(`Here, ${SAID}`)
    assert.deepEqual(page.said(), [`designer: Second, ${SAID}`, `agent: Here, ${SAID}`])
  })
})

test('once a conversation has used all its tokens, clearing the chat is how to go on, as Claude says', async () => {
  const id = fresh()
  script({ ...using(['view_draft', {}]), usage: { cache_read_input_tokens: MAX_TOKENS } }, says(`Back, ${SAID}`))
  await onPage(id, async page => {
    await say(id, `First, ${SAID}`)
    await page.hears(WHY.tokens)
    assert.match(WHY.tokens, /clear the chat, in “About this page”/)
    await clear(id)
    await say(id, `Again, ${SAID}`)
    await page.hears(`Back, ${SAID}`)
  })
})

test('without a model, a designer has a chat that\'s kept, and can be cleared, but not to send more than they may', async () => {
  const id = fresh(cat)
  await restart('SIGTERM', { AGENT_MODEL: '' })
  await say(id, `Hello, ${SAID}`, cat)
  await restart('SIGTERM', { AGENT_MODEL: '' })
  await onPage(id, async page => {
    assert.deepEqual(page.said(), [`designer: Hello, ${SAID}`])
    assert.deepEqual(page.agent(), { listening: false, working: false, delivered: 0 })
    // Their agent, waiting, goes on waiting.
    const waiting = api(id, `?after=${page.sent('message')[0].id}&wait=20`, cat)
    await page.until(() => page.agent().listening, 'their agent listening')
    assert.equal((await clear(id, cat)).status, 200)
    await page.until(() => page.sent('cleared').length > 0, 'clearing')
    for (let sent = 1; sent < MESSAGES_A_MINUTE.designer; sent++) assert.equal((await say(id, `${sent}, ${SAID}`, cat)).status, 201)
    assert.equal((await say(id, `Too many, ${SAID}`, cat)).status, 429)
    assert.deepEqual((await waiting).messages.map(({ text }) => text), [`1, ${SAID}`])
    assert.deepEqual(page.sent('introduction'), [])
  }, cat)
  await restart()
})

test('deleting a prototype deletes its chat for good, and restoring it doesn\'t bring it back', async () => {
  const id = fresh()
  const secret = `damson-${id}`
  const working = held(says(`Too late, ${secret}`))
  script(says(`One, ${secret}`), working.answer)
  await onPage(id, async page => {
    await say(id, `First, ${secret}`)
    await page.hears(`One, ${secret}`)
  })
  await say(id, `Second, ${secret}`)
  await working.asked
  assert.equal(inFiles(secret), true)
  assert.match(await (await fetch(`${running.base}/account/prototypes/${id}/delete`, { headers: { Cookie: ada.cookie } })).text(), /The chat on its Build page will be deleted for good/)
  assert.equal((await post(`/account/prototypes/${id}/delete`, ada)).status, 303)
  assert.equal(inFiles(secret), false)
  working.release()

  // It was part-way through its work, but there's nothing to say so about.
  await restart()
  assert.equal((await post(`/account/all-prototypes/${id}/restore`, admin)).status, 303)
  await onPage(id, async page => {
    assert.deepEqual(page.said(), [])
    assert.deepEqual(page.events.at(-1), { event: 'introduction', data: { text: INTRODUCTION } })
  })
  assert.equal(inFiles(secret), false)
})

test('after a restart, an admin reads the chat, and can\'t clear it, and to someone else it isn\'t there', async () => {
  const id = fresh()
  script(says(`One, ${SAID}`))
  await onPage(id, async page => {
    await say(id, `First, ${SAID}`)
    await page.hears(`One, ${SAID}`)
  })
  await restart()
  await onPage(id, async page => {
    assert.deepEqual(page.sent('talk'), [{ talk: false }])
    assert.deepEqual(page.said(), [`designer: First, ${SAID}`, `agent: One, ${SAID}`])
  }, admin)
  assert.equal((await clear(id, admin)).status, 404)
  for (const who of [bob, { cookie: '' }]) {
    assert.equal((await fetch(`${running.base}/build/${id}/events`, { headers: { Cookie: who.cookie } })).status, 404)
    assert.equal((await clear(id, who)).status, 404)
  }
  assert.equal((await api(id, '', cat)).messages, undefined)
})

test('the latest 200 messages are kept, and older ones are deleted', async () => {
  const id = fresh(cat)
  const name = number => `${SAID} number ${number}.`
  const at = '2026-12-23T12:00:00.000Z'
  fromStore(opened => {
    for (let number = 1; number <= KEPT; number++) opened.addMessage({ prototype: id, id: number, from: number % 2 ? 'designer' : 'agent', text: name(number), at, keep: KEPT })
  })
  // Claude never answers, so nothing else is added.
  script(() => new Promise(() => {}))
  assert.equal((await say(id, name(KEPT + 1), cat)).status, 201)
  await onPage(id, async page => {
    const messages = page.sent('message').map(({ text }) => text)
    assert.deepEqual(messages, Array.from({ length: KEPT }, (_, index) => name(index + 2)))
  }, cat)
  assert.equal(fromStore(opened => opened.messagesOf(id)).length, KEPT)
})

test('if the store can\'t be written, the designer\'s message is refused, not lost, and a reply says it isn\'t kept', async () => {
  const id = fresh()
  const writing = new DatabaseSync(storePath(store))
  try {
    writing.exec('BEGIN IMMEDIATE')
    assert.equal((await say(id, `First, ${SAID}`)).status, 500)
    assert.equal((await clear(id)).status, 500)
    writing.exec('ROLLBACK')
    assert.equal(model.requests.some(({ body }) => JSON.stringify(body).includes(`First, ${SAID}`) && body.messages.length === 1), false)

    script(() => { writing.exec('BEGIN IMMEDIATE'); return says(`Unkept, ${SAID}`) })
    await onPage(id, async page => {
      assert.deepEqual(page.said(), [])
      await say(id, `Again, ${SAID}`)
      await page.hears(`Unkept, ${SAID}`)
    })
    writing.exec('ROLLBACK')
    // A page opened later is told too, while the server has it.
    await onPage(id, async page => assert.deepEqual(page.sent('message').map(({ text, kept }) => [text, kept]), [[`Again, ${SAID}`, undefined], [`Unkept, ${SAID}`, false]]))
    assert.ok(running.output().includes('Couldn\'t keep a message from an agent: database is locked'))
  } finally {
    writing.close()
  }
})

// Last, so it sees what everything above logged.
test('nothing said is ever logged', () => {
  const output = logged + running.output()
  assert.match(output, /Built-in agent: /)
  for (const said of [SAID, 'quince-', 'damson-', CARRYING_ON.slice(0, 40)]) assert.ok(!output.includes(said))
})
