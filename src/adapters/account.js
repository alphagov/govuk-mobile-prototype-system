/**
 * The pages for signing in, and a designer's account. They depend on who's
 * asking, so the server makes them, rather than Eleventy.
 *
 *   GET  /sign-in/                    asks for an email address
 *   POST /sign-in/                    sends a link to it, then goes to:
 *   GET  /sign-in/check-your-email    says where it went
 *   GET  /sign-in/<secret>            the link: a page with a button to sign in
 *   POST /sign-in/<secret>            signs in, then goes to:
 *   GET  /account/                    who you're signed in as
 *   POST /sign-out                    signs out, then goes to the home page
 *
 * The link never signs in when it's opened, only when its button is pressed:
 * email security scanners, such as Microsoft's Safe Links, open the links in
 * emails before people do, and would use it up.
 *
 * Every page is the site's shell, `_site/account/shell.html`, which Eleventy
 * builds with the GOV.UK header, navigation and footer, with the page's
 * title and content put in at its markers. Every value put in a page is
 * escaped, by `html`.
 *
 * A form is taken only from this site: a POST whose Origin isn't the site's
 * is refused, before anything else is done, so another site can't sign
 * someone in or out, or send links to them. And so these pages send the one
 * exception to the site's referrer policy: see ACCOUNT_REFERRER_POLICY.
 *
 * A session is a secret in a cookie, `__Host-session`: sent only over HTTPS,
 * only to this site, never to its scripts, and not with another site's
 * forms. The API never reads it: it takes only tokens.
 */
import { LINK_MINUTES, SESSION_DAYS } from '../domain/sign-in.js'
import { ACCOUNT_REFERRER_POLICY } from './http.js'

/** Where the shell's Eleventy template puts a page's title, and its content. */
export const TITLE_MARKER = 'ACCOUNT_PAGE_TITLE'
export const CONTENT_MARKER = '<!-- ACCOUNT_PAGE_CONTENT -->'

const SESSION_COOKIE = '__Host-session'
/** Where a link was sent, for the page that says so: an address is never put in an address. */
const EMAIL_COOKIE = '__Host-sign-in-email'
const COOKIE = 'HttpOnly; Secure; SameSite=Lax; Path=/'

/** The most a form may be, in bytes: an email address, and room to spare. */
const MAX_FORM_BYTES = 4096

/**
 * The handler. `shell` is the shell's HTML. `origin()` is the site's address,
 * which a form's Origin must be. `available` is whether links can be sent.
 * `allowedDomains` are those addresses may be at. The rest are the use
 * cases, with their ports given. `log` is told why a link couldn't be sent.
 */
