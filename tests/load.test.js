import { test } from 'node:test'
import assert from 'node:assert/strict'

import { loadPrototype } from '../src/adapters/load.js'

const fakeFetch = files => async url => files[url] === undefined
  ? { ok: false }
  : { ok: true, json: async () => files[url] }

test('loads a prototype by its id', async () => {
  const prototype = { id: 'settings' }
  assert.deepEqual(await loadPrototype(fakeFetch({ '../prototypes/settings.json': prototype }), 'settings'), prototype)
})

test('says so when there is no such prototype', async () => {
  await assert.rejects(loadPrototype(fakeFetch({}), 'nothing'), { message: 'There\'s no prototype called "nothing"' })
})

test('only ever asks for a prototype by an id, never a path', async () => {
  for (const id of ['../package', 'a/b', 'Settings', '', 'a.json']) {
    await assert.rejects(loadPrototype(fakeFetch({}), id), { message: `"${id}" isn't a prototype's id` }, id)
  }
})

test('the loader knows every schema file, and only those', async () => {
  const { readdirSync } = await import('node:fs')
  const { SCHEMA_FILES } = await import('../src/adapters/load.js')
  assert.deepEqual([...SCHEMA_FILES].sort(), readdirSync('schema/0').map(name => name.replace('.schema.json', '')).sort())
})
