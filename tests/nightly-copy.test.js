// The server's nightly copy of its store: when it's tried, that only a whole
// copy ever replaces the last, and that nothing about it can stop the server.
// tests/hosting.test.js has the same through the server as it's really run.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closeSync, existsSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { setImmediate, setTimeout } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { nightlyFiles } from '../src/adapters/nightly-files.js'
import { MIGRATIONS, SLICED, checkCopy, openStore, storePath } from '../src/adapters/sqlite.js'
import { nightlyCopy } from '../src/use-cases/nightly-copy.js'
import { nightlyOf, partOf, removeStore, testStore } from './helpers/run.js'

const NIGHT = '2026-12-22T01:17:00.000Z'

/** The nightly copy, with fake files and a clock a test sets. `make` is what making one does. */
function fake({ last, make = async () => 3 }) {
  const clock = { now: NIGHT }
  const made = []
  const logged = []
  const copy = nightlyCopy({
    files: { name: 'nightly.db', lastMade: () => last, make: signal => { made.push(clock.now); return make(signal) } },
    now: () => clock.now,
    log: line => logged.push(line),
    logError: line => logged.push(`error: ${line}`),
  })
  return { copy, clock, made, logged }
}

test('makes a copy when it\'s due, says so, and doesn\'t make another that day', async () => {
  const { copy, clock, made, logged } = fake({ last: '2026-12-21T01:17:00.000Z' })
  await copy.check()
  clock.now = '2026-12-22T03:00:00.000Z'
  await copy.check()
  assert.deepEqual(made, [NIGHT])
  assert.deepEqual(logged, ['Made the nightly copy of the store, nightly.db, and checked it: 3 pages, in 0 seconds'])
})

test('makes only one at a time', async () => {
  const finish = []
  const { copy, clock, made } = fake({ make: () => new Promise(resolve => { finish.push(() => resolve(3)) }) })
  const first = copy.check()
  clock.now = '2026-12-22T09:00:00.000Z'
  const second = copy.check()
  assert.equal(made.length, 1)
  for (const each of finish) each()
  await Promise.all([first, second])
})

test('one that fails is logged, never thrown, and tried again an hour later', async () => {
  const { copy, clock, made, logged } = fake({ make: async () => { throw new Error('there\'s no room') } })
  await copy.check()
  clock.now = '2026-12-22T01:18:00.000Z'
  await copy.check()
  clock.now = '2026-12-22T02:17:00.000Z'
  await copy.check()
  assert.deepEqual(made, [NIGHT, '2026-12-22T02:17:00.000Z'])
  assert.deepEqual(logged, Array(2).fill('error: Couldn\'t make the nightly copy of the store: there\'s no room. The last good copy is kept, and it\'s tried again in an hour.'))
})

test('if when the last was made can\'t be told, makes one', async () => {
  const made = []
  const copy = nightlyCopy({
    files: { name: 'nightly.db', lastMade: () => { throw new Error('unreadable') }, make: async () => { made.push(1); return 3 } },
    now: () => NIGHT, log: () => {}, logError: () => {},
  })
  await copy.check()
  assert.equal(made.length, 1)
})

test('stopping gives up a copy under way, waits for it, says so plainly, and starts no more', async () => {
  let gaveUp = false
  const { copy, clock, made, logged } = fake({
    make: async signal => {
      while (!signal.aborted) await setImmediate()
      await setTimeout(20)
      gaveUp = true
      signal.throwIfAborted()
    },
  })
  copy.check()
  await copy.stop()
  assert.equal(gaveUp, true, 'it waited')
  clock.now = '2026-12-23T09:00:00.000Z'
  await copy.check()
  assert.equal(made.length, 1)
  assert.deepEqual(logged, ['Gave up the nightly copy of the store under way, as the server is stopping'])
})

