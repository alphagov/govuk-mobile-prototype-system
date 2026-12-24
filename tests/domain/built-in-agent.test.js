// The rules of the agent built in to the Build page.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { INTRODUCTION, MAX_DOLLARS_A_DAY, MAX_DOLLARS_A_MONTH, MAX_RETOLD, WHY, counts, dayOf, limitReached, monthWarning, retold, systemPrompt, tokensIn, usageLine } from '../../src/domain/built-in-agent.js'
import { KEPT, MAX_MESSAGE } from '../../src/domain/conversation.js'
import { ROOT } from '../helpers/run.js'

test('what a request used is added up, and logged as numbers alone', () => {
  const used = counts({ input_tokens: 1_000_000, cache_creation_input_tokens: 2_000_000, cache_read_input_tokens: 3_000_000, output_tokens: 4_000_000 })
  assert.equal(tokensIn(used), 10_000_000)
  assert.equal(usageLine(used, 12), 'Built-in agent: 1000000 tokens in, 2000000 written to the cache, 3000000 read from it, 4000000 out. 12 tokens in this conversation')
  // An answer that doesn't say.
  assert.equal(tokensIn(counts(undefined)), 0)
  assert.equal(tokensIn(counts({ input_tokens: 'lots', output_tokens: 5 })), 5)
})

test('the model is asked until a limit on what it costs is reached, exactly or past it', () => {
  const model = 'anthropic.claude-sonnet-5-5'
  const cost = (dollars, unpriced = 0) => ({ dollars, priced: 1, unpriced })
  assert.deepEqual([MAX_DOLLARS_A_DAY, MAX_DOLLARS_A_MONTH], [5, 500])
  for (const [today, month, why] of [
    [cost(0), cost(0), undefined],
    [cost(4.99), cost(499.99), undefined],
    [cost(5), cost(5), 'today'],
    [cost(0), cost(500), 'month'],
    [cost(5), cost(500), 'month'],
    [cost(0), cost(0, 1), 'noPrice'],
  ]) {
    assert.equal(limitReached(model, today, month), why)
    assert.ok(why === undefined || Object.hasOwn(WHY, why), why)
  }
  // Known before the first request, not after it.
  assert.equal(limitReached('anthropic.claude-not-real', cost(0), cost(0)), 'noPrice')
})

test('an admin is warned from 80% of the month\'s limit', () => {
  assert.equal(monthWarning({ dollars: 399.99, unpriced: 0 }), undefined)
  assert.match(monthWarning({ dollars: 400, unpriced: 0 }), /80%/)
  assert.match(monthWarning({ dollars: 499.99, unpriced: 0 }), /80%/)
  assert.match(monthWarning({ dollars: 500, unpriced: 0 }), /has stopped for everyone/)
  assert.match(monthWarning({ dollars: 0, unpriced: 1 }), /no price/)
})

test('a day is by UTC', () => {
  assert.equal(dayOf('2026-12-23T23:59:59.999Z'), '2026-12-23')
  assert.equal(dayOf('2026-12-24T00:00:00.000Z'), '2026-12-24')
})

// What the server tells it.
const told = systemPrompt(readFileSync(`${ROOT}src/guidance/building.md`, 'utf8'))

test('it\'s told all its guidance, and what the page has said for it', () => {
  assert.match(systemPrompt('# Building\n\nA rule.\n'), /<guidance>\n# Building\n\nA rule\.\n<\/guidance>/)
  assert.ok(told.includes(`<introduction>\n${INTRODUCTION}\n</introduction>`))
})

test('it\'s told to follow GOV.UK\'s patterns, that the app\'s way wins over them, and the designer over both', () => {
  assert.match(told, /Follow the GOV\.UK Design System's patterns\./)
  assert.match(told, /where the app has its own way, .* the app's way wins/)
  assert.match(told, /Read \[patterns\]\(references\/patterns\.md\) before you plan, add or change a question, a form or a journey/)
  assert.match(told, /What the designer asks for wins\.\*\* If it goes against a GOV\.UK Design System pattern, do it, and say so in one line .* with the link/)
})

test('it\'s told to use British English, in the prototype and in what it says, but to leave the names in the code alone', () => {
  assert.match(told, /Use British English,\*\* in the prototype and in your messages/)
  assert.match(told, /Leave the names of parts, attributes and CSS as they are/)
})

test('everything it tells the designer fits in a message', () => {
  for (const words of [INTRODUCTION, ...Object.values(WHY)]) assert.ok(words.length <= MAX_MESSAGE)
})

test('what was said is told again as turns the API takes: the designer\'s first, and several together as one', () => {
  const [designer, agent] = ['designer', 'agent'].map(from => text => ({ from, text }))
  const turn = (role, ...texts) => ({ role, content: texts.map(text => ({ type: 'text', text })) })
  assert.deepEqual(retold([]), [])
  assert.deepEqual(retold([agent('Hello')]), [])
  assert.deepEqual(retold([agent('Hello'), designer('One'), designer('Two'), agent('Done'), agent('Both'), designer('Three')]), [
    turn('user', 'One', 'Two'), turn('assistant', 'Done', 'Both'), turn('user', 'Three'),
  ])
})

test('only the latest of what was said is told again, in whole messages, however long the chat', () => {
  // The longest chat there can be, of the longest messages.
  const messages = Array.from({ length: KEPT }, (_, index) => ({ from: index % 2 ? 'agent' : 'designer', text: `${index} `.padEnd(MAX_MESSAGE, '.') }))
  const turns = retold(messages)
  const texts = turns.flatMap(({ content }) => content.map(({ text }) => text))
  assert.deepEqual(texts, messages.slice(-MAX_RETOLD / MAX_MESSAGE).map(({ text }) => text))
  assert.equal(turns[0].role, 'user')
  // One that doesn't fit isn't cut, and nothing before it is told.
  const exact = [{ from: 'designer', text: 'Old' }, { from: 'designer', text: '.'.repeat(MAX_RETOLD) }]
  assert.deepEqual(retold(exact).flatMap(({ content }) => content.map(({ text }) => text.length)), [MAX_RETOLD])
})
