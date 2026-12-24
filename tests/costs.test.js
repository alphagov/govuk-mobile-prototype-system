// What the agent built in to the Build page has cost, in a designer's list of
// their prototypes, and for admins, against the server as it's really run,
// with a fake of Amazon Bedrock (tests/helpers/model.js) that says what each
// answer used. Prices are the domain's own, so the sums here are worked by hand.
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { openStore, storePath } from '../src/adapters/sqlite.js'
import { MAX_TOKENS_A_DAY, WHY } from '../src/domain/built-in-agent.js'
import { MODEL, agentSettings, says, startModel, using } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { removeStore, signIn, startServer, testStore } from './helpers/run.js'

// In everything said here, so a test can find it's nowhere it shouldn't be.
const SAID = 'marmalade'
// $0.22 in, $0.55 written to the cache, $0.11 read from it, $0.66 out: $1.54.
const EACH_KIND = { input_tokens: 100_000, cache_creation_input_tokens: 200_000, cache_read_input_tokens: 1_000_000, output_tokens: 60_000 }
// $1.10, and nothing else.
const OUTPUT_ONLY = { output_tokens: 100_000 }

const stores = []
const ada = { email: 'ada@dsit.gov.uk' }
const bob = { email: 'bob@dsit.gov.uk' }
const admin = { email: 'admin@dsit.gov.uk' }
// Not on the list of those who have the agent, as the admin isn't.
const cat = { email: 'cat@dsit.gov.uk' }
let model
let store
let running

