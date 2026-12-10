/**
 * When each prototype's draft was edited, in the last minute, so the
 * number of edits a minute can be capped (src/domain/draft.js). Held in
 * this server's memory, and never kept: a restart forgets it, which only
 * lets an agent edit a little sooner.
 */

/** A new record of edits, with none in it. */
export function edits() {
  const all = new Map()
  return {
    /** When the prototype `id`'s draft was edited in the last minute, each an ISO 8601 time. */
    times: id => all.get(id) ?? [],

    /** Records an edit to the prototype `id`'s draft, `at`, an ISO 8601 time, and forgets those over a minute before it. */
    add(id, at) {
      const since = Date.parse(at) - 60_000
      all.set(id, [...(all.get(id) ?? []).filter(time => Date.parse(time) > since), at])
    },
  }
}