export function account({ shell, origin, available, allowedDomains, askForLink, findLink, signIn, designerForSession, signOut, log = console.error }) {
  for (const marker of [TITLE_MARKER, CONTENT_MARKER]) {
    if (!shell.includes(marker)) throw new Error(`The account pages' shell has no ${marker}: build the site again`)
  }

  /** A page: the shell, with this title and content. */
  const page = (status, title, content, headers = {}) => ({
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': ACCOUNT_REFERRER_POLICY, ...headers },
    body: shell.split(TITLE_MARKER).join(escape(title)).split(CONTENT_MARKER).join(content.text),
  })
  const goTo = (location, headers = {}) => ({ status: 303, headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': ACCOUNT_REFERRER_POLICY, ...headers } })
  const moved = location => ({ status: 301, headers: { Location: location } })
  const onlyMethods = (...methods) => ({ status: 405, headers: { Allow: methods.join(', '), 'Cache-Control': 'no-store' } })

  const domains = allowedDomains.join(' or ')

  const signInForm = (status, { value = '', error } = {}) => page(status, `${error ? 'Error: ' : ''}Sign in`, column(html`
    ${error ? html`
    <div class="govuk-error-summary" data-module="govuk-error-summary">
      <div role="alert">
        <h2 class="govuk-error-summary__title">There is a problem</h2>
        <div class="govuk-error-summary__body">
          <ul class="govuk-list govuk-error-summary__list">
            <li><a href="#email">${error}</a></li>
          </ul>
        </div>
      </div>
    </div>` : ''}
    <h1 class="govuk-heading-l">Sign in</h1>
    <p class="govuk-body">We will email you a link to sign in. You do not need a password.</p>
    <form method="post" action="/sign-in/" novalidate>
      <div class="govuk-form-group${error ? ' govuk-form-group--error' : ''}">
        <label class="govuk-label govuk-label--m" for="email">Email address</label>
        <div id="email-hint" class="govuk-hint">Use your ${domains} email address</div>
        ${error ? html`<p id="email-error" class="govuk-error-message"><span class="govuk-visually-hidden">Error:</span> ${error}</p>` : ''}
        <input class="govuk-input${error ? ' govuk-input--error' : ''}" id="email" name="email" type="email" spellcheck="false" autocomplete="email" aria-describedby="email-hint${error ? ' email-error' : ''}" value="${value}">
      </div>
      <button type="submit" class="govuk-button" data-module="govuk-button">Continue</button>
    </form>`))

  const notYet = status => page(status, 'Sign in', column(html`
    <h1 class="govuk-heading-l">Sign in</h1>
    <p class="govuk-body">You cannot sign in yet. It will be ready soon.</p>`))

  const problem = () => page(500, 'Sorry, there is a problem with the service', column(html`
    <h1 class="govuk-heading-l">Sorry, there is a problem with the service</h1>
    <p class="govuk-body">Try again later.</p>
    <p class="govuk-body">We have not sent you a link.</p>`))

  const checkYourEmail = email => page(200, 'Check your email', column(html`
    <h1 class="govuk-heading-l">Check your email</h1>
    <p class="govuk-body">We have sent a link to sign in to ${email ? html`<strong>${email}</strong>` : 'your email address'}.</p>
    <p class="govuk-body">It works once, for ${LINK_MINUTES} minutes.</p>
    <p class="govuk-body">If it has not come after a few minutes, check your spam or junk folder, or <a class="govuk-link" href="/sign-in/">ask for another link</a>.</p>`))

  const LINK_PROBLEMS = {
    used: [410, 'This link has been used', `Each link works once. If you need to sign in again, get another link.`],
    expired: [410, 'This link has expired', `Each link works for ${LINK_MINUTES} minutes.`],
    unknown: [404, 'This link does not work', 'Check you have the whole link from the email. Or get another link.'],
  }
  const linkProblem = found => {
    const [status, title, words] = LINK_PROBLEMS[Object.keys(found)[0]]
    return page(status, title, column(html`
      <h1 class="govuk-heading-l">${title}</h1>
      <p class="govuk-body">${words}</p>
      <p class="govuk-body"><a class="govuk-link" href="/sign-in/">Get another link</a></p>`))
  }

  const notFromHere = () => page(403, 'Sorry, that did not work', column(html`
    <h1 class="govuk-heading-l">Sorry, that did not work</h1>
    <p class="govuk-body">This site takes forms only from its own pages.</p>
    <p class="govuk-body"><a class="govuk-link" href="/sign-in/">Go to the sign-in page</a></p>`))

  const notFound = () => page(404, 'Page not found', column(html`
    <h1 class="govuk-heading-l">Page not found</h1>
    <p class="govuk-body">If you typed the web address, check it is correct.</p>`))

  return async function handle(request) {
    const { pathname } = new URL(request.url, 'http://localhost')
    const method = request.method === 'HEAD' ? 'GET' : request.method
    if (method !== 'GET' && method !== 'POST') return onlyMethods('GET', 'POST')

    // Before anything else: a form from anywhere but this site does nothing.
    if (method === 'POST' && request.headers.origin !== origin()) {
      request.resume()
      return notFromHere()
    }

    if (pathname === '/sign-in') return moved('/sign-in/')
    if (pathname === '/account') return moved('/account/')

    if (pathname === '/sign-in/') {
      if (!available) return notYet(method === 'GET' ? 200 : 503)
      if (method === 'GET') return signInForm(200)
      const form = await readForm(request)
      if (form.refused) return form.refused
      const value = form.fields.get('email') ?? ''
      const result = await askForLink(value)
      if (result.error) return signInForm(422, { value, error: result.error })
      if (result.failed) {
        log(result.failed)
        return problem()
      }
      return goTo('/sign-in/check-your-email', { 'Set-Cookie': `${EMAIL_COOKIE}=${encodeURIComponent(result.sent)}; ${COOKIE}; Max-Age=${LINK_MINUTES * 60}` })
    }

    if (pathname === '/sign-in/check-your-email') {
      if (method !== 'GET') return onlyMethods('GET')
      return checkYourEmail(cookie(request, EMAIL_COOKIE))
    }

    if (pathname.startsWith('/sign-in/')) {
      const secret = pathname.slice('/sign-in/'.length)
      if (method === 'GET') {
        const found = findLink(secret)
        if (!found.live) return linkProblem(found)
        return page(200, 'Sign in', column(html`
          <h1 class="govuk-heading-l">Sign in</h1>
          <p class="govuk-body">Sign in as <strong>${found.live.email}</strong>.</p>
          <form method="post" action="/sign-in/${secret}" novalidate>
            <button type="submit" class="govuk-button" data-module="govuk-button">Sign in</button>
          </form>`))
      }
      request.resume()
      const result = signIn(secret)
      if (!result.session) return linkProblem(result)
      return goTo('/account/', { 'Set-Cookie': `${SESSION_COOKIE}=${result.session}; ${COOKIE}; Max-Age=${SESSION_DAYS * 24 * 60 * 60}` })
    }

    if (pathname === '/sign-out') {
      if (method !== 'POST') return onlyMethods('POST')
      request.resume()
      signOut(cookie(request, SESSION_COOKIE))
      return goTo('/', { 'Set-Cookie': `${SESSION_COOKIE}=; ${COOKIE}; Max-Age=0` })
    }

    if (pathname === '/account/') {
      if (method !== 'GET') return onlyMethods('GET')
      const designer = designerForSession(cookie(request, SESSION_COOKIE))
      if (!designer) return goTo('/sign-in/')
      return page(200, 'Your account', column(html`
        <h1 class="govuk-heading-l">Your account</h1>
        <dl class="govuk-summary-list">
          <div class="govuk-summary-list__row">
            <dt class="govuk-summary-list__key">Signed in as</dt>
            <dd class="govuk-summary-list__value">${designer.email}</dd>
          </div>
        </dl>
        <form method="post" action="/sign-out" novalidate>
          <button type="submit" class="govuk-button govuk-button--secondary" data-module="govuk-button">Sign out</button>
        </form>`))
    }

    return notFound()
  }
}

/** Content in the two-thirds column GOV.UK pages with forms use. */
function column(content) {
  return html`<div class="govuk-grid-row"><div class="govuk-grid-column-two-thirds">${content}</div></div>`
}

/** Some HTML, made by `html`, which is put in a page as it is. */
class Html {
  constructor(text) { this.text = text }
}

/**
 * HTML, from a template, with every value in it escaped, unless it's HTML
 * made by `html` itself, which was escaped when it was made.
 */
export function html(strings, ...values) {
  const put = value => value instanceof Html ? value.text : escape(String(value ?? ''))
  return new Html(strings.reduce((made, string, index) => made + put(values[index - 1]) + string))
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }

/** Text, made safe to put in HTML, between tags or in an attribute in quotes. */
export function escape(text) {
  return text.replace(/[&<>"']/g, character => ESCAPES[character])
}

/** A cookie's value from a request, or undefined. */
function cookie(request, name) {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key === name) {
      try {
        return decodeURIComponent(value.join('='))
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

/**
 * A form's fields, as URLSearchParams, or `{ refused }`, if it isn't a form,
 * or is too big. A body that's too big is read to its end, as the API's are,
 * so the browser hears why.
 */
async function readForm(request) {
  const plain = status => ({ refused: { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, body: status === 413 ? 'That form is too big.\n' : 'Send a form.\n' } })
  if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(request.headers['content-type'] ?? '')) {
    request.resume()
    return plain(415)
  }
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size <= MAX_FORM_BYTES) chunks.push(chunk)
  }
  if (size > MAX_FORM_BYTES) return plain(413)
  return { fields: new URLSearchParams(Buffer.concat(chunks).toString('utf8')) }
}
