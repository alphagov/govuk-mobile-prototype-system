// What a saved prototype must be, before the schema's checker looks at it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_DEPTH, MAX_TITLE, MAX_VALUES, PROTOTYPE_ID, mayOpen, mayTalk, readPrototype, readStart, schemaVersionOf, titleOf, titled } from '../../src/domain/prototype.js'
import { MAX_LABEL } from '../../src/domain/token.js'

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

test('allows as many values as it counts, and no more, counting every object, list and value in them', () => {
  // The prototype itself, its list, and the list's values.
  const holding = count => `{"a":[${Array(count - 2).fill(1).join(',')}]}`
  assert.ok(readPrototype(holding(MAX_VALUES)).prototype)
  assert.deepEqual(readPrototype(holding(MAX_VALUES + 1)), { errors: [`It has more than ${MAX_VALUES} values. Make it smaller, perhaps as more than one prototype`] })
  assert.ok(readPrototype(`{"a":[${Array(MAX_VALUES).fill('{"b":{}}').join(',')}]}`).errors)
})

test('counts the values of a very wide list quickly', () => {
  const wide = `{"a":[${Array(1_000_000).fill(0).join(',')}]}`
  const started = performance.now()
  assert.ok(readPrototype(wide).errors)
  assert.ok(performance.now() - started < 1000, `took ${performance.now() - started}ms`)
})

test('a template as large as the biggest we have is well inside the limits', async () => {
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../../templates/app.json', import.meta.url), 'utf8')
  assert.ok(readPrototype(app).prototype)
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

test('a prototype may be opened by its designer, or an admin, signed in, and by no one once it\'s deleted', () => {
  const ada = { id: 1 }
  const admin = { id: 3, admin: true }
  const live = { designer: 1, deletedAt: null }
  const deleted = { designer: 1, deletedAt: '2026-12-10T00:00:00.000Z' }
  assert.equal(mayOpen(live, ada), true)
  assert.equal(mayOpen(live, admin), true)
  assert.equal(mayOpen(live, { id: 2 }), false)
  assert.equal(mayOpen(live, { id: 2, admin: 'yes' }), false)
  assert.equal(mayOpen(live, undefined), false)
  assert.equal(mayOpen(deleted, ada), false)
  assert.equal(mayOpen(deleted, admin), false)
  assert.equal(mayOpen(undefined, admin), false)
})

test('starting a prototype takes one of the templates named, and a title, trimmed, of up to 100 characters', () => {
  const names = ['app', 'empty-screen']
  assert.deepEqual(readStart({ template: 'empty-screen', title: '  Renew a licence ' }, names), { asked: { template: 'empty-screen', title: 'Renew a licence' } })
  assert.deepEqual(readStart({ template: 'app', title: 'x'.repeat(100) }, names).asked?.title.length, 100)
  assert.deepEqual(readStart({ template: 'app', title: 'x'.repeat(101) }, names).errors.map(({ field }) => field), ['title'])
  assert.deepEqual(readStart({ template: 'APP', title: 'A' }, names).errors.map(({ field }) => field), ['template'])
  assert.deepEqual(readStart({ template: 'toString', title: 'A' }, names).errors.map(({ field }) => field), ['template'])
  assert.deepEqual(readStart({}, names).errors.map(({ field }) => field), ['template', 'title'])
  // The agent's link it's given is labelled with the title.
  assert.ok(MAX_TITLE <= MAX_LABEL)
})

test('a template, titled, is the same, with the title in its own place', () => {
  const text = titled('{"version":"0","id":"app","title":"The app","start":"home","screens":{}}', 'Mine')
  assert.equal(text, '{\n  "version": "0",\n  "id": "app",\n  "title": "Mine",\n  "start": "home",\n  "screens": {}\n}\n')
})

test('only a prototype\'s designer may talk to its agent: an admin only watches, and no one once it\'s deleted', () => {
  const ada = { id: 1 }
  const admin = { id: 3, admin: true }
  const live = { designer: 1, deletedAt: null }
  assert.equal(mayTalk(live, ada), true)
  assert.equal(mayTalk(live, admin), false)
  assert.equal(mayTalk({ designer: 3, deletedAt: null }, admin), true)
  assert.equal(mayTalk(live, { id: 2 }), false)
  assert.equal(mayTalk(live, undefined), false)
  assert.equal(mayTalk({ designer: 1, deletedAt: '2026-12-10T00:00:00.000Z' }, ada), false)
  assert.equal(mayTalk(undefined, ada), false)
})
