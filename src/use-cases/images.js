/**
 * Images in the chat on the Build page. The designer's page uploads each one
 * itself, straight to a private bucket, once it's been allowed to, and then
 * names it in a message. Nothing about it is believed until it's been read
 * from the bucket and checked, and it's checked each time it's read, as the
 * page could upload another in its place until its five minutes are up.
 *
 * An admin can turn them off, for everyone, and on again. Off, none can be
 * uploaded or sent, and Claude is given none it hasn't been (built-in-agent.js).
 * Those in a chat are still shown until they're a day old.
 *
 * Ports:
 *
 * - `images`: the bucket (src/adapters/image-bucket.js), or undefined where
 *   there isn't one, and so no images
 * - `uploads`: those each prototype's designer has been allowed to add
 * - `newImageId()`: a new image's id
 * - `store` and `conversations`: the prototypes, and what's been said on each.
 *   Whether an admin has turned images off is in the store too
 * - `watching`: the Build pages open, which hear as they're turned off or on
 * - `now()`: the time, as an ISO 8601 string
 * - `logError`: told what went wrong, never which image, or whose
 */
import { IMAGES_OFF, UPLOADS_A_MINUTE, UPLOAD_LATER, checkImage, isKept, readUpload } from '../domain/image.js'
import { chatImagesFrom, mayChangeChatImages, maySeePeople, readChange } from '../domain/people.js'
import { mayOpen, mayTalk } from '../domain/prototype.js'

/** What to say where there's no bucket, or no Claude to look at one. */
export const NO_IMAGES = 'Images cannot be added on this site'
const NOT_NOW = 'Your images cannot be checked at the moment. Wait a minute, then try again'
const GONE = 'An image is no longer kept. Add it again'

/** Whether images are `on` or `off`, for everyone, as an admin has turned them: `off` if the store can't say. */
function setting({ store, logError }) {
  try {
    return chatImagesFrom(store.chatImages())
  } catch (error) {
    // SQLite's own words for the kind of error, such as "database is locked".
    logError(`Images in the chat are off, as the store can't say whether they're on: ${error.errstr ?? error.name}`)
    return 'off'
  }
}

/** Why no image can be taken now, a sentence, or undefined if one can. Asked afresh each time, as it can change at any moment. */
export function whyNoImages(ports) {
  if (!ports.images) return NO_IMAGES
  return setting(ports) === 'on' ? undefined : IMAGES_OFF
}

/** How images stand, for whoever may see the Admin section: `{ found: { setting, mayChange } }`, `setting` being undefined, with nothing to change, where there's no bucket; or `{ notFound }`. */
export function findChatImages(person, ports) {
  if (!maySeePeople(person)) return { notFound: true }
  if (!ports.images) return { found: { mayChange: false } }
  return { found: { setting: setting(ports), mayChange: mayChangeChatImages(person) } }
}

/**
 * Turns images on or off, for everyone, as a form gave, records it, and has
 * every Build page open offer them or not, at once. Returns `{ changed }`,
 * which they now are, or `{ error }`, a sentence, or `{ notFound }`, as where
 * there's no bucket, and so nothing to turn on. As with the month's limit
 * (costs.js), asking for what's so already isn't recorded, and `person` must
 * be as their session now is.
 */
export function changeChatImages(person, given, ports) {
  const { store, images, watching, now } = ports
  if (!images || !mayChangeChatImages(person)) return { notFound: true }
  const { value, error } = readChange('chatImages', given)
  if (error) return { error }
  const was = setting(ports)
  if (value !== was) {
    store.changeChatImages({ was, became: value, by: person.id, at: now() })
    watching.tellAll('images')
  }
  return { changed: value }
}

/**
 * Lets the designer's page upload one image for a message about their
 * prototype `id`: `asked` is `{ type }`. Returns `{ upload: { id, url, fields
 * } }`, the image's id, and the form to send it with; or, as `say` does,
 * `{ errors }`, `{ tooMany }`, `{ unavailable }` or `{ notFound }`.
 */
