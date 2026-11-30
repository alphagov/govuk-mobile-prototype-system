/**
 * The store: designers, their tokens' hashes, prototypes and every version of
 * each, in one SQLite file, with node:sqlite.
 *
 * node:sqlite doesn't obey Node's permission model: it can open or create a
 * file anywhere. So it's kept to its one file here instead. The path comes
 * only from the composition root; `ATTACH` is refused, so SQL can't open
 * another; defensive mode refuses SQL that could corrupt the file; and no SQL
 * is ever made from what a request sends, only given it as parameters.
 */
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

/**
 * Where a store's file goes: in `data/`, by a plain name, such as
 * `system.db`. A name can't lead anywhere else.
 */
export function storePath(name) {
  if (!/^[a-z0-9][a-z0-9.-]*\.db$/.test(name)) throw new Error(`"${name}" isn't a store's name, such as system.db`)
  return fileURLToPath(new URL(`../../data/${name}`, import.meta.url))
}

/** The tables. `user_version` says which of these a file has. */
const SCHEMA = `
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
  );
  PRAGMA user_version = 1;
`

/** Opens the store in the file at `path`, making its tables if it's new. */
export function openStore(path) {
  const db = new DatabaseSync(path, { enableForeignKeyConstraints: true, defensive: true, limits: { attach: 0 } })
  db.exec('PRAGMA journal_mode = WAL')
  const { user_version: version } = db.prepare('PRAGMA user_version').get()
  if (version === 0) db.exec(`BEGIN; ${SCHEMA} COMMIT;`)
  else if (version !== 1) throw new Error(`${path} is a store of version ${version}, which this doesn't know`)

  const statements = {
    designerByEmail: db.prepare('SELECT id, email FROM designers WHERE email = ?'),
    addDesigner: db.prepare('INSERT INTO designers (email, created_at) VALUES (?, ?) RETURNING id, email'),
    addToken: db.prepare('INSERT INTO tokens (hash, designer, label, created_at) VALUES (?, ?, ?, ?)'),
    designerForToken: db.prepare('SELECT designers.id, designers.email FROM tokens JOIN designers ON designers.id = tokens.designer WHERE tokens.hash = ?'),
    addPrototype: db.prepare('INSERT INTO prototypes (id, designer, created_at) VALUES (?, ?, ?)'),
    prototype: db.prepare('SELECT id, designer, created_at AS createdAt FROM prototypes WHERE id = ?'),
    addVersion: db.prepare(`
      INSERT INTO versions (prototype, number, body, title, schema_version, saved_at)
      VALUES (?, (SELECT COALESCE(MAX(number), 0) + 1 FROM versions WHERE prototype = ?), ?, ?, ?, ?)
      RETURNING number`),
    latestVersion: db.prepare(`
      SELECT number AS version, body, title, schema_version AS schemaVersion, saved_at AS savedAt
      FROM versions WHERE prototype = ? ORDER BY number DESC LIMIT 1`),
    prototypesOf: db.prepare(`
      SELECT prototypes.id, versions.number AS version, versions.title, versions.saved_at AS savedAt
      FROM prototypes
      JOIN versions ON versions.prototype = prototypes.id
        AND versions.number = (SELECT MAX(number) FROM versions WHERE prototype = prototypes.id)
      WHERE prototypes.designer = ?
      ORDER BY versions.saved_at DESC, prototypes.id`),
  }
  const row = value => value && { ...value }

  return {
    designerByEmail: email => row(statements.designerByEmail.get(email)),
    addDesigner: ({ email, createdAt }) => row(statements.addDesigner.get(email, createdAt)),
    addToken: ({ hash, designer, label, createdAt }) => { statements.addToken.run(hash, designer, label ?? null, createdAt) },
    designerForToken: hash => row(statements.designerForToken.get(hash)),
    addPrototype: ({ id, designer, createdAt }) => { statements.addPrototype.run(id, designer, createdAt) },
    prototype: id => row(statements.prototype.get(id)),
    addVersion: ({ prototype, body, title, schemaVersion, savedAt }) =>
      statements.addVersion.get(prototype, prototype, body, title ?? null, schemaVersion ?? null, savedAt).number,
    latestVersion: id => row(statements.latestVersion.get(id)),
    prototypesOf: designer => statements.prototypesOf.all(designer).map(row),
    /** SQLite's limits on this connection, so a test can see ATTACH is refused. */
    limits: () => ({ ...db.limits }),
    close: () => db.close(),
  }
}
