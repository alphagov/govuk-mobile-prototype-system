// Tokens, as someone who runs the site makes and withdraws them with
// `npm run token`, and as an agent uses them, against the server as
// `npm start` runs it.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { removeStore, runToken, startServer, testStore } from './helpers/run.js'

const store = testStore()
const ORIGIN = 'https://prototypes.example.gov.uk'
let running

before(async () => {
  await runToken({ STORE: store }, 'someone@example.gov.uk')
  running = await startServer({ STORE: store })
})

after(() => {
  running.stop()
  removeStore(store)
})

const make = (email, label) => runToken({ STORE: store, ORIGIN }, email, ...(label ? [label] : []))
const withdraw = (...args) => runToken({ STORE: store, ORIGIN }, ...args)
const works = async token => (await fetch(`${running.base}/api/prototypes`, { headers: { Authorization: `Bearer ${token}` } })).status === 200

test('a token is given as a link to the instructions for agents, with the token after #token=', async () => {
  const made = await make('ada@example.gov.uk')
  assert.equal(made.code, 0)
  assert.match(made.link, /^https:\/\/prototypes\.example\.gov\.uk\/agents\.md#token=[A-Za-z0-9_-]{43}$/)
  assert.match(made.stdout, /Don't share it/)
  assert.ok(await works(made.token))
})

test('the link\'s address answers with the instructions, and nothing about the token reaches the site', async () => {
  // A browser or a fetch never sends what's after the #.
  const made = await make('ada@example.gov.uk')
  const response = await fetch(`${running.base}/agents.md#token=${made.token}`)
  assert.equal(response.status, 200)
  assert.match(await response.text(), /^# Instructions for agents/)
})

test('withdrawing a token, by its link or the token itself, stops it at once, and no other', async () => {
  const first = await make('grace@example.gov.uk', 'Claude Code')
  const second = await make('grace@example.gov.uk')
  const third = await make('grace@example.gov.uk')

  const byLink = await withdraw('--withdraw', first.link)
  assert.equal(byLink.code, 0, byLink.stderr)
  assert.match(byLink.stdout, /Withdrawn: a token for grace@example\.gov\.uk, labelled "Claude Code", made /)
  assert.equal(await works(first.token), false)
  assert.ok(await works(second.token))

  assert.equal((await withdraw('--withdraw', third.token)).code, 0)
  assert.equal(await works(third.token), false)
  assert.ok(await works(second.token))
})

test('withdrawing every token of a designer stops them all, and no one else\'s', async () => {
  const tokens = [await make('hedy@example.gov.uk'), await make('hedy@example.gov.uk')]
  const other = await make('mary@example.gov.uk')
  const result = await withdraw('--withdraw-all', 'HEDY@example.gov.uk')
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.stdout, /Withdrawn: 2 tokens for hedy@example\.gov\.uk/)
  for (const { token } of tokens) assert.equal(await works(token), false)
  assert.ok(await works(other.token))
})

test('says so when there\'s nothing to withdraw, and changes nothing', async () => {
  const made = await make('ada@example.gov.uk')
  for (const args of [['--withdraw', 'not-a-token-this-site-made'], ['--withdraw-all', 'nobody@example.gov.uk'], ['--withdraw']]) {
    const result = await withdraw(...args)
    assert.equal(result.code, 1, args.join(' '))
    assert.notEqual(result.stderr, '', args.join(' '))
  }
  await withdraw('--withdraw', made.token)
  const again = await withdraw('--withdraw', made.token)
  assert.equal(again.code, 1)
  assert.match(again.stderr, /already withdrawn|isn't a token/)
})

test('a withdrawn token is kept, marked, and still only as its hash', async () => {
  const made = await make('ada@example.gov.uk')
  await withdraw('--withdraw', made.link)
  const db = new DatabaseSync(storePath(store), { readOnly: true })
  const rows = db.prepare('SELECT * FROM tokens WHERE withdrawn_at IS NOT NULL').all()
  db.close()
  assert.ok(rows.length > 0)
  assert.ok(!JSON.stringify(rows).includes(made.token))
})
