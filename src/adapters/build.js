/**
 * The Build page, where a designer watches their prototype change as Claude
 * works on it, and Claude shows them things on it.
 *
 *   GET /build/<id>          goes to the viewer, opened on the prototype,
 *                            with the Build panel: /viewer/?prototype=<id>&build=on
 *   GET  /build/<id>/events     what happens to it, as Server-Sent Events
 *   GET  /build/<id>/draft      its draft, as Claude has edited it, for
 *                               the page to run: JSON, if it passes the checks
 *   POST /build/<id>/messages   the designer says something to Claude:
 *                               { text }, and up to three { images }, by
 *                               their ids, answered 201 { id }, or 503 if
 *                               Claude isn't set up here
 *   POST /build/<id>/images     the page asks to add an image to a message:
 *                               { type }, answered 201 { id, url, fields },
 *                               its id, and the form that uploads it,
 *                               straight to the bucket (images.js)
 *   GET  /build/<id>/images/<image>   an image in the chat, read from the
 *                               bucket, and checked, each time
 *   POST /build/<id>/clear      the designer clears the chat: what's been
 *                               said is deleted, for good: 200 { cleared }
 *   POST /build/<id>/invitations   the prototype's link, for the page's Share
 *                               button: its newest live invitation whose link
 *                               can be shown, 200 { url, invitation }, or, if
 *                               none, a new one, 201
 *   POST /build/<id>/look       how rough it looks, to everyone it's shown
 *                               to: { look }, a look's name, or null for the
 *                               app's own, answered 200 with the same
 *   POST /build/<id>/stop       stops Claude, for the page's Stop button:
 *                               200 { stopped }, whether it was working
 *
 * Each is for the designer whose prototype it is, signed in, alone. To
 * anyone else, each is a page that doesn't exist, as an id that isn't in use
 * is, so nobody can find out which are.
 *
 * A message, or any other POST, is taken only from this site: one whose
 * Origin isn't the site's is refused, before anything else is done, as the
 * account pages' forms are, so another site can't speak for the designer,
 * or make a link to their prototype. The page sends
 * it with fetch, which says where it comes from whatever the page's
 * referrer policy, unlike a form. What's wrong comes back as `{ errors }`,
 * sentences saying what to do.
 *
 * The events, each named, with JSON as its data:
 *
 * - `talk`, `{ talk, claude }`: first, whether they may talk to Claude, as an
 *   admin watching may not, and whether Claude is here, which it isn't on a
 *   server with no model
 * - `images`, `{ add }`: next, whether they may add images to what they say,
 *   and again as an admin turns them off, or on, for everyone. An admin
 *   watching isn't sent it, nor is anyone where there's nowhere to keep one
 * - `version`, `{ version, savedAt }`: the latest version, as soon as the
 *   stream opens, and each new one as it's saved, which starts the draft
 *   again from it
 * - `draft`, `{ changedAt, saved, passes }`: the draft, as soon as the
 *   stream opens, and each time it changes: when, whether it's the latest
 *   version, as it is once a version's saved, and whether it passes the
 *   checks. The page fetches it, if it does, and runs it, if it isn't
 *   what it's showing. If it doesn't, Claude is part-way through a
 *   change, and the page keeps what it's showing
 * - `look`, `{ look }`: how rough it looks, as soon as the stream opens, and
 *   each time someone changes it: a look's name, or null for the app's own
 * - `cost`, `{ text }`: what Claude has cost on the prototype so far, in
 *   words. As soon as the stream opens, and after each of the model's
 *   answers. Only if Claude is here, or has been used on it
 * - `show`, `{ screen, component, caption }`: what Claude asked to show
 *   them, in the draft (src/domain/show.js)
 * - `cleared`, `{ upTo }`: the designer has cleared the chat, up to the
 *   message with that id. As the stream opens too, before the messages, if
 *   they ever have, as a page that opens it again may have missed it
 * - `message`, `{ id, from, text, at }`: something the designer or Claude said,
 *   `from` being `designer` or `agent`, with the ids of its `images`, if it has
 *   any. As soon as the stream opens, what's been said so far, which a page
 *   that opens it again has already, by their ids. With `kept: false`, the
 *   store couldn't keep it
 * - `agent`, `{ working, delivered }`: what Claude is doing: whether it's
 *   working on the prototype, and the id of the designer's last message it
 *   has read. As soon as the stream opens, and whenever it changes
 *   (src/adapters/conversations.js)
 * - `introduction`, `{ text }`: what Claude says first, if it's here, and
 *   nothing's been said, to the designer. Only as the stream opens, last, or
 *   once the chat's cleared. It's no message: it has no id, and it's in no
 *   conversation
 *
 * More can be added, by name, and a page ignores any it doesn't know.
 *
 * A comment is sent every 25 seconds, so the stream is never quiet long
 * enough for a load balancer to close it: AWS's closes a connection quiet
 * for 60. Each time, the session is checked again, so a designer who signs
 * out, or whose session ends, hears nothing more.
 */
