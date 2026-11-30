/**
 * Designers, and the tokens their agents save prototypes with.
 *
 * A token is a secret the designer gives their agent. Only its hash is kept,
 * so a copy of the database can't be used to save as anyone. Ports:
 *
 * - `store`: where designers and token hashes are kept
 * - `newToken()`: a new random token
 * - `hash(token)`: the hash it's kept and found by
 * - `now()`: the time, as an ISO 8601 string
 */

/**
 * Makes a token for the designer with this email address, adding them if
 * they're new. Returns the token, which is shown once and never kept.
 */
export function makeToken(email, label, { store, newToken, hash, now }) {
  const address = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return { errors: [`"${email}" isn't an email address`] }
  const designer = store.designerByEmail(address) ?? store.addDesigner({ email: address, createdAt: now() })
  const token = newToken()
  store.addToken({ hash: hash(token), designer: designer.id, label, createdAt: now() })
  return { token, designer }
}

/** The designer a token belongs to, or undefined. */
export function authenticate(token, { store, hash }) {
  if (typeof token !== 'string' || token === '') return undefined
  return store.designerForToken(hash(token))
}
