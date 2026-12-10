/**
 * Sends sign-in links by email, through GOV.UK Notify's API:
 * https://docs.notifications.service.gov.uk/rest-api.html
 *
 * Each request is signed with a JSON Web Token, made here with node:crypto
 * rather than a package: HS256, signed with the API key's secret, saying
 * which service it's from and when it was made. Notify refuses one more than
 * 30 seconds old, so each request has a new one.
 *
 * What goes wrong is said without the address or the link, as that's what
 * gets logged.
 */
import { createHmac } from 'node:crypto'

/** How long to wait for Notify, in milliseconds. */
const TIMEOUT = 10_000

/**
 * The service id and the secret in a Notify API key, which is
 * "{name}-{service id}-{secret}", each id 36 characters. Throws, without
 * saying the key, if it isn't one.
 */
export function readApiKey(key) {
  const match = /^.+-([0-9a-f-]{36})-([0-9a-f-]{36})$/.exec(key ?? '')
  if (!match) throw new Error('NOTIFY_API_KEY isn\'t a GOV.UK Notify API key, which is its name, its service id and its secret, joined with hyphens')
  return { serviceId: match[1], secret: match[2] }
}

/** A JSON Web Token for Notify, made at `seconds` since 1970. */
export function notifyToken({ serviceId, secret }, seconds) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const signed = `${part({ typ: 'JWT', alg: 'HS256' })}.${part({ iss: serviceId, iat: seconds })}`
  return `${signed}.${createHmac('sha256', secret).update(signed).digest('base64url')}`
}

/**
 * Sends a link with the email template `templateId`, which puts
 * `((link))` where the link goes. `url` is Notify's API's address.
 * Returns `sendLink({ email, link })`, which throws if Notify didn't take it.
 */
export function notify({ apiKey, templateId, url }) {
  const key = readApiKey(apiKey)

  return async function sendLink({ email, link }) {
    let response
    try {
      response = await fetch(`${url.replace(/\/$/, '')}/v2/notifications/email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${notifyToken(key, Math.floor(Date.now() / 1000))}`,
        },
        body: JSON.stringify({ email_address: email, template_id: templateId, personalisation: { link } }),
        signal: AbortSignal.timeout(TIMEOUT),
      })
    } catch (error) {
      throw new Error(`GOV.UK Notify couldn't be reached to send a sign-in email: ${error.name}${error.cause?.code ? ` (${error.cause.code})` : ''}`)
    }
    if (response.ok) {
      await response.body?.cancel()
      return
    }
    // Notify says what kind of error it was, such as AuthError, which is
    // safe to log. Its messages can quote what was sent, so they're not.
    const kinds = await response.json().then(({ errors }) => errors.map(({ error }) => error).filter(kind => /^\w{1,40}$/.test(kind)), () => [])
    throw new Error(`GOV.UK Notify didn't send a sign-in email: it answered ${response.status}${kinds.length > 0 ? ` (${kinds.join(', ')})` : ''}`)
  }
}
