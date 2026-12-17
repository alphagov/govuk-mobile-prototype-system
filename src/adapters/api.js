/**
 * The API agents work on prototypes through, under /api/. JSON in and out,
 * but for the draft, which is shown as text.
 *
 *   GET    /api/prototypes                          list the designer's        200 [{ id, version, title, savedAt }]
 *   GET    /api/prototypes/<id>                     its latest version         200, the prototype as saved
 *   GET    /api/prototypes/<id>/draft               its draft, numbered,       200, text
 *                                                   ?from=&to= for some lines
 *   POST   /api/prototypes/<id>/draft/replace       replace a piece of it      200 { lines, changed, errors }
 *   POST   /api/prototypes/<id>/draft/insert        insert lines in it         200 { lines, changed, errors }
 *   POST   /api/prototypes/<id>/draft/save          save it as a new version   200 { id, version }
 *   DELETE /api/prototypes/<id>/draft               start it again, from the   200 { version, lines }
 *                                                   latest version
 *   POST   /api/prototypes/<id>/invitations         invite people to see it    201 { url, invitation }
 *   GET    /api/prototypes/<id>/invitations         list its invitations       200 [invitation]
 *   DELETE /api/prototypes/<id>/invitations/<inv>   withdraw one               200 invitation
 *   POST   /api/prototypes/<id>/show                show the designer          200 { watching }
 *                                                   something, on its Build page
 *   GET    /api/prototypes/<id>/messages            what's been said on its    200 { messages, next, watching }
 *                                                   Build page, waiting for more
 *   POST   /api/prototypes/<id>/messages            say something there        201 { id, watching }
 *
 * A prototype is started in the designer's account, never here, and changed
 * only by editing its draft (src/use-cases/drafts.js), a piece at a time:
 * `{ old, new }` replaces the one place `old` is, exactly; `{ after, text }`
 * inserts lines after the line `after`, 0 for the top. Each edit answers how
 * many lines the draft has, which lines hold what changed, `{ from, to }`,
 * and what the checks say of the draft now, `errors`, none if it passes:
 * the edit is made either way. Saving it makes a version, if it passes.
 * David decided on 10 December 2026 that agents don't send whole
 * prototypes, for now. Creating one, saving one whole, and checking one
 * whole are gone: each answers 410, saying how to work now.
 *
 * An invitation is `{ id, label, createdAt, withdrawnAt, live, url }`. Its
 * `url` is the link to send, given whenever it's live, as it belongs to the
 * prototype, so the list gives it again: null once it's withdrawn, or if it
 * was made before links were kept, on 17 December 2026. It's asked for with
 * `{ label }`, optional. It has no end: one asked for, with `endsAt`, is
 * refused, saying to withdraw it instead.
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
import { PROTOTYPE_ID } from '../domain/prototype.js'

const NO_STORE = { 'Cache-Control': 'no-store' }

/** The most an invitation's request may be, in bytes: a label, and room to spare. */
const MAX_INVITATION_BYTES = 4096

/** The most a request to show something may be, in bytes: a screen, a component, and a caption of 280 characters. */
const MAX_SHOW_BYTES = 4096

/** The most an edit to a draft may be, in bytes. Edits are small: a firewall in front of the site lets through 8 KB. */
export const MAX_EDIT_BYTES = 64 * 1024

/** The most a message may be, in bytes: 2,000 characters, of up to 4 bytes each, and room to spare. */
export const MAX_MESSAGE_BYTES = 10_000

/**
 * The API's handler. `authenticate(token)` finds the designer; the others are
 * the use cases, with their ports already given.
 */
