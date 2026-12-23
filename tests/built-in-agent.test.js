// The agent built in to the Build page, against the server as it's really
// run, with a fake of Amazon Bedrock (tests/helpers/model.js) for it to
// ask. The designer says something on the page, and the prototype changes,
// with no agent of theirs. It has never been tried with the real model
// here: a test never has credentials.
import { test, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MAX_STEPS, MAX_TOKENS, MAX_TOKENS_A_DAY, REFERENCES, TOOL_NAMES, WAS_STOPPED, WHILE_WORKING, WHY } from '../src/domain/built-in-agent.js'
import { SECRET, TOKEN, agentSettings, says, startModel, using } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, runToken, signIn, startServer, testStore } from './helpers/run.js'

// In everything said here, by either side, so a test can find it's nowhere it shouldn't be.
const SAID = 'marmalade'
const PROTOTYPE = `{
  "version": "0",
  "id": "licence",
  "title": "Fishing licence",
  "start": "home",
  "screens": {
    "home": {
      "components": [
        { "type": "text", "text": "Home" }
      ]
    }
  }
}
`

const store = testStore()
let model
let running
const ada = { email: 'ada@dsit.gov.uk' }
const bob = { email: 'bob@dsit.gov.uk' }
// Not on the list of those who have it.
const cat = { email: 'cat@dsit.gov.uk' }
const admin = { email: 'admin@dsit.gov.uk' }

before(async () => {
  model = await startModel()
  ada.token = (await runToken({ STORE: store }, ada.email)).token
  running = await startServer({ STORE: store, ADMINS: admin.email, ...agentSettings(model, ` Ada@dsit.gov.uk,${bob.email},${admin.email}`), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  for (const who of [ada, bob, cat, admin]) who.cookie = await signIn(running, who.email)
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  removeStore(store)
})

beforeEach(() => { model.requests.length = 0 })
// Whatever else a test looks for, the real API would have taken every request.
afterEach(() => assert.deepEqual(model.wrong.splice(0), []))

const fresh = (who = ada) => startPrototype(store, who.email, PROTOTYPE)

/** The model answers with each of these in turn. A function is called with the request's body, and may return a promise. */
function script(...answers) {
  model.answer = body => {
    const answer = answers.shift() ?? says(`${SAID}: nothing more was scripted`)
    return typeof answer === 'function' ? answer(body) : answer
  }
}

/** An answer that's held until `release()`. `asked` resolves once the model has been asked for it, or fails after 10 seconds, so a test never waits for ever. */
function held(answer) {
  let release
  let arrived
  const asked = new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error('The model wasn\'t asked')), 10_000)
    arrived = () => { clearTimeout(late); resolve() }
  })
  const released = new Promise(resolve => { release = resolve })
  return { asked, release, answer: async () => { arrived(); await released; return answer } }
}

