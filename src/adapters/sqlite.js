/**
 * The store: designers, their tokens' hashes, prototypes and every version of
 * each, marked if deleted, with its look, each one's draft, invitations,
 * with their keys,
 * the hashes of sign-in links and sessions, how many tokens the built-in
 * agent has used on each prototype, and what's been said on its Build page,
 * in one SQLite file, with node:sqlite.
 *
 * node:sqlite obeys Node's permission model since Node 26.15.1, which lets it
 * reach only `data/`. It's kept to its one file there too. The path comes
 * only from the composition root; `ATTACH` is refused, so SQL can't open
 * another; defensive mode refuses SQL that could corrupt the file; and no SQL
 * is ever made from what a request sends, only given it as parameters.
 *
 * What's deleted is overwritten, as `secure_delete` is on, which it isn't
 * unless it's asked for. SQLite writes each change to a log beside the file
 * first, `-wal`, and leaves it there once it's in the file, so the log is
 * emptied too, whenever something said is deleted.
 */
import { DatabaseSync, backup } from 'node:sqlite'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

/**
 * Where a store's file goes: in `data/`, by a plain name, such as
 * `system.db`. A name can't lead anywhere else.
 */
export function storePath(name) {
  if (!/^[a-z0-9][a-z0-9.-]*\.db$/.test(name)) throw new Error(`"${name}" isn't a store's name: use lower-case letters, digits, dots and hyphens, ending .db, such as system.db`)
  return fileURLToPath(new URL(`../../data/${name}`, import.meta.url))
}

/**
 * How the tables are made, a step at a time. A file's `user_version` says how
 * many steps it's had, and opening it takes it through the rest, so a file
 * made by an older server is brought up to date, keeping what's in it. Only
 * ever add a step: a file may have had any of them.
 */