export function api(useCases) {
  const { authenticate } = useCases

  /** Each address, by the shape of its path, and what each method does there. */
  const routes = [
    {
      path: ['check'],
      POST: gone('There\'s no checking a whole prototype any more. Each edit to a prototype\'s draft answers what the checks say of it, as /agents.md says'),
    },
    {
      path: ['prototypes'],
      GET: designer => json(200, useCases.listPrototypes(designer)),
      POST: gone('Prototypes are started in the designer\'s account, not through the API. Ask the designer to start one, at /account/prototypes/new, and to give you the link it gives them. Then edit its draft, as /agents.md says'),
    },
    {
      path: ['prototypes', PROTOTYPE_ID],
      GET: (designer, request, [id]) => {
        const result = useCases.getPrototype(designer, id)
        if (result.notFound) return notFound()
        return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE }, body: result.found.body }
      },
      PUT: gone('A prototype isn\'t saved whole any more. Edit its draft, at /api/prototypes/<id>/draft, then save it, with POST /api/prototypes/<id>/draft/save, as /agents.md says'),
    },
    {
      path: ['prototypes', PROTOTYPE_ID, 'draft'],
      GET: (designer, request, [id]) => {
        const { searchParams } = new URL(request.url, 'http://localhost')
        const result = useCases.viewDraft(designer, id, searchParams)
        if (result.notFound) return notFound()
        if (result.errors) return json(422, { errors: result.errors })
        return { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...NO_STORE }, body: result.shown }
      },
      DELETE: (designer, request, [id]) => answer(useCases.resetDraft(designer, id), 'reset'),
    },
    {
      path: ['prototypes', PROTOTYPE_ID, 'draft', 'replace'],
      POST: async (designer, request, [id]) => {
        const asked = await readEdit(request)
        return asked.refused ?? answer(useCases.replaceInDraft(designer, id, asked.json), 'edited')
      },
    },
    {
      path: ['prototypes', PROTOTYPE_ID, 'draft', 'insert'],
      POST: async (designer, request, [id]) => {
        const asked = await readEdit(request)
        return asked.refused ?? answer(useCases.insertInDraft(designer, id, asked.json), 'edited')
      },
    },
    {
      path: ['prototypes', PROTOTYPE_ID, 'draft', 'save'],
      POST: (designer, request, [id]) => {
        request.resume()
        return answer(useCases.saveDraft(designer, id), 'saved')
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
        return json(201, { url: result.invitation.url, invitation: result.invitation })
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

/** The answer to a use case's `result`: what it found, by `name`, or what went wrong. */
function answer(result, name) {
  if (result.notFound) return notFound()
  if (result.errors) return json(422, { errors: result.errors })
  if (result.tooMany) return json(429, { errors: [result.tooMany] })
  return json(200, result[name])
}

/** What an address that's gone does: answers 410, saying how to work now, `why`. */
function gone(why) {
  return (designer, request) => {
    request.resume()
    return json(410, { errors: [why] })
  }
}

/** An edit to a draft, as JSON, `{ json }`, or `{ refused }`, the response refusing it. */
async function readEdit(request) {
  const body = await readText(request, MAX_EDIT_BYTES, 'An edit')
  if (body.refused) return body
  try {
    return { json: JSON.parse(body.text) }
  } catch {
    return { refused: json(422, { errors: ["It isn't JSON"] }) }
  }
}

function json(status, value, headers = {}) {
  return { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE, ...headers }, body: JSON.stringify(value) }
}

function notFound() {
  return json(404, { errors: ['There\'s no such prototype of yours'] })
}

/** The token in a request's `Authorization: Bearer` header, if it has one. */
export function bearer(request) {
  const match = /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.authorization ?? '')
  return match?.[1]
}

/**
 * The request's body, as text, or `{ refused }`, the response refusing it:
 * if it isn't JSON, or is bigger than `limit` bytes. `what` says what it is,
 * in the errors. See `readBody`.
 */
export async function readText(request, limit, what) {
  const body = await readBody(request, limit, what)
  return body.error ? { refused: json(body.status, { errors: [body.error] }) } : body
}

/**
 * The request's body, as text, `{ text }`, or why it's refused, `{ status,
 * error }`: if it isn't JSON, or is bigger than `limit` bytes. `what` says
 * what it is, in the error.
 *
 * A body that's too big is still read to its end, and what's past the limit
 * thrown away, before it's refused. Stop reading sooner, and the connection
 * is reset while the agent is still sending, so it never hears why. The
 * server's time limit on a request stops anyone sending for ever.
 */
export async function readBody(request, limit, what) {
  const type = request.headers['content-type'] ?? ''
  if (!/^application\/json\s*(;|$)/i.test(type)) {
    request.resume()
    return { status: 415, error: `Send ${what.toLowerCase()} as application/json` }
  }

  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size <= limit) chunks.push(chunk)
  }
  if (size > limit) return { status: 413, error: `${what} may be at most ${limit} bytes` }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)) }
  } catch {
    return { status: 422, error: "It isn't text in UTF-8" }
  }
}
