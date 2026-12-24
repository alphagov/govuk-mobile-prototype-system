// What the built-in agent's tokens cost, and how that's said.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PRICES, costLine, costOf, costWords } from '../../src/domain/cost.js'
import { ROOT } from '../helpers/run.js'

const MODEL = 'anthropic.claude-sonnet-5-5'
const used = (more, model = MODEL) => ({ model, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, ...more })

test('each kind of token has its own price, for a million', () => {
  for (const [kind, dollars] of [['input', 2.2], ['cacheWrite', 2.75], ['cacheRead', 0.11], ['output', 11]]) {
    assert.deepEqual(costOf([used({ [kind]: 1_000_000 })]), { dollars, priced: 1_000_000, unpriced: 0 }, kind)
  }
})

test('several models\' tokens are added up, those with no price apart', () => {
  const cost = costOf([used({ output: 100_000 }), used({ input: 500_000 }), used({ input: 3, output: 4 }, 'anthropic.claude-not-real'), used({ input: 5 }, 'constructor')])
  assert.deepEqual(cost, { dollars: 2.2, priced: 600_000, unpriced: 12 })
})

test('it\'s said in dollars and cents, and never as nothing if there was something', () => {
  const said = (dollars, unpriced = 0) => costWords({ dollars, priced: 1, unpriced })
  assert.equal(said(1.4), '$1.40')
  assert.equal(said(1.396), '$1.40')
  assert.equal(said(0.996), '$1.00')
  assert.equal(said(1234.5), '$1,234.50')
  assert.equal(said(0.01), '$0.01')
  assert.equal(said(0.0099), 'Less than $0.01')
  assert.equal(said(0.0000001), 'Less than $0.01')
  assert.equal(said(1.4, 1), '$1.40 plus 1 token with no price')
  assert.equal(costWords(costOf([used({ input: 1_234 }, 'anthropic.claude-not-real')])), '1,234 tokens with no price')
})

test('with no tokens, it says none are recorded, not that it cost nothing, as not all of them could be kept', () => {
  assert.equal(costWords(costOf([])), 'None recorded')
  // An answer that didn't say what it used.
  assert.equal(costWords(costOf([used({}), used({}, 'anthropic.claude-not-real')])), 'None recorded')
})

test('the Build page\'s line has the list\'s words, and never a total that\'s missing some as if it were right', () => {
  const some = costOf([used({ output: 140_000 })])
  assert.equal(costLine(some, false), `Estimated cost: ${costWords(some)}`)
  assert.equal(costLine(some, true), 'Estimated cost: $1.54, with some missing')
  assert.equal(costLine(costOf([]), false), 'No cost recorded yet')
  assert.equal(costLine(costOf([]), true), 'Estimated cost: not known')
})

test('the model that\'s hosted has a price', () => {
  const [, model] = readFileSync(`${ROOT}infra/ecs.tf`, 'utf8').match(/^\s*agent_model\s*= "([^"]+)"$/m)
  assert.ok(Object.hasOwn(PRICES, model), `add ${model}'s price to PRICES, in src/domain/cost.js`)
})