import { IMAGE_ID } from '../domain/image.js'
import { PROTOTYPE_ID } from '../domain/prototype.js'
import { sessionOf } from './cookies.js'

/** How often a quiet stream is sent a comment, to keep it open. */
export const KEEP_ALIVE_SECONDS = 25

/** The most a message may be, in bytes: 2,000 characters, as JSON, of up to four bytes each, with room to spare. */
export const MAX_MESSAGE_BYTES = 10_000

/** The most a look, or what kind an image is, may be, in bytes: a name, as JSON, with plenty to spare. */
const MAX_NAME_BYTES = 1000

const EVENTS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-store',
  // Tells a proxy in front, such as nginx, not to hold events back.
  'X-Accel-Buffering': 'no',
}

/** Calls `then` every `milliseconds`, until the function it returns is called. */
function every(milliseconds, then) {
  const timer = setInterval(then, milliseconds)
  return () => clearInterval(timer)
}

const json = (status, value) => ({ status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, body: JSON.stringify(value) })
/** A message about a prototype that isn't the designer's, or doesn't exist. */
const NO_SUCH = json(404, { errors: ['There\'s no such prototype of yours'] })

/**
 * The handler. `owns(session, id)` is whether the designer signed in with
 * that session may open the prototype with that id as their own.
 * `watch(session, id, watcher)` starts them watching it, `say(session, id,
 * asked)` sends their message, and `linkToShare(session, id)` gives its link to
 * share, making an invitation, with no label, only if it has none, as the use
 * cases do. `chooseLook(session, id, asked)` keeps how rough it looks.
 * `allowUpload(session, id, asked)` lets the page add an image, and
 * `showImage(session, id, image)` gives one in the chat. `stop(session, id)`
 * stops Claude, as they asked. `clear(session, id)` clears the chat.
 * `draft(session, id)` is the prototype's draft's text, if they may open it.
 * `origin()` is the site's address, which a message's Origin must be. Returns
 * undefined for a page that doesn't exist.
 */