/** A store with a designer, and `versions` versions of a prototype with a long body, open. */
function storeWith(name, versions = 1) {
  const store = openStore(storePath(name))
  const { id: designer } = store.addDesigner({ email: 'ada@example.gov.uk', createdAt: NIGHT })
  store.addPrototype({ id: 'pabcdefghijklmnopqrst', designer, createdAt: NIGHT })
  for (let number = 1; number <= versions; number++) {
    store.addVersion({ prototype: 'pabcdefghijklmnopqrst', body: JSON.stringify({ number, text: 'synthetic '.repeat(5000) }), title: 'Synthetic', savedAt: NIGHT })
  }
  return store
}

const never = new AbortController().signal

test('the copy is the store, whole, with nothing left beside it', async () => {
  const name = testStore()
  const store = storeWith(name, 20)
  try {
    const files = nightlyFiles(store, name)
    assert.equal(files.lastMade(), undefined)
    assert.ok(await files.make(never) > 0)
    assert.ok(Date.now() - Date.parse(files.lastMade()) < 60_000)
    for (const suffix of ['-wal', '-shm', '-journal']) assert.equal(existsSync(storePath(nightlyOf(name)) + suffix), false, suffix)
    for (const suffix of ['', '-wal', '-shm', '-journal']) assert.equal(existsSync(storePath(partOf(name)) + suffix), false, `part ${suffix}`)
    const copy = openStore(storePath(nightlyOf(name)))
    assert.equal(copy.designerByEmail('ada@example.gov.uk').email, 'ada@example.gov.uk')
    assert.equal(copy.latestVersion('pabcdefghijklmnopqrst').version, 20)
    copy.close()
  } finally {
    store.close()
    removeStore(name)
  }
})

test('the hosted store\'s copy is nightly.db', () => {
  assert.equal(nightlyFiles({}, 'system.db').name, 'nightly.db')
})

test('a part-made copy left by a server that was killed, and its files, are cleared up, not built on', async () => {
  const name = testStore()
  const store = storeWith(name)
  try {
    for (const suffix of ['', '-wal', '-shm', '-journal']) writeFileSync(storePath(partOf(name)) + suffix, 'half made')
    // Someone opened the last copy by hand: its log would be read into the new one.
    writeFileSync(`${storePath(nightlyOf(name))}-wal`, 'left over')
    await nightlyFiles(store, name).make(never)
    for (const suffix of ['', '-wal', '-shm', '-journal']) assert.equal(existsSync(storePath(partOf(name)) + suffix), false, suffix)
    assert.equal(existsSync(`${storePath(nightlyOf(name))}-wal`), false)
    await checkCopy(storePath(nightlyOf(name)))
  } finally {
    store.close()
    removeStore(name)
  }
})