const post = (path, who, { origin = running.base, body } = {}) => fetch(`${running.base}${path}`, {
  method: 'POST',
  redirect: 'manual',
  headers: { ...(origin ? { Origin: origin } : {}), ...(who ? { Cookie: who.cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body && JSON.stringify(body),
})
const say = (id, text, who = ada) => post(`/build/${id}/messages`, who, { body: { text } })
const stop = (id, who = ada, more) => post(`/build/${id}/stop`, who, more)
const api = (path, options = {}) => fetch(`${running.base}/api/prototypes/${path}`, { ...options, headers: { Authorization: `Bearer ${ada.token}` } })
const draftOf = async (id, who = ada) => (await fetch(`${running.base}/build/${id}/draft`, { headers: { Cookie: who.cookie } })).text()

/** A Build page open on a prototype: what it's been sent, and `until`, which waits for something in it. */
async function open(id, who = ada) {
  const controller = new AbortController()
  const response = await fetch(`${running.base}/build/${id}/events`, { headers: { Cookie: who.cookie }, signal: controller.signal })
  assert.equal(response.status, 200)
  const events = []
  let heard = () => {}
  const reading = (async () => {
    let text = ''
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      text += chunk
      const blocks = text.split('\n\n')
      text = blocks.pop()
      for (const block of blocks) {
        const [, event, data] = block.match(/^event: (\w+)\n(?:id: .*\n)?data: (.*)$/m) ?? []
        if (event) events.push({ event, data: JSON.parse(data) })
      }
      heard()
    }
  })().catch(() => {})
  const page = {
    events,
    /** Everything the agent has said. */
    replies: () => events.filter(({ event, data }) => event === 'message' && data.from === 'agent').map(({ data }) => data.text),
    /** What the agent is doing now. */
    agent: () => events.findLast(({ event }) => event === 'agent')?.data,
    async until(test, what) {
      const late = Date.now() + 10_000
      while (!test(page)) {
        assert.ok(Date.now() < late, `${what} didn't happen. The page was sent ${JSON.stringify(events)}`)
        await new Promise(resolve => { heard = resolve; setTimeout(resolve, 100) })
      }
    },
    /** Waits for its reply number `count`, and for it to have finished. Returns the reply. */
    async reply(count = 1) {
      await page.until(() => page.replies().length >= count && page.agent().working === false, `reply ${count}`)
      return page.replies()[count - 1]
    },
    async close() { controller.abort(); await reading },
  }
  return page
}

/** Opens a Build page on a prototype, new unless one's given, for `run`, and closes it after. */
async function onPage(run, id = fresh(), who = ada) {
  const page = await open(id, who)
  try {
    await run(id, page)
  } finally {
    await page.close()
  }
}

/** The results of the tools used, in a request's last message. */
const resultsIn = body => body.messages.at(-1).content.filter(({ type }) => type === 'tool_result')
const last = () => model.requests.at(-1).body

test('it changes the prototype as asked: an edit that fails the checks, a fix, a save, and a reply', () => onPage(async (id, page) => {
  let failed
  script(
    using(['view_draft', {}]),
    using(['replace_text', { old: '"text": "Home"', new: '"txt": "Welcome"' }]),
    body => { failed = resultsIn(body)[0]; return using(['replace_text', { old: '"txt": "Welcome"', new: '"text": "Welcome"' }]) },
    using(['save_draft', {}], ['show', { screen: 'home', caption: `The new words, ${SAID}` }]),
    says(`The home screen says Welcome now, ${SAID}.`),
  )
  const sent = await say(id, `Say Welcome on the home screen, ${SAID}`)
  assert.equal(sent.status, 201)
  assert.equal(await page.reply(), `The home screen says Welcome now, ${SAID}.`)

  // The edit that broke it was made, and what the checks said came back, as any agent hears it.
  assert.equal(failed.is_error, false)
  assert.ok(JSON.parse(failed.content).errors.length > 0)
  assert.match(await draftOf(id), /"text": "Welcome"/)
  // It's saved, as version 2, and shown on the page.
  assert.ok(page.events.some(({ event, data }) => event === 'version' && data.version === 2))
  assert.ok(page.events.some(({ event, data }) => event === 'show' && data.screen === 'home'))
  // Both tools' results went back in one message.
  assert.equal(resultsIn(last()).length, 2)
  assert.deepEqual(resultsIn(last()).map(({ is_error }) => is_error), [false, false])
  assert.equal(JSON.parse(resultsIn(last())[1].content).watching, 1)
  // The page was told it was working, and that it read the message.
  assert.ok(page.events.some(({ event, data }) => event === 'agent' && data.working && data.answers === 'built-in'))
  assert.equal(page.agent().delivered, (await sent.json()).id)
}))

test('what it sends: the model, the skill, its tools and no more, and the cache asked for', () => onPage(async (id, page) => {
  script(says(`Hello, ${SAID}`))
  await say(id, `What can you do, ${SAID}?`)
  await page.reply()
  const { body } = model.requests[0]
  assert.deepEqual(body.output_config, { effort: 'medium' })
  // Cached up to the end of what it's told, and of what's been said.
  assert.deepEqual(body.system.map(({ cache_control }) => cache_control), [{ type: 'ephemeral' }])
  assert.deepEqual(body.messages.at(-1).content.at(-1).cache_control, { type: 'ephemeral' })
  assert.equal(body.thinking, undefined)
  // All of the skill, but for its front matter, which is for the agent choosing it.
  const skill = readFileSync(`${ROOT}skills/prototype-build/SKILL.md`, 'utf8')
  assert.ok(body.system[0].text.includes(skill.slice(skill.indexOf('\n---\n') + 5).trim()))
  assert.deepEqual(body.tools.map(({ name }) => name), [...TOOL_NAMES, 'read_reference'])
  // It's never told the prototype's id, and no tool takes one.
  assert.ok(!JSON.stringify(body).includes(id))
  for (const { input_schema: { properties } } of body.tools) assert.equal(properties.prototype ?? properties.id, undefined)
}))

test('it carries on the same conversation, with everything before it as it was, read from the cache', () => onPage(async (id, page) => {
  script(using(['view_draft', { from: 1, to: 3 }]), says(`One, ${SAID}`), says(`Two, ${SAID}`))
  await say(id, `First, ${SAID}`)
  await page.reply()
  await say(id, `Second, ${SAID}`)
  assert.equal(await page.reply(2), `Two, ${SAID}`)
  // The fake refuses a request that changes anything sent before, so this
  // is what it was sent, in order.
  assert.deepEqual(last().messages.map(({ role, content }) => [role, content.map(({ type }) => type).join()]), [
    ['user', 'text'], ['assistant', 'thinking,tool_use'], ['user', 'tool_result'], ['assistant', 'text'], ['user', 'text'],
  ])
}))

test('it reads the skill\'s references by name, and nothing else', () => onPage(async (id, page) => {
  script(
    using(...REFERENCES.map(name => ['read_reference', { name }])),
    body => {
      for (const [index, { content, is_error }] of resultsIn(body).entries()) {
        assert.equal(is_error, false)
        assert.equal(content, readFileSync(`${ROOT}skills/prototype-build/references/${REFERENCES[index]}.md`, 'utf8'))
      }
      return using(...['../SKILL', 'references/screens.md', '/etc/hosts', 'constructor', '__proto__', '', 7, null, ['screens']].map(name => ['read_reference', { name }]), ['read_reference', {}])
    },
    says(`Read, ${SAID}`),
  )
  await say(id, `Read everything, ${SAID}`)
  assert.equal(await page.reply(), `Read, ${SAID}`)
  assert.equal(resultsIn(last()).length, 10)
  for (const { content, is_error } of resultsIn(last())) {
    assert.equal(is_error, true)
    assert.match(content, /^There's no reference called that/)
  }
}))

test('it\'s told to follow GOV.UK\'s patterns, and reads them', () => onPage(async (id, page) => {
  script(using(['read_reference', { name: 'patterns' }], ['read_reference', { name: 'equality-questions' }]), says(`Read, ${SAID}`))
  await say(id, `Ask for their name, ${SAID}`)
  await page.reply()
  const { system, tools } = last()
  const told = system.map(({ text }) => text).join('')
  assert.match(told, /Read patterns with read_reference before you plan, add or change a question/)
  // The skill points to it too, and it may ask for it by name.
  assert.match(told, /references\/patterns\.md/)
  assert.ok(tools.find(({ name }) => name === 'read_reference').input_schema.properties.name.enum.includes('patterns'))
  const [patterns, equality] = resultsIn(last())
  assert.equal(patterns.is_error, false)
  assert.match(patterns.content, /^# GOV\.UK's patterns, in the app\n/)
  assert.equal(equality.is_error, false)
  assert.match(equality.content, /^# Equality questions\n/)
}))

test('it reaches no other prototype, whatever it asks for, and has no other tool', () => onPage(async (id, page) => {
  const other = fresh()
  const asked = [
    ['view_draft', { prototype: other }], ['view_draft', { id: other }],
    ['replace_text', { prototype: other, old: '"Home"', new: '"Taken"' }], ['replace_text', { id: other, old: '"Home"', new: '"Taken"' }],
    ['insert_lines', { prototype: other, after: 0, text: 'x' }], ['save_draft', { prototype: other }], ['restart_draft', { id: other }],
    ['show', { prototype: other, screen: 'home' }],
    ['list_prototypes', {}], ['send_message', { text: 'x' }], ['wait_for_message', {}], ['bash', { command: 'ls' }], ['toString', {}],
    ['view_draft', 'not an object'], ['view_draft', null], ['replace_text', []], ['replace_text', { old: 1, new: 2 }],
  ]
  script(using(...asked), says(`Sorry, ${SAID}`))
  await say(id, `Change my other one, ${SAID}`)
  await page.reply()
  assert.deepEqual(resultsIn(last()).map(({ is_error }) => is_error), asked.map(() => true), JSON.stringify(resultsIn(last()), null, 1))
  for (const prototype of [id, other]) assert.equal(await draftOf(prototype), PROTOTYPE)
}))

test('it hears what the designer says while it\'s working, after a tool\'s results, one turn at a time', () => onPage(async (id, page) => {
  const first = held(using(['view_draft', {}]))
  const end = held(says(`Blue, ${SAID}`))
  script(first.answer, end.answer, says(`And bigger, ${SAID}`))
  await say(id, `Make it green, ${SAID}`)
  await first.asked
  await say(id, `No, blue, ${SAID}`)
  await say(id, `Please, ${SAID}`)
  // It's asked once, whatever's said, until that's answered.
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(model.requests.length, 1)
  first.release()
  await end.asked
  assert.deepEqual(last().messages.at(-1).content.map(({ type, text }) => text ?? type), ['tool_result', `${WHILE_WORKING}\n\nNo, blue, ${SAID}`, `${WHILE_WORKING}\n\nPlease, ${SAID}`])

  // And while it's writing its reply: it goes on to that.
  const sent = await (await say(id, `And bigger, ${SAID}`)).json()
  end.release()
  assert.equal(await page.reply(2), `And bigger, ${SAID}`)
  assert.deepEqual(page.replies(), [`Blue, ${SAID}`, `And bigger, ${SAID}`])
  assert.equal(model.requests.length, 3)
  assert.equal(page.agent().delivered, sent.id)
}))

test('two designers\' conversations are apart, at the same time', () => onPage((adas, adasPage) => onPage(async (bobs, bobsPage) => {
  const both = { Ada: held(), Bob: held() }
  model.answer = async (body, before) => {
    const name = body.messages[0].content[0].text.split(' ')[0]
    if (before === 0) {
      await both[name].answer()
      return using(['replace_text', { old: '"Home"', new: `"${name}'s"` }])
    }
    return says(`Done for ${name}, ${SAID}`)
  }
  await say(adas, `Ada wants this, ${SAID}`)
  await say(bobs, `Bob wants this, ${SAID}`, bob)
  await both.Ada.asked
  await both.Bob.asked
  both.Bob.release()
  assert.equal(await bobsPage.reply(), `Done for Bob, ${SAID}`)
  assert.deepEqual(adasPage.replies(), [])
  both.Ada.release()
  assert.equal(await adasPage.reply(), `Done for Ada, ${SAID}`)
  assert.match(await draftOf(adas), /"Ada's"/)
  assert.match(await draftOf(bobs, bob), /"Bob's"/)
  for (const { body } of model.requests) assert.ok(!(JSON.stringify(body).includes('Ada wants') && JSON.stringify(body).includes('Bob wants')))
}, fresh(bob), bob)))

test('only the prototype\'s designer can ask it, or stop it: an admin only watches', () => onPage((id, page) => onPage(async (_, adminsPage) => {
  const working = held(says(`Done, ${SAID}`))
  script(working.answer)
  assert.deepEqual(adminsPage.events.find(({ event }) => event === 'talk')?.data ?? (await adminsPage.until(({ events }) => events.length > 0, 'anything'), adminsPage.events[0].data), { talk: false })
  for (const who of [admin, bob, null]) {
    assert.equal((await say(id, `Mine now, ${SAID}`, who)).status, 404)
    assert.equal((await stop(id, who)).status, 404)
  }
  assert.equal(model.requests.length, 0)

  await say(id, `Go, ${SAID}`)
  await working.asked
  for (const who of [admin, bob, null]) assert.equal((await stop(id, who)).status, 404)
  working.release()
  assert.equal(await page.reply(), `Done, ${SAID}`)
  assert.equal(await adminsPage.reply(), `Done, ${SAID}`)
}, id, admin)))

test('the designer can stop it: nothing more is done, and it can be asked again', () => onPage(async (id, page) => {
  assert.deepEqual(await (await stop(id)).json(), { stopped: false })
  const working = held(using(['replace_text', { old: '"Home"', new: '"Too late"' }]))
  script(using(['view_draft', {}]), working.answer, says(`Yes, ${SAID}`))
  await say(id, `Do a lot, ${SAID}`)
  await working.asked
  // Only from this site's own pages, as with a message.
  for (const origin of ['https://example.com', null]) assert.equal((await stop(id, ada, { origin })).status, 403)
  assert.equal((await fetch(`${running.base}/build/${id}/stop`, { headers: { Cookie: ada.cookie } })).status, 405)
  assert.equal(page.agent().working, true)

  assert.deepEqual(await (await stop(id)).json(), { stopped: true })
  assert.equal(await page.reply(), WHY.asked)
  working.release()
  assert.equal(await draftOf(id), PROTOTYPE)

  await say(id, `Still there, ${SAID}?`)
  assert.equal(await page.reply(2), `Yes, ${SAID}`)
  assert.deepEqual(last().messages.slice(-2).flatMap(({ content }) => content.map(({ text }) => text)), [WAS_STOPPED, `Still there, ${SAID}?`])
}))

test('signing out stops it, before it does anything more', async () => {
  const away = { email: ada.email, cookie: await signIn(running, ada.email) }
  await onPage(async (id, page) => {
    const working = held(using(['replace_text', { old: '"Home"', new: '"Too late"' }]))
    script(working.answer)
    await say(id, `Do a lot, ${SAID}`, away)
    await working.asked
    assert.equal((await post('/sign-out', away)).status, 303)
    working.release()
    // Another page of theirs, still signed in, hears why.
    assert.equal(await page.reply(), WHY.signedOut)
    assert.equal(await draftOf(id), PROTOTYPE)
    assert.equal(model.requests.length, 1)
  })
})

test('deleting the prototype stops it, and it says nothing', async () => {
  const id = fresh()
  const working = held(using(['save_draft', {}]))
  script(working.answer)
  await say(id, `Do a lot, ${SAID}`)
  await working.asked
  assert.equal((await post(`/account/prototypes/${id}/delete`, ada)).status, 303)
  working.release()
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(model.requests.length, 1)
  assert.equal((await say(id, `Hello, ${SAID}?`)).status, 404)
})

test('while an agent of the designer\'s is connected, it answers, and Claude doesn\'t', () => onPage(async (id, page) => {
  script(says(`Mine, ${SAID}`))
  await page.until(() => page.agent(), 'the page knowing')
  assert.equal(page.agent().answers, 'built-in')
  const waiting = api(`${id}/messages?wait=20`)
  await page.until(() => page.agent().listening, 'their agent listening')
  assert.equal(page.agent().answers, 'outside')
  await say(id, `Who's there, ${SAID}?`)
  assert.deepEqual((await (await waiting).json()).messages.map(({ text }) => text), [`Who's there, ${SAID}?`])
  // Their agent is working on it, so the next is for it too.
  await say(id, `And now, ${SAID}?`)
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(model.requests.length, 0)
  assert.equal(page.agent().answers, 'outside')
}))

test('it leaves the designer\'s message to an agent of theirs that\'s working, though not listening', () => onPage(async (id, page) => {
  script(says(`Mine, ${SAID}`))
  assert.equal((await api(`${id}/draft`)).status, 200)
  await page.until(() => page.agent()?.working, 'their agent working')
  assert.deepEqual([page.agent().listening, page.agent().answers], [false, 'outside'])
  await say(id, `Who's there, ${SAID}?`)
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(model.requests.length, 0)
  assert.deepEqual(page.replies(), [])
}))

// How the model can stop, and what the designer hears. After each, it can
// be asked again, and either goes on with the conversation or starts again.
for (const [what, answer, told, { goesOn = true } = {}] of [
  ['a reply in several blocks', { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: `One, ${SAID}` }, { type: 'text', text: 'Two' }] }, `One, ${SAID}\n\nTwo`],
  ['no reply', { stop_reason: 'end_turn', content: [] }, WHY.silent],
  ['an answer that\'s cut off, with half a tool in it', { ...using(['replace_text', { old: '"Home"', new: '"Hal' }]), stop_reason: 'max_tokens' }, WHY.tooLong],
  ['a refusal', { stop_reason: 'refusal', content: [], stop_details: { type: 'refusal', category: 'cyber' } }, WHY.refusal, { goesOn: false }],
  ['a refusal after a tool', { ...using(['replace_text', { old: '"Home"', new: '"No"' }]), stop_reason: 'refusal' }, WHY.refusal, { goesOn: false }],
  ['a reason it doesn\'t know, with a tool', { ...using(['replace_text', { old: '"Home"', new: '"No"' }]), stop_reason: 'pause_turn' }, WHY.unknown],
  ['a tool to use that isn\'t there', { stop_reason: 'tool_use', content: [{ type: 'text', text: SAID }] }, WHY.unknown],
]) {
  test(`the model stops with ${what}`, () => onPage(async (id, page) => {
    script(answer, says(`Again, ${SAID}`))
    await say(id, `Go, ${SAID}`)
    assert.equal(await page.reply(), told)
    assert.equal(await draftOf(id), PROTOTYPE, 'a tool in an answer that didn\'t end well was used')
    await say(id, `Carry on, ${SAID}`)
    assert.equal(await page.reply(2), `Again, ${SAID}`)
    assert.equal(last().messages[0].content[0].text, goesOn ? `Go, ${SAID}` : `Carry on, ${SAID}`)
  }))
}

const now = { 'retry-after': '0' }
for (const [what, answer, told, { asked = 1, goesOn = true } = {}] of [
  ['the role may not use it', { status: 403, error: 'AccessDeniedException' }, WHY.setUp],
  ['the credentials have expired', { status: 403, error: 'ExpiredTokenException' }, WHY.setUp],
  ['London doesn\'t have the model', { status: 404, error: 'ResourceNotFoundException' }, WHY.setUp],
  ['the request is refused', { status: 400, error: 'ValidationException:http://internal.amazon.com/coral/com.amazon.bedrock/' }, WHY.rejected, { goesOn: false }],
  ['it\'s asked too often', { status: 429, error: 'ThrottlingException', headers: now }, WHY.busy, { asked: 3 }],
  ['it\'s asked too often, said as AWS says it elsewhere', { status: 400, error: 'com.amazon.coral#ThrottlingException', headers: now }, WHY.busy, { asked: 3 }],
  ['it\'s asked too often, for a long time', { status: 429, error: 'ThrottlingException', headers: { 'retry-after': '3600' } }, WHY.busy],
  ['the account has reached its quota', { status: 400, error: 'ServiceQuotaExceededException', headers: now }, WHY.busy],
  ['the model isn\'t ready', { status: 429, error: 'ModelNotReadyException', headers: now }, WHY.unavailable, { asked: 3 }],
  ['the model took too long', { status: 408, error: 'ModelTimeoutException' }, WHY.timeout],
  ['the model failed', { status: 424, error: 'ModelErrorException', headers: now }, WHY.unavailable, { asked: 3 }],
  ['it\'s broken', { status: 500, error: 'InternalServerException', headers: now }, WHY.unavailable, { asked: 3 }],
  ['it\'s overloaded', { status: 529, error: 'overloaded_error', headers: now }, WHY.busy, { asked: 3 }],
  ['what comes back isn\'t JSON', { raw: '<html>' }, WHY.unavailable],
  ['what comes back isn\'t a message', { raw: '{"content":"no"}' }, WHY.unavailable],
]) {
  test(`the model can't be asked: ${what}`, () => onPage(async (id, page) => {
    script(...Array(asked).fill(answer), says(`Back, ${SAID}`))
    await say(id, `Go, ${SAID}`)
    assert.equal(await page.reply(), told)
    assert.equal(model.requests.length, asked)
    await say(id, `Carry on, ${SAID}`)
    assert.equal(await page.reply(2), `Back, ${SAID}`)
    assert.equal(last().messages[0].content[0].text, goesOn ? `Go, ${SAID}` : `Carry on, ${SAID}`)
  }))
}

test('it carries on by itself after being asked to wait a moment', () => onPage(async (id, page) => {
  script({ status: 529, error: 'overloaded_error', headers: now }, says(`Here, ${SAID}`))
  await say(id, `Go, ${SAID}`)
  assert.equal(await page.reply(), `Here, ${SAID}`)
  assert.equal(model.requests.length, 2)
}))

test('it takes no more than its steps at once, and can be told to go on', () => onPage(async (id, page) => {
  model.answer = () => using(['view_draft', { from: 1, to: 1 }])
  await say(id, `Go on for ever, ${SAID}`)
  assert.equal(await page.reply(), WHY.steps)
  assert.equal(model.requests.length, MAX_STEPS)
  script(says(`Done, ${SAID}`))
  await say(id, `carry on, ${SAID}`)
  assert.equal(await page.reply(2), `Done, ${SAID}`)
}))

test('it uses no more than its tokens on one prototype\'s conversation, and others go on', () => onPage(async (id, page) => {
  const most = { input_tokens: 1, cache_read_input_tokens: MAX_TOKENS - 3, cache_creation_input_tokens: 1, output_tokens: 1 }
  script({ ...using(['view_draft', {}]), usage: most }, says(`Never, ${SAID}`))
  await say(id, `Go, ${SAID}`)
  assert.equal(await page.reply(), WHY.tokens)
  await say(id, `Again, ${SAID}`)
  assert.equal(await page.reply(2), WHY.tokens)
  assert.equal(model.requests.length, 1)
  await onPage(async (another, anothersPage) => {
    script(says(`Here, ${SAID}`))
    await say(another, `Hello, ${SAID}`)
    assert.equal(await anothersPage.reply(), `Here, ${SAID}`)
  })
}))

test('someone who isn\'t on the list has a Build page with no such agent, even once an admin who is opens it', async () => {
  const id = fresh(cat)
  script(says(`Mine, ${SAID}`))
  await onPage(async (_, page) => {
    assert.equal((await say(id, `Anyone there, ${SAID}?`, cat)).status, 201)
    assert.equal((await stop(id, cat)).status, 404)
    await onPage(async (_, watching) => {
      assert.equal((await say(id, `Hello, ${SAID}`, admin)).status, 404)
      await page.until(() => page.agent() && watching.agent(), 'the pages knowing')
      // Just what the page is told without the agent: nothing says there's one.
      for (const each of [page, watching]) assert.deepEqual(each.agent(), { listening: false, working: false, delivered: 0 })
    }, id, admin)
    await new Promise(resolve => setTimeout(resolve, 200))
    assert.equal(model.requests.length, 0)
    assert.deepEqual(page.replies(), [])
  }, id, cat)
})

test('a reply longer than a message may be comes in several', () => onPage(async (id, page) => {
  const long = `${SAID} `.repeat(500).trim()
  script(says(long))
  await say(id, `Tell me everything, ${SAID}`)
  await page.until(() => page.replies().join(' ').length >= long.length, 'the whole reply')
  assert.ok(page.replies().length > 1)
  assert.equal(page.replies().join(' '), long)
}))

// After everything above but the log, as nobody can use it after this.
test('it uses no more than its tokens in a day, for everyone, and says so', () => onPage(async (id, page) => {
  // On conversations of their own, as each may use only so many.
  for (let used = 0; used < MAX_TOKENS_A_DAY; used += MAX_TOKENS) {
    script({ ...says(`Here, ${SAID}`), usage: { input_tokens: MAX_TOKENS } })
    await onPage(async (another, anothersPage) => {
      await say(another, `Go, ${SAID}`)
      const told = await anothersPage.reply()
      assert.ok([`Here, ${SAID}`, WHY.today].includes(told), told)
    })
  }
  const before = model.requests.length
  await say(id, `Go, ${SAID}`)
  assert.equal(await page.reply(), WHY.today)
  assert.equal(model.requests.length, before)
}))

// Last, so it sees what everything above logged.
test('it logs what it used, and never its credentials, or what was said', async () => {
  const lines = running.output().split('\n').filter(line => line.toLowerCase().includes('built-in agent'))
  const used = lines.filter(line => /^Built-in agent: \d+ tokens in, \d+ written to the cache, \d+ read from it, \d+ out\. \d+ tokens in this conversation, \d+ today$/.test(line))
  const waiting = lines.filter(line => line === 'The built-in agent was stopped while it waited for the model, whose answer is counted if it comes')
  const errors = lines.filter(line => /^The built-in agent couldn't ask the model: ([\w -]+|an answer that isn't a message)$/.test(line))
  assert.ok(used.length > 50)
  assert.ok(errors.length >= 11)
  assert.ok(waiting.length > 0)
  assert.deepEqual(lines.filter(line => !used.includes(line) && !errors.includes(line) && !waiting.includes(line)), [])
  assert.ok(used.some(line => /, [1-9]\d* read from it/.test(line)))
  assert.ok(errors.includes('The built-in agent couldn\'t ask the model: 403 AccessDeniedException test-request-id'))
  assert.ok(!running.output().includes(SAID))
  for (const secret of [SECRET, TOKEN]) assert.ok(!running.output().includes(secret))
})
