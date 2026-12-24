// What a prototype has cost so far, on its Build page's panel, as the agent
// built in to it works: in what the server sends, against the server as it's
// really run, and as a designer sees it, in Chrome and Firefox. The model is
// a fake that says what each answer used, and prices are the domain's own,
// so the sums here are worked by hand.
import { test, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { openStore, storePath } from '../src/adapters/sqlite.js'
import { WHY } from '../src/domain/built-in-agent.js'
import { needs, shown } from './helpers/browsers.js'
import { MODEL, agentSettings, says, startModel, using } from './helpers/model.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, signIn, startServer, testStore } from './helpers/run.js'

// $0.11 in, $0.055 written to the cache, $0.011 read from it, $0.044 out: $0.22.
const EACH_KIND = { input_tokens: 50_000, cache_creation_input_tokens: 20_000, cache_read_input_tokens: 100_000, output_tokens: 4_000 }
// $0.11, and nothing else: small, as every test here is one designer's day.
const OUTPUT_ONLY = { output_tokens: 10_000 }

const store = testStore()
const ada = { email: 'ada@dsit.gov.uk' }
const bob = { email: 'bob@dsit.gov.uk' }
const admin = { email: 'admin@dsit.gov.uk' }
const cat = { email: 'cat@dsit.gov.uk' }
let model
let running

const start = (port, more = {}) => startServer({ STORE: store, PORT: port, ADMINS: admin.email, ...agentSettings(model), NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '', ...more })

/** Runs `run` with a server on the same store that has no model, in place of the usual one. */
async function withoutModel(run) {
  const usual = running
  running = await start('0', { AGENT_MODEL: '' })
  try {
    await run()
  } finally {
    running.stop()
    await running.exited
    running = usual
  }
}

before(async () => {
  model = await startModel()
  running = await start('0')
  for (const who of [ada, bob, admin, cat]) who.cookie = await signIn(running, who.email)
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  removeStore(store)
})

// The fake tells conversations apart by how they start, which can be the same here.
beforeEach(() => { model.requests.length = 0 })
afterEach(() => assert.deepEqual(model.wrong.splice(0), []))

const fresh = (who, title = 'Fishing licence') => startPrototype(store, who.email, { version: '0', id: 'a', title, start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } })

/** Adds to what a prototype has used, straight into the store, as an earlier day's work did. */
function usedBefore(prototype, output) {
  const file = openStore(storePath(store))
  file.addUsage({ prototype, day: '2026-01-31', model: MODEL, input: 0, cacheWrite: 0, cacheRead: 0, output })
  file.close()
}

/** The model gives each of these answers in turn, each only once it's let go, by calling the function at its place in what this returns. */
function held(...answers) {
  const gates = answers.map(() => Promise.withResolvers())
  let next = 0
  model.answer = async () => {
    const mine = next++
    await gates[mine].promise
    return answers[mine]
  }
  return gates.map(({ resolve }) => resolve)
}

const post = (path, who, body) => fetch(`${running.base}${path}`, {
  method: 'POST',
  headers: { Origin: running.base, Cookie: who.cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body && JSON.stringify(body),
})
const say = (id, who, text = 'Go') => post(`/build/${id}/messages`, who, { text })

/** Waits up to 10 seconds for `check` to be true. */
async function eventually(check, what) {
  for (let tries = 0; tries < 200; tries++) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.fail(`${what} didn't happen`)
}

/** Opens a Build page's stream. Returns the events it's been sent so far, each `[event, data]`, what it says of cost, and `close()`. */
async function watch(id, who) {
  const closing = new AbortController()
  const response = await fetch(`${running.base}/build/${id}/events`, { headers: { Cookie: who.cookie }, signal: closing.signal })
  const events = []
  if (response.ok) {
    (async () => {
      let text = ''
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        text += chunk
        const blocks = text.split('\n\n')
        text = blocks.pop()
        for (const block of blocks) {
          const [, event, data] = block.match(/^event: (\w+)\ndata: (.*)$/) ?? []
          if (event) events.push([event, JSON.parse(data)])
        }
      }
    })().catch(() => {})
    await eventually(() => events.some(([event]) => event === 'agent'), 'the stream opening')
  }
  return {
    status: response.status,
    events,
    costs: () => events.filter(([event]) => event === 'cost').map(([, data]) => data),
    heard: words => events.some(([event, data]) => event === 'message' && data.text === words),
    close: () => closing.abort(),
  }
}