test('a copy that\'s bad never replaces the last good one, and is cleared up', async () => {
  const name = testStore()
  const store = storeWith(name, 20)
  try {
    await nightlyFiles(store, name).make(never)
    const good = readFileSync(storePath(nightlyOf(name)))
    // A store whose copy comes out damaged: made, then a page of it spoilt.
    const damaged = { backupTo: async (path, options) => { const pages = await store.backupTo(path, options); spoil(path, 20); return pages } }
    await assert.rejects(nightlyFiles(damaged, name).make(never), /isn't whole|malformed/)
    // And one that made nothing: an empty file is a sound, empty database.
    const empty = { backupTo: async path => { writeFileSync(path, ''); return 0 } }
    await assert.rejects(nightlyFiles(empty, name).make(never), /isn't whole/)
    assert.ok(readFileSync(storePath(nightlyOf(name))).equals(good))
    assert.equal(existsSync(storePath(partOf(name))), false)
  } finally {
    store.close()
    removeStore(name)
  }
})

test('one given up part way leaves the last good one, and nothing else', async () => {
  const name = testStore()
  const store = storeWith(name, 100)
  try {
    const stopping = new AbortController()
    const making = nightlyFiles(store, name).make(stopping.signal)
    stopping.abort()
    await assert.rejects(making, { name: 'AbortError' })
    assert.equal(existsSync(storePath(nightlyOf(name))), false)
    assert.equal(existsSync(storePath(partOf(name))), false)
    assert.equal(store.answers(), true, 'the store carries on')
  } finally {
    store.close()
    removeStore(name)
  }
})

/** Overwrites one page of a file, by its number, from 1, as a bad disk might. */
function spoil(path, page) {
  const file = openSync(path, 'r+')
  writeSync(file, Buffer.alloc(4096, 0xff), 0, 4096, (page - 1) * 4096)
  closeSync(file)
}

test('the check finds a spoilt page in any table or index', async () => {
  const name = testStore()
  const store = storeWith(name, 20)
  try {
    await store.backupTo(storePath(nightlyOf(name)))
    const db = new DatabaseSync(storePath(nightlyOf(name)), { readOnly: true })
    const roots = db.prepare('SELECT name, rootpage FROM sqlite_schema WHERE rootpage > 0').all()
    db.close()
    assert.ok(roots.length > 10)
    for (const { name: of, rootpage } of roots) {
      await store.backupTo(storePath(nightlyOf(name)))
      await checkCopy(storePath(nightlyOf(name)))
      spoil(storePath(nightlyOf(name)), rootpage)
      await assert.rejects(checkCopy(storePath(nightlyOf(name))), undefined, of)
    }
  } finally {
    store.close()
    removeStore(name)
  }
})

test('the check changes nothing: a copy of an older version isn\'t brought up to date, but refused', async () => {
  const name = testStore()
  try {
    const db = new DatabaseSync(storePath(name))
    db.exec(`${MIGRATIONS.slice(0, 3).join('\n')} PRAGMA user_version = 3`)
    db.close()
    const before = readFileSync(storePath(name))
    await assert.rejects(checkCopy(storePath(name)), /version 3/)
    assert.ok(readFileSync(storePath(name)).equals(before))
  } finally {
    removeStore(name)
  }
})

test('every table that holds whole prototypes is checked a slice at a time, so none holds up the server', () => {
  const name = testStore()
  try {
    openStore(storePath(name)).close()
    const db = new DatabaseSync(storePath(name), { readOnly: true })
    const big = db.prepare(`SELECT t.name FROM sqlite_schema t JOIN pragma_table_info(t.name) c WHERE t.type = 'table' AND c.name = 'body'`).all().map(row => row.name)
    db.close()
    assert.deepEqual(Object.keys(SLICED).sort(), big.sort())
  } finally {
    removeStore(name)
  }
})

test('the check lets other work in between slices of one table, and stops when it\'s told to', async () => {
  const name = testStore()
  storeWith(name, 50).close()
  try {
    // With no time for a slice, it rests after every row: 50 versions, and
    // once before each of the few tables.
    let turns = 0
    let checking = true
    const others = (async () => { while (checking) { await setTimeout(0); turns++ } })()
    await checkCopy(storePath(name), { sliceMs: 0 })
    checking = false
    await others
    assert.ok(turns >= 50, `${turns} turns for 50 versions`)

    const stopping = new AbortController()
    const check = checkCopy(storePath(name), { signal: stopping.signal, sliceMs: 0 })
    stopping.abort()
    await assert.rejects(check, { name: 'AbortError' })
  } finally {
    removeStore(name)
  }
})

test('the check finds a row its table\'s index has lost', async () => {
  const name = testStore()
  storeWith(name, 20).close()
  try {
    // A draft, in its table and its index.
    const db = new DatabaseSync(storePath(name))
    db.exec(`INSERT INTO drafts SELECT id, 'synthetic', created_at FROM prototypes`)
    const { rootpage } = db.prepare(`SELECT rootpage FROM sqlite_schema WHERE name = 'sqlite_autoindex_drafts_1'`).get()
    const { page_size: size } = db.prepare('PRAGMA page_size').get()
    db.exec('PRAGMA journal_mode = DELETE')
    db.close()
    // An index's page with no rows: its type, 10, no cells, and the whole page free.
    const file = openSync(storePath(name), 'r+')
    writeSync(file, Buffer.from([10, 0, 0, 0, 0, size >> 8, size & 0xff, 0]), 0, 8, (rootpage - 1) * size)
    closeSync(file)
    await assert.rejects(checkCopy(storePath(name)), /drafts has 1 rows, and its index 0/)
  } finally {
    removeStore(name)
  }
})