export const MIGRATIONS = [
  `
  CREATE TABLE designers (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );
  CREATE TABLE tokens (
    hash TEXT PRIMARY KEY,
    designer INTEGER NOT NULL REFERENCES designers (id),
    label TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE prototypes (
    id TEXT PRIMARY KEY,
    designer INTEGER NOT NULL REFERENCES designers (id),
    created_at TEXT NOT NULL
  );
  CREATE TABLE versions (
    prototype TEXT NOT NULL REFERENCES prototypes (id),
    number INTEGER NOT NULL,
    body TEXT NOT NULL,
    title TEXT,
    schema_version TEXT,
    saved_at TEXT NOT NULL,
    PRIMARY KEY (prototype, number)
  );`,
  `CREATE TABLE invitations (
    id TEXT PRIMARY KEY,
    prototype TEXT NOT NULL REFERENCES prototypes (id),
    hash TEXT NOT NULL UNIQUE,
    label TEXT,
    ends_at TEXT,
    created_at TEXT NOT NULL,
    withdrawn_at TEXT
  );`,
  'ALTER TABLE tokens ADD COLUMN withdrawn_at TEXT;',
  `CREATE TABLE sign_in_links (
    hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE INDEX sign_in_links_by_email ON sign_in_links (email, created_at);
  CREATE TABLE sessions (
    hash TEXT PRIMARY KEY,
    designer INTEGER NOT NULL REFERENCES designers (id),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    ended_at TEXT
  );`,
  // Tokens get ids, which aren't their hashes, so a designer can name one in
  // a form to withdraw it. Those there already get one each, at random.
  `ALTER TABLE tokens ADD COLUMN id TEXT;
  UPDATE tokens SET id = 't' || lower(hex(randomblob(10)));
  CREATE UNIQUE INDEX tokens_by_id ON tokens (id);`,
  'ALTER TABLE tokens ADD COLUMN last_used_at TEXT;',
  // A deleted prototype is kept, marked, so it can be restored.
  'ALTER TABLE prototypes ADD COLUMN deleted_at TEXT;',
  // A token made for a prototype a designer started in their account names
  // it, and each token's first use is kept, so their page knows when their
  // agent connects. A token used before has its last use as its first.
  `ALTER TABLE tokens ADD COLUMN prototype TEXT REFERENCES prototypes (id);
  ALTER TABLE tokens ADD COLUMN first_used_at TEXT;
  UPDATE tokens SET first_used_at = last_used_at;
  CREATE INDEX tokens_by_prototype ON tokens (prototype);`,
  // A prototype's draft, which its agent edits, a piece at a time, before
  // saving it as a version. Only while it's been edited since the latest
  // version: without one, the draft is that version.
  `CREATE TABLE drafts (
    prototype TEXT PRIMARY KEY REFERENCES prototypes (id),
    body TEXT NOT NULL,
    changed_at TEXT NOT NULL
  );`,
  // An invitation's key, so its link can be shown again: it's the
  // prototype's link to share, not a secret given once, as David decided on
  // 17 December 2026. It's still found by its hash. One made before has no
  // key, only its hash, so its link can't be shown.
  'ALTER TABLE invitations ADD COLUMN key TEXT;',
  // How many tokens of each kind the agent built in to the Build page has
  // used on each prototype, each day, by UTC, with each model. Only
  // numbers: what they cost is worked out when it's shown, in
  // src/domain/cost.js. Nothing used before this was kept.
  `CREATE TABLE model_usage (
    prototype TEXT NOT NULL REFERENCES prototypes (id),
    day TEXT NOT NULL,
    model TEXT NOT NULL,
    input INTEGER NOT NULL,
    cache_write INTEGER NOT NULL,
    cache_read INTEGER NOT NULL,
    output INTEGER NOT NULL,
    PRIMARY KEY (prototype, day, model)
  );
  CREATE INDEX model_usage_by_day ON model_usage (day);`,
  // What's been said on each prototype's Build page, by the designer or an
  // agent, as David decided on 23 December 2026: until then it was only in
  // the server's memory. And, for each conversation, the last of the
  // designer's messages an agent has read; the last message cleared, and the
  // last the built-in agent has had to forget, each 0 if there's none; and
  // whether that agent is part-way through its work.
  `CREATE TABLE messages (
    prototype TEXT NOT NULL REFERENCES prototypes (id),
    id INTEGER NOT NULL,
    sender TEXT NOT NULL,
    body TEXT NOT NULL,
    said_at TEXT NOT NULL,
    PRIMARY KEY (prototype, id)
  );
  CREATE TABLE conversations (
    prototype TEXT PRIMARY KEY REFERENCES prototypes (id),
    read_to INTEGER NOT NULL DEFAULT 0,
    cleared_to INTEGER NOT NULL DEFAULT 0,
    forgotten_to INTEGER NOT NULL DEFAULT 0,
    working INTEGER NOT NULL DEFAULT 0
  );`,
  // How rough a prototype looks, to everyone it's shown to: the name of a
  // look, which its designer chooses, or nothing for the app's own.
  'ALTER TABLE prototypes ADD COLUMN look TEXT;',
]

/**
 * How many pages a backup copies at a step, of 4KB each. A query waits for
 * the step under way, so it's fewer than SQLite's usual 100, for a slow disk
 * such as a network's. More steps take longer, which matters less.
 */
const BACKUP_PAGES = 10

/** An invitation's columns, as the use cases name them, with its key, if it was kept. Never its hash. */
const INVITATION = `
  SELECT id, prototype, key, label, ends_at AS endsAt, created_at AS createdAt, withdrawn_at AS withdrawnAt
  FROM invitations`

/** What a model used, added up, of each kind of token, as src/domain/cost.js takes it. */
const USED = 'model, SUM(input) AS input, SUM(cache_write) AS cacheWrite, SUM(cache_read) AS cacheRead, SUM(output) AS output'

