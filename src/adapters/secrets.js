/**
 * Randomness and hashing, from node:crypto.
 *
 * A token is 256 random bits, so a fast hash is enough to keep it by: there's
 * nothing to guess, and nothing a slow hash would protect. Tokens are looked
 * up by their hash, so the time a lookup takes says nothing about the token.
 */
import { createHash, randomBytes } from 'node:crypto'

/** A new token, as text safe in a header. */
export function newToken() {
  return randomBytes(32).toString('base64url')
}

/** A token's hash, as it's kept. */
export function hash(token) {
  return createHash('sha256').update(token).digest('hex')
}

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

/** A new prototype's id: `p` and 20 characters of base 32, 100 random bits. */
export function newPrototypeId() {
  return 'p' + base32(20)
}

/** A new invitation's id: `i` and 16 characters of base 32, 80 random bits. */
export function newInvitationId() {
  return 'i' + base32(16)
}

/** Random characters of base 32. 256 is a multiple of 32, so each is as likely. */
function base32(length) {
  return [...randomBytes(length)].map(byte => BASE32[byte % 32]).join('')
}