/** What a list of prototypes says this one cost: the designer's own, or, for an admin, everyone's. */
async function listed(id, who) {
  const html = await (await fetch(`${running.base}/account/${who === admin ? 'all-prototypes' : 'prototypes'}/`, { headers: { Cookie: who.cookie } })).text()
  const row = html.split(`id="${id}"`)[1].split('</tr>')[0]
  return row.match(/<td class="govuk-table__cell">\s*(None recorded|(?:Less than )?\$[\d.,]+)\s*<\/td>/)?.[1]
}

test('each page open is sent the total as it opens, and after each step of Claude\'s work, the same as the list says', async () => {
  const id = fresh(ada)
  const pages = [await watch(id, ada), await watch(id, ada), await watch(id, admin)]
  const each = () => pages.map(page => page.costs().map(({ text }) => text))
  try {
    assert.deepEqual(each(), Array(3).fill(['No cost recorded yet']))
    const [first, second] = held({ ...using(['view_draft', {}]), usage: EACH_KIND }, { ...says('Done'), usage: OUTPUT_ONLY })
    await say(id, ada)
    first()
    // It's working still: the model hasn't answered again.
    await eventually(() => pages.every(page => page.costs().length === 2), 'the total after a step')
    assert.deepEqual(each(), Array(3).fill(['No cost recorded yet', 'Estimated cost: $0.22']))
    assert.ok(!pages[0].heard('Done'))
    assert.deepEqual([await listed(id, ada), await listed(id, admin)], ['$0.22', '$0.22'])

    second()
    await eventually(() => pages.every(page => page.heard('Done')), 'the reply')
    assert.deepEqual(each(), Array(3).fill(['No cost recorded yet', 'Estimated cost: $0.22', 'Estimated cost: $0.33']))
    assert.deepEqual([await listed(id, ada), await listed(id, admin)], ['$0.33', '$0.33'])
    // Only the words: nothing else of what's used.
    assert.deepEqual(pages[0].costs().at(-1), { text: 'Estimated cost: $0.33' })

    // A stream opened again starts with the total as it is now.
    const again = await watch(id, ada)
    pages.push(again)
    assert.deepEqual(again.costs(), [{ text: 'Estimated cost: $0.33' }])
  } finally {
    pages.forEach(page => page.close())
  }
})

test('it\'s the prototype\'s whole total, not this conversation\'s, and no other prototype\'s page hears of it', async () => {
  const [id, other] = [fresh(ada), fresh(ada)]
  usedBefore(id, 300_000)
  const [page, others] = [await watch(id, ada), await watch(other, ada)]
  try {
    model.answer = () => ({ ...says('Done'), usage: OUTPUT_ONLY })
    await say(id, ada)
    await eventually(() => page.heard('Done'), 'the reply')
    assert.deepEqual(page.costs().map(({ text }) => text), ['Estimated cost: $3.30', 'Estimated cost: $3.41'])
    assert.deepEqual(others.costs().map(({ text }) => text), ['No cost recorded yet'])
  } finally {
    page.close()
    others.close()
  }
})

test('an answer that comes after the designer presses Stop is in the total', async () => {
  const id = fresh(ada)
  const page = await watch(id, ada)
  try {
    const [release] = held({ ...says('Too late'), usage: OUTPUT_ONLY })
    await say(id, ada)
    await eventually(() => model.requests.length === 1, 'the model being asked')
    assert.deepEqual(await (await post(`/build/${id}/stop`, ada)).json(), { stopped: true })
    await eventually(() => page.heard(WHY.asked), 'stopping')
    assert.equal(page.costs().length, 1)
    release()
    await eventually(() => page.costs().length === 2, 'the total after Stop')
    assert.deepEqual(page.costs().at(-1), { text: 'Estimated cost: $0.11' })
    assert.equal(await listed(id, ada), '$0.11')
  } finally {
    page.close()
  }
})

