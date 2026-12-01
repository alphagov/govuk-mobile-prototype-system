/**
 * What people invited to see a prototype reach, without an account:
 *
 *   GET /invitations/<token>    the link a designer sends. If it's live, it
 *                               sets a cookie for that prototype and sends
 *                               them on to the viewer, so the secret leaves
 *                               the address bar
 *   GET /prototypes/<id>.json   the prototype's latest version, for someone
 *                               whose cookie is a live invitation to it. It's
 *                               where the viewer loads it from
 *
 * An invitation is checked on every request, so withdrawing one, or its
 * ending, shuts people out at once, cookie or not.
 *
 * The cookie is one per prototype, `invitation-<id>`. It can't be read by
 * scripts, is sent only by this site's own pages and links from elsewhere
 * (SameSite=Lax, so the link works from an email), and only over HTTPS
 * when the site is served over HTTPS.
 */
import { MAX_DAYS } from '../domain/invitation.js'
import { PROTOTYPE_ID } from '../domain/prototype.js'

const TOKEN = /^[A-Za-z0-9_-]{43}$/

const NO_STORE = { 'Cache-Control': 'no-store' }

/**
 * The handler. `openInvitation(token)` and `prototypeForGuest(id, tokens)` are
 * the use cases, with their ports given; `now()` the time; `secure` whether
 * the site is served over HTTPS.
 */
export function guests({ openInvitation, prototypeForGuest, now, secure }) {
  return function handle(request) {
    const { pathname } = new URL(request.url, 'http://localhost')
    const [, place, name, ...rest] = pathname.split('/')
    if (request.method !== 'GET' && request.method !== 'HEAD') return { status: 405, headers: { Allow: 'GET, HEAD' } }

    if (place === 'invitations' && rest.length === 0 && TOKEN.test(name ?? '')) {
      const invitation = openInvitation(name)
      if (!invitation) return ended()
      return {
        status: 303,
        headers: {
          Location: `/viewer/?prototype=${invitation.prototype}`,
          'Set-Cookie': cookie(invitation, name, now(), secure),
          ...NO_STORE,
        },
      }
    }

    if (place === 'prototypes' && rest.length === 0) {
      const id = /^(.+)\.json$/.exec(name ?? '')?.[1]
      if (!id || !PROTOTYPE_ID.test(id)) return notFound()
      const token = cookies(request)[`invitation-${id}`]
      const version = prototypeForGuest(id, token ? [token] : [])
      if (!version) return notFound()
      return { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE }, body: version.body }
    }

    if (place === 'invitations') return ended()
    return notFound()
  }
}

function cookie(invitation, token, now, secure) {
  const year = MAX_DAYS * 24 * 60 * 60
  const seconds = invitation.endsAt === null ? year : Math.max(0, Math.floor((Date.parse(invitation.endsAt) - Date.parse(now)) / 1000))
  const parts = [`invitation-${invitation.prototype}=${token}`, 'Path=/', `Max-Age=${seconds}`, 'HttpOnly', 'SameSite=Lax']
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

/** The request's cookies, by name. */
function cookies(request) {
  const found = {}
  for (const pair of (request.headers.cookie ?? '').split(';')) {
    const at = pair.indexOf('=')
    if (at > 0) found[pair.slice(0, at).trim()] = pair.slice(at + 1).trim()
  }
  return found
}

function notFound() {
  return { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...NO_STORE }, body: 'Not found\n' }
}

/** The same for an invitation that's ended, been withdrawn, or never was. */
function ended() {
  return {
    status: 404,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...NO_STORE },
    body: `<!doctype html>
<html lang="en-GB">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>This invitation isn't open – GOV.UK app prototyping system</title>
  </head>
  <body>
    <h1>This invitation isn't open</h1>
    <p>It may have ended, or been withdrawn. Ask the person who sent it for a new link.</p>
  </body>
</html>
`,
  }
}
