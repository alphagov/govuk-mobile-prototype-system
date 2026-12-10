// A fake GOV.UK Notify, for the server to send sign-in emails to: a node:http
// server that checks each request as Notify would, its token included, and
// keeps the emails, so a test gets a link from it as a person gets one from
// their inbox.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createHmac, timingSafeEqual } from 'node:crypto'

// Synthetic: a key in Notify's form, "{name}-{service id}-{secret}".
export const SERVICE_ID = '11111111-2222-4333-8444-555555555555'
export const SECRET = '66666666-7777-4888-9999-aaaaaaaaaaaa'
export const API_KEY = `test_key-${SERVICE_ID}-${SECRET}`
export const TEMPLATE_ID = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'

/**
 * Starts the fake. Returns its address, the emails it's been sent, and
 * `refuse(status)`, which makes it answer every request after with that
 * status, as Notify does when something's wrong, or `refuse()` to stop.
 */
export async function startNotify() {
  const emails = []
  let refusing
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const answer = (status, value) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(value))
    }
    if (request.method !== 'POST' || request.url !== '/v2/notifications/email') return answer(404, { errors: [{ error: 'NotFound' }], status_code: 404 })
    const problem = checkToken(request.headers.authorization)
    if (problem) return answer(403, { errors: [{ error: 'AuthError', message: problem }], status_code: 403 })
    if (!/^application\/json/.test(request.headers['content-type'] ?? '')) return answer(400, { errors: [{ error: 'BadRequestError' }], status_code: 400 })
    if (refusing) return answer(refusing, { errors: [{ error: 'BadRequestError', message: `Can't send to ${JSON.parse(body).email_address}` }], status_code: refusing })
    const email = JSON.parse(body)
    emails.push(email)
    answer(201, { id: crypto.randomUUID(), template: { id: email.template_id } })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    emails,
    /** The link in the last email sent to this address. */
    linkFor: address => emails.findLast(email => email.email_address === address)?.personalisation.link,
    refuse: status => { refusing = status },
    stop: () => server.close(),
  }
}

/** What's wrong with a request's token, as Notify checks it, or undefined. */
function checkToken(authorization) {
  const [, token] = /^Bearer (\S+)$/.exec(authorization ?? '') ?? []
  if (!token) return 'No token'
  const [header, claims, signature] = token.split('.')
  const expected = createHmac('sha256', SECRET).update(`${header}.${claims}`).digest()
  const given = Buffer.from(signature ?? '', 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return 'Invalid signature'
  const read = part => JSON.parse(Buffer.from(part, 'base64url').toString())
  const { typ, alg } = read(header)
  if (typ !== 'JWT' || alg !== 'HS256') return 'Not an HS256 JWT'
  const { iss, iat } = read(claims)
  if (iss !== SERVICE_ID) return 'Wrong service'
  if (!Number.isInteger(iat) || Math.abs(Date.now() / 1000 - iat) > 30) return 'Token issued too long ago, or in the future'
  return undefined
}
