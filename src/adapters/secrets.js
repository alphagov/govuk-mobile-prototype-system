/**
 * Randomness and hashing, from node:crypto.
 *
 * An invitation's key, a sign-in link's secret or a session's is
 * over 255 random bits, so a fast hash is
 * enough to keep it by: there's nothing to guess, and nothing a slow hash
 * would protect. Each is looked up by its hash, so the time a lookup takes
 * says nothing about it. An invitation's key is kept too, since 17 December
 * 2026, so its link can be shown again, as it's the prototype's link, not a
 * secret: it's still found by its hash.
 */
import { createHash, randomBytes } from 'node:crypto'

/** A secret's hash, as it's kept. */
export function hash(secret) {
  return createHash('sha256').update(secret).digest('hex')
}

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

/** A new prototype's id: `p` and 20 characters of base 32, 100 random bits. */
export function newPrototypeId() {
  return 'p' + base32(20)
}

/** A new invitation's key, in its link: `k` and 52 characters of base 32, 260 random bits. */
export function newInvitationKey() {
  return 'k' + base32(52)
}

/** A new sign-in link's secret: `s` and 52 characters of base 32, 260 random bits. */
export function newLinkSecret() {
  return 's' + base32(52)
}

/** A new session's secret, for its cookie: `c` and 52 characters of base 32, 260 random bits. */
export function newSessionSecret() {
  return 'c' + base32(52)
}

/** A new invitation's id: `i` and 16 characters of base 32, 80 random bits. */
export function newInvitationId() {
  return 'i' + base32(16)
}

/** A new image's id: `g` and 26 characters of base 32, 130 random bits. */
export function newImageId() {
  return 'g' + base32(26)
}

/** Random characters of base 32. 256 is a multiple of 32, so each is as likely. */
function base32(length) {
  return [...randomBytes(length)].map(byte => BASE32[byte % 32]).join('')
}
