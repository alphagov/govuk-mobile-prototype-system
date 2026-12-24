/**
 * Who's watching each prototype: the Build pages open on it, each with its
 * stream of events (src/adapters/build.js). Held in this server's memory,
 * and never kept: a page that loses its stream, as when the server restarts,
 * opens another.
 *
 * So it needs every page and every save to reach the one server, as the
 * store does: there's one server task. Run more than one, and a save to one
 * wouldn't reach a page watching through another.
 */

/** A new record of who's watching, with no one in it. */
export function watching() {
  const watchers = new Map()

  return {
    /**
     * Adds a watcher of the prototype `id`: `{ designer, tell(event, data),
     * end() }`, `designer` being the id of whoever's watching. Returns
     * `stop()`, which takes it out.
     */
    add(id, watcher) {
      if (!watchers.has(id)) watchers.set(id, new Set())
      watchers.get(id).add(watcher)
      return () => {
        watchers.get(id)?.delete(watcher)
        if (watchers.get(id)?.size === 0) watchers.delete(id)
      }
    },

    /** Tells everyone watching the prototype `id` of an event, by its name. Returns how many were told. */
    tell(id, event, data) {
      const told = [...(watchers.get(id) ?? [])]
      for (const watcher of told) watcher.tell(event, data)
      return told.length
    },

    /** Tells everyone watching any prototype. */
    tellAll(event, data) {
      for (const each of watchers.values()) for (const watcher of [...each]) watcher.tell(event, data)
    },

    /** Ends the stream of everyone watching the prototype `id`, as when it's deleted. */
    end(id) {
      for (const watcher of [...(watchers.get(id) ?? [])]) watcher.end()
    },

    /**
     * Ends the streams the person with the id `designer` has open on
     * prototypes they may no longer: `mayWatch(id)` is whether they still
     * may. Each is taken out at once, so nothing more is sent to it.
     */
    endFor(designer, mayWatch) {
      for (const [id, each] of watchers) {
        if (mayWatch(id)) continue
        for (const watcher of [...each].filter(watcher => watcher.designer === designer)) {
          each.delete(watcher)
          watcher.end()
        }
      }
    },

    /** How many are watching the prototype `id`. */
    count: id => watchers.get(id)?.size ?? 0,

    /** Ends every watcher's stream, as the server stops, so it needn't wait for them. */
    endAll() {
      for (const each of watchers.values()) for (const watcher of each) watcher.end()
    },
  }
}
