/**
 * The API agents save prototypes through, under /api/. JSON in and out.
 *
 *   POST   /api/check                               check one, keeping nothing 200 { errors: [] }
 *   POST   /api/prototypes                          save a new prototype       201 { id, version }
 *   GET    /api/prototypes                          list the designer's        200 [{ id, version, title, savedAt }]
 *   GET    /api/prototypes/<id>                     its latest version         200, the prototype as saved
 *   PUT    /api/prototypes/<id>                     save a new version of it   200 { id, version }
 *   POST   /api/prototypes/<id>/invitations         invite people to see it    201 { url, invitation }
 *   GET    /api/prototypes/<id>/invitations         list its invitations       200 [invitation]
 *   DELETE /api/prototypes/<id>/invitations/<inv>   withdraw one               200 invitation
 *   POST   /api/prototypes/<id>/show                show the designer          200 { watching }
 *                                                   something, on its Build page
 *   GET    /api/prototypes/<id>/messages            what's been said on its    200 { messages, next, watching }
 *                                                   Build page, waiting for more
 *   POST   /api/prototypes/<id>/messages            say something there        201 { id, watching }
 *
 * An invitation is `{ id, label, createdAt, endsAt, withdrawnAt, live }`. Its
 * `url` is the link to send, shown only when it's made: only a hash of the
 * secret in it is kept.
 *
 * What's shown is `{ screen, component, caption }`, at least one: see
 * src/domain/show.js. It's shown on the Build pages open on the prototype at
 * the time, and `watching` is how many, so the agent knows whether the
 * designer saw it. Nothing is kept.
 *
 * Messages are `{ id, from, text, at }`, from the `designer` or the
 * `agent`: see src/domain/conversation.js. Asked for with `?after=<id>`, the
 * last one the agent has, and `?wait=<seconds>`, up to 50, it answers once
 * the designer says something, or the wait is over. `next` is what to ask
 * after next time. A message sent is `{ text }`. Too many, too quickly, is
 * a 429, saying so.
 *
 * Every request carries the designer's token, `Authorization: Bearer <token>`.
 * It's a header, never a cookie, so another site can't make a request with it.
 *
 * What's wrong comes back as 422 { errors: [...] }, every error a sentence an
 * agent can act on.
 */
import { INVITATION_ID } from '../domain/invitation.js'
import { MAX_BYTES, PROTOTYPE_ID } from '../domain/prototype.js'

const NO_STORE = { 'Cache-Control': 'no-store' }

/** The most an invitation's request may be, in bytes: a label and a time. */
const MAX_INVITATION_BYTES = 4096

/** The most a request to show something may be, in bytes: a screen, a component, and a caption of 280 characters. */
const MAX_SHOW_BYTES = 4096

/** The most a message may be, in bytes: 2,000 characters, of up to 4 bytes each, and room to spare. */
export const MAX_MESSAGE_BYTES = 10_000

/**
 * The API's handler. `authenticate(token)` finds the designer; the others are
 * the use cases, with their ports already given. `invitationUrl(key)` is the
 * link an invitation's key is sent in.
 */
