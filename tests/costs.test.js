// What the agent built in to the Build page has cost, in a designer's list of
// their prototypes, and for admins, and the limits on it, against the server as it's really run,
// with a fake of Amazon Bedrock (tests/helpers/model.js) that says what each
// answer used. Prices are the domain's own, so the sums here are worked by hand.
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { openStore, storePath } from '../src/adapters/sqlite.js'
import { MAX_AT_ONCE, WHY } from '../src/domain/built-in-agent.js'
import { whyNotAsk } from '../src/use-cases/spending.js'
import { MODEL, agentSettings, says, startModel, using } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { removeStore, signIn, startServer, testStore } from './helpers/run.js'

// In everything said here, so a test can find it's nowhere it shouldn't be.
const SAID = 'marmalade'
// $0.11 in, $0.055 written to the cache, $0.011 read from it, $0.044 out: $0.22.
const EACH_KIND = { input_tokens: 50_000, cache_creation_input_tokens: 20_000, cache_read_input_tokens: 100_000, output_tokens: 4_000 }
// $0.11, and nothing else: small, as these tests share a store, and so a designer's day.
const OUTPUT_ONLY = { output_tokens: 10_000 }

const stores = []
const ada = { email: 'ada@dsit.gov.uk' }
const bob = { email: 'bob@dsit.gov.uk' }
const admin = { email: 'admin@dsit.gov.uk' }
const cat = { email: 'cat@dsit.gov.uk' }
let model
let store
let running

/** A store of its own, for a test that mustn't see what others used. */
function newStore() {
  stores.push(testStore())
  return stores.at(-1)
}
const start = (name, more = {}) => startServer({ STORE: name, ROOT_ADMIN: admin.email, ...agentSettings(model), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '', ...more })
async function stopped(server) {
  server.stop()
  await server.exited
}

before(async () => {
  model = await startModel()
  store = newStore()
  running = await start(store)
  for (const who of [ada, bob, admin, cat]) who.cookie = await signIn(running, who.email)
})

after(async () => {
  await stopped(running)
  model.stop()
  stores.forEach(removeStore)
})

// The real API would have taken every request.
afterEach(() => assert.deepEqual(model.wrong.splice(0), []))

const PROTOTYPE = title => ({ version: '0', id: 'a', title, start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } })
const fresh = (title, who = ada, name = store) => startPrototype(name, who.email, PROTOTYPE(title))

/** The model answers with each of these in turn. A function is called, and may return a promise. */
function script(...answers) {
  model.answer = () => {
    const answer = answers.shift() ?? says('Nothing more was scripted')
    return typeof answer === 'function' ? answer() : answer
  }
}

const post = (path, who, body, server = running) => fetch(`${server.base}${path}`, {
  method: 'POST',
  redirect: 'manual',
  headers: { Origin: server.base, Cookie: who.cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body && JSON.stringify(body),
})
// Never the same twice, as the fake tells conversations apart by how each starts.
let said = 0
const say = (id, who = ada, server = running) => post(`/build/${id}/messages`, who, { text: `Go ${++said}, ${SAID}` }, server)

/** Says something on a prototype's Build page, and waits for the agent to finish. Returns the last thing it said. */
async function ask(id, who = ada, server = running) {
  const { id: sent } = await (await say(id, who, server)).json()
  return replyAfter(id, sent, who, server)
}

/** The agent's last word after the message `sent`, once it's finished, from the page's stream, which sends what's been said as it opens. */
async function replyAfter(id, sent, who = ada, server = running) {
  const late = AbortSignal.timeout(10_000)
  const response = await fetch(`${server.base}/build/${id}/events`, { headers: { Cookie: who.cookie }, signal: late })
  let text = ''
  let reply
  let working = true
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    text += chunk
    const blocks = text.split('\n\n')
    text = blocks.pop()
    for (const block of blocks) {
      const [, event, json] = block.match(/^event: (\w+)\n(?:id: .*\n)?data: (.*)$/m) ?? []
      const data = json && JSON.parse(json)
      if (event === 'message' && data.from === 'agent' && data.id > sent) reply = data.text
      if (event === 'agent') working = data.working
    }
    if (reply !== undefined && !working) return reply
  }
}

