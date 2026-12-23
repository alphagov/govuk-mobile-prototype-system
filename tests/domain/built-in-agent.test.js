// The rules of the agent built in to the Build page.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { REFERENCES, WHY, counts, dayOf, hasAgent, pieces, systemPrompt, tokensIn, usageLine } from '../../src/domain/built-in-agent.js'
import { MAX_MESSAGE } from '../../src/domain/conversation.js'
import { ROOT } from '../helpers/run.js'

test('a reply is split where a line or a word ends, if it can be, and loses nothing', () => {
  assert.deepEqual(pieces('  Short  ', 10), ['Short'])
  assert.deepEqual(pieces('', 10), [])
  assert.deepEqual(pieces(' \n ', 10), [])
  assert.deepEqual(pieces('exactly 10', 10), ['exactly 10'])
  assert.deepEqual(pieces('one two three', 10), ['one two', 'three'])
  assert.deepEqual(pieces('one two\nx y z', 10), ['one two', 'x y z'])
  // A space too near the start isn't worth splitting at.
  assert.deepEqual(pieces('a bcdefghijklmn', 10), ['a bcdefghi', 'jklmn'])
  for (const piece of pieces('word '.repeat(2000), MAX_MESSAGE)) assert.ok(piece.length <= MAX_MESSAGE)
})

test('only a prototype whose designer is on the list has it, and with no list, none does', () => {
  const ada = { email: 'ada@dsit.gov.uk' }
  assert.equal(hasAgent(ada, ['bob@dsit.gov.uk', 'ada@dsit.gov.uk']), true)
  // An address is matched whole, and a list that names no one gives it to no one.
  for (const emails of [[], ['nobody'], ['da@dsit.gov.uk'], ['ada@dsit.gov.uk.example'], ['dsit.gov.uk']]) assert.equal(hasAgent(ada, emails), false)
  assert.equal(hasAgent(undefined, ['ada@dsit.gov.uk']), false)
})

test('what a request used is added up, and logged as numbers alone', () => {
  const used = counts({ input_tokens: 1_000_000, cache_creation_input_tokens: 2_000_000, cache_read_input_tokens: 3_000_000, output_tokens: 4_000_000 })
  assert.equal(tokensIn(used), 10_000_000)
  assert.equal(usageLine(used, 12, 34), 'Built-in agent: 1000000 tokens in, 2000000 written to the cache, 3000000 read from it, 4000000 out. 12 tokens in this conversation, 34 today')
  // If it couldn't be counted.
  assert.match(usageLine(used, 12, undefined), / 12 tokens in this conversation$/)
  // An answer that doesn't say.
  assert.equal(tokensIn(counts(undefined)), 0)
  assert.equal(tokensIn(counts({ input_tokens: 'lots', output_tokens: 5 })), 5)
})

test('a day is by UTC', () => {
  assert.equal(dayOf('2026-12-23T23:59:59.999Z'), '2026-12-23')
  assert.equal(dayOf('2026-12-24T00:00:00.000Z'), '2026-12-24')
})

test('every reference in the skill is one it may read, but the one about designs, which it can\'t see', () => {
  const files = readdirSync(`${ROOT}skills/prototype-build/references`).map(file => file.replace(/\.md$/, ''))
  assert.deepEqual(files.filter(name => name !== 'from-designs').sort(), [...REFERENCES].sort())
})

test('what it\'s told has the skill, without its front matter', () => {
  const told = systemPrompt('---\nname: x\n---\n\n# Build\n\n---\n\nMore\n')
  assert.match(told, /<skill>\n# Build\n\n---\n\nMore\n<\/skill>$/)
})

test('everything it tells the designer fits in a message', () => {
  for (const words of Object.values(WHY)) assert.ok(words.length <= MAX_MESSAGE)
})
