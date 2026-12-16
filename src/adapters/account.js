/**
 * The pages for signing in, and a designer's account. They depend on who's
 * asking, so the server makes them, rather than Eleventy.
 *
 *   GET  /sign-in/                    asks for an email address
 *   POST /sign-in/                    sends a link to it, then goes to:
 *   GET  /sign-in/check-your-email    says where it went
 *   GET  /sign-in/<secret>            the link: a page with a button to sign in
 *   POST /sign-in/<secret>            signs in, then goes to:
 *   GET  /account/                    your prototypes, newest first, with links to act on
 *                                     each, and who you're signed in as
 *   GET  /account/agents              your agents' links
 *   POST /account/agents              makes a link for an agent, and shows it, once
 *   POST /account/agents/<id>/withdraw
 *                                     withdraws one, then goes back to your agents' links
 *   POST /sign-out                    signs out, then goes to the home page
 *   /account/prototypes/              where your prototypes were listed: goes to /account/
 *   /account/prototypes/...           each of your prototypes: see prototype-pages.js
 *   /account/all-prototypes/...       every designer's, for an admin: see prototype-pages.js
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
import { SESSION_COOKIE, cookie } from './cookies.js'
import { COPY_LINK_SCRIPT, breadcrumbs, column, errorMessage, errorSummary, html, linkShownOnce, pagesIn, readForm, readableTime, successBanner, time, titled, warning } from './pages.js'

/** Where a link was sent, for the page that says so: an address is never put in an address. */
const EMAIL_COOKIE = '__Host-sign-in-email'
const COOKIE = 'HttpOnly; Secure; SameSite=Lax; Path=/'

/**
 * The handler. `shell` is the shell's HTML. `origin()` is the site's address,
 * which a form's Origin must be. `available` is whether links can be sent.
 * `allowedDomains` are those addresses may be at. `agentLink(token)` is the
 * link a token is given to an agent in. `prototypePages(request, designer)`
 * answers for the pages of each of a designer's prototypes. The rest are the use
 * cases, with their ports given. `log` is told why a link couldn't be sent.
 */