/** Opens the store in the file at `path`, making or updating its tables. */
export function openStore(path) {
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: true, defensive: true, limits: { attach: 0 } })
  db.exec('PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON')
  const { user_version: version } = db.prepare('PRAGMA user_version').get()
  if (version > MIGRATIONS.length) throw new Error(`${path} is a store of version ${version}, which this doesn't know`)
  for (let step = version; step < MIGRATIONS.length; step++) {
    db.exec(`BEGIN; ${MIGRATIONS[step]} PRAGMA user_version = ${step + 1}; COMMIT;`)
  }

  const statements = {
    designerByEmail: db.prepare('SELECT id, email FROM designers WHERE email = ?'),
    addDesigner: db.prepare('INSERT INTO designers (email, created_at) VALUES (?, ?) RETURNING id, email'),
    addToken: db.prepare('INSERT INTO tokens (id, hash, designer, label, created_at, prototype) VALUES (?, ?, ?, ?, ?, ?)'),
    designerForToken: db.prepare(`
      SELECT designers.id, designers.email, tokens.id AS token, tokens.first_used_at AS firstUsedAt, tokens.last_used_at AS lastUsedAt,
        tokens.prototype AS madeFor
      FROM tokens JOIN designers ON designers.id = tokens.designer WHERE tokens.hash = ? AND tokens.withdrawn_at IS NULL`),
    tokenUsed: db.prepare('UPDATE tokens SET last_used_at = ? WHERE id = ?'),
    tokenFirstUsed: db.prepare('UPDATE tokens SET first_used_at = ? WHERE id = ? AND first_used_at IS NULL'),
    tokensFor: db.prepare('SELECT id, first_used_at AS firstUsedAt FROM tokens WHERE prototype = ?'),
    tokensOf: db.prepare(`
      SELECT id, label, created_at AS createdAt, last_used_at AS lastUsedAt, withdrawn_at AS withdrawnAt
      FROM tokens WHERE designer = ? ORDER BY withdrawn_at IS NOT NULL, created_at DESC, id`),
    tokenById: db.prepare('SELECT id, designer, label, created_at AS createdAt, last_used_at AS lastUsedAt, withdrawn_at AS withdrawnAt FROM tokens WHERE id = ?'),
    withdrawTokenById: db.prepare('UPDATE tokens SET withdrawn_at = ? WHERE id = ? AND withdrawn_at IS NULL'),
    token: db.prepare('SELECT designers.email, tokens.label, tokens.created_at AS createdAt, tokens.withdrawn_at AS withdrawnAt FROM tokens JOIN designers ON designers.id = tokens.designer WHERE tokens.hash = ?'),
    withdrawToken: db.prepare('UPDATE tokens SET withdrawn_at = ? WHERE hash = ? AND withdrawn_at IS NULL'),
    withdrawTokensOf: db.prepare('UPDATE tokens SET withdrawn_at = ? WHERE designer = ? AND withdrawn_at IS NULL'),
    addPrototype: db.prepare('INSERT INTO prototypes (id, designer, created_at) VALUES (?, ?, ?)'),
    prototype: db.prepare(`
      SELECT prototypes.id, prototypes.designer, designers.email, prototypes.created_at AS createdAt, prototypes.deleted_at AS deletedAt, prototypes.look
      FROM prototypes JOIN designers ON designers.id = prototypes.designer WHERE prototypes.id = ?`),
    setLook: db.prepare('UPDATE prototypes SET look = ? WHERE id = ?'),
    deletePrototype: db.prepare('UPDATE prototypes SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL'),
    restorePrototype: db.prepare('UPDATE prototypes SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL'),
    addVersion: db.prepare(`
      INSERT INTO versions (prototype, number, body, title, schema_version, saved_at)
      VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM versions WHERE prototype = ?), ?, ?, ?, ?)
      RETURNING number`),
    dropDraft: db.prepare('DELETE FROM drafts WHERE prototype = ?'),
    draft: db.prepare('SELECT body, changed_at AS changedAt FROM drafts WHERE prototype = ?'),
    setDraft: db.prepare(`
      INSERT INTO drafts (prototype, body, changed_at) VALUES (?, ?, ?)
      ON CONFLICT (prototype) DO UPDATE SET body = excluded.body, changed_at = excluded.changed_at`),
    latestVersion: db.prepare(`
      SELECT number AS version, body, title, schema_version AS schemaVersion, saved_at AS savedAt
      FROM versions WHERE prototype = ? ORDER BY number DESC LIMIT 1`),
    prototypesOf: db.prepare(`
      SELECT prototypes.id, versions.number AS version, versions.title, versions.saved_at AS savedAt
      FROM prototypes
      JOIN versions ON versions.prototype = prototypes.id
        AND versions.number = (SELECT MAX(number) FROM versions WHERE prototype = prototypes.id)
      WHERE prototypes.designer = ? AND prototypes.deleted_at IS NULL
      ORDER BY versions.saved_at DESC, prototypes.id`),
    allPrototypes: db.prepare(`
      SELECT prototypes.id, designers.email, versions.number AS version, versions.title, versions.saved_at AS savedAt,
        prototypes.deleted_at AS deletedAt
      FROM prototypes
      JOIN designers ON designers.id = prototypes.designer
      JOIN versions ON versions.prototype = prototypes.id
        AND versions.number = (SELECT MAX(number) FROM versions WHERE prototype = prototypes.id)
      ORDER BY versions.saved_at DESC, prototypes.id`),
    latestTitle: db.prepare('SELECT title FROM versions WHERE prototype = ? ORDER BY number DESC LIMIT 1'),
    addInvitation: db.prepare('INSERT INTO invitations (id, prototype, key, hash, label, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    invitation: db.prepare(`${INVITATION} WHERE id = ?`),
    invitationByHash: db.prepare(`${INVITATION} WHERE hash = ?`),
    invitationsTo: db.prepare(`${INVITATION} WHERE prototype = ? ORDER BY created_at DESC, id`),
    withdrawInvitation: db.prepare('UPDATE invitations SET withdrawn_at = ? WHERE id = ? AND withdrawn_at IS NULL'),
    addLink: db.prepare('INSERT INTO sign_in_links (hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)'),
    link: db.prepare('SELECT email, created_at AS createdAt, expires_at AS expiresAt, used_at AS usedAt FROM sign_in_links WHERE hash = ?'),
    useLink: db.prepare('UPDATE sign_in_links SET used_at = ? WHERE hash = ? AND used_at IS NULL'),
    linksSince: db.prepare('SELECT COUNT(*) AS count FROM sign_in_links WHERE email = ? AND created_at > ?'),
    addSession: db.prepare('INSERT INTO sessions (hash, designer, created_at, expires_at) VALUES (?, ?, ?, ?)'),
    session: db.prepare(`
      SELECT designers.id, designers.email, sessions.expires_at AS expiresAt, sessions.ended_at AS endedAt
      FROM sessions JOIN designers ON designers.id = sessions.designer WHERE sessions.hash = ?`),
    endSession: db.prepare('UPDATE sessions SET ended_at = ? WHERE hash = ? AND ended_at IS NULL'),
    addUsage: db.prepare(`
      INSERT INTO model_usage (prototype, day, model, input, cache_write, cache_read, output) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (prototype, day, model) DO UPDATE SET input = input + excluded.input, cache_write = cache_write + excluded.cache_write,
        cache_read = cache_read + excluded.cache_read, output = output + excluded.output`),
    usageOn: db.prepare(`
      SELECT ${USED} FROM model_usage
      JOIN prototypes ON prototypes.id = model_usage.prototype
      WHERE prototypes.designer = ? AND day = ?
      GROUP BY model`),
    usageOfTheirs: db.prepare(`
      SELECT prototype, ${USED} FROM model_usage
      JOIN prototypes ON prototypes.id = model_usage.prototype
      WHERE prototypes.designer = ? AND prototypes.deleted_at IS NULL
      GROUP BY prototype, model`),
    usageOf: db.prepare(`SELECT ${USED} FROM model_usage WHERE prototype = ? GROUP BY model`),
    usageOfEach: db.prepare(`SELECT prototype, ${USED} FROM model_usage GROUP BY prototype, model`),
    usageBetween: db.prepare(`SELECT ${USED} FROM model_usage WHERE day BETWEEN ? AND ? GROUP BY model`),
    addMessage: db.prepare('INSERT INTO messages (prototype, id, sender, body, said_at) VALUES (?, ?, ?, ?, ?)'),
    // All but the latest so many.
    dropOldMessages: db.prepare(`
      DELETE FROM messages WHERE prototype = ? AND id <= (SELECT id FROM messages WHERE prototype = ? ORDER BY id DESC LIMIT 1 OFFSET ?)`),
    messagesOf: db.prepare('SELECT id, sender AS "from", body AS text, said_at AS at FROM messages WHERE prototype = ? ORDER BY id'),
    conversation: db.prepare('SELECT read_to AS readTo, cleared_to AS clearedTo, forgotten_to AS forgottenTo FROM conversations WHERE prototype = ?'),
    setConversation: db.prepare(`
      INSERT INTO conversations (prototype, read_to, cleared_to, forgotten_to, working) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (prototype) DO UPDATE SET read_to = excluded.read_to, cleared_to = excluded.cleared_to,
        forgotten_to = excluded.forgotten_to, working = excluded.working`),
    // Notes the last message there was, before they're deleted.
    markCleared: db.prepare(`
      INSERT INTO conversations (prototype, cleared_to) SELECT prototype, MAX(id) FROM messages WHERE prototype = ? GROUP BY prototype
      ON CONFLICT (prototype) DO UPDATE SET cleared_to = excluded.cleared_to, working = 0`),
    dropMessages: db.prepare('DELETE FROM messages WHERE prototype = ?'),
    interrupted: db.prepare('SELECT prototype FROM conversations WHERE working = 1 ORDER BY prototype'),
  }
  const row = value => value && { ...value }
  /** Makes several changes at once: in one transaction, so none is ever made without the others. Returns what `changes` does. */
  const together = changes => {
    db.exec('BEGIN')
    try {
      const result = changes()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  const dropConversation = id => {
    statements.markCleared.run(id)
    statements.dropMessages.run(id)
  }
  // Puts what's in the log in the file, and cuts the log to nothing. It
  // leaves it for next time if another program is using the store, such as
  // `npm run backup`.
  const emptyLog = () => { db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() }

  return {
    designerByEmail: email => row(statements.designerByEmail.get(email)),
    addDesigner: ({ email, createdAt }) => row(statements.addDesigner.get(email, createdAt)),
    addToken: ({ id, hash, designer, label, createdAt, prototype }) => { statements.addToken.run(id, hash, designer, label ?? null, createdAt, prototype ?? null) },
    /** The designer a live token is for, `{ id, email }`, with the token's id, `token`, when it was last used, and the prototype it was made for, `madeFor`, if any. */
    designerForToken: hash => row(statements.designerForToken.get(hash)),
    tokenUsed: (id, at) => { statements.tokenUsed.run(at, id) },
    tokenFirstUsed: (id, at) => { statements.tokenFirstUsed.run(at, id) },
    /** The tokens made for the prototype `id`, each `{ id, firstUsedAt }`. */
    tokensFor: id => statements.tokensFor.all(id).map(row),
    /** A designer's tokens, live ones first, then newest first. Never their hashes. */
    tokensOf: designer => statements.tokensOf.all(designer).map(row),
    tokenById: id => row(statements.tokenById.get(id)),
    withdrawTokenById: (id, at) => { statements.withdrawTokenById.run(at, id) },
    token: hash => row(statements.token.get(hash)),
    withdrawToken: (hash, at) => { statements.withdrawToken.run(at, hash) },
    /** Withdraws every live token of the designer. Returns how many. */
    withdrawTokensOf: (designer, at) => Number(statements.withdrawTokensOf.run(at, designer).changes),
    addPrototype: ({ id, designer, createdAt }) => { statements.addPrototype.run(id, designer, createdAt) },
    /** A prototype, deleted or not, with its designer's id, and its look, null for the app's own. */
    prototype: id => row(statements.prototype.get(id)),
    /** Keeps how rough a prototype looks: a look's name, or null for the app's own. */
    setLook: (id, look) => { statements.setLook.run(look, id) },
    /** Marks a prototype deleted. Nothing of it is removed but its conversation, which is deleted for good. */
    deletePrototype: (id, at) => {
      together(() => {
        statements.deletePrototype.run(at, id)
        dropConversation(id)
      })
      emptyLog()
    },
    /** Marks a deleted prototype not deleted. Returns whether it was this that restored it. */
    restorePrototype: id => Number(statements.restorePrototype.run(id).changes) === 1,
    /**
     * Adds a version of a prototype, and starts its draft again from it, at
     * once: in one transaction, so neither is ever done without the other.
     * Returns its number.
     */
    addVersion: ({ prototype, body, title, schemaVersion, savedAt }) => together(() => {
      const { number } = statements.addVersion.get(prototype, prototype, body, title ?? null, schemaVersion ?? null, savedAt)
      statements.dropDraft.run(prototype)
      return number
    }),
    /** A prototype's draft, `{ body, changedAt }`, if it's been edited since its latest version. */
    draft: id => row(statements.draft.get(id)),
    /** Keeps a prototype's draft, as edited. */
    setDraft: ({ prototype, body, changedAt }) => { statements.setDraft.run(prototype, body, changedAt) },
    /** Forgets a prototype's edits, so its draft is its latest version again. */
    dropDraft: id => { statements.dropDraft.run(id) },
    latestVersion: id => row(statements.latestVersion.get(id)),
    /** A designer's prototypes, but not those deleted, each with its latest version. */
    prototypesOf: designer => statements.prototypesOf.all(designer).map(row),
    /** Every designer's prototypes, deleted too, each with its latest version and its designer's address. */
    allPrototypes: () => statements.allPrototypes.all().map(row),
    /** The title of a prototype's latest version, without reading its body. */
    latestTitle: id => statements.latestTitle.get(id)?.title,
    /** Adds an invitation, with its key, and its key's hash, which it's found by. */
    addInvitation: ({ id, prototype, key, hash, label, createdAt }) => { statements.addInvitation.run(id, prototype, key, hash, label, createdAt) },
    invitation: id => row(statements.invitation.get(id)),
    invitationByHash: hash => row(statements.invitationByHash.get(hash)),
    /** A prototype's invitations, newest first. */
    invitationsTo: prototype => statements.invitationsTo.all(prototype).map(row),
    withdrawInvitation: (id, at) => { statements.withdrawInvitation.run(at, id) },
    addLink: ({ hash, email, createdAt, expiresAt }) => { statements.addLink.run(hash, email, createdAt, expiresAt) },
    link: hash => row(statements.link.get(hash)),
    /** Marks a link used. Returns whether it was this that used it. */
    useLink: (hash, at) => Number(statements.useLink.run(at, hash).changes) === 1,
    /** How many links this address has been sent since `at`. */
    linksSince: (email, at) => statements.linksSince.get(email, at).count,
    addSession: ({ hash, designer, createdAt, expiresAt }) => { statements.addSession.run(hash, designer, createdAt, expiresAt) },
    /** A session, by its hash, with its designer's id and email. */
    session: hash => row(statements.session.get(hash)),
    endSession: (hash, at) => { statements.endSession.run(at, hash) },
    /** Adds the tokens a model used on a prototype, on a day, such as 2026-12-23, to those it's used already. */
    addUsage: ({ prototype, day, model, input, cacheWrite, cacheRead, output }) => { statements.addUsage.run(prototype, day, model, input, cacheWrite, cacheRead, output) },
    /** What each model has used on a day, on all of a designer's prototypes together, deleted ones too: `{ model, input, cacheWrite, cacheRead, output }`. */
    usageOn: (designer, day) => statements.usageOn.all(designer, day).map(row),
    /** What each model has used on each of a designer's prototypes, but not those deleted: `{ prototype, model, input, cacheWrite, cacheRead, output }`. */
    usageOfTheirs: designer => statements.usageOfTheirs.all(designer).map(row),
    /** The same for one prototype, without its `prototype`. */
    usageOf: prototype => statements.usageOf.all(prototype).map(row),
    /** The same for every designer's, deleted ones too. */
    usageOfEach: () => statements.usageOfEach.all().map(row),
    /** The same for everyone's together, not each prototype's, from one day to another, both counted. */
    usageBetween: (from, to) => statements.usageBetween.all(from, to).map(row),
    /** Keeps a message said on a prototype's Build page, `from` the designer or the agent, and deletes all but the latest `keep`. */
    addMessage: ({ prototype, id, from, text, at, keep }) => {
      const dropped = together(() => {
        statements.addMessage.run(prototype, id, from, text, at)
        return statements.dropOldMessages.run(prototype, prototype, keep).changes
      })
      if (dropped > 0) emptyLog()
    },
    /** What's been said on a prototype's Build page, oldest first, each `{ id, from, text, at }`. */
    messagesOf: id => statements.messagesOf.all(id).map(row),
    /** How a prototype's conversation stands: `{ readTo, clearedTo, forgottenTo }`, each a message's id, or 0. */
    conversation: id => row(statements.conversation.get(id)) ?? { readTo: 0, clearedTo: 0, forgottenTo: 0 },
    /** Keeps that, and whether the built-in agent is part-way through its work, `working`. */
    setConversation: ({ prototype, readTo, clearedTo, forgottenTo, working }) => { statements.setConversation.run(prototype, readTo, clearedTo, forgottenTo, working ? 1 : 0) },
    /** Deletes what's been said on a prototype's Build page, for good. */
    clearConversation: id => {
      together(() => dropConversation(id))
      emptyLog()
    },
    /** The ids of the prototypes the built-in agent is kept as part-way through its work on. */
    interrupted: () => statements.interrupted.all().map(({ prototype }) => prototype),
    /** SQLite's limits on this connection, so a test can see ATTACH is refused. */
    limits: () => ({ ...db.limits }),
    /** Whether the file answers, for the health check. */
    answers: () => {
      try {
        return db.prepare('SELECT 1 AS one').get().one === 1
      } catch {
        return false
      }
    },
    /**
     * Copies the store, as it is at one moment, to another file, with SQLite's
     * own backup, which is safe while the server is saving: `path` is from
     * storePath, never from a request. It's made off the main thread, a few
     * pages at a time, but a query waits for the step under way. `signal`
     * gives it up between steps, leaving the file part made. Returns how many
     * pages it copied.
     */
    backupTo: (path, { signal } = {}) => backup(db, path, { rate: BACKUP_PAGES, progress: () => signal?.throwIfAborted() }),
    close: () => db.close(),
  }
}

/**
 * How to read the whole of each table that holds whole prototypes, or what's
 * been said about them, so nearly all of the store: each row's body, and
 * what's kept after it.
 */
export const SLICED = {
  versions: 'SELECT length(body) + length(saved_at) FROM versions NOT INDEXED',
  drafts: 'SELECT length(body) + length(changed_at) FROM drafts NOT INDEXED',
  messages: 'SELECT length(body) + length(said_at) FROM messages NOT INDEXED',
}

/** The longest the check of a copy holds up the server at once, but for one row, in milliseconds. */
const SLICE_MS = 10

/**
 * Checks a copy of the store is whole, and throws if it isn't. It only reads
 * it: it's never migrated, nor its journal mode changed. SQLite may leave
 * files beside it, `-wal` and `-shm`, with nothing in them.
 *
 * SQLite's integrity check runs on the main thread, in one go, and takes
 * longer the bigger the store: too long, for a big one, for a server that's
 * answering requests, and a thread or process of its own would need more
 * permissions. So each table is checked by itself, and those in SLICED,
 * which are nearly all of it, aren't given to it. Every row of theirs is
 * read instead, which fails on a page that's missing or spoilt, a slice at a
 * time, resting as long between slices, and their index is checked to have
 * as many rows. `signal` stops it at the next rest.
 */
export async function checkCopy(path, { signal, sliceMs = SLICE_MS } = {}) {
  const rest = () => setTimeout(sliceMs, undefined, { signal })
  const db = new DatabaseSync(path, { readOnly: true, defensive: true, limits: { attach: 0 } })
  try {
    // An empty file is a sound database, with nothing in it.
    const { user_version: version } = db.prepare('PRAGMA user_version').get()
    if (version !== MIGRATIONS.length) throw new Error(`the copy isn't whole: it's of version ${version}, not ${MIGRATIONS.length}`)

    const integrity = db.prepare('SELECT integrity_check AS result FROM pragma_integrity_check(?)')
    for (const { name } of db.prepare(`SELECT name FROM sqlite_schema WHERE type = 'table'`).all()) {
      await rest()
      if (!SLICED[name]) {
        const { result } = integrity.get(name)
        if (result !== 'ok') throw new Error(`the copy isn't whole: SQLite's check of ${name} failed`)
        continue
      }
      let rows = 0
      let started = performance.now()
      for (const _ of db.prepare(SLICED[name]).iterate()) {
        rows++
        if (performance.now() - started < sliceMs) continue
        await rest()
        started = performance.now()
      }
      const { indexed } = db.prepare(`SELECT COUNT(*) AS indexed FROM ${name} INDEXED BY sqlite_autoindex_${name}_1`).get()
      if (indexed !== rows) throw new Error(`the copy isn't whole: ${name} has ${rows} rows, and its index ${indexed}`)
    }
  } finally {
    db.close()
  }
}