export function build({ owns, watch, say, allowUpload, showImage, linkToShare, chooseLook, stop, clear, draft, origin, repeat = every }) {
  const posts = ['messages', 'images', 'invitations', 'look', 'clear', 'stop']
  return async function handle(request) {
    const { pathname } = new URL(request.url, 'http://localhost')
    const [, , id, rest, ...more] = pathname.split('/')
    const image = rest === 'images' && more.length === 1 && IMAGE_ID.test(more[0]) ? more[0] : undefined
    if (!PROTOTYPE_ID.test(id ?? '') || (more.length > 0 && !image) || ![undefined, 'events', 'draft', ...posts].includes(rest)) return undefined
    const posted = posts.includes(rest) && !image
    const methods = posted ? ['POST'] : ['GET', 'HEAD']
    if (!methods.includes(request.method)) {
      request.resume()
      return { status: 405, headers: { Allow: methods.join(', '), 'Cache-Control': 'no-store' } }
    }
    // Before anything else: a message or an invitation from anywhere but
    // this site does nothing.
    if (posted && request.headers.origin !== origin()) {
      request.resume()
      return json(403, { errors: [`This site takes ${['look', 'stop', 'clear'].includes(rest) ? 'this' : rest} only from its own pages`] })
    }

    const session = sessionOf(request)
    if (!owns(session, id)) {
      request.resume()
      return posted ? NO_SUCH : undefined
    }
    if (rest === undefined) return { status: 303, headers: { Location: `/viewer/?prototype=${id}&build=on`, 'Cache-Control': 'no-store' } }

    if (image) {
      const { image: shown, notFound, failed } = await showImage(session, id, image)
      // Signed out, or deleted, while it was read.
      if (notFound || !owns(session, id)) return undefined
      if (!shown) return { status: failed ? 503 : 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, body: failed ? 'This image can\'t be shown at the moment\n' : 'This image is no longer kept\n' }
      return { status: 200, headers: { 'Content-Type': shown.type, 'Cache-Control': 'no-store' }, body: shown.bytes }
    }

    if (rest === 'draft') {
      const body = draft(session, id)
      if (body === undefined) return undefined
      return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, body }
    }

    // Whatever's sent with it is ignored: the Share button asks for no
    // label, which the account's form to invite people can give. A POST, as
    // it makes an invitation if the prototype has no link to share.
    if (rest === 'invitations') {
      request.resume()
      const result = linkToShare(session, id)
      if (result.notFound) return NO_SUCH
      return json(result.made ? 201 : 200, { url: result.invitation.url, invitation: result.invitation })
    }

    if (rest === 'stop' || rest === 'clear') {
      request.resume()
      const result = rest === 'stop' ? stop(session, id) : clear(session, id)
      return result.notFound ? NO_SUCH : json(200, result)
    }

    if (rest === 'look' || rest === 'messages' || rest === 'images') {
      const [act, most, what] = { look: [chooseLook, MAX_NAME_BYTES, 'A look'], messages: [say, MAX_MESSAGE_BYTES, 'A message'], images: [allowUpload, MAX_NAME_BYTES, 'An image'] }[rest]
      const body = await readJson(request, most, what)
      if (body.error) return json(body.status, { errors: [body.error] })
      const result = await act(session, id, body.asked)
      if (result.notFound) return NO_SUCH
      if (result.errors) return json(422, { errors: result.errors })
      if (result.tooMany) return json(429, { errors: [result.tooMany] })
      if (result.unavailable) return json(503, { errors: [result.unavailable] })
      return rest === 'look' ? json(200, { look: result.look }) : json(201, result.sent ?? result.upload)
    }

    return {
      status: 200,
      headers: EVENTS,
      stream: ({ send, end }) => {
        const message = (event, data) => send(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        const watched = watch(session, id, { tell: message, end })
        // Gone in the moment since it was checked.
        if (watched.notFound) {
          end()
          return () => {}
        }
        message('talk', { talk: watched.talk, claude: watched.claude })
        if (watched.images) message('images', watched.images)
        message('version', watched.latest)
        message('draft', watched.draft)
        message('look', { look: watched.look })
        if (watched.cost !== undefined) message('cost', watched.cost)
        message('agent', watched.agent)
        if (watched.clearedTo > 0) message('cleared', { upTo: watched.clearedTo })
        for (const said of watched.messages) message('message', said)
        if (watched.introduction !== undefined) message('introduction', { text: watched.introduction })
        const stopRepeating = repeat(KEEP_ALIVE_SECONDS * 1000, () => {
          if (owns(session, id)) send(': still here\n\n')
          else end()
        })
        return () => {
          stopRepeating()
          watched.stop()
        }
      },
    }
  }
}

/**
 * What a request asked, its body, read as JSON, `{ asked }`, or why it's
 * refused, `{ status, error }`: if it isn't JSON, or is bigger than `limit`
 * bytes. `what` says what it is, in the error.
 *
 * A body that's too big is still read to its end, and what's past the limit
 * thrown away, before it's refused. Stop reading sooner, and the connection
 * is reset while the browser is still sending, so it never hears why. The
 * server's time limit on a request stops anyone sending for ever.
 */
async function readJson(request, limit, what) {
  if (!/^application\/json\s*(;|$)/i.test(request.headers['content-type'] ?? '')) {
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
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch {
    return { status: 422, error: "It isn't text in UTF-8" }
  }
  try {
    return { asked: JSON.parse(text) }
  } catch {
    return { status: 422, error: "It isn't JSON" }
  }
}
