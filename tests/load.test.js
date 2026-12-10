// How the viewer app loads a prototype, the bank's tables and the schema's
// files, from where the server serves them, with a fake fetch. Moved here
// from the schema repo's tests, with the app.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { loadPrototype, loadSchemas, loadTable } from '../viewer/load.js'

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

test('loads a table of the bank\'s by its name, and only by a name', async () => {
  const councils = [{ name: 'Riverton' }]
  assert.deepEqual(await loadTable(fakeFetch({ '../bank/councils.json': councils }), 'councils'), councils)
  await assert.rejects(loadTable(fakeFetch({}), 'parks'), { message: 'There\'s no table called "parks" in the bank' })
  await assert.rejects(loadTable(fakeFetch({}), '../package'), { message: '"../package" isn\'t a table in the bank' })
})

test('loads the schema\'s files it\'s given the names of, and says which is missing', async () => {
  const files = { '../schema/0/common.schema.json': { common: true }, '../schema/0/prototype.schema.json': { prototype: true } }
  assert.deepEqual(await loadSchemas(fakeFetch(files), ['common', 'prototype']), [{ common: true }, { prototype: true }])
  await assert.rejects(loadSchemas(fakeFetch(files), ['common', 'components']), { message: 'Couldn\'t load the schema\'s components.schema.json' })
})