/** A store of its own, for a test that mustn't see what others used. */
function newStore() {
  stores.push(testStore())
  return stores.at(-1)
}
const start = name => startServer({ STORE: name, ADMINS: admin.email, ...agentSettings(model, `${ada.email},${bob.email}`), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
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

/** All prototypes, as an admin sees it: what it says of this month, and each prototype's cost, by its id. */
async function adminSees(server = running) {
  const html = await page('/account/all-prototypes/', admin, server)
  return { month: html.match(/<p class="govuk-body">(Claude's estimated cost [^<]*)<\/p>/)?.[1], costs: costsIn(html) }
}

test('a designer\'s list says what Claude has cost on each prototype, of every kind of token, and that none\'s recorded until it has', async () => {
  const id = fresh('Fishing licence')
  const other = fresh('Untouched')
  assert.deepEqual(table(await page('/account/prototypes/', ada)).headings, ['Prototype', 'Last saved', 'Cost estimate', 'Actions'])
  assert.equal(await costOn(id), 'None recorded')
  script({ ...using(['view_draft', {}]), usage: EACH_KIND }, { ...says('Done'), usage: EACH_KIND })
  assert.equal(await ask(id), 'Done')
  const costs = await listed()
  assert.deepEqual([costs[id], costs[other]], ['$3.08', 'None recorded'])
  // Less than a cent isn't nothing.
  script({ ...says('Done'), usage: { output_tokens: 1 } })
  await ask(other)
  assert.equal(await costOn(other), 'Less than $0.01')
})

test('a prototype\'s own page says nothing of what it\'s cost, to its designer or an admin', async () => {
  const id = fresh('Only in the list')
  script({ ...says('Done'), usage: OUTPUT_ONLY })
  await ask(id)
  assert.equal(await costOn(id), '$1.10')
  for (const who of [ada, admin]) assert.doesNotMatch(await page(`/account/prototypes/${id}`, who), /cost|Claude|token|\$/i, who.email)
})

test('a designer without the agent has no such column, and hears nothing of Claude, unless it\'s been used on a prototype in their list', async () => {
  const id = fresh('Without it', cat)
  const used = fresh('Used before', cat)
  const without = async () => {
    const html = await page('/account/prototypes/', cat)
    assert.deepEqual(table(html).headings, ['Prototype', 'Last saved', 'Actions'])
    assert.doesNotMatch(html, /cost|estimate|Claude|token|None recorded/i)
  }
  await without()

  // As when they're taken off the list of those who have it.
  const file = openStore(storePath(store))
  file.addUsage({ prototype: used, day: '2026-01-31', model: MODEL, input: 0, cacheWrite: 0, cacheRead: 0, output: 300_000 })
  file.close()
  assert.deepEqual(await listed(cat), { [id]: 'None recorded', [used]: '$3.30' })

  assert.equal((await post(`/account/prototypes/${used}/delete`, cat)).status, 303)
  await without()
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
  assert.deepEqual([Object.keys(own.rows), own.headings], [[admins], ['Prototype', 'Last saved', 'Actions']])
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
  assert.equal((await adminSees()).costs[id], '$1.10')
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
    assert.equal(await costOn(id), '$1.10', what)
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
  await costBecomes(id, '$1.10')
  assert.doesNotMatch(await (await get(`/build/${id}/draft`, ada)).text(), /Too late/)
})

test('a new conversation adds to what a prototype has cost: it doesn\'t start it again', async () => {
  const id = fresh('Two conversations')
  // A refusal makes it forget the conversation.
  script({ stop_reason: 'refusal', content: [], usage: OUTPUT_ONLY }, { ...says('Hello again'), usage: OUTPUT_ONLY })
  await ask(id)
  assert.equal(await ask(id), 'Hello again')
  assert.equal(model.requests.at(-1).body.messages.length, 1, 'it went on with the last conversation')
  assert.equal(await costOn(id), '$2.20')
})

test('if what an answer used can\'t be kept, the designer still gets it, and the log says so, with its tokens', async () => {
  const id = fresh('Not kept')
  // Something else is writing to the store when the answer comes.
  const writing = new DatabaseSync(storePath(store))
  script(() => { writing.exec('BEGIN IMMEDIATE'); return { ...says('Still here'), usage: { ...OUTPUT_ONLY, input_tokens: 4321 } } })
  try {
    assert.equal(await ask(id), 'Still here')
  } finally {
    writing.exec('ROLLBACK')
    writing.close()
  }
  assert.equal(await costOn(id), 'None recorded')
  const lines = running.output().split('\n')
  assert.ok(lines.includes('The built-in agent couldn\'t keep the count of these tokens, so they\'re missing from costs and the daily limit: database is locked'))
  assert.ok(lines.some(line => /^Built-in agent: 4321 tokens in, 0 written to the cache, 0 read from it, 100000 out\. \d+ tokens in this conversation$/.test(line)))
})

test('an admin sees what each prototype cost, deleted ones too, and what this month has, for everyone', async () => {
  const name = newStore()
  const server = await start(name)
  try {
    const cookies = [ada.cookie, bob.cookie, admin.cookie]
    try {
      for (const who of [ada, bob, admin]) who.cookie = await signIn(server, who.email)
      const [adas, bobs, unused, old] = [fresh('Ada\'s', ada, name), fresh('Bob\'s', bob, name), fresh('Unused', ada, name), fresh('Old', ada, name)]
      assert.deepEqual(await adminSees(server), { month: 'Claude\'s estimated cost this month, for everyone: None recorded', costs: { [adas]: 'None recorded', [bobs]: 'None recorded', [unused]: 'None recorded', [old]: 'None recorded' } })

      script({ ...says('Done'), usage: EACH_KIND }, { ...says('Done'), usage: OUTPUT_ONLY })
      await ask(adas, ada, server)
      await ask(bobs, bob, server)
      // Long before this month, so it's in its prototype's cost, and not in the month's.
      const file = openStore(storePath(name))
      file.addUsage({ prototype: old, day: '2026-01-31', model: MODEL, input: 0, cacheWrite: 0, cacheRead: 0, output: 500_000 })
      file.close()
      assert.equal((await post(`/account/prototypes/${bobs}/delete`, bob, undefined, server)).status, 303)

      const all = { month: 'Claude\'s estimated cost this month, for everyone: $2.64', costs: { [adas]: '$1.54', [bobs]: '$1.10', [unused]: 'None recorded', [old]: '$5.50' } }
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
  file.addUsage({ ...usage, model: MODEL, input: 0, cacheWrite: 0, cacheRead: 0, output: 100_000 })
  file.close()
  assert.equal(await costOn(id), '$1.10 plus 1,234 tokens with no price')
  assert.equal((await adminSees()).costs[id], '$1.10 plus 1,234 tokens with no price')
})

test('what\'s been used is kept when the server restarts, and so is the day\'s limit', async () => {
  const name = newStore()
  const cookie = ada.cookie
  let server = await start(name)
  try {
    ada.cookie = await signIn(server, ada.email)
    const id = fresh('Before the restart', ada, name)
    // Read from the cache: $5.50.
    script({ ...says('Done'), usage: { cache_read_input_tokens: MAX_TOKENS_A_DAY } })
    assert.equal(await ask(id, ada, server), 'Done')
    await stopped(server)
    server = await start(name)

    assert.equal(await costOn(id, ada, server), '$5.50')
    const asked = model.requests.length
    // On another, whose conversation has used nothing.
    assert.equal(await ask(fresh('After it', ada, name), ada, server), WHY.today)
    assert.equal(model.requests.length, asked, 'it was asked, past the day\'s limit')
  } finally {
    ada.cookie = cookie
    await stopped(server)
  }
})

test('nothing logged says whose prototype it was, which, or what was said', () => {
  const logged = running.output().split('\n').filter(line => /built-in agent/i.test(line))
  assert.ok(logged.length > 5)
  for (const line of logged) assert.doesNotMatch(line, /@|\bp[a-z2-7]{20}\b/)
  assert.ok(!running.output().includes(SAID))
})