test('clearing the chat leaves the total as it was, and an answer that comes after is still added to it', async () => {
  const id = fresh(ada)
  const page = await watch(id, ada)
  try {
    const [first, second] = held({ ...using(['view_draft', {}]), usage: EACH_KIND }, { ...says('Too late'), usage: OUTPUT_ONLY })
    await say(id, ada)
    first()
    await eventually(() => model.requests.length === 2, 'the model being asked again')
    assert.deepEqual(await (await post(`/build/${id}/clear`, ada)).json(), { cleared: true })
    await eventually(() => page.events.some(([event]) => event === 'cleared'), 'clearing')
    // The chat's gone, and the total isn't, on a page opened now too.
    const later = await watch(id, ada)
    later.close()
    assert.ok(!later.events.some(([event]) => event === 'message'))
    assert.deepEqual(later.costs(), [{ text: 'Estimated cost: $0.22' }])
    assert.deepEqual(page.costs().at(-1), { text: 'Estimated cost: $0.22' })
    assert.equal(await listed(id, ada), '$0.22')

    second()
    await eventually(() => page.costs().at(-1).text !== 'Estimated cost: $0.22', 'the total changing')
    assert.deepEqual(page.costs().at(-1), { text: 'Estimated cost: $0.33' })
    assert.ok(!page.heard('Too late'))
  } finally {
    page.close()
  }
})

test('while a count can\'t be stored, it says some is missing, on pages opened later too, and once it can, none is', async () => {
  const id = fresh(ada)
  const page = await watch(id, ada)
  const writing = new DatabaseSync(storePath(store))
  const answers = async (words, before = () => {}) => {
    model.answer = () => { before(); return { ...says(words), usage: OUTPUT_ONLY } }
    await say(id, ada)
    await eventually(() => page.heard(words), words)
  }
  /** Claude answers, while something else is writing to the store. */
  const unstored = async words => {
    try {
      await answers(words, () => writing.exec('BEGIN IMMEDIATE'))
    } finally {
      writing.exec('ROLLBACK')
    }
  }
  try {
    await unstored('One')
    assert.deepEqual(page.costs().at(-1), { text: 'Estimated cost: not known' })
    await answers('Two')
    assert.deepEqual(page.costs().at(-1), { text: 'Estimated cost: $0.22' })
    await unstored('Three')
    assert.deepEqual(page.costs().at(-1), { text: 'Estimated cost: $0.22, with some missing' })
    const later = await watch(id, admin)
    later.close()
    assert.deepEqual(later.costs(), [{ text: 'Estimated cost: $0.22, with some missing' }])
    await answers('Four')
    assert.deepEqual(page.costs().at(-1), { text: 'Estimated cost: $0.44' })
  } finally {
    writing.close()
    page.close()
  }
})

test('without a model, a designer is sent nothing of what it cost, nor is an admin on their page, but for a prototype it\'s been used on', () => withoutModel(async () => {
  const [id, used] = [fresh(cat), fresh(cat)]
  usedBefore(used, 300_000)
  for (const who of [cat, admin]) {
    const [without, withIt] = [await watch(id, who), await watch(used, who)]
    await say(id, cat)
    await eventually(() => without.events.some(([event]) => event === 'message'), 'the message')
    without.close()
    withIt.close()
    assert.ok(!without.events.some(([event]) => event === 'cost'), who.email)
    assert.doesNotMatch(JSON.stringify(without.events), /cost|Claude|\$/i)
    assert.deepEqual(withIt.costs(), [{ text: 'Estimated cost: $3.30' }], who.email)
  }
}))

test('someone else can\'t hear what it cost', async () => {
  const id = fresh(ada)
  usedBefore(id, 300_000)
  for (const who of [bob, cat, { cookie: '' }]) assert.equal((await watch(id, who)).status, 404)
})

