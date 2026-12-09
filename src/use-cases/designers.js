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

/**
 * Withdraws one token, given as itself or in the link it was given in, so it
 * stops working at once. It's kept, marked, as invitations are. Returns
 * `{ withdrawn }`, the token's designer's email, label and when it was made,
 * or `{ errors }`.
 */
export function withdrawToken(given, { store, hash, now }) {
  const token = tokenIn(given)
  const found = token && store.token(hash(token))
  if (!found) return { errors: ['That isn\'t a token this site made, or a link with one in it'] }
  if (found.withdrawnAt) return { errors: [`That token was already withdrawn, at ${found.withdrawnAt}`] }
  store.withdrawToken(hash(token), now())
  return { withdrawn: found }
}

/** Withdraws every token of the designer with this email address. Returns `{ count, email }` or `{ errors }`. */
export function withdrawTokensOf(email, { store, now }) {
  const address = (email ?? '').trim().toLowerCase()
  const designer = store.designerByEmail(address)
  if (!designer) return { errors: [`There's no designer with the address "${email}"`] }
  const count = store.withdrawTokensOf(designer.id, now())
  if (count === 0) return { errors: [`${address} has no tokens that haven't been withdrawn`] }
  return { count, email: address }
}

/** The link a token is given to a designer in: the instructions for agents, with the token after `#token=`. */
export function linkFor(token, origin) {
  return `${origin.replace(/\/$/, '')}/agents.md#token=${token}`
}

/** The token in what's given: a link with `#token=`, or a token alone. */
function tokenIn(given) {
  const token = (given ?? '').trim().split('#token=').at(-1)
  return /^[A-Za-z0-9_-]+$/.test(token) ? token : undefined
}

/** The designer a token belongs to, if it's live, or undefined. */
export function authenticate(token, { store, hash }) {
  if (typeof token !== 'string' || token === '') return undefined
  return store.designerForToken(hash(token))
}