/** The last of each event a Build page's stream sends as it opens, up to what the agent's doing, by its name. */
async function eventsOf(id, who, server) {
  const response = await fetch(`${server.base}/build/${id}/events`, { headers: { Cookie: who.cookie }, signal: AbortSignal.timeout(10_000) })
  let text = ''
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    text += chunk
    const events = Object.fromEntries([...text.matchAll(/^event: (\w+)\n(?:id: .*\n)?data: (.*)$/gm)].map(([, event, json]) => [event, JSON.parse(json)]))
    if (events.agent && events.cost) return events
  }
}

const get = (path, who, server = running) => fetch(`${server.base}${path}`, { redirect: 'manual', headers: who ? { Cookie: who.cookie } : {} })
const page = async (path, who, server = running) => {
  const response = await get(path, who, server)
  assert.equal(response.status, 200, path)
  return response.text()
}

/** A page's table: its columns' headings, and each row's cells' text, by the row's id. */
function table(html) {
  const cells = row => [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(([, cell]) => cell.replace(/<[^>]+>/g, '').replace(/&#39;/g, '\'').replace(/\s+/g, ' ').trim())
  const [, head = '', body = ''] = html.match(/<thead[^>]*>([\s\S]*?)<\/thead>\s*<tbody[^>]*>([\s\S]*?)<\/tbody>/) ?? []
  return { headings: cells(head), rows: Object.fromEntries([...body.matchAll(/<tr class="govuk-table__row" id="([^"]+)">([\s\S]*?)<\/tr>/g)].map(([, id, row]) => [id, cells(row)])) }
}

/** What a page's table says each prototype has cost, by its id. */
function costsIn(html) {
  const { headings, rows } = table(html)
  const column = headings.indexOf('Cost estimate')
  assert.notEqual(column, -1, `no column for cost, only ${headings}`)
  return Object.fromEntries(Object.entries(rows).map(([id, cells]) => [id, cells[column]]))
}

/** What each of a designer's prototypes has cost, in their list of them, by its id. */
const listed = async (who = ada, server = running) => costsIn(await page('/account/prototypes/', who, server))
const costOn = async (id, who, server) => (await listed(who, server))[id]
/** Waits for the list to say this prototype cost this. */
async function costBecomes(id, words) {
  for (let tries = 0; tries < 100 && await costOn(id) !== words; tries++) await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(await costOn(id), words)
}

/** What an admin sees: what costs says of this month, and each prototype's cost, by its id, from all prototypes. */
async function adminSees(server = running) {
  const html = await page('/account/costs/', admin, server)
  return { month: html.match(/<p class="govuk-body-l">\w+ \d{4} so far: ([^<]*)<\/p>/)?.[1], costs: costsIn(await page('/account/all-prototypes/', admin, server)) }
}

test('a designer\'s list says what Claude has cost on each prototype, of every kind of token, and that none\'s recorded until it has', async () => {
  const id = fresh('Fishing licence')
  const other = fresh('Untouched')
  assert.deepEqual(table(await page('/account/prototypes/', ada)).headings, ['Prototype', 'Last saved', 'Cost estimate', 'Actions'])
  assert.equal(await costOn(id), 'None recorded')
  script({ ...using(['view_draft', {}]), usage: EACH_KIND }, { ...says('Done'), usage: EACH_KIND })
  assert.equal(await ask(id), 'Done')
  const costs = await listed()
  assert.deepEqual([costs[id], costs[other]], ['$0.44', 'None recorded'])
  // Less than a cent isn't nothing.
  script({ ...says('Done'), usage: { output_tokens: 1 } })
  await ask(other)
  assert.equal(await costOn(other), 'Less than $0.01')
})

test('a prototype\'s own page says nothing of what it\'s cost, to its designer or an admin', async () => {
  const id = fresh('Only in the list')
  script({ ...says('Done'), usage: OUTPUT_ONLY })
  await ask(id)
  assert.equal(await costOn(id), '$0.11')
  for (const who of [ada, admin]) assert.doesNotMatch(await page(`/account/prototypes/${id}`, who), /cost|Claude|token|\$/i, who.email)
})

test('without a model, a designer\'s list has no such column, and says nothing of Claude, unless it\'s been used on a prototype in it', async () => {
  const id = fresh('Without it', cat)
  const used = fresh('Used before', cat)
  const server = await start(store, { AGENT_MODEL: '' })
  try {
    const without = async () => {
      const html = await page('/account/prototypes/', cat, server)
      assert.deepEqual(table(html).headings, ['Prototype', 'Last saved', 'Actions'])
      assert.doesNotMatch(html, /cost|estimate|Claude|token|None recorded/i)
    }
    await without()

    // As when it had a model, and hasn't now.
    const file = openStore(storePath(store))
    file.addUsage({ prototype: used, day: '2026-01-31', model: MODEL, input: 0, cacheWrite: 0, cacheRead: 0, output: 300_000 })
    file.close()
    assert.deepEqual(await listed(cat, server), { [id]: 'None recorded', [used]: '$3.30' })

    assert.equal((await post(`/account/prototypes/${used}/delete`, cat, undefined, server)).status, 303)
    await without()
  } finally {
    await stopped(server)
  }
})

test('a designer\'s list never has another\'s costs, even an admin\'s own list', async () => {
  const [bobs, admins] = [fresh('Bob\'s dear one', bob), fresh('The admin\'s own', admin)]
  // $8.55.
  script({ ...says('Done'), usage: { output_tokens: 777_000 } })
  await ask(bobs, bob)
  assert.equal(await costOn(bobs, bob), '$8.55')
  const adas = await page('/account/prototypes/', ada)
  assert.ok(!adas.includes(bobs) && !adas.includes('7.77'))
  const own = table(await page('/account/prototypes/', admin))
  assert.deepEqual([Object.keys(own.rows), own.headings], [[admins], ['Prototype', 'Last saved', 'Cost estimate', 'Actions']])
  assert.equal(own.rows[admins][2], 'None recorded')
})

test('someone else can\'t see what a prototype cost, or that it did', async () => {
  const id = fresh('Ada\'s own')
  script({ ...says('Done'), usage: OUTPUT_ONLY })
  await ask(id)
  const theirs = await get(`/account/prototypes/${id}`, bob)
  const nothing = await get('/account/prototypes/paaaaaaaaaaaaaaaaaaaa', bob)
  assert.deepEqual([theirs.status, nothing.status], [404, 404])
  assert.equal(await theirs.text(), await nothing.text())
  assert.equal((await get(`/account/prototypes/${id}`)).status, 303)
  for (const who of [ada, bob]) assert.equal((await get('/account/all-prototypes/', who)).status, 404)
  // An admin can, with every designer's.
  assert.equal((await adminSees()).costs[id], '$0.11')
})

test('an answer that\'s then discarded is counted too, as it\'s paid for', async () => {
  for (const [what, answer, told] of [
    ['refused', { stop_reason: 'refusal', content: [] }, WHY.refusal],
    ['cut off', { ...using(['view_draft', {}]), stop_reason: 'max_tokens' }, WHY.tooLong],
    ['empty', { stop_reason: 'end_turn', content: [] }, WHY.silent],
    ['unknown', { ...using(['view_draft', {}]), stop_reason: 'pause_turn' }, WHY.unknown],
  ]) {
    const id = fresh(what)
    script({ ...answer, usage: OUTPUT_ONLY })
    assert.equal(await ask(id), told)
    assert.equal(await costOn(id), '$0.11', what)
  }
})

test('an answer that comes after the designer stops it is still counted, though it isn\'t used', async () => {
  const id = fresh('Stopped')
  let release
  const asked = new Promise(arrived => script(() => new Promise(resolve => {
    release = () => resolve({ ...using(['replace_text', { old: '"Home"', new: '"Too late"' }]), usage: OUTPUT_ONLY })
    arrived()
  })))
  const { id: sent } = await (await say(id)).json()
  await asked
  assert.deepEqual(await (await post(`/build/${id}/stop`, ada)).json(), { stopped: true })
  // It's told at once, without waiting for the answer.
  assert.equal(await replyAfter(id, sent), WHY.asked)
  assert.equal(await costOn(id), 'None recorded')
  release()
  await costBecomes(id, '$0.11')
  assert.doesNotMatch(await (await get(`/build/${id}/draft`, ada)).text(), /Too late/)
})

test('a new conversation adds to what a prototype has cost: it doesn\'t start it again', async () => {
  const id = fresh('Two conversations')
  // A refusal makes it forget the conversation.
  script({ stop_reason: 'refusal', content: [], usage: OUTPUT_ONLY }, { ...says('Hello again'), usage: OUTPUT_ONLY })
  await ask(id)
  assert.equal(await ask(id), 'Hello again')
  assert.equal(model.requests.at(-1).body.messages.length, 1, 'it went on with the last conversation')
  assert.equal(await costOn(id), '$0.22')
})

test('an admin sees what each prototype cost, deleted ones too, and what this month has, for everyone', async () => {
  const name = newStore()
  const server = await start(name)
  try {
    const cookies = [ada.cookie, bob.cookie, admin.cookie]
    try {
      for (const who of [ada, bob, admin]) who.cookie = await signIn(server, who.email)
      const [adas, bobs, unused, old] = [fresh('Ada\'s', ada, name), fresh('Bob\'s', bob, name), fresh('Unused', ada, name), fresh('Old', ada, name)]
      assert.deepEqual(await adminSees(server), { month: 'None recorded of the $500 limit', costs: { [adas]: 'None recorded', [bobs]: 'None recorded', [unused]: 'None recorded', [old]: 'None recorded' } })

      script({ ...says('Done'), usage: EACH_KIND }, { ...says('Done'), usage: OUTPUT_ONLY })
      await ask(adas, ada, server)
      await ask(bobs, bob, server)
      // Long before this month, so it's in its prototype's cost, and not in the month's.
      const file = openStore(storePath(name))
      file.addUsage({ prototype: old, day: '2026-01-31', model: MODEL, input: 0, cacheWrite: 0, cacheRead: 0, output: 500_000 })
      file.close()
      assert.equal((await post(`/account/prototypes/${bobs}/delete`, bob, undefined, server)).status, 303)

      const all = { month: '$0.33 of the $500 limit', costs: { [adas]: '$0.22', [bobs]: '$0.11', [unused]: 'None recorded', [old]: '$5.50' } }
      assert.deepEqual(await adminSees(server), all)
    } finally {
      [ada.cookie, bob.cookie, admin.cookie] = cookies
    }
  } finally {
    await stopped(server)
  }
})

test('tokens of a model with no price are said, never left out or counted as nothing', async () => {
  const id = fresh('No price')
  const file = openStore(storePath(store))
  const usage = { prototype: id, day: '2026-01-31', model: 'anthropic.claude-not-real', input: 1_000, cacheWrite: 200, cacheRead: 30, output: 4 }
  file.addUsage(usage)
  assert.equal(await costOn(id), '1,234 tokens with no price')
  assert.equal((await adminSees()).costs[id], '1,234 tokens with no price')
  file.addUsage({ ...usage, model: MODEL, input: 0, cacheWrite: 0, cacheRead: 0, output: 10_000 })
  file.close()
  assert.equal(await costOn(id), '$0.11 plus 1,234 tokens with no price')
  assert.equal((await adminSees()).costs[id], '$0.11 plus 1,234 tokens with no price')
})

/**
 * Runs a test with a server and store of its own, as the limits are on all a
 * designer uses in a day, and everyone in a month. `its.server` is the
 * server, which `its.restart()` replaces, and `its.name` its store.
 */
async function onItsOwn(run, more) {
  const everyone = [ada, bob, admin]
  const cookies = everyone.map(({ cookie }) => cookie)
  const name = newStore()
  const its = { name, server: await start(name, more), restart: async () => { await stopped(its.server); its.server = await start(name, more) } }
  try {
    for (const who of everyone) who.cookie = await signIn(its.server, who.email)
    await run(its)
  } finally {
    everyone.forEach((who, index) => { who.cookie = cookies[index] })
    await stopped(its.server)
  }
}

const DAY = 24 * 60 * 60 * 1000
const dayFromNow = days => new Date(Date.now() + days * DAY).toISOString().slice(0, 10)
/** The last day of last month, by UTC. */
const LAST_MONTH = () => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 0)).toISOString().slice(0, 10)

/** Counts tokens written by a model on a prototype, straight into the store: today, unless it's another day. */
function use(name, prototype, output, { day = dayFromNow(0), model = MODEL } = {}) {
  const file = openStore(storePath(name))
  file.addUsage({ prototype, day, model, input: 0, cacheWrite: 0, cacheRead: 0, output })
  file.close()
}
// At $11 a million: the last token under $5, and under $500, and the next.
const [UNDER_5, OVER_5] = [454_545, 454_546]
const [UNDER_500, OVER_500] = [45_454_545, 45_454_546]

/** What the agent says to a message, and how many times the model was asked for it. */
async function told(id, who, { server }) {
  const before = model.requests.length
  const reply = await ask(id, who, server)
  return [reply, model.requests.length - before]
}

test('each designer may use $5 in a day, on all their prototypes, deleted ones too, and another designer carries on', () => onItsOwn(async its => {
  const [one, two, gone] = [fresh('One', ada, its.name), fresh('Two', ada, its.name), fresh('Gone', ada, its.name)]
  const bobs = fresh('Bob\'s', bob, its.name)
  use(its.name, one, OVER_5, { day: dayFromNow(-1) })
  use(its.name, one, 54_545)
  use(its.name, gone, 400_000)
  assert.equal((await post(`/account/prototypes/${gone}/delete`, ada, undefined, its.server)).status, 303)
  script(says('Under it'), says('Bob\'s answer'))
  // Under it by a part of a cent, so it's asked, and that takes it past.
  assert.deepEqual(await told(one, ada, its), ['Under it', 1])
  for (const id of [one, two, two]) assert.deepEqual(await told(id, ada, its), [WHY.today(5), 0])
  assert.deepEqual(await told(bobs, bob, its), ['Bob\'s answer', 1])
}))

test('everyone together may use $500 in a month, deleted prototypes too, and then nobody can', () => onItsOwn(async its => {
  const [adas, bobs, gone] = [fresh('Ada\'s', ada, its.name), fresh('Bob\'s', bob, its.name), fresh('Gone', bob, its.name)]
  use(its.name, bobs, OVER_500, { day: LAST_MONTH() })
  use(its.name, gone, UNDER_500)
  assert.equal((await post(`/account/prototypes/${gone}/delete`, bob, undefined, its.server)).status, 303)
  script(says('Under it'))
  // Bob has had far more than his day's.
  assert.deepEqual(await told(bobs, bob, its), [WHY.today(5), 0])
  assert.deepEqual(await told(adas, ada, its), ['Under it', 1])
  // And the month's is what he's told of, as tomorrow is too soon.
  for (const [id, who] of [[adas, ada], [bobs, bob], [adas, ada]]) assert.deepEqual(await told(id, who, its), [WHY.month(500), 0])
}))

test('clearing the chat, or restarting the server, starts neither limit again', () => onItsOwn(async its => {
  const [adas, bobs] = [fresh('Ada\'s', ada, its.name), fresh('Bob\'s', bob, its.name)]
  const clear = async (id, who) => assert.equal((await post(`/build/${id}/clear`, who, undefined, its.server)).status, 200)
  use(its.name, adas, OVER_5)
  assert.deepEqual(await told(adas, ada, its), [WHY.today(5), 0])
  await clear(adas, ada)
  assert.deepEqual(await told(adas, ada, its), [WHY.today(5), 0])
  await its.restart()
  assert.deepEqual(await told(adas, ada, its), [WHY.today(5), 0])
  use(its.name, adas, OVER_500)
  assert.deepEqual(await told(bobs, bob, its), [WHY.month(500), 0])
  await clear(bobs, bob)
  await its.restart()
  assert.deepEqual(await told(bobs, bob, its), [WHY.month(500), 0])
}))

test('a limit reached part-way through its work stops it there, and what it changed is in the draft', () => onItsOwn(async its => {
  for (const [who, output, why] of [[ada, OVER_5, WHY.today(5)], [bob, OVER_500, WHY.month(500)]]) {
    const id = fresh('Part-way', who, its.name)
    script({ ...using(['replace_text', { old: '"Home"', new: '"Changed"' }]), usage: { output_tokens: output } })
    assert.deepEqual(await told(id, who, its), [why, 1])
    assert.match(await (await get(`/build/${id}/draft`, who, its.server)).text(), /"Changed"/)
  }
}))

test('a model with no price is never asked, as nobody could say what it costs', () => onItsOwn(async its => {
  const id = fresh('No price', ada, its.name)
  assert.deepEqual(await told(id, ada, its), [WHY.noPrice, 0])
  assert.match(its.server.output(), /anthropic\.claude-not-real has no price/)
}, { AGENT_MODEL: 'anthropic.claude-not-real' }))

test('nor is one with a price, in a month when another without one has been used', () => onItsOwn(async its => {
  const [id, bobs] = [fresh('Priced', ada, its.name), fresh('Not', bob, its.name)]
  use(its.name, bobs, 1, { day: LAST_MONTH(), model: 'anthropic.claude-not-real' })
  script(says('Last month\'s doesn\'t matter'))
  assert.deepEqual(await told(id, ada, its), ['Last month\'s doesn\'t matter', 1])
  use(its.name, bobs, 1, { model: 'anthropic.claude-not-real' })
  assert.deepEqual(await told(id, ada, its), [WHY.noPrice, 0])
}))

test('if the store can\'t keep a count, the designer gets that answer, nothing more is asked until it can, and then none is missing', () => onItsOwn(async its => {
  const [id, other] = [fresh('Not kept', ada, its.name), fresh('Another', ada, its.name)]
  // Something else is writing to the store when each answer comes.
  const writing = new DatabaseSync(storePath(its.name))
  const line = async () => (await eventsOf(id, ada, its.server)).cost.text
  const locked = answer => () => { writing.exec('BEGIN IMMEDIATE'); return answer }
  try {
    script(locked({ ...says('Still here'), usage: { ...OUTPUT_ONLY, input_tokens: 4321 } }))
    assert.deepEqual(await told(id, ada, its), ['Still here', 1])
    assert.equal(await costOn(id, ada, its.server), 'None recorded')
    assert.equal(await line(), 'Estimated cost: not known')
    writing.exec('ROLLBACK')

    // Part-way through its work, this time. It's stopped, and says why.
    script(locked({ ...using(['view_draft', {}]), usage: OUTPUT_ONLY }), says('It went on, not counting'))
    assert.deepEqual(await told(other, ada, its), [WHY.uncounted, 1])
    writing.exec('ROLLBACK')
  } finally {
    if (writing.isTransaction) writing.exec('ROLLBACK')
    writing.close()
  }
  script({ ...says('Counting again'), usage: OUTPUT_ONLY })
  assert.deepEqual(await told(other, ada, its), ['Counting again', 1])
  assert.deepEqual(await listed(ada, its.server), { [id]: '$0.12', [other]: '$0.22' })
  assert.equal(await line(), 'Estimated cost: $0.12')
  const lines = its.server.output().split('\n')
  assert.ok(lines.includes('The built-in agent couldn\'t keep the count of these tokens. It asks the model nothing more until it can: database is locked'))
  assert.ok(lines.some(line => /^Built-in agent: 4321 tokens in, 0 written to the cache, 0 read from it, 10000 out\. \d+ tokens in this conversation$/.test(line)))
}))

test('an answer that doesn\'t say what it used isn\'t used, as it couldn\'t be counted', () => onItsOwn(async its => {
  const id = fresh('Not said', ada, its.name)
  for (const usage of [null, { output_tokens: null }]) {
    script({ ...using(['replace_text', { old: '"Home"', new: '"Not counted"' }]), usage })
    assert.deepEqual(await told(id, ada, its), [WHY.unavailable, 1])
  }
  assert.doesNotMatch(await (await get(`/build/${id}/draft`, ada, its.server)).text(), /Not counted/)
  assert.match(its.server.output(), /couldn't ask the model: an answer that doesn't say what it used/)
}))

test('no more than three requests for a designer are under way at once, stopped ones too, as none is counted until it\'s answered', () => onItsOwn(async its => {
  const id = fresh('Stopped again and again', ada, its.name)
  const releases = []
  let arrived
  model.answer = () => new Promise(resolve => { releases.push(() => resolve({ ...says('Too late'), usage: OUTPUT_ONLY })); arrived() })
  for (let asked = 0; asked < MAX_AT_ONCE; asked++) {
    const arriving = new Promise(resolve => { arrived = resolve })
    const { id: sent } = await (await say(id, ada, its.server)).json()
    await arriving
    assert.deepEqual(await (await post(`/build/${id}/stop`, ada, undefined, its.server)).json(), { stopped: true })
    assert.equal(await replyAfter(id, sent, ada, its.server), WHY.asked)
  }
  assert.deepEqual(await told(id, ada, its), [WHY.atOnce, 0])
  const bobs = fresh('Bob\'s', bob, its.name)
  script(says('Bob\'s answer'))
  assert.deepEqual(await told(bobs, bob, its), ['Bob\'s answer', 1])
  releases.forEach(release => release())
  for (let tries = 0; tries < 100 && await costOn(id, ada, its.server) !== '$0.33'; tries++) await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(await costOn(id, ada, its.server), '$0.33')
  script(says('Room again'))
  assert.deepEqual(await told(id, ada, its), ['Room again', 1])
}))

test('an admin is warned, on costs, at 80% of the month\'s limit and when it\'s reached, and nobody else is', () => onItsOwn(async its => {
  const id = fresh('Dear', ada, its.name)
  const warned = async () => (await page('/account/costs/', admin, its.server)).match(/govuk-warning-text__text">\s*<span[^>]*>Warning<\/span>\s*([^<]*?)\s*</)?.[1]
  // $399.99, then $400.
  use(its.name, id, 36_363_636)
  assert.equal(await warned(), undefined)
  assert.equal((await adminSees(its.server)).month, '$400.00 of the $500 limit')
  use(its.name, id, 1)
  assert.match(await warned(), /80%.*\$500/)
  use(its.name, id, UNDER_500 - 36_363_637)
  assert.match(await warned(), /80%.*\$500/)
  use(its.name, id, 1)
  assert.match(await warned(), /\$500.*stopped.*everyone.*1st/)
  assert.doesNotMatch(await page('/account/prototypes/', ada, its.server), /\$500(?!\.)|80%|this month/)
  assert.equal((await get('/account/costs/', ada, its.server)).status, 404)
  // It's stopped for everyone too, if what it's cost can't be known.
  use(its.name, id, 1, { model: 'anthropic.claude-not-real' })
  assert.match(await warned(), /no price.*stopped.*everyone/)
}))

test('a new day and a new month start at midnight, by UTC', () => {
  const store = openStore(storePath(newStore()))
  const today = { id: store.addDesigner({ email: ada.email, createdAt: '2026-12-01T00:00:00.000Z' }).id }
  const why = now => whyNotAsk(today, { store, model: MODEL, uncounted: [], underWay: new Set(), now: () => now, logError: () => {} })?.why
  store.addPrototype({ id: 'paaaaaaaaaaaaaaaaaaaa', designer: today.id, createdAt: '2026-12-01T00:00:00.000Z' })
  const used = { prototype: 'paaaaaaaaaaaaaaaaaaaa', model: MODEL, input: 0, cacheWrite: 0, cacheRead: 0 }
  store.addUsage({ ...used, day: '2026-12-30', output: OVER_5 })
  assert.deepEqual(['2026-12-29T23:59:59.999Z', '2026-12-30T00:00:00.000Z', '2026-12-30T23:59:59.999Z', '2026-12-31T00:00:00.000Z'].map(why), [undefined, 'today', 'today', undefined])
  store.addUsage({ ...used, day: '2026-12-01', output: OVER_500 })
  assert.deepEqual(['2026-11-30T23:59:59.999Z', '2026-12-01T00:00:00.000Z', '2026-12-31T23:59:59.999Z', '2027-01-01T00:00:00.000Z'].map(why), [undefined, 'month', 'month', undefined])
  store.close()
})

test('if the store can\'t say what\'s been used, the model isn\'t asked', () => {
  const logged = []
  const works = { person: () => ({ id: 1, email: ada.email, role: 'designer', budget: 5, claude: 'on', signIn: 'on' }), usageBetween: () => [], usageOn: () => [], monthLimit: () => 500 }
  const why = more => whyNotAsk({ id: 1 }, { store: { ...works, ...more }, model: MODEL, uncounted: [], underWay: new Set(), now: () => '2026-12-30T12:00:00.000Z', logError: line => logged.push(line) })?.why
  assert.equal(why({}), undefined)
  // Nor if it can't say what they may use.
  for (const name of Object.keys(works)) assert.equal(why({ [name]: () => { throw new Error(SAID) } }), 'uncounted', name)
  assert.equal(logged.length, 4)
  for (const line of logged) assert.ok(!line.includes(SAID))
  for (const more of [{ monthLimit: () => undefined }, { monthLimit: () => 'lots' }, { monthLimit: () => -1 }, { person: () => undefined }, ...['5', null, -5, 1.5].map(budget => ({ person: () => ({ ...works.person(), budget }) }))]) assert.equal(why(more), 'noLimit')
  // Anything but on is off.
  for (const claude of ['off', null, 'ON', 1]) assert.equal(why({ person: () => ({ ...works.person(), claude }) }), 'claudeOff')
})

test('nothing logged says whose prototype it was, which, or what was said', () => {
  const logged = running.output().split('\n').filter(line => /built-in agent/i.test(line))
  assert.ok(logged.length > 5)
  for (const line of logged) assert.doesNotMatch(line, /@|\bp[a-z2-7]{20}\b/)
  assert.ok(!running.output().includes(SAID))
})
