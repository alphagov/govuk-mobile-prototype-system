/**
 * A designer's prototype, for the viewer: to people invited to see it,
 * without an account, and to the designer, signed in.
 *
 *   GET /prototypes/<key>.json   the latest version of the prototype an
 *                                invitation's key opens
 *   GET /prototypes/<id>.json    the latest version of a designer's own
 *                                prototype, to them, signed in
 *
 * An invitation's link is the viewer, at `/viewer/?prototype=<key>`, so the
 * viewer loads the prototype from here as it loads any other, and a phone's
 * home screen keeps the key in the address it starts at. The key is the
 * invitation: anyone with it can see the prototype until the invitation ends
 * or is withdrawn, which is checked on every request.
 *
 * A designer opens their own at `/viewer/?prototype=<id>`, as the Build page
 * does. Who it's for is checked on every request, by their session's
 * cookie. To anyone else, it's answered as one that doesn't exist.
 *
 * Neither is ever kept by a browser, or by the viewer's service worker:
 * each answer is `no-store`. So once an invitation is withdrawn, or the
 * designer signs out, nothing on the device opens it.
 */
import { INVITATION_KEY } from '../domain/invitation.js'
import { PROTOTYPE_ID } from '../domain/prototype.js'
import { sessionOf } from './cookies.js'

const NO_STORE = { 'Cache-Control': 'no-store' }

/** Whether `name` is a designer's prototype's: an invitation's key, or a prototype's id, never a template's name. */
export const isDesigners = name => INVITATION_KEY.test(name) || PROTOTYPE_ID.test(name)

/**
 * The handler. `prototypeForKey(key)` is the latest version an invitation's
 * key opens, and `ownPrototype(session, id)` the latest version of the
 * prototype with that id, if the designer signed in with that session may
 * open it as their own: use cases, with their ports given.
 */
export function guests({ prototypeForKey, ownPrototype }) {
  return function handle(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return { status: 405, headers: { Allow: 'GET, HEAD' } }
    const { pathname } = new URL(request.url, 'http://localhost')
    const name = /^\/prototypes\/(.+)\.json$/.exec(pathname)?.[1] ?? ''
    const version = INVITATION_KEY.test(name) ? prototypeForKey(name)
      : PROTOTYPE_ID.test(name) ? ownPrototype(sessionOf(request), name)
        : undefined
    if (!version) return { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...NO_STORE }, body: 'Not found\n' }
    return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE }, body: version.body }
  }
}
