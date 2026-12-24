// The store is kept to its one file. Node's permission model keeps
// node:sqlite to data/, and these are what hold it to the one file there.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS, openStore, storePath } from '../src/adapters/sqlite.js'
import { ROOT, removeStore, testStore } from './helpers/run.js'

const name = testStore()
const elsewhere = testStore()
after(() => {
  removeStore(name)
  removeStore(elsewhere)
})

test('says what a store\'s name must be', () => {
  assert.throws(() => storePath('backup-Wed.db'), /use lower-case letters, digits, dots and hyphens, ending \.db/)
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

test('brings a file made by an older server up to date, keeping what\'s in it', () => {
  const old = testStore()
  try {
    // A file as the first version of the store made it: its tables, and no invitations.
    const db = new DatabaseSync(storePath(old))
    db.exec(`
      CREATE TABLE designers (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
      CREATE TABLE tokens (hash TEXT PRIMARY KEY, designer INTEGER NOT NULL REFERENCES designers (id), label TEXT, created_at TEXT NOT NULL);
      CREATE TABLE prototypes (id TEXT PRIMARY KEY, designer INTEGER NOT NULL REFERENCES designers (id), created_at TEXT NOT NULL);
      CREATE TABLE versions (prototype TEXT NOT NULL REFERENCES prototypes (id), number INTEGER NOT NULL, body TEXT NOT NULL, title TEXT, schema_version TEXT, saved_at TEXT NOT NULL, PRIMARY KEY (prototype, number));
      INSERT INTO designers VALUES (1, 'old@example.gov.uk', '2026-11-30T00:00:00.000Z');
      PRAGMA user_version = 1;
    `)
    db.close()

    const store = openStore(storePath(old))
    assert.deepEqual(store.designerByEmail('old@example.gov.uk'), { id: 1, email: 'old@example.gov.uk' })
    assert.deepEqual(store.invitationsTo('pabcdefghijklmnopqrst'), [])
    store.close()
  } finally {
    removeStore(old)
  }
})

test('gives each token a file had before tokens had ids an id of its own, and no time it was last used', () => {
  const old = testStore()
  try {
    // A file as the fourth version of the store made it, with tokens.
    const db = new DatabaseSync(storePath(old))
    db.exec(MIGRATIONS.slice(0, 4).join('\n'))
    db.exec(`
      INSERT INTO designers VALUES (1, 'old@example.gov.uk', '2026-11-30T00:00:00.000Z');
      INSERT INTO tokens VALUES ('${'a'.repeat(64)}', 1, 'First', '2026-11-30T00:00:00.000Z', NULL);
      INSERT INTO tokens VALUES ('${'b'.repeat(64)}', 1, NULL, '2026-11-30T01:00:00.000Z', '2026-11-30T02:00:00.000Z');
      PRAGMA user_version = 4;
    `)
    db.close()

    openStore(storePath(old)).close()
    const file = new DatabaseSync(storePath(old))
    const tokens = file.prepare('SELECT id, label, last_used_at AS lastUsedAt, withdrawn_at AS withdrawnAt FROM tokens ORDER BY created_at').all()
    file.close()
    assert.deepEqual(tokens.map(({ label, lastUsedAt, withdrawnAt }) => ({ label, lastUsedAt, withdrawnAt })), [
      { label: 'First', lastUsedAt: null, withdrawnAt: null },
      { label: null, lastUsedAt: null, withdrawnAt: '2026-11-30T02:00:00.000Z' },
    ])
    for (const { id } of tokens) assert.match(id, /^t[0-9a-f]{20}$/)
    assert.notEqual(tokens[0].id, tokens[1].id)
  } finally {
    removeStore(old)
  }
})

test('a token used before its first use was kept has its last use as its first, and no prototype', () => {
  const old = testStore()
  try {
    // A file as the seventh version of the store made it, before tokens
    // named prototypes.
    const before = 7
    const db = new DatabaseSync(storePath(old))
    db.exec(MIGRATIONS.slice(0, before).join('\n'))
    db.exec(`
      INSERT INTO designers VALUES (1, 'old@example.gov.uk', '2026-11-30T00:00:00.000Z');
      INSERT INTO tokens (hash, designer, label, created_at, id, last_used_at) VALUES ('${'a'.repeat(64)}', 1, 'Used', '2026-11-30T00:00:00.000Z', 't00000000000000000001', '2026-12-01T00:00:00.000Z');
      INSERT INTO tokens (hash, designer, label, created_at, id) VALUES ('${'b'.repeat(64)}', 1, 'Unused', '2026-11-30T00:00:00.000Z', 't00000000000000000002');
      PRAGMA user_version = ${before};
    `)
    db.close()

    openStore(storePath(old)).close()
    const file = new DatabaseSync(storePath(old))
    const tokens = file.prepare('SELECT first_used_at AS firstUsedAt, prototype FROM tokens ORDER BY id').all()
    file.close()
    assert.deepEqual(tokens.map(token => ({ ...token })), [{ firstUsedAt: '2026-12-01T00:00:00.000Z', prototype: null }, { firstUsedAt: null, prototype: null }])
  } finally {
    removeStore(old)
  }
})

test('an invitation made before keys were kept is still found by its hash, with no key', () => {
  const old = testStore()
  try {
    // A file as the ninth version of the store made it, before invitations
    // kept their keys.
    const before = 9
    const db = new DatabaseSync(storePath(old))
    db.exec(MIGRATIONS.slice(0, before).join('\n'))
    db.exec(`
      INSERT INTO designers VALUES (1, 'old@example.gov.uk', '2026-11-30T00:00:00.000Z');
      INSERT INTO prototypes (id, designer, created_at) VALUES ('pabcdefghijklmnopqrst', 1, '2026-11-30T00:00:00.000Z');
      INSERT INTO invitations (id, prototype, hash, label, created_at) VALUES ('iabcdefghijklmnop', 'pabcdefghijklmnopqrst', '${'a'.repeat(64)}', 'Older', '2026-12-01T00:00:00.000Z');
      PRAGMA user_version = ${before};
    `)
    db.close()

    const updated = openStore(storePath(old))
    assert.deepEqual(updated.invitationByHash('a'.repeat(64)), {
      id: 'iabcdefghijklmnop', prototype: 'pabcdefghijklmnopqrst', key: null, label: 'Older', endsAt: null, createdAt: '2026-12-01T00:00:00.000Z', withdrawnAt: null,
    })
    updated.addInvitation({ id: 'iqrstuvwxyz234567', prototype: 'pabcdefghijklmnopqrst', key: `k${'b'.repeat(52)}`, hash: 'c'.repeat(64), label: null, createdAt: '2026-12-17T00:00:00.000Z' })
    assert.deepEqual(updated.invitationsTo('pabcdefghijklmnopqrst').map(({ id, key }) => ({ id, key })), [
      { id: 'iqrstuvwxyz234567', key: `k${'b'.repeat(52)}` },
      { id: 'iabcdefghijklmnop', key: null },
    ])
    updated.close()
  } finally {
    removeStore(old)
  }
})

test('a file made before the built-in agent\'s tokens were kept has used none, keeps its prototypes, and counts from then on', () => {
  const old = testStore()
  try {
    // A file as the tenth version of the store made it, with a
    // prototype, and one deleted.
    const before = 10
    const db = new DatabaseSync(storePath(old))
    db.exec(MIGRATIONS.slice(0, before).join('\n'))
    db.exec(`
      INSERT INTO designers VALUES (1, 'old@example.gov.uk', '2026-11-30T00:00:00.000Z');
      INSERT INTO prototypes (id, designer, created_at, deleted_at) VALUES ('paaaaaaaaaaaaaaaaaaaa', 1, '2026-11-30T00:00:00.000Z', NULL), ('pbbbbbbbbbbbbbbbbbbbb', 1, '2026-11-30T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
      INSERT INTO versions VALUES ('paaaaaaaaaaaaaaaaaaaa', 1, '{}', 'Kept', '0', '2026-12-02T00:00:00.000Z'), ('pbbbbbbbbbbbbbbbbbbbb', 1, '{}', 'Deleted', '0', '2026-12-01T00:00:00.000Z');
      PRAGMA user_version = ${before};
    `)
    db.close()

    const updated = openStore(storePath(old))
    assert.deepEqual(updated.allPrototypes().map(({ title, deletedAt }) => [title, deletedAt !== null]), [['Kept', false], ['Deleted', true]])
    assert.deepEqual([updated.usageOfTheirs(1), updated.usageOfEach(), updated.usageOn(1, '2026-12-23')], [[], [], []])

    const used = { prototype: 'paaaaaaaaaaaaaaaaaaaa', day: '2026-12-23', model: 'one', input: 1, cacheWrite: 20, cacheRead: 300, output: 4000 }
    for (const more of [{}, {}, { model: 'two' }, { day: '2026-12-24' }, { day: '2027-01-01' }, { prototype: 'pbbbbbbbbbbbbbbbbbbbb' }]) updated.addUsage({ ...used, ...more })
    const times = (count, model) => ({ model, input: count, cacheWrite: 20 * count, cacheRead: 300 * count, output: 4000 * count })
    // Theirs in a day, on all their prototypes together, deleted ones too.
    assert.deepEqual([updated.usageOn(1, '2026-12-23'), updated.usageOn(1, '2026-12-24'), updated.usageOn(2, '2026-12-23')], [[times(3, 'one'), times(1, 'two')], [times(1, 'one')], []])
    // A designer's own, without those deleted, or anyone else's.
    assert.deepEqual(updated.usageOfTheirs(1), [times(4, 'one'), times(1, 'two')].map(each => ({ prototype: 'paaaaaaaaaaaaaaaaaaaa', ...each })))
    assert.deepEqual(updated.usageOfTheirs(2), [])
    assert.deepEqual(updated.usageOf('paaaaaaaaaaaaaaaaaaaa'), [times(4, 'one'), times(1, 'two')])
    assert.deepEqual(updated.usageOf('pccccccccccccccccccc'), [])
    assert.deepEqual(updated.usageOfEach().map(({ prototype, model, input }) => [prototype[1], model, input]), [['a', 'one', 4], ['a', 'two', 1], ['b', 'one', 1]])
    assert.deepEqual(updated.usageBetween('2026-12-01', '2026-12-31'), [times(4, 'one'), times(1, 'two')])
    assert.throws(() => updated.addUsage({ ...used, prototype: 'pccccccccccccccccccc' }), /FOREIGN KEY/)
    updated.close()
    // And it's kept.
    const again = openStore(storePath(old))
    assert.deepEqual(again.usageOn(1, '2026-12-23'), [times(3, 'one'), times(1, 'two')])
    again.close()
  } finally {
    removeStore(old)
  }
})

test('a file made before what\'s said was kept has nothing said, and keeps it from then on', () => {
  const old = testStore()
  try {
    // A file as the eleventh version of the store made it, with a prototype,
    // and what Claude had used on it.
    const before = 11
    const id = 'paaaaaaaaaaaaaaaaaaaa'
    const db = new DatabaseSync(storePath(old))
    db.exec(MIGRATIONS.slice(0, before).join('\n'))
    db.exec(`
      INSERT INTO designers VALUES (1, 'old@example.gov.uk', '2026-11-30T00:00:00.000Z');
      INSERT INTO prototypes (id, designer, created_at) VALUES ('${id}', 1, '2026-11-30T00:00:00.000Z');
      INSERT INTO versions VALUES ('${id}', 1, '{}', 'Kept', '0', '2026-12-02T00:00:00.000Z');
      INSERT INTO model_usage VALUES ('${id}', '2026-12-23', 'one', 1, 20, 300, 4000);
      PRAGMA user_version = ${before};
    `)
    db.close()

    const updated = openStore(storePath(old))
    assert.deepEqual([updated.latestTitle(id), updated.usageOn(1, '2026-12-23')], ['Kept', [{ model: 'one', input: 1, cacheWrite: 20, cacheRead: 300, output: 4000 }]])
    const nothing = { readTo: 0, clearedTo: 0, forgottenTo: 0 }
    assert.deepEqual([updated.messagesOf(id), updated.conversation(id), updated.interrupted()], [[], nothing, []])

    const said = (number, from) => ({ id: number, from, text: `Message ${number}`, at: '2026-12-23T12:00:00.000Z' })
    for (const each of [said(5, 'designer'), said(6, 'agent'), said(9, 'designer')]) updated.addMessage({ prototype: id, ...each, keep: 2 })
    updated.setConversation({ prototype: id, readTo: 5, clearedTo: 0, forgottenTo: 0, working: true })
    updated.close()
    // And it's kept, but for more than the latest so many.
    const again = openStore(storePath(old))
    assert.deepEqual(again.messagesOf(id), [said(6, 'agent'), said(9, 'designer')])
    assert.deepEqual([again.conversation(id), again.interrupted()], [{ ...nothing, readTo: 5 }, [id]])
    // Cleared, it's gone, and the last there was is known, so the next can come after it.
    again.clearConversation(id)
    assert.deepEqual([again.messagesOf(id), again.conversation(id), again.interrupted()], [[], { ...nothing, readTo: 5, clearedTo: 9 }, []])
    assert.throws(() => again.addMessage({ prototype: 'pbbbbbbbbbbbbbbbbbbbb', ...said(1, 'designer'), keep: 2 }), /FOREIGN KEY/)
    again.close()
  } finally {
    removeStore(old)
  }
})

test('what\'s deleted isn\'t left in the file, or in SQLite\'s log beside it', () => {
  const kept = testStore()
  const store = openStore(storePath(kept))
  const inFiles = text => ['', '-wal'].some(suffix => existsSync(storePath(kept) + suffix) && readFileSync(storePath(kept) + suffix).includes(text))
  try {
    const { id: designer } = store.addDesigner({ email: 'kept@example.gov.uk', createdAt: '2026-12-23T00:00:00.000Z' })
    const [cleared, deleted, trimmed] = ['pa', 'pb', 'pc']
    for (const id of [cleared, deleted, trimmed]) {
      store.addPrototype({ id, designer, createdAt: '2026-12-23T00:00:00.000Z' })
      // Long enough that some are spread over several pages.
      for (let number = 1; number <= 20; number++) store.addMessage({ prototype: id, id: number, from: 'designer', text: `said on ${id} `.repeat(number * 50), at: '2026-12-23T12:00:00.000Z', keep: 200 })
      assert.ok(inFiles(`said on ${id}`))
    }
    store.clearConversation(cleared)
    assert.equal(inFiles(`said on ${cleared}`), false)
    store.deletePrototype(deleted, '2026-12-23T13:00:00.000Z')
    assert.equal(inFiles(`said on ${deleted}`), false)
    assert.deepEqual(store.messagesOf(deleted), [])
    // Older messages, dropped as another is said, go too.
    store.addMessage({ prototype: trimmed, id: 21, from: 'designer', text: 'The latest', at: '2026-12-23T12:00:00.000Z', keep: 1 })
    assert.equal(inFiles(`said on ${trimmed}`), false)
    assert.ok(inFiles('The latest'))
  } finally {
    store.close()
    removeStore(kept)
  }
})

test('a prototype made before looks were kept has the app\'s own, until its designer chooses another, which is kept', () => {
  const old = testStore()
  try {
    // A file as the store made it just before, with a prototype.
    const before = MIGRATIONS.findIndex(step => step.includes('ADD COLUMN look'))
    const db = new DatabaseSync(storePath(old))
    db.exec(MIGRATIONS.slice(0, before).join('\n'))
    db.exec(`
      INSERT INTO designers VALUES (1, 'old@example.gov.uk', '2026-11-30T00:00:00.000Z');
      INSERT INTO prototypes (id, designer, created_at) VALUES ('paaaaaaaaaaaaaaaaaaaa', 1, '2026-11-30T00:00:00.000Z');
      PRAGMA user_version = ${before};
    `)
    db.close()

    const updated = openStore(storePath(old))
    assert.equal(updated.prototype('paaaaaaaaaaaaaaaaaaaa').look, null)
    updated.setLook('paaaaaaaaaaaaaaaaaaaa', 'sketch')
    updated.close()
    const again = openStore(storePath(old))
    assert.equal(again.prototype('paaaaaaaaaaaaaaaaaaaa').look, 'sketch')
    again.close()
  } finally {
    removeStore(old)
  }
})

test('a file made before roles and budgets has everyone a designer, on $5 a day, with nothing off, a limit of $500, and no changes', () => {
  const old = testStore()
  try {
    const before = MIGRATIONS.findIndex(each => each.includes('CREATE TABLE changes'))
    assert.ok(before > 0)
    const db = new DatabaseSync(storePath(old))
    db.exec(MIGRATIONS.slice(0, before).join('\n'))
    db.exec(`
      INSERT INTO designers VALUES (1, 'old@example.gov.uk', '2026-11-30T00:00:00.000Z'), (2, 'older@example.gov.uk', '2026-11-29T00:00:00.000Z');
      PRAGMA user_version = ${before};
    `)
    db.close()

    const updated = openStore(storePath(old))
    const same = { role: 'designer', budget: 5, claude: 'on', signIn: 'on' }
    assert.deepEqual(updated.people().map(person => ({ ...person })), [{ id: 1, email: 'old@example.gov.uk', ...same }, { id: 2, email: 'older@example.gov.uk', ...same }])
    assert.equal(updated.monthLimit(), 500)
    assert.deepEqual(updated.changesBefore(Number.MAX_SAFE_INTEGER, 50), [])
    updated.close()
  } finally {
    removeStore(old)
  }
})

test('the record of changes can\'t be changed or deleted, by any SQL the server might run', () => {
  const its = testStore()
  try {
    const store = openStore(storePath(its))
    const { id } = store.addDesigner({ email: 'someone@example.gov.uk', createdAt: '2026-12-24T00:00:00.000Z' })
    store.changePerson({ person: id, what: 'budget', was: 5, became: 6, by: id, at: '2026-12-24T00:00:00.000Z' })
    const kept = store.changesBefore(Number.MAX_SAFE_INTEGER, 50)
    assert.equal(kept.length, 1)
    const db = new DatabaseSync(storePath(its))
    assert.throws(() => db.exec('UPDATE changes SET became = \'7\''), /never changed/)
    assert.throws(() => db.exec('DELETE FROM changes'), /never deleted/)
    db.close()
    assert.deepEqual(store.changesBefore(Number.MAX_SAFE_INTEGER, 50), kept)
    store.close()
  } finally {
    removeStore(its)
  }
})

test('a message keeps the ids of its images, and one from before there were any has none', () => {
  const old = testStore()
  try {
    // A file as the store made it before messages had images, with one said.
    const before = MIGRATIONS.findIndex(step => step.includes('ADD COLUMN images'))
    const id = 'pabcdefghijklmnopqrst'
    const db = new DatabaseSync(storePath(old))
    db.exec(MIGRATIONS.slice(0, before).join('\n'))
    db.exec(`
      INSERT INTO designers (id, email, created_at) VALUES (1, 'old@example.gov.uk', '2026-11-30T00:00:00.000Z');
      INSERT INTO prototypes (id, designer, created_at) VALUES ('${id}', 1, '2026-11-30T00:00:00.000Z');
      INSERT INTO messages VALUES ('${id}', 1, 'designer', 'Before', '2026-12-23T12:00:00.000Z');
      PRAGMA user_version = ${before};
    `)
    db.close()
    const store = openStore(storePath(old))
    const said = { from: 'designer', at: '2026-12-24T12:00:00.000Z' }
    store.addMessage({ prototype: id, id: 2, text: 'With two', images: ['one', 'two'], ...said, keep: 200 })
    store.addMessage({ prototype: id, id: 3, text: 'With none', ...said, keep: 200 })
    assert.deepEqual(store.messagesOf(id), [
      { id: 1, text: 'Before', from: 'designer', at: '2026-12-23T12:00:00.000Z' },
      { id: 2, text: 'With two', images: ['one', 'two'], ...said },
      { id: 3, text: 'With none', ...said },
    ])
    store.close()
  } finally {
    removeStore(old)
  }
})

test('a file made before images could be turned off has them on, and keeps it, with who turned them off', () => {
  const old = testStore()
  try {
    const before = MIGRATIONS.findIndex(step => step.includes('CREATE TABLE chat_images'))
    assert.ok(before > 0)
    const db = new DatabaseSync(storePath(old))
    db.exec(MIGRATIONS.slice(0, before).join('\n'))
    db.exec(`
      INSERT INTO designers (id, email, created_at) VALUES (1, 'old@example.gov.uk', '2026-11-30T00:00:00.000Z');
      PRAGMA user_version = ${before};
    `)
    db.close()
    const updated = openStore(storePath(old))
    assert.equal(updated.chatImages(), 'on')
    updated.changeChatImages({ was: 'on', became: 'off', by: 1, at: '2026-12-24T12:00:00.000Z' })
    updated.close()
    const again = openStore(storePath(old))
    assert.equal(again.chatImages(), 'off')
    assert.deepEqual(again.changesBefore(Number.MAX_SAFE_INTEGER, 50), [{ id: 1, at: '2026-12-24T12:00:00.000Z', by: 'old@example.gov.uk', person: null, what: 'chatImages', was: 'on', became: 'off' }])
    again.close()
  } finally {
    removeStore(old)
  }
})
