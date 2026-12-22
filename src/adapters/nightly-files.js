/**
 * The nightly copy's files, in `data/`. A copy is made under another name,
 * checked, and only then renamed over the last, so the last good one is there
 * until there's another.
 */
import { renameSync, rmSync, statSync } from 'node:fs'
import { checkCopy, storePath } from './sqlite.js'

/** What SQLite may keep beside a database's file, and read back into it: its logs, and their index. */
const BESIDE = ['-journal', '-wal', '-shm']

/** What the nightly copy of the store named `source` is called: nightly.db, for the server's own. */
export function nightlyName(source) {
  return source === 'system.db' ? 'nightly.db' : `nightly-${source}`
}

/** Whether a copy made by hand can't have this name, as it's the nightly copy's, or its part-made one's. */
export function isNightly(name) {
  return /^(part-)?nightly[.-]/.test(name)
}

/** The nightly copy of `store`, open, whose file is named `source`. */
export function nightlyFiles(store, source) {
  const name = nightlyName(source)
  const copy = storePath(name)
  const part = storePath(`part-${name}`)
  const remove = (path, suffixes) => { for (const suffix of suffixes) rmSync(`${path}${suffix}`, { force: true }) }

  return {
    name,
    /** When the last good copy was made, if there is one. */
    lastMade: () => statSync(copy, { throwIfNoEntry: false })?.mtime.toISOString(),
    /**
     * Makes a copy, checks it, and puts it in place of the last. Throws if it
     * can't, leaving the last as it was. Returns how many pages it has.
     */
    make: async signal => {
      // One left by a server that was killed while making it.
      remove(part, ['', ...BESIDE])
      try {
        const pages = await store.backupTo(part, { signal })
        await checkCopy(part, { signal })
        // Left by someone who opened the last copy: SQLite would read them
        // into the new one.
        remove(copy, BESIDE)
        renameSync(part, copy)
        return pages
      } finally {
        remove(part, ['', ...BESIDE])
      }
    },
  }
}
