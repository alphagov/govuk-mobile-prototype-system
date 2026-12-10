/**
 * The pages for signing in, and a designer's account. They depend on who's
 * asking, so the server makes them, rather than Eleventy.
 *
 *   GET  /sign-in/                    asks for an email address
 *   POST /sign-in/                    sends a link to it, then goes to:
 *   GET  /sign-in/check-your-email    says where it went
 *   GET  /sign-in/<secret>            the link: a page with a button to sign in
 *   POST /sign-in/<secret>            signs in, then goes to:
 *   GET  /account/                    who you're signed in as, and your agents' links
 *   POST /account/agent-links         makes a link for an agent, and shows it, once
 *   POST /account/agent-links/<id>/withdraw
 *                                     withdraws one, then goes to your account
 *   POST /sign-out                    signs out, then goes to the home page
 *
 * A link for an agent is the instructions for agents with a token after
 * `#token=`, as `npm run token` makes. It's shown once, in the answer to the
 * form that makes it, as only its token's hash is kept.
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
 * `allowedDomains` are those addresses may be at. `agentLink(token)` is the
 * link a token is given to an agent in. The rest are the use cases, with
 * their ports given. `log` is told why a link couldn't be sent.
 */
export function account({ shell, origin, available, allowedDomains, agentLink, askForLink, findLink, signIn, designerForSession, signOut, makeToken, tokensOf, withdrawToken, log = console.error }) {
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
    ${error ? errorSummary('email', error) : ''}
    <h1 class="govuk-heading-l">Sign in</h1>
    <p class="govuk-body">We will email you a link to sign in. You do not need a password.</p>
    <form method="post" action="/sign-in/" novalidate>
      <div class="govuk-form-group${error ? ' govuk-form-group--error' : ''}">
        <label class="govuk-label govuk-label--m" for="email">Email address</label>
        <div id="email-hint" class="govuk-hint">Use your ${domains} email address</div>
        ${error ? errorMessage('email', error) : ''}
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

  const accountPage = (status, designer, { value = '', error, withdrawn } = {}) => {
    const tokens = tokensOf(designer)
    const gone = withdrawn && tokens.find(token => token.id === withdrawn && !token.live)
    return page(status, `${error ? 'Error: ' : ''}Your account`, html`
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          ${gone ? html`
          <div class="govuk-notification-banner govuk-notification-banner--success" role="alert" aria-labelledby="govuk-notification-banner-title" data-module="govuk-notification-banner">
            <div class="govuk-notification-banner__header">
              <h2 class="govuk-notification-banner__title" id="govuk-notification-banner-title">Success</h2>
            </div>
            <div class="govuk-notification-banner__content">
              <p class="govuk-notification-banner__heading">You have withdrawn the link ${gone.label ? html`for <strong>${gone.label}</strong>` : html`made ${readableTime(gone.createdAt)}`}. It has stopped working.</p>
            </div>
          </div>` : ''}
          ${error ? errorSummary('label', error) : ''}
          <h1 class="govuk-heading-l">Your account</h1>
          <dl class="govuk-summary-list">
            <div class="govuk-summary-list__row">
              <dt class="govuk-summary-list__key">Signed in as</dt>
              <dd class="govuk-summary-list__value">${designer.email}</dd>
            </div>
          </dl>
          <form method="post" action="/sign-out" novalidate>
            <button type="submit" class="govuk-button govuk-button--secondary" data-module="govuk-button">Sign out</button>
          </form>
          <h2 class="govuk-heading-m">Links for your agents</h2>
          <p class="govuk-body">Your agent needs a link to save prototypes as you. Make one for each agent you use, and withdraw any you no longer need, or that someone else may have.</p>
          ${tokens.length === 0 ? html`<p class="govuk-body">You have not made any links yet.</p>` : ''}
        </div>
      </div>
      ${tokens.length === 0 ? '' : html`
      <table class="govuk-table">
        <caption class="govuk-table__caption govuk-visually-hidden">Links for your agents</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header">Agent</th>
            <th scope="col" class="govuk-table__header">Made</th>
            <th scope="col" class="govuk-table__header">Last used</th>
            <th scope="col" class="govuk-table__header">Status</th>
            <th scope="col" class="govuk-table__header"><span class="govuk-visually-hidden">Action</span></th>
          </tr>
        </thead>
        <tbody class="govuk-table__body">${tokens.map(tokenRow)}
        </tbody>
      </table>`}
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          <h2 class="govuk-heading-m">Make a link</h2>
          <form method="post" action="/account/agent-links" novalidate>
            <div class="govuk-form-group${error ? ' govuk-form-group--error' : ''}">
              <label class="govuk-label govuk-label--s" for="label">
                Which agent is this for? (optional)
              </label>
              <div id="label-hint" class="govuk-hint">For example, Claude Code on my laptop</div>
              ${error ? errorMessage('label', error) : ''}
              <input class="govuk-input${error ? ' govuk-input--error' : ''}" id="label" name="label" type="text" aria-describedby="label-hint${error ? ' label-error' : ''}" value="${value}">
            </div>
            <button type="submit" class="govuk-button" data-module="govuk-button">Make a link</button>
          </form>
        </div>
      </div>`)
  }

  const tokenRow = token => html`
          <tr class="govuk-table__row" id="${token.id}">
            <th scope="row" class="govuk-table__header">${token.label ?? 'No label'}</th>
            <td class="govuk-table__cell">${time(token.createdAt)}</td>
            <td class="govuk-table__cell">${token.lastUsedAt ? time(token.lastUsedAt) : 'Not used yet'}</td>
            <td class="govuk-table__cell">${token.live ? html`<strong class="govuk-tag govuk-tag--green">Live</strong>` : html`<strong class="govuk-tag govuk-tag--grey">Withdrawn</strong>`}</td>
            <td class="govuk-table__cell">${token.live ? html`
              <form method="post" action="/account/agent-links/${token.id}/withdraw" novalidate>
                <button type="submit" class="govuk-button govuk-button--secondary govuk-!-margin-bottom-0" data-module="govuk-button">Withdraw<span class="govuk-visually-hidden"> the link ${token.label ? html`for ${token.label}` : html`made ${readableTime(token.createdAt)}`}</span></button>
              </form>` : ''}</td>
          </tr>`

  const newLink = (link, label) => page(200, 'Your new link', column(html`
    <h1 class="govuk-heading-l">Your new link</h1>
    ${label ? html`<p class="govuk-body">For <strong>${label}</strong>.</p>` : ''}
    <div class="govuk-form-group">
      <label class="govuk-label govuk-label--s" for="link">Your link</label>
      <div id="link-hint" class="govuk-hint">Give this whole link to your agent at the start of each session.</div>
      <textarea class="govuk-textarea" id="link" rows="3" readonly spellcheck="false" aria-describedby="link-hint">${link}</textarea>
    </div>
    <div class="govuk-warning-text">
      <span class="govuk-warning-text__icon" aria-hidden="true">!</span>
      <strong class="govuk-warning-text__text">
        <span class="govuk-visually-hidden">Warning</span>
        Do not share it, or put it in a prototype, a document or a chat. It lets an agent save prototypes as you.
      </strong>
    </div>
    <p class="govuk-body">We will not show it again. If it leaks, or you lose it, withdraw it in <a class="govuk-link" href="/account/">your account</a>, and make another.</p>
    <script type="module" src="/assets/copy-link.js"></script>`))

  const notFromHere = () => page(403, 'Sorry, that did not work', column(html`
    <h1 class="govuk-heading-l">Sorry, that did not work</h1>
    <p class="govuk-body">This site takes forms only from its own pages.</p>
    <p class="govuk-body"><a class="govuk-link" href="/sign-in/">Go to the sign-in page</a></p>`))

  const notFound = () => page(404, 'Page not found', column(html`
    <h1 class="govuk-heading-l">Page not found</h1>
    <p class="govuk-body">If you typed the web address, check it is correct.</p>`))

  return async function handle(request) {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost')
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

    // Everything else here is a signed-in designer's.
    const withdrawing = /^\/account\/agent-links\/([^/]+)\/withdraw$/.exec(pathname)
    if (pathname !== '/account/' && pathname !== '/account/agent-links' && !withdrawing) return notFound()
    const allowed = pathname === '/account/' ? 'GET' : 'POST'
    if (method !== allowed) return onlyMethods(allowed)
    const designer = designerForSession(cookie(request, SESSION_COOKIE))
    if (!designer) {
      request.resume()
      return goTo('/sign-in/')
    }

    if (pathname === '/account/') return accountPage(200, designer, { withdrawn: searchParams.get('withdrawn') })

    if (withdrawing) {
      request.resume()
      const result = withdrawToken(designer, withdrawing[1])
      if (result.notFound) return notFound()
      return goTo(`/account/?withdrawn=${result.withdrawn}`)
    }

    const form = await readForm(request)
    if (form.refused) return form.refused
    const value = form.fields.get('label') ?? ''
    const made = makeToken(designer, value)
    if (made.errors) return accountPage(422, designer, { value, error: made.errors[0] })
    return newLink(agentLink(made.token), made.label)
  }
}