/** Waits until `expression` is true in the page, for up to 15 seconds. */
async function until(page, expression, what) {
  const found = await page.evaluate(`new Promise(resolve => {
    const started = Date.now()
    const check = () => (${expression}) ? resolve(true) : Date.now() - started > 15000 ? resolve(false) : setTimeout(check, 50)
    check()
  })`)
  assert.ok(found, `${what} didn't happen`)
}

/** Opens the Build page of the prototype `id`, signed in as `email`. */
async function open(page, email, id) {
  await page.open(await askForLink(running, email))
  await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => response.status)`)
  await shown(page, `${running.base}/build/${id}`)
}

const COST = 'document.querySelector(\'.viewer-build__cost\')'
const costIs = words => `${COST}.textContent === ${JSON.stringify(words)}`
/** Where the conversation is, and how tall. */
const place = page => page.evaluate(`(({ top, height }) => ({ top, height }))(document.querySelector('.viewer-build__messages').getBoundingClientRect())`)

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, the total changes while Claude is still working, without moving the conversation, and is right after the stream opens again`, needs(browser, path), async () => {
    const id = fresh(ada, 'Apply for a fishing licence')
    const { page, close } = await launch()
    try {
      await open(page, ada.email, id)
      await until(page, costIs('No cost recorded yet'), 'the cost')
      // Would be lost if the page were loaded again.
      await page.evaluate('(() => { window.stillHere = true })()')
      const was = await place(page)

      const [first, second] = held({ ...using(['view_draft', {}]), usage: { output_tokens: 1 } }, { ...says('Done'), usage: EACH_KIND })
      await say(id, ada)
      first()
      await until(page, costIs('Estimated cost: Less than $0.01'), 'the total after a step')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__working')?.textContent`), 'Claude is working')
      assert.deepEqual(await place(page), was)
      second()
      await until(page, costIs('Estimated cost: $0.22'), 'the total at the end')
      await until(page, `!document.querySelector('.viewer-build__working')`, 'Claude finishing')
      assert.deepEqual(await place(page), was)

      // It's there to see and to read, one line, and in nothing that's announced as it changes.
      assert.deepEqual(await page.evaluate(`(cost => ({
        visible: cost.checkVisibility(),
        lines: cost.getClientRects().length === 1 && cost.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(cost).lineHeight)),
        announced: cost.closest('[role=status], [role=log], [role=alert], [aria-live]') !== null,
        read: cost.closest('[aria-hidden=true]') === null,
      }))(${COST})`), { visible: true, lines: true, announced: false, read: true })

      // The chat is cleared, and the cost stays, as it's the prototype's.
      assert.equal((await post(`/build/${id}/clear`, ada)).status, 200)
      await until(page, `!document.querySelector('.viewer-build__messages').textContent.includes('Done')`, 'the chat being cleared')
      await page.settle()
      assert.equal(await page.evaluate(costIs('Estimated cost: $0.22')), true)
      assert.equal(await page.evaluate(`${COST}.checkVisibility()`), true)
      assert.deepEqual(await place(page), was)

      // The server stops, more is used, and it starts again: the page's stream opens again by itself.
      const { port } = new URL(running.base)
      running.stop()
      await running.exited
      usedBefore(id, 10_000)
      running = await start(port)
      await until(page, costIs('Estimated cost: $0.33'), 'the total once the stream is back')
      assert.equal(await page.evaluate('window.stillHere'), true)
    } finally {
      await close()
    }
  })
}

test('in Chrome, without a model, a designer sees no cost', needs('Chrome', CHROME), () => withoutModel(async () => {
  const { page, close } = await chrome()
  try {
    await open(page, cat.email, fresh(cat))
    await until(page, `document.querySelector('.viewer-build__status').textContent === 'Your agent is not connected'`, 'the stream opening')
    assert.equal(await page.evaluate(`${COST}.checkVisibility()`), false)
    assert.doesNotMatch(await page.evaluate(`document.querySelector('.viewer-build').innerText`), /cost/i)
  } finally {
    await close()
  }
}))
