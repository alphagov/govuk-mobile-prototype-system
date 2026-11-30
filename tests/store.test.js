// The store is kept to its one file. node:sqlite doesn't obey Node's
// permission model, so these are what hold it there.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { openStore, storePath } from '../src/adapters/sqlite.js'
import { ROOT, removeStore, testStore } from './helpers/run.js'

const name = testStore()
const elsewhere = testStore()
after(() => {
  removeStore(name)
  removeStore(elsewhere)
})

test('a store\'s file is always in data/, by a plain name', () => {
  assert.equal(storePath('system.db'), `${ROOT}data/system.db`)
  for (const refused of ['../system.db', '/tmp/system.db', 'data/system.db', '.db', 'system', 'system.db/..', 'System.db', '']) {
    assert.throws(() => storePath(refused), /isn't a store's name/, refused)
  }
})

test('SQL can\'t open another file', () => {
  const store = openStore(storePath(name))
  store.close()
  // The same options, given SQL as an attacker would want it run.
  const db = new DatabaseSync(storePath(name), { defensive: true, limits: { attach: 0 } })
  assert.throws(() => db.exec(`ATTACH DATABASE '${storePath(elsewhere)}' AS other`), /too many attached databases/)
  db.close()
  assert.equal(existsSync(storePath(elsewhere)), false)
})

test('the store opens its file with ATTACH refused', () => {
  // openStore's own connection: what it does, not what it's said to do.
  const store = openStore(storePath(name))
  const { attach } = store.limits()
  store.close()
  assert.equal(attach, 0)
})

test('keeps what\'s saved when it\'s opened again', () => {
  const first = openStore(storePath(name))
  const designer = first.addDesigner({ email: 'kept@example.gov.uk', createdAt: '2026-11-30T00:00:00.000Z' })
  first.close()
  const second = openStore(storePath(name))
  assert.deepEqual(second.designerByEmail('kept@example.gov.uk'), designer)
  second.close()
})

test('refuses a file of a version it doesn\'t know', () => {
  const db = new DatabaseSync(storePath(elsewhere))
  db.exec('PRAGMA user_version = 99')
  db.close()
  assert.throws(() => openStore(storePath(elsewhere)), /store of version 99/)
})
