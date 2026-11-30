// What a saved prototype must be, before the schema's checker looks at it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_DEPTH, PROTOTYPE_ID, readPrototype, schemaVersionOf, titleOf } from '../../src/domain/prototype.js'

const nested = levels => `${'{"a":'.repeat(levels - 1)}{}${'}'.repeat(levels - 1)}`

test('reads a JSON object', () => {
  assert.deepEqual(readPrototype('{"title":"Hello"}'), { prototype: { title: 'Hello' } })
  assert.deepEqual(readPrototype('{}'), { prototype: {} })
})

test('refuses what isn\'t JSON, or isn\'t an object', () => {
  for (const text of ['', '{', 'undefined', '{"a":1,}']) assert.deepEqual(readPrototype(text), { errors: ["It isn't JSON"] }, text)
  for (const text of ['[]', '[{}]', 'null', '1', '"{}"', 'true']) assert.deepEqual(readPrototype(text), { errors: ["It isn't a JSON object"] }, text)
})

test('allows nesting as deep as the schema\'s validator follows, and no deeper', () => {
  assert.ok(readPrototype(nested(MAX_DEPTH)).prototype)
  assert.deepEqual(readPrototype(nested(MAX_DEPTH + 1)), { errors: [`It's nested more than ${MAX_DEPTH} deep`] })
})

test('counts lists as levels too', () => {
  const lists = `{"a":${'['.repeat(MAX_DEPTH)}${']'.repeat(MAX_DEPTH)}}`
  assert.ok(readPrototype(lists).errors)
})

test('measures nesting far deeper than the stack without failing', () => {
  assert.ok(readPrototype(nested(100_000)).errors)
})

test('finds the title and the schema\'s version only when they\'re text', () => {
  assert.equal(titleOf({ title: 'Hello' }), 'Hello')
  assert.equal(titleOf({ title: 7 }), undefined)
  assert.equal(titleOf({}), undefined)
  assert.equal(schemaVersionOf({ version: '0' }), '0')
  assert.equal(schemaVersionOf({ version: 0 }), undefined)
})

test('an id is one the viewer will load', () => {
  const viewers = /^[a-z][a-z0-9-]*$/
  for (const id of ['pabcdefghijklmnopqrst', 'p234567abcdefghijklmn']) {
    assert.match(id, PROTOTYPE_ID)
    assert.match(id, viewers)
  }
  for (const id of ['pABCDEFGHIJKLMNOPQRST', 'p0bcdefghijklmnopqrst', 'qabcdefghijklmnopqrst', 'pabc', 'pabcdefghijklmnopqrstu']) assert.doesNotMatch(id, PROTOTYPE_ID, id)
})
