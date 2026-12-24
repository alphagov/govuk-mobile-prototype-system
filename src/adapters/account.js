/**
 * The pages for signing in, and a designer's account. They depend on who's
 * asking, so the server makes them, rather than Eleventy.
 *
 *   GET  /sign-in/                    asks for an email address, or, already signed in, goes to
 *                                     your prototypes, at /account/prototypes/
 *   POST /sign-in/                    sends a link to it, then goes to:
 *   GET  /sign-in/check-your-email    says where it went
 *   GET  /sign-in/<secret>            the link: a page with a button to sign in
 *   POST /sign-in/<secret>            signs in, then goes to your prototypes, at /account/prototypes/
 *   GET  /account/                    who you're signed in as, with links to what your role
 *                                     lets you see, and signing out
 *   POST /sign-out                    signs out, then goes to the home page
 *   /account/prototypes/...           your prototypes, and each of them: see prototype-pages.js
 *   /account/all-prototypes/...       every designer's: see prototype-pages.js
 *   /account/people/...               everyone, their roles and budgets: see people-pages.js
 *   /account/costs/...                what Claude has cost: see cost-pages.js
 *
 * The last three are for managers and admins, by src/domain/people.js. To
 * anyone else, signed in or not, each is a page that doesn't exist.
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
 * forms.
 */
import { ROLES, maySeePeople } from '../domain/people.js'
import { LINK_MINUTES, SESSION_DAYS } from '../domain/sign-in.js'
import { SESSION_COOKIE, cookie } from './cookies.js'
import { column, errorMessage, errorSummary, html, pagesIn, readForm } from './pages.js'

/** Where a link was sent, for the page that says so: an address is never put in an address. */
const EMAIL_COOKIE = '__Host-sign-in-email'
const COOKIE = 'HttpOnly; Secure; SameSite=Lax; Path=/'

/**
 * The handler. `shell` is the shell's HTML. `origin()` is the site's address,
 * which a form's Origin must be. `available` is whether links can be sent.
 * `allowedDomains` are those addresses may be at. `prototypePages(request,
 * who)`, `peoplePages` and `costPages` answer for their own pages, `who()`
 * finding who's signed in, again each time it's asked. The rest are the use
 * cases, with their ports given. `log` is told why a link couldn't be sent.
 */
export function account({ shell, origin, available, allowedDomains, askForLink, findLink, signIn, designerForSession, signOut, prototypePages, peoplePages, costPages, log = console.error }) {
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
    off: [403, 'You cannot sign in', 'Signing in has been turned off for you. To have it turned on again, ask whoever runs this site.'],
    unknown: [404, 'This link does not work', 'Check you have the whole link from the email. Or get another link.'],
  }
  const linkProblem = found => {
    const [status, title, words] = LINK_PROBLEMS[Object.keys(found)[0]]
    return page(status, title, column(html`
      <h1 class="govuk-heading-l">${title}</h1>
      <p class="govuk-body">${words}</p>
      ${found.off ? '' : html`<p class="govuk-body"><a class="govuk-link" href="/sign-in/">Get another link</a></p>`}`))
  }

  const accountPage = designer => page(200, 'Your account', column(html`
    <h1 class="govuk-heading-l">Your account</h1>
    <p class="govuk-body">Signed in as <strong>${designer.email}</strong>.</p>
    ${maySeePeople(designer) ? html`
    <h2 class="govuk-heading-m">Managing this site</h2>
    <p class="govuk-body">${ROLES[designer.role].title}: ${ROLES[designer.role].can}.</p>
    <ul class="govuk-list">
      <li><a class="govuk-link" href="/account/people/">People</a></li>
      <li><a class="govuk-link" href="/account/costs/">Costs</a></li>
      <li><a class="govuk-link" href="/account/all-prototypes/">All prototypes</a></li>
    </ul>` : ''}
    <form method="post" action="/sign-out" novalidate>
      <button type="submit" class="govuk-button govuk-button--secondary" data-module="govuk-button">Sign out</button>
    </form>`))

  const notFromHere = () => page(403, 'Sorry, that did not work', column(html`
    <h1 class="govuk-heading-l">Sorry, that did not work</h1>
    <p class="govuk-body">This site takes forms only from its own pages.</p>
    <p class="govuk-body"><a class="govuk-link" href="/sign-in/">Go to the sign-in page</a></p>`))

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
    if (pathname === '/account/prototypes') return moved('/account/prototypes/')

    if (pathname === '/sign-in/') {
      // The check your prototypes make too, so the two never send anyone back and forth.
      if (method === 'GET' && designerForSession(cookie(request, SESSION_COOKIE))) return goTo('/account/prototypes/')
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
      return goTo('/account/prototypes/', { 'Set-Cookie': `${SESSION_COOKIE}=${result.session}; ${COOKIE}; Max-Age=${SESSION_DAYS * 24 * 60 * 60}` })
    }

    if (pathname === '/sign-out') {
      if (method !== 'POST') return onlyMethods('POST')
      request.resume()
      signOut(cookie(request, SESSION_COOKIE))
      return goTo('/', { 'Set-Cookie': `${SESSION_COOKIE}=; ${COOKIE}; Max-Age=0` })
    }

    // Whoever's signed in, asked again each time, as it can change while a form comes.
    const who = () => designerForSession(cookie(request, SESSION_COOKIE))

    // For managers and admins. To anyone else, signed in or not, a page that doesn't exist.
    const [, managing] = /^\/account\/(all-prototypes|people|costs)(\/|$)/.exec(pathname) ?? []
    if (managing) {
      if (!maySeePeople(who())) {
        request.resume()
        return notFound()
      }
      if (pathname === `/account/${managing}`) return moved(`/account/${managing}/`)
      return { 'all-prototypes': prototypePages, people: peoplePages, costs: costPages }[managing](request, who)
    }

    // Everything else here is a signed-in designer's.
    const ofPrototypes = pathname.startsWith('/account/prototypes/')
    if (pathname !== '/account/' && !ofPrototypes) return notFound()
    if (!ofPrototypes && method !== 'GET') return onlyMethods('GET')
    const designer = who()
    if (!designer) {
      request.resume()
      return goTo('/sign-in/')
    }

    return ofPrototypes ? prototypePages(request, who) : accountPage(designer)
  }
}
