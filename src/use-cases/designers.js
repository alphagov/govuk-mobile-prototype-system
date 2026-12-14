/**
 * Designers, and the tokens their agents save prototypes with.
 *
 * A token is a secret the designer gives their agent. Only its hash is kept,
 * so a copy of the database can't be used to save as anyone. Each has an id
 * too, which isn't secret, by which its designer withdraws it. Ports:
 *
 * - `store`: where designers and token hashes are kept
 * - `newToken()`: a new random token
 * - `newTokenId()`: a new token's id
 * - `hash(token)`: the hash it's kept and found by
 * - `now()`: the time, as an ISO 8601 string
 */
import { TOKEN_ID, readLabel, usesToRecord } from '../domain/token.js'

/**
 * Makes a token for the designer with this email address, adding them if
 * they're new. `prototype`, if given, is the id of the prototype it's made
 * for, as when they start one in their account. Returns the token, which is
 * shown once and never kept.
 */
export function makeToken(email, givenLabel, { store, newToken, newTokenId, hash, now }, prototype) {
  const address = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return { errors: [`"${email}" isn't an email address`] }
  const { label, error } = readLabel(givenLabel)
  if (error) return { errors: [error] }
  const designer = store.designerByEmail(address) ?? store.addDesigner({ email: address, createdAt: now() })
  const token = newToken()
  store.addToken({ id: newTokenId(), hash: hash(token), designer: designer.id, label, createdAt: now(), prototype })
  return { token, designer, label }
}

/**
 * A designer's tokens, live ones first, then newest first: each
 * `{ id, label, createdAt, lastUsedAt, withdrawnAt, live }`. Never a token,
 * or its hash.
 */
export function tokensOf(designer, { store }) {
  return store.tokensOf(designer.id).map(token => ({ ...token, live: !token.withdrawnAt }))
}

/**
 * Withdraws one of a designer's own tokens, by its id, so it stops working
 * at once. Returns `{ withdrawn }`, its id, or `{ notFound }`: someone
 * else's is answered as one that doesn't exist. One already withdrawn stays
 * as it was.
 */
export function withdrawOwnToken(designer, id, { store, now }) {
  const found = typeof id === 'string' && TOKEN_ID.test(id) ? store.tokenById(id) : undefined
  if (!found || found.designer !== designer.id) return { notFound: true }
  if (!found.withdrawnAt) store.withdrawTokenById(id, now())
  return { withdrawn: id }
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

/**
 * The link a token is given to a designer in: the instructions for agents,
 * with the token after `#token=`. For a prototype the designer has just
 * started, its id comes after, `&prototype=<id>`, so their agent works on
 * that one.
 */
export function linkFor(token, origin, prototype) {
  return `${origin.replace(/\/$/, '')}/agents.md#token=${token}${prototype ? `&prototype=${prototype}` : ''}`
}

/**
 * The command that connects Claude Code to this site's MCP server, at
 * `/mcp`, as `name`, with a token, in its header. Run where the designer
 * works, it's kept for that folder alone, outside it, so it never lands in
 * a file they might share.
 */
export function mcpCommandFor(token, origin, name) {
  return `claude mcp add --transport http ${name} ${origin.replace(/\/$/, '')}/mcp --header "Authorization: Bearer ${token}"`
}

/** The token in what's given: a link with `#token=`, and perhaps a prototype after it, or a token alone. */
function tokenIn(given) {
  const token = (given ?? '').trim().split('#token=').at(-1).split('&')[0]
  return /^[A-Za-z0-9_-]+$/.test(token) ? token : undefined
}

/**
 * The designer a token belongs to, `{ id, email, madeFor }`, if it's live,
 * or undefined. `madeFor` is the id of the prototype it was made for, as
 * when they started one in their account, or undefined. Records when it was first used, as that's its agent
 * connecting, and when it was last used, at most once a minute, so its
 * designer can see one that's used when it shouldn't be, or not at all.
 */
export function authenticate(token, { store, hash, now }) {
  if (typeof token !== 'string' || token === '') return undefined
  const found = store.designerForToken(hash(token))
  if (!found) return undefined
  const at = now()
  const { first, last } = usesToRecord(found, at)
  if (first) store.tokenFirstUsed(found.token, at)
  if (last) store.tokenUsed(found.token, at)
  return { id: found.id, email: found.email, madeFor: found.madeFor ?? undefined }
}
