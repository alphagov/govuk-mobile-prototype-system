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
 * A server that answers every request with `handle(request)`, which returns
 * `{ status, headers, body }`.
 *
 * A handler that throws is a 500, with the error logged and nothing about it
 * sent. A HEAD request is sent the headers alone.
 */
export function server(handle, { log = console.error } = {}) {
  // A minute to send a whole request: a prototype at its biggest, 5MB, at
  // under 100KB a second. Node's default is five.
  return createServer({ requestTimeout: 60_000 }, async (request, response) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value)

    let answer
    try {
      answer = await handle(request)
    } catch (error) {
      log(error)
      answer = { status: 500 }
    }

    const { status, headers = {}, body } = answer
    response.writeHead(status, { 'Cache-Control': 'no-cache', ...headers })
    response.end(request.method === 'HEAD' ? undefined : body)
  })
}
