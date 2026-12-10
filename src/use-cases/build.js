/**
 * The Build page: a designer watching their prototype change as their agent
 * works on it, and their agent showing them things on it.
 *
 * Ports:
 *
 * - `store`: where prototypes and their versions are kept
 * - `watching`: the Build pages open on each prototype
 *
 * A prototype that's someone else's is answered as one that doesn't exist,
 * as everywhere else.
 */
import { readShow } from '../domain/show.js'
import { mayOpenPrototype } from './prototypes.js'

/**
 * Starts the designer watching their prototype `id`: `watcher`, `{ tell,
 * end }`, is told of each version saved and each thing shown, until
 * `stop()`. Returns `{ latest, stop }`, with the latest version's number
 * and when it was saved, or `{ notFound }`.
 */
export function watch(designer, id, watcher, { store, watching }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const { version, savedAt } = store.latestVersion(id)
  return { latest: { version, savedAt }, stop: watching.add(id, watcher) }
}

/**
 * Shows the Build pages open on the designer's prototype `id` what their
 * agent asked: a screen, a component, a caption. Nothing is kept. Returns
 * `{ watching }`, how many pages were shown it, or `{ errors }`, or
 * `{ notFound }`.
 */
export function show(designer, id, asked, { store, watching }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const read = readShow(asked, JSON.parse(store.latestVersion(id).body))
  if (read.errors) return read
  return { watching: watching.tell(id, 'show', read.show) }
}
