/**
 * The API agents save prototypes through, under /api/. JSON in and out.
 *
 *   POST /api/prototypes        save a new prototype       201 { id, version }
 *   GET  /api/prototypes        list the designer's        200 [{ id, version, title, savedAt }]
 *   GET  /api/prototypes/<id>   its latest version         200, the prototype as saved
 *   PUT  /api/prototypes/<id>   save a new version of it   200 { id, version }
 *
 * Every request carries the designer's token, `Authorization: Bearer <token>`.
 * It's a header, never a cookie, so another site can't make a request with it.
 *
 * What's wrong with a prototype comes back as 422 { errors: [...] }, every
 * error a sentence an agent can act on.
 */
import { MAX_BYTES, PROTOTYPE_ID } from '../domain/prototype.js'

const NO_STORE = { 'Cache-Control': 'no-store' }

/**
 * The API's handler. `authenticate(token)` finds the designer; the others are
 * the use cases, with their ports already given.
 */
export function api({ authenticate, createPrototype, savePrototype, getPrototype, listPrototypes }) {
  return async function handle(request) {
    const { pathname } = new URL(request.url, 'http://localhost')
    const [, , collection, id, ...rest] = pathname.split('/')
    if (collection !== 'prototypes' || rest.length > 0) return notFound()
    if (id !== undefined && !PROTOTYPE_ID.test(id)) return notFound()

    const allowed = id === undefined ? ['GET', 'POST'] : ['GET', 'PUT']
    if (!allowed.includes(request.method)) return json(405, { errors: [`Use ${allowed.join(' or ')}`] }, { Allow: allowed.join(', ') })

    const designer = authenticate(bearer(request))
    if (!designer) return json(401, { errors: ['Send your token, as Authorization: Bearer <token>'] }, { 'WWW-Authenticate': 'Bearer' })

    if (request.method === 'GET' && id === undefined) return json(200, listPrototypes(designer))
    if (request.method === 'GET') {
      const result = getPrototype(designer, id)
      if (result.notFound) return notFound()
      return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE }, body: result.found.body }
    }

    const body = await readJson(request)
    if (body.refused) return body.refused
    const result = id === undefined ? createPrototype(designer, body.text) : savePrototype(designer, id, body.text)
    if (result.notFound) return notFound()
    if (result.errors) return json(422, { errors: result.errors })
    return json(id === undefined ? 201 : 200, result.saved)
  }
}

function json(status, value, headers = {}) {
  return { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE, ...headers }, body: JSON.stringify(value) }
}

function notFound() {
  return json(404, { errors: ['There\'s no such prototype of yours'] })
}

function bearer(request) {
  const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.authorization ?? '')
  return match?.[1]
}

/**
 * The request's body, as text, or `{ refused }`, the response refusing it:
 * if it isn't JSON, or is bigger than a prototype may be.
 *
 * A body that's too big is still read to its end, and what's past the limit
 * thrown away, before it's refused. Stop reading sooner, and the connection
 * is reset while the agent is still sending, so it never hears why. The
 * server's time limit on a request stops anyone sending for ever.
 */
async function readJson(request) {
  const type = request.headers['content-type'] ?? ''
  if (!/^application\/json\s*(;|$)/i.test(type)) {
    request.resume()
    return { refused: json(415, { errors: ['Send the prototype as application/json'] }) }
  }

  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size <= MAX_BYTES) chunks.push(chunk)
  }
  if (size > MAX_BYTES) return { refused: json(413, { errors: [`A prototype may be at most ${MAX_BYTES} bytes`] }) }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)) }
  } catch {
    return { refused: json(422, { errors: ["It isn't text in UTF-8"] }) }
  }
}
