/**
 * The Build page, where a designer watches their prototype change as their
 * agent works on it, and their agent shows them things on it.
 *
 *   GET /build/<id>          goes to the viewer, opened on the prototype,
 *                            with the Build panel: /viewer/?prototype=<id>&build=on
 *   GET /build/<id>/events   what happens to it, as Server-Sent Events
 *
 * Both are for the designer whose prototype it is, signed in, alone. To
 * anyone else, each is a page that doesn't exist, as an id that isn't in use
 * is, so nobody can find out which are.
 *
 * The events, each named, with JSON as its data:
 *
 * - `version`, `{ version, savedAt }`: the latest version, as soon as the
 *   stream opens, and each new one as it's saved. The page fetches it if
 *   it isn't the one it's showing
 * - `show`, `{ screen, component, caption }`: what the designer's agent
 *   asked to show them (src/domain/show.js)
 *
 * More can be added, by name, such as a conversation with the agent, and a
 * page ignores any it doesn't know.
 *
 * A comment is sent every 25 seconds, so the stream is never quiet long
 * enough for a load balancer to close it: AWS's closes a connection quiet
 * for 60. Each time, the session is checked again, so a designer who signs
 * out, or whose session ends, hears nothing more.
 */
import { PROTOTYPE_ID } from '../domain/prototype.js'
import { sessionOf } from './cookies.js'

/** How often a quiet stream is sent a comment, to keep it open. */
export const KEEP_ALIVE_SECONDS = 25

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

/**
 * The handler. `owns(session, id)` is whether the designer signed in with
 * that session may open the prototype with that id as their own.
 * `watch(session, id, watcher)` starts them watching it, as the use case
 * does. Returns undefined for a page that doesn't exist.
 */
export function build({ owns, watch, repeat = every }) {
  return function handle(request) {
    const { pathname } = new URL(request.url, 'http://localhost')
    const [, , id, rest, ...more] = pathname.split('/')
    if (!PROTOTYPE_ID.test(id ?? '') || more.length > 0 || (rest !== undefined && rest !== 'events')) return undefined
    if (request.method !== 'GET' && request.method !== 'HEAD') return { status: 405, headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' } }

    const session = sessionOf(request)
    if (!owns(session, id)) return undefined
    if (rest === undefined) return { status: 303, headers: { Location: `/viewer/?prototype=${id}&build=on`, 'Cache-Control': 'no-store' } }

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
        message('version', watched.latest)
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