export function account({ shell, origin, available, allowedDomains, agentLink, askForLink, findLink, signIn, designerForSession, signOut, makeToken, tokensOf, withdrawToken, listPrototypes, deletedTitle, prototypePages, log = console.error }) {
  const { page, goTo, moved, onlyMethods, notFound } = pagesIn(shell)

  const domains = allowedDomains.join(' or ')

  const signInForm = (status, { value = '', error } = {}) => page(status, `${error ? 'Error: ' : ''}Sign in`, column(html`
    ${error ? errorSummary([{ field: 'email', text: error }]) : ''}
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

  const accountPage = (designer, deleted) => {
    const prototypes = listPrototypes(designer)
    const gone = deleted ? deletedTitle(designer, deleted) : undefined
    return page(200, 'Your account', html`
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          ${gone !== undefined ? successBanner(html`You have deleted <strong>${titled(gone)}</strong>.`) : ''}
          <h1 class="govuk-heading-l">Your account</h1>
          <p class="govuk-body">Signed in as <strong>${designer.email}</strong>.</p>
          <h2 class="govuk-heading-m">Your prototypes</h2>
          ${prototypes.length === 0 ? html`<p class="govuk-body">You do not have any prototypes yet.</p>` : ''}
          <a href="/account/prototypes/new" role="button" draggable="false" class="govuk-button" data-module="govuk-button">Start a new prototype</a>
        </div>
      </div>
      ${prototypes.length === 0 ? '' : html`
      <dl class="govuk-summary-list app-prototype-list">${prototypes.map(prototypeRow)}
      </dl>
      <link rel="stylesheet" href="/assets/prototype-list.css">`}
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          <h2 class="govuk-heading-m">Your agents</h2>
          <p class="govuk-body"><a class="govuk-link" href="/account/agents">Links for your agents</a></p>
          ${designer.admin ? html`
          <h2 class="govuk-heading-m">Every designer's prototypes</h2>
          <p class="govuk-body">You are an admin, so you can open every designer's prototypes, invite people to see them, delete them, and restore any that have been deleted.</p>
          <p class="govuk-body"><a class="govuk-link" href="/account/all-prototypes/">See all prototypes</a></p>` : ''}
          <form method="post" action="/sign-out" novalidate>
            <button type="submit" class="govuk-button govuk-button--secondary" data-module="govuk-button">Sign out</button>
          </form>
        </div>
      </div>`)
  }

  /** A prototype in the account's list, with a link for each thing to do to it, each naming it to a screen reader. */
  const prototypeRow = ({ id, title, version, savedAt }) => {
    const action = (text, href, hidden) => html`
            <li class="govuk-summary-list__actions-list-item"><a class="govuk-link" href="${href}">${text}<span class="govuk-visually-hidden"> ${hidden}</span></a></li>`
    return html`
        <div class="govuk-summary-list__row" id="${id}">
          <dt class="govuk-summary-list__key">${titled(title)}</dt>
          <dd class="govuk-summary-list__value">Version ${version}, saved ${time(savedAt)}</dd>
          <dd class="govuk-summary-list__actions">
            <ul class="govuk-summary-list__actions-list">${[
              action('Open', `/build/${id}`, titled(title)),
              action('Share', `/account/prototypes/${id}#invitations`, titled(title)),
              action('Versions', `/account/prototypes/${id}`, `of ${titled(title)}`),
              action('Delete', `/account/prototypes/${id}/delete`, titled(title)),
            ]}
            </ul>
          </dd>
        </div>`
  }

  const agentsPage = (status, designer, { value = '', error, withdrawn } = {}) => {
    const tokens = tokensOf(designer)
    const gone = withdrawn && tokens.find(token => token.id === withdrawn && !token.live)
    return page(status, `${error ? 'Error: ' : ''}Links for your agents`, html`
      ${breadcrumbs(['Your account', '/account/'])}
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          ${gone ? successBanner(html`You have withdrawn the link ${gone.label ? html`for <strong>${gone.label}</strong>` : html`made ${readableTime(gone.createdAt)}`}. It has stopped working.`) : ''}
          ${error ? errorSummary([{ field: 'label', text: error }]) : ''}
          <h1 class="govuk-heading-l">Links for your agents</h1>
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
          <form method="post" action="/account/agents" novalidate>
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
              <form method="post" action="/account/agents/${token.id}/withdraw" novalidate>
                <button type="submit" class="govuk-button govuk-button--secondary govuk-!-margin-bottom-0" data-module="govuk-button">Withdraw<span class="govuk-visually-hidden"> the link ${token.label ? html`for ${token.label}` : html`made ${readableTime(token.createdAt)}`}</span></button>
              </form>` : ''}</td>
          </tr>`

  const newLink = (link, label) => page(200, 'Your new link', column(html`
    <h1 class="govuk-heading-l">Your new link</h1>
    ${label ? html`<p class="govuk-body">For <strong>${label}</strong>.</p>` : ''}
    ${linkShownOnce(link, 'Give this whole link to your agent at the start of each session.')}
    ${warning('Do not share it, or put it in a prototype, a document or a chat. It lets an agent save prototypes as you.')}
    <p class="govuk-body">We will not show it again. If it leaks, or you lose it, withdraw it in <a class="govuk-link" href="/account/agents">links for your agents</a>, and make another.</p>
    ${COPY_LINK_SCRIPT}`))

  const notFromHere = () => page(403, 'Sorry, that did not work', column(html`
    <h1 class="govuk-heading-l">Sorry, that did not work</h1>
    <p class="govuk-body">This site takes forms only from its own pages.</p>
    <p class="govuk-body"><a class="govuk-link" href="/sign-in/">Go to the sign-in page</a></p>`))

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
    // Where their prototypes were listed, before their account listed them.
    if (pathname === '/account/prototypes' || pathname === '/account/prototypes/') {
      request.resume()
      return goTo('/account/')
    }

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

    // An admin's. To anyone else, signed in or not, a page that doesn't exist.
    if (pathname === '/account/all-prototypes' || pathname.startsWith('/account/all-prototypes/')) {
      const designer = designerForSession(cookie(request, SESSION_COOKIE))
      if (!designer?.admin) {
        request.resume()
        return notFound()
      }
      if (pathname === '/account/all-prototypes') return moved('/account/all-prototypes/')
      return prototypePages(request, designer)
    }

    // Everything else here is a signed-in designer's.
    const ofPrototypes = pathname.startsWith('/account/prototypes/')
    const withdrawing = /^\/account\/agents\/([^/]+)\/withdraw$/.exec(pathname)
    if (pathname !== '/account/' && pathname !== '/account/agents' && !withdrawing && !ofPrototypes) return notFound()
    const allowed = { '/account/': ['GET'], '/account/agents': ['GET', 'POST'] }[pathname] ?? ['POST']
    if (!ofPrototypes && !allowed.includes(method)) return onlyMethods(...allowed)
    const designer = designerForSession(cookie(request, SESSION_COOKIE))
    if (!designer) {
      request.resume()
      return goTo('/sign-in/')
    }

    if (ofPrototypes) return prototypePages(request, designer)

    if (pathname === '/account/') return accountPage(designer, searchParams.get('deleted'))

    if (withdrawing) {
      request.resume()
      const result = withdrawToken(designer, withdrawing[1])
      if (result.notFound) return notFound()
      return goTo(`/account/agents?withdrawn=${result.withdrawn}`)
    }

    if (method === 'GET') return agentsPage(200, designer, { withdrawn: searchParams.get('withdrawn') })

    const form = await readForm(request)
    if (form.refused) return form.refused
    const value = form.fields.get('label') ?? ''
    const made = makeToken(designer, value)
    if (made.errors) return agentsPage(422, designer, { value, error: made.errors[0] })
    return newLink(agentLink(made.token), made.label)
  }
}
