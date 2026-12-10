/**
 * The HTTP server. Every response it sends carries the security headers,
 * whatever handles the request, as they're set before the handler is called:
 * a new handler can't forget them.
 */
import { createServer } from 'node:http'

/**
 * Sent with every response.
 *
 * The Content Security Policy allows only this site's own files, and nothing
 * inline. Widening it is a decision to write down, not a fix for a page that
 * doesn't work.
 *
 * Nothing is indexed: a page that looks like GOV.UK is what phishing looks
 * like, and a search engine is how strangers would find one.
 *
 * No referrer is sent, as an invitation's address is a secret.
 *
 * The one inline script allowed is GOV.UK Frontend's, by its hash, which its
 * documentation gives: it marks the page as having JavaScript. A test fails
 * if the built site has any other, or this one changes.
 */
export const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self' 'sha256-GUQ5ad8JK5KmEWmROf3LZd9ge94daqNvd8xy9YS1iDw='",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
}

/**
 * The one exception to `no-referrer`, for the pages for signing in and a
 * designer's account, which have forms. Under `no-referrer`, a browser says
 * a form it sends comes from `null`, even to the same site, so the server
 * couldn't tell this site's own forms from another's. Under `same-origin`,
 * a browser sends this site's address as the Origin of its own forms, and
 * still sends no referrer to any other site.
 *
 * The link to sign in has its secret in its address, so its page's address
 * goes, as a Referer, to this site alone, which never logs addresses.
 */
export const ACCOUNT_REFERRER_POLICY = 'same-origin'

/**
 * Whether a request's path is written the one plain way: segments of
 * letters, digits and the few marks paths use, each after one slash, and
 * no `.` or `..` segment. No `%` escape, no doubled slash, no backslash.
 * What follows a `?` isn't judged here.
 *
 * Every path this site has is written that way. Another spelling of the
 * same path, such as `/viewer/index%2Ehtml` or `//viewer/preview/`, is how
 * to get past a rule that's judged one way and served another: the viewer's
 * gate, or a rule in front of the server, which judges the path as sent
 * before anything here tidies it.
 */
export function plainAddress(url) {
  const path = url.split('?')[0]
  return /^(\/[A-Za-z0-9_~!$&'()*+,;=:@.-]+)*\/?$/.test(path) && !path.split('/').some(part => part === '.' || part === '..')
}

const NOT_PLAIN = { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: 'That address isn\'t written the way this site writes its addresses.\n' }

/**
 * Where a request should go, if it was sent with a host that isn't the
 * site's: the same path and query, on `origin`, the address people reach
 * the site at. Or undefined, to be answered here: when its host is
 * `origin`'s, in any case, or one of `hosts`, or its path is one of
 * `anyHost`.
 *
 * Another spelling of the host, such as one with a dot after gov.uk, is
 * another site to a browser, so its forms would come from somewhere else,
 * and its cookies wouldn't be sent. A 308 keeps the method, so a form sent
 * there is sent again here, from the right address.
 */
export function elsewhere(request, { origin, hosts = [], anyHost = [] }) {
  if (anyHost.includes(request.url.split('?')[0])) return undefined
  const host = (request.headers.host ?? '').toLowerCase()
  if (host === new URL(origin).host || hosts.includes(host)) return undefined
  return { status: 308, headers: { Location: `${origin}${request.url}`, 'Cache-Control': 'no-store' } }
}

/**
 * A server that answers every request with `handle(request)`, which returns
 * `{ status, headers, body }`, or, for an answer that stays open, such as a
 * stream of events, `{ status, headers, stream }`. `stream({ send, end })`
 * is called once the headers are sent: `send(text)` sends more, at once,
 * and `end()` ends it. It returns a function, called once the connection
 * closes, from either end.
 *
 * A request for an address that isn't plain is refused, before the handler
 * sees it: see `plainAddress`. If `oneHost()` gives the site's address, a
 * request sent with another host is sent there, before the handler sees it
 * too: see `elsewhere`. A handler that throws is a 500, with the
 * error logged and nothing about it sent. A HEAD request is sent the headers
 * alone.
 */
export function server(handle, { log = console.error, oneHost } = {}) {
  // A minute to send a whole request: a prototype at its biggest, 5MB, at
  // under 100KB a second. Node's default is five.
  return createServer({ requestTimeout: 60_000 }, async (request, response) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value)

    let answer
    try {
      if (!plainAddress(request.url)) answer = NOT_PLAIN
      else answer = (oneHost && elsewhere(request, oneHost())) ?? await handle(request)
    } catch (error) {
      log(error)
      answer = { status: 500 }
    }

    const { status, headers = {}, body, stream } = answer
    response.writeHead(status, { 'Cache-Control': 'no-cache', ...headers })
    if (stream && request.method !== 'HEAD') {
      response.flushHeaders()
      response.on('close', stream({ send: text => response.write(text), end: () => response.end() }))
      return
    }
    response.end(request.method === 'HEAD' ? undefined : body)
  })
}
