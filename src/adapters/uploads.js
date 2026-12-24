/**
 * The images each prototype's designer has been allowed to upload in the last
 * day, so how many a minute can be capped, and so those never sent in a
 * message can be deleted with the chat. Held in this server's memory: a
 * restart forgets them, and the bucket still deletes them itself.
 */

const DAY = 24 * 60 * 60 * 1000

/** A new record of uploads, with none in it. */
export function uploads() {
  const all = new Map()
  return {
    /** Records that the image `image` may be uploaded for the prototype `id`, `at`, an ISO 8601 time, and forgets those over a day before it. */
    add(id, image, at) {
      const since = Date.parse(at) - DAY
      all.set(id, [...(all.get(id) ?? []).filter(upload => Date.parse(upload.at) > since), { image, at }])
    },

    /** Each upload allowed for the prototype `id`: `{ image, at }`. */
    of: id => all.get(id) ?? [],
  }
}
