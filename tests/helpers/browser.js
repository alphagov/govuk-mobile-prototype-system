// A designer's browser, for tests of signing in and of what's in an account:
// it sends forms as a browser on the site does, with the site's Origin, asks
// for a link to sign in, takes it from the emails the fake GOV.UK Notify
// keeps, as a person takes it from their inbox, and presses its button.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { SECURITY_HEADERS } from '../../src/adapters/http.js'

/**
 * `origin` is the address people reach the site at. `base()` is where the
 * server listens, and `notify()` the fake Notify, both once they've started.
 */
export function browser({ origin, base, notify }) {
  /** Sends a form, with the site's Origin, or another, or none if `origin` is false. */
  const send = (path, fields = {}, { cookie, origin: from = origin } = {}) => fetch(`${base()}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { ...(from ? { Origin: from } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: new URLSearchParams(fields),
  })
  const get = (path, { cookie } = {}) => fetch(`${base()}${path}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} })

  /** The path of a link in an email: the server listens at another address from the one in it. */
  const pathOf = link => link.slice(origin.length)

  /** Asks for a link for this address, and returns the path in the email that comes. */
  async function askForLink(email) {
    const response = await send('/sign-in/', { email })
    assert.equal(response.status, 303, await response.text())
    const link = notify().linkFor(email.trim().toLowerCase())
    assert.ok(link, `no email came for ${email}`)
    return pathOf(link)
  }

  /** Signs in with a link's path. Returns the session's cookie, as a browser sends it back. */
  async function signInWith(path) {
    const response = await send(path)
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), '/account/prototypes/')
    const cookie = response.headers.getSetCookie().find(header => header.startsWith('__Host-session='))
    assert.ok(cookie, 'no session cookie')
    return cookie.split(';')[0]
  }

  const signIn = async email => signInWith(await askForLink(email))

  return { send, get, pathOf, askForLink, signInWith, signIn }
}

/**
 * Checks a page the server made is a GOV.UK page, in the site's shell: one
 * main heading, no script but GOV.UK Frontend's inline, nothing styled
 * inline, and the site's security headers. Returns its HTML.
 */
export async function assertGovukPage(response, what = response.url) {
  const html = await response.text()
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8', what)
  assert.equal(response.headers.get('content-security-policy'), SECURITY_HEADERS['Content-Security-Policy'], what)
  assert.equal(html.match(/<h1[\s>]/g)?.length, 1, what)
  assert.match(html, /<header class="govuk-template__header">/, what)
  assert.match(html, /<footer class="govuk-template__footer">/, what)
  assert.match(html, /href="\/account\/"[^>]*>\s*(<strong[^>]*>)?Your account/, what)
  assert.doesNotMatch(html, /<style[\s>]|\sstyle="|\son[a-z]+="/, what)
  for (const [, script] of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
    const hash = `sha256-${createHash('sha256').update(script).digest('base64')}`
    assert.ok(SECURITY_HEADERS['Content-Security-Policy'].includes(hash), what)
  }
  assert.doesNotMatch(html, /ACCOUNT_PAGE|<!-- content -->/, `${what}: a marker was left in`)
  return html
}
