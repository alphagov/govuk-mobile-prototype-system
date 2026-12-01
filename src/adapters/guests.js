/**
 * What people invited to see a prototype reach, without an account: the
 * prototype, for the viewer.
 *
 *   GET /prototypes/<key>.json   the latest version of the prototype an
 *                                invitation's key opens
 *
 * An invitation's link is the viewer, at `/viewer/?prototype=<key>`, so the
 * viewer loads the prototype from here as it loads any other, and a phone's
 * home screen keeps the key in the address it starts at. The key is the
 * invitation: anyone with it can see the prototype until the invitation ends
 * or is withdrawn, which is checked on every request.
 */
import { INVITATION_KEY } from '../domain/invitation.js'

const NO_STORE = { 'Cache-Control': 'no-store' }

/** The handler. `prototypeForKey(key)` is the use case, with its ports given. */
export function guests({ prototypeForKey }) {
  return function handle(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return { status: 405, headers: { Allow: 'GET, HEAD' } }
    const { pathname } = new URL(request.url, 'http://localhost')
    const key = /^\/prototypes\/(.+)\.json$/.exec(pathname)?.[1]
    const version = key && INVITATION_KEY.test(key) ? prototypeForKey(key) : undefined
    if (!version) return { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...NO_STORE }, body: 'Not found\n' }
    return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE }, body: version.body }
  }
}
