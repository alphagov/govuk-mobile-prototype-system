/**
 * An image a designer adds to a message on the Build page: what they may ask
 * to add, how often, for how long it's kept, and whether what came is one,
 * read from its own bytes. How big one may be is viewer/image.js's to say, as
 * the page makes them to fit it.
 *
 * Pure: the time and the bytes are given.
 */
import { IMAGE_TYPES, MIN_EDGE, fits } from '../../viewer/image.js'

/** An image's id, as the server makes them: `g` and 26 letters and digits of base 32. */
export const IMAGE_ID = /^g[a-z2-7]{26}$/

/** How many images a designer may ask to add a minute, to one prototype's chat. */
export const UPLOADS_A_MINUTE = 10

/** What to say when they've asked to add too many. */
export const UPLOAD_LATER = `You have added ${UPLOADS_A_MINUTE} images in the last minute. Wait a moment, then try again`

/** What to say while an admin has images turned off, for everyone. */
export const IMAGES_OFF = 'Images have been turned off for everyone on this site. You can send your message without them'

/** How long the page has to upload one, in minutes. */
export const MINUTES_TO_UPLOAD = 5

/**
 * How long an image is kept, in hours, from when it was uploaded. The bucket
 * deletes it (infra/images.tf), but only once a day, and not at once, so
 * this is what decides when it's gone: after this, it's never read.
 */
export const HOURS_KEPT = 24

/** Reads what the page sent to add an image, `{ type }`. Returns `{ type }`, or `{ errors }`. */
export function readUpload(asked) {
  const type = asked?.type
  return IMAGE_TYPES.includes(type) ? { type } : { errors: ['An image must be a PNG or JPEG'] }
}

/** Whether an image uploaded `at` is still kept, `now`, both ISO 8601 times. */
export function isKept(at, now) {
  return Date.parse(now) - Date.parse(at) < HOURS_KEPT * 60 * 60 * 1000
}

/**
 * Reads what was uploaded, `bytes`, a Buffer. Returns `{ image: { type,
 * width, height } }`, what its bytes say it is, or `{ error }`, a sentence
 * saying what's wrong. The browser made it, so nothing the browser says of
 * it is believed: only a whole PNG or JPEG, no bigger than the model uses.
 */
export function checkImage(bytes) {
  const image = readPng(bytes) ?? readJpeg(bytes)
  if (!image) return { error: 'An image must be a PNG or JPEG. Choose another' }
  const { width, height } = image
  if (Math.min(width, height) < MIN_EDGE) return { error: `An image is too small to see. It must be at least ${MIN_EDGE} pixels wide and high` }
  if (!fits(width, height)) return { error: 'An image is too big. Choose a smaller one' }
  return { image }
}

const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** How every PNG ends: a chunk called IEND, with nothing in it, and its checksum. */
const PNG_END = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])

/** A PNG's size, from the header it must start with, or undefined if it isn't a whole PNG: https://www.w3.org/TR/png-3/#5PNG-file-signature */
function readPng(bytes) {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(PNG_START) || !bytes.subarray(-12).equals(PNG_END)) return undefined
  if (bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR') return undefined
  return { type: 'image/png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

/** The markers that start a JPEG's frame, which says its size: all from C0 to CF, but for three that mean something else. */
const isFrame = marker => marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)

/** A JPEG's size, or undefined if it isn't a whole JPEG. It's a list of parts, each a marker and how long it is, up to its picture: https://www.w3.org/Graphics/JPEG/itu-t81.pdf */
function readJpeg(bytes) {
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return undefined
  let at = 2
  while (at + 9 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]
    if (isFrame(marker)) return { type: 'image/jpeg', height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) }
    // Its picture, before its size.
    if (marker === 0xda) return undefined
    at += 2 + bytes.readUInt16BE(at + 2)
  }
  return undefined
}