export async function allowUpload(designer, id, asked, ports) {
  const { store, images, uploads, newImageId, now } = ports
  if (!mayTalk(store.prototype(id), designer)) return { notFound: true }
  const why = whyNoImages(ports)
  if (why) return { unavailable: why }
  const read = readUpload(asked)
  if (read.errors) return read
  const at = now()
  const since = Date.parse(at) - 60_000
  if (uploads.of(id).filter(upload => Date.parse(upload.at) > since).length >= UPLOADS_A_MINUTE) return { tooMany: UPLOAD_LATER }
  const image = newImageId()
  uploads.add(id, image, at)
  const upload = await images.upload(id, image, read.type)
  return upload ? { upload: { id: image, ...upload } } : { unavailable: NOT_NOW }
}

/**
 * Reads one of a prototype's images, and checks it: `{ image: { type, width,
 * height, bytes, at } }`, or `{ gone: true }`, or `{ error }`, a sentence
 * saying what's wrong with it, or `{ failed: true }`, if the bucket can't say.
 */
export async function openImage(id, image, { images, now, logError }) {
  const read = await images.read(id, image)
  if (read.failed) {
    logError(`Couldn't read an image from the bucket: ${read.failed}`)
    return { failed: true }
  }
  if (read.gone || !isKept(read.at, now())) return { gone: true }
  const checked = checkImage(read.bytes)
  return checked.error ? checked : { image: { ...checked.image, bytes: read.bytes, at: read.at } }
}

/** Checks the images named in a message about the prototype `id`, before it's said. Returns `{ errors }`, or `{ unavailable }`, or nothing if they're all good. */
export async function checkSent(id, named, ports) {
  if (named.length === 0) return {}
  const why = whyNoImages(ports)
  if (why) return { unavailable: why }
  const opened = await Promise.all(named.map(image => openImage(id, image, ports)))
  // They may have been turned off while these were read.
  const whyNow = whyNoImages(ports)
  if (whyNow) return { unavailable: whyNow }
  if (opened.some(({ failed }) => failed)) return { unavailable: NOT_NOW }
  const errors = opened.flatMap(({ gone, error }) => gone ? [GONE] : error ? [error] : [])
  return errors.length > 0 ? { errors: [...new Set(errors)] } : {}
}

/**
 * An image in a prototype's chat, for whoever may open the prototype, an
 * admin too: `{ image }`, as `openImage` gives it; or `{ gone: true }`, or
 * `{ failed: true }`; or `{ notFound: true }`, if they may not open it.
 */
export async function showImage(designer, id, image, ports) {
  const { store, conversations, images } = ports
  if (!mayOpen(store.prototype(id), designer)) return { notFound: true }
  if (!images || !conversations.messages(id).some(message => message.images?.includes(image))) return { gone: true }
  const opened = await openImage(id, image, ports)
  return opened.error ? { gone: true } : opened
}

/** Every image there may be for a prototype: those in its chat, and those its designer has been allowed to add, sent or not. Asked before the chat's deleted. */
export function imagesOf(id, { conversations, uploads }) {
  const said = conversations.messages(id).flatMap(message => message.images ?? [])
  return [...new Set([...said, ...(uploads?.of(id) ?? []).map(({ image }) => image)])]
}

/**
 * Deletes `named`, a prototype's images, from the bucket, at once. Any it
 * can't are logged, by how many, and the bucket deletes them itself. Nobody
 * waits for this: the chat that showed them has gone.
 */
export async function deleteImages(id, named, { images, logError }) {
  if (!images || named.length === 0) return
  const failed = (await Promise.all(named.map(image => images.remove(id, image)))).filter(answer => answer?.failed)
  if (failed.length > 0) logError(`Couldn't delete ${failed.length} of ${named.length} images from the bucket, which will delete them itself: ${failed[0].failed}`)
}
