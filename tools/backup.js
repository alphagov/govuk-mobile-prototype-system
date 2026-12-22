// Copies the store by hand, as it is at this moment, to a file of its own in
// data/, with SQLite's own backup, which is safe while the server is running
// and saving. The server makes a copy each night itself, data/nightly.db, so
// this is for one at another time, such as before trying something risky.
//
//   npm run backup                 data/backup-2026-12-01-1250.db
//   npm run backup -- before.db    data/before.db
//
// Run it only on the server's own machine: hosted, inside the server's running
// task, never in a task of its own. SQLite's write-ahead log needs every
// process that has the store open to be on one machine, and the store could
// be damaged if they weren't: https://sqlite.org/wal.html
//
// STORE names the store to copy, as for the server.
import { isNightly } from '../src/adapters/nightly-files.js'
import { openStore, storePath } from '../src/adapters/sqlite.js'

const now = new Date().toISOString()
const name = process.argv[2] ?? `backup-${now.slice(0, 10)}-${now.slice(11, 13)}${now.slice(14, 16)}.db`
const source = process.env.STORE ?? 'system.db'
if (name === source) {
  console.error(`That's the store itself: give the copy another name`)
  process.exit(1)
}
if (isNightly(name)) {
  console.error(`The server makes ${name} itself: give the copy another name`)
  process.exit(1)
}

const store = openStore(storePath(source))
try {
  const pages = await store.backupTo(storePath(name))
  console.log(`Copied ${source} to data/${name}, ${pages} pages`)
} finally {
  store.close()
}
