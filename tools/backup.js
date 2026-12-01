// Copies the store, as it is at this moment, to a file of its own in data/,
// with SQLite's own backup, which is safe while the server is running and
// saving. Whatever runs the server copies it somewhere else from there.
//
//   npm run backup                 data/backup-2026-12-01-1250.db
//   npm run backup -- nightly.db   data/nightly.db
//
// STORE names the store to copy, as for the server.
import { openStore, storePath } from '../src/adapters/sqlite.js'

const now = new Date().toISOString()
const name = process.argv[2] ?? `backup-${now.slice(0, 10)}-${now.slice(11, 13)}${now.slice(14, 16)}.db`
const source = process.env.STORE ?? 'system.db'
if (name === source) {
  console.error(`That's the store itself: give the copy another name`)
  process.exit(1)
}

const store = openStore(storePath(source))
try {
  const pages = await store.backupTo(storePath(name))
  console.log(`Copied ${source} to data/${name}, ${pages} pages`)
} finally {
  store.close()
}