/** A time, as GOV.UK writes it, in a `<time>` element. */
function time(iso) {
  return html`<time datetime="${iso}">${readableTime(iso)}</time>`
}

const LONDON = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/**
 * A time, an ISO 8601 string, as GOV.UK writes one, in London's time:
 * "10 December 2026 at 3:04pm", "at 5pm", "at midday", "at midnight".
 */
export function readableTime(iso) {
  const { day, month, year, hour, minute } = Object.fromEntries(LONDON.formatToParts(new Date(iso)).map(({ type, value }) => [type, value]))
  const hours = Number(hour)
  let at
  if (minute === '00' && hours === 12) at = 'midday'
  else if (minute === '00' && hours === 0) at = 'midnight'
  else at = `${hours % 12 || 12}${minute === '00' ? '' : `:${minute}`}${hours < 12 ? 'am' : 'pm'}`
  return `${day} ${month} ${year} at ${at}`
}

/** GOV.UK's error summary, for one error, linking to the field it's about. */
function errorSummary(field, error) {
  return html`
    <div class="govuk-error-summary" data-module="govuk-error-summary">
      <div role="alert">
        <h2 class="govuk-error-summary__title">There is a problem</h2>
        <div class="govuk-error-summary__body">
          <ul class="govuk-list govuk-error-summary__list">
            <li><a href="#${field}">${error}</a></li>
          </ul>
        </div>
      </div>
    </div>`
}

/** GOV.UK's error message, above a field. */
function errorMessage(field, error) {
  return html`<p id="${field}-error" class="govuk-error-message"><span class="govuk-visually-hidden">Error:</span> ${error}</p>`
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
 * made by `html` itself, which was escaped when it was made. A list is put
 * in item by item.
 */
export function html(strings, ...values) {
  const put = value => Array.isArray(value) ? value.map(put).join('') : value instanceof Html ? value.text : escape(String(value ?? ''))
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