export function api(useCases) {
  const { authenticate, invitationUrl } = useCases

  /** Each address, by the shape of its path, and what each method does there. */
  const routes = [
    {
      path: ['check'],
      POST: async (designer, request) => {
        const body = await readText(request, MAX_BYTES, 'A prototype')
        if (body.refused) return body.refused
        const { errors } = useCases.checkWithoutSaving(body.text)
        return json(errors.length > 0 ? 422 : 200, { errors })
      },
    },
    {
      path: ['prototypes'],
      GET: designer => json(200, useCases.listPrototypes(designer)),
      POST: async (designer, request) => {
        const body = await readText(request, MAX_BYTES, 'A prototype')
        if (body.refused) return body.refused
        return saved(201, useCases.createPrototype(designer, body.text))
      },
    },
    {
      path: ['prototypes', PROTOTYPE_ID],
      GET: (designer, request, [id]) => {
        const result = useCases.getPrototype(designer, id)
        if (result.notFound) return notFound()
        return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE }, body: result.found.body }
      },
      PUT: async (designer, request, [id]) => {
        const body = await readText(request, MAX_BYTES, 'A prototype')
        if (body.refused) return body.refused
        return saved(200, useCases.savePrototype(designer, id, body.text))
      },
    },
    {
      path: ['prototypes', PROTOTYPE_ID, 'invitations'],
      GET: (designer, request, [id]) => {
        const result = useCases.listInvitations(designer, id)
        return result.notFound ? notFound() : json(200, result.invitations)
      },
      POST: async (designer, request, [id]) => {
        const body = await readText(request, MAX_INVITATION_BYTES, 'An invitation')
        if (body.refused) return body.refused
        let asked
        try {
          asked = body.text.trim() === '' ? {} : JSON.parse(body.text)
        } catch {
          return json(422, { errors: ["It isn't JSON"] })
        }
        const result = useCases.invite(designer, id, asked)
        if (result.notFound) return notFound()
        if (result.errors) return json(422, { errors: result.errors })
        return json(201, { url: invitationUrl(result.key), invitation: result.invitation })
      },
    },
    {
      path: ['prototypes', PROTOTYPE_ID, 'show'],
      POST: async (designer, request, [id]) => {
        const body = await readText(request, MAX_SHOW_BYTES, 'What to show')
        if (body.refused) return body.refused
        let asked
        try {
          asked = JSON.parse(body.text)
        } catch {
          return json(422, { errors: ["It isn't JSON"] })
        }
        const result = useCases.show(designer, id, asked)
        if (result.notFound) return notFound()
        if (result.errors) return json(422, { errors: result.errors })
        return json(200, { watching: result.watching })
      },
    },
    {
      path: ['prototypes', PROTOTYPE_ID, 'messages'],
      GET: async (designer, request, [id]) => {
        // Waiting stops if the agent goes away.
        const gone = new AbortController()
        const abort = () => gone.abort()
        request.socket?.once('close', abort)
        try {
          const { searchParams } = new URL(request.url, 'http://localhost')
          const result = await useCases.hear(designer, id, searchParams, gone.signal)
          if (result.notFound) return notFound()
          if (result.errors) return json(422, { errors: result.errors })
          if (result.tooMany) return json(429, { errors: [result.tooMany] })
          return json(200, result.heard)
        } finally {
          request.socket?.off('close', abort)
        }
      },
      POST: async (designer, request, [id]) => {
        const body = await readText(request, MAX_MESSAGE_BYTES, 'A message')
        if (body.refused) return body.refused
        let asked
        try {
          asked = JSON.parse(body.text)
        } catch {
          return json(422, { errors: ["It isn't JSON"] })
        }
        const result = useCases.reply(designer, id, asked)
        if (result.notFound) return notFound()
        if (result.errors) return json(422, { errors: result.errors })
        if (result.tooMany) return json(429, { errors: [result.tooMany] })
        return json(201, result.sent)
      },
    },
    {
      path: ['prototypes', PROTOTYPE_ID, 'invitations', INVITATION_ID],
      DELETE: (designer, request, [id, invitation]) => {
        const result = useCases.withdraw(designer, id, invitation)
        return result.notFound ? notFound() : json(200, result.withdrawn)
      },
    },
  ]

  return async function handle(request) {
    const { pathname } = new URL(request.url, 'http://localhost')
    const [, api, ...parts] = pathname.split('/')
    if (api !== 'api') return notFound()

    const route = routes.find(({ path }) => path.length === parts.length && path.every((part, index) => typeof part === 'string' ? part === parts[index] : part.test(parts[index])))
    if (!route) return notFound()
    const params = parts.filter((part, index) => typeof route.path[index] !== 'string')

    const allowed = ['GET', 'POST', 'PUT', 'DELETE'].filter(method => route[method])
    if (!route[request.method]) return json(405, { errors: [`Use ${allowed.join(' or ')}`] }, { Allow: allowed.join(', ') })

    const designer = authenticate(bearer(request))
    if (!designer) return json(401, { errors: ['Send your token, as Authorization: Bearer <token>'] }, { 'WWW-Authenticate': 'Bearer' })

    // Anything the agent does with one of the designer's prototypes is it
    // working, which their Build pages show, except waiting for a message,
    // or sending one, which `hear` and `reply` say.
    if (route.path[1] === PROTOTYPE_ID && route.path[2] !== 'messages') useCases.worked(designer, params[0])

    return route[request.method](designer, request, params)
  }
}

function saved(status, result) {
  if (result.notFound) return notFound()
  if (result.errors) return json(422, { errors: result.errors })
  return json(status, result.saved)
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
 * if it isn't JSON, or is bigger than `limit` bytes. `what` says what it is,
 * in the errors.
 *
 * A body that's too big is still read to its end, and what's past the limit
 * thrown away, before it's refused. Stop reading sooner, and the connection
 * is reset while the agent is still sending, so it never hears why. The
 * server's time limit on a request stops anyone sending for ever.
 */
export async function readText(request, limit, what) {
  const type = request.headers['content-type'] ?? ''
  if (!/^application\/json\s*(;|$)/i.test(type)) {
    request.resume()
    return { refused: json(415, { errors: [`Send ${what.toLowerCase()} as application/json`] }) }
  }

  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size <= limit) chunks.push(chunk)
  }
  if (size > limit) return { refused: json(413, { errors: [`${what} may be at most ${limit} bytes`] }) }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)) }
  } catch {
    return { refused: json(422, { errors: ["It isn't text in UTF-8"] }) }
  }
}
