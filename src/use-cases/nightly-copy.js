/**
 * The server's nightly copy of its store, made by the server itself, as
 * SQLite's write-ahead log needs every process that opens the store to be on
 * one machine.
 */
import { copyIsDue } from '../domain/nightly-copy.js'

/**
 * `files` makes the copy, and says when the last good one was made: see
 * src/adapters/nightly-files.js. `log` and `logError` are given a line each,
 * which never says anything of what's in the store.
 */
export function nightlyCopy({ files, now, log, logError }) {
  const stopping = new AbortController()
  let last = lastMade()
  let tried
  let underWay

  /** When the last good copy was made. If that can't be told, one is due. */
  function lastMade() {
    try {
      return files.lastMade()
    } catch {
      return undefined
    }
  }

  async function make() {
    tried = now()
    try {
      const pages = await files.make(stopping.signal)
      last = now()
      const seconds = Math.round((Date.parse(last) - Date.parse(tried)) / 1000)
      log(`Made the nightly copy of the store, ${files.name}, and checked it: ${pages} pages, in ${seconds} seconds`)
    } catch (error) {
      if (stopping.signal.aborted) log('Gave up the nightly copy of the store under way, as the server is stopping')
      else logError(`Couldn't make the nightly copy of the store: ${error.message}. The last good copy is kept, and it's tried again in an hour.`)
    }
  }

  return {
    /**
     * Makes a copy, if one is due, and none is under way. Never throws: a
     * copy that fails is only logged.
     */
    async check() {
      if (underWay || stopping.signal.aborted || !copyIsDue({ last, tried, now: now() })) return
      underWay = make()
      await underWay
      underWay = undefined
    },
    /** Gives up any copy under way, and waits until it has, so the store can be closed. Makes no more. */
    async stop() {
      stopping.abort()
      await underWay
    },
  }
}
