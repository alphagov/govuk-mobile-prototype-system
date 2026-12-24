/**
 * The pages of the people who sign in, in the account: see account.js. Made
 * by the server, in the site's shell, as the rest of the account is: see
 * pages.js.
 *
 *   GET  /account/people/                 everyone: their role, what Claude has cost, their
 *                                         budget, and whether it, or signing in, is off
 *   GET  /account/people/<id>             one of them, with a link to change each thing that may be
 *   GET  /account/people/<id>/role        asks what to change it to, as each of these does
 *   POST /account/people/<id>/role        changes it, then goes back to their page
 *   .../budget, .../claude, .../sign-in   the same
 *   GET  /account/people/changes          the record of who changed what, newest first
 *
 * What someone may see and change is src/domain/people.js's to say, through
 * the use cases, on every request, whatever a page shows. To anyone without
 * the right, each address is a page that doesn't exist. account.js has
 * refused a form from anywhere but the site before it gets here.
 *
 * Someone's id is in their address, never their email address.
 */
import { costWords } from '../domain/cost.js'
import { MAX_BUDGET, ROLES, ROLES_TO_GIVE, dollars } from '../domain/people.js'
import { MANAGING_STYLES, breadcrumbs, column, dollarsInput, html, oneQuestion, pagesIn, radios, readForm, scrolls, successBanner, time } from './pages.js'

const PEOPLE = ['People', '/account/people/']
const YOUR_ACCOUNT = ['Your account', '/account/']

/** What can be changed, by the end of its address. */
const WHAT = { role: 'role', budget: 'budget', claude: 'claude', 'sign-in': 'signIn' }

const isOff = html`<strong class="govuk-tag govuk-tag--red">Off</strong>`

/** A value from the record, in words. */
const inWords = (what, value) => {
  if (what === 'role') return ROLES[value]?.title ?? value
  if (what === 'budget' || what === 'monthLimit') return dollars(value === null ? undefined : Number(value))
  return value
}

/** What a change was to, in words. */
const CHANGED = { role: 'role', budget: 'daily budget', claude: 'Claude', signIn: 'signing in', monthLimit: 'monthly limit' }

/**
 * The handler, for a request and `who()`, which finds the person signed in
 * from their session, or undefined, each time it's asked. `shell` is the site's
 * shell for the account. The rest are the use cases, with their ports given.
 */
export function peoplePages({ shell, listPeople, findPerson, changePerson, listChanges }) {
  const { page, goTo, onlyMethods, notFound } = pagesIn(shell)

  const peoplePage = people => page(200, 'People', html`
      ${breadcrumbs(YOUR_ACCOUNT)}
      ${column(html`
        <h1 class="govuk-heading-l">People</h1>
        <p class="govuk-body">Everyone who has signed in, with Claude's estimated cost for each.</p>
        <p class="govuk-body"><a class="govuk-link" href="/account/people/changes">See who changed what</a></p>`)}
      ${scrolls('People', html`
      <table class="govuk-table govuk-table--small-text-until-tablet app-managing">
        <caption class="govuk-table__caption govuk-visually-hidden">People</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header">Person</th>
            <th scope="col" class="govuk-table__header">Role</th>
            <th scope="col" class="govuk-table__header">Today, of daily budget</th>
            <th scope="col" class="govuk-table__header">This month</th>
          </tr>
        </thead>
        <tbody class="govuk-table__body">${people.map(({ id, email, role, budget, claude, signIn, today, month }) => html`
          <tr class="govuk-table__row" id="person-${id}">
            <th scope="row" class="govuk-table__header"><a class="govuk-link" href="/account/people/${id}">${email}</a></th>
            <td class="govuk-table__cell">${ROLES[role].title}${claude === 'off' ? html`
              <strong class="govuk-tag govuk-tag--red">Claude off</strong>` : ''}${signIn === 'off' ? html`
              <strong class="govuk-tag govuk-tag--red">Signing in off</strong>` : ''}</td>
            <td class="govuk-table__cell">${costWords(today)} of ${dollars(budget)}</td>
            <td class="govuk-table__cell">${costWords(month)}</td>
          </tr>`)}
        </tbody>
      </table>`)}
      ${MANAGING_STYLES}`)

  const personPage = (person, changed) => {
    const { id, email, role, budget, claude, signIn, today, month, isYou, mayChange } = person
    // Says only what's so, whatever the address asks for.
    const banner = {
      role: html`${email} is now a${role === 'admin' ? 'n' : ''} ${ROLES[role].title.toLowerCase()}.`,
      budget: html`The daily budget for ${email} is now ${dollars(budget)}.`,
      claude: html`Claude is now ${claude} for ${email}.`,
      signIn: html`Signing in is now ${signIn} for ${email}.`,
    }[Object.hasOwn(WHAT, changed ?? '') ? WHAT[changed] : '']
    const row = (name, value, tail) => {
      const canChange = mayChange.includes(WHAT[tail])
      return html`
        <div class="govuk-summary-list__row${!canChange && mayChange.length > 0 ? ' govuk-summary-list__row--no-actions' : ''}">
          <dt class="govuk-summary-list__key">${name}</dt>
          <dd class="govuk-summary-list__value">${value}</dd>${canChange ? html`
          <dd class="govuk-summary-list__actions"><a class="govuk-link" href="/account/people/${id}/${tail}">Change<span class="govuk-visually-hidden"> ${name.toLowerCase()}</span></a></dd>` : ''}
        </div>`
    }
    return page(200, email, html`
      ${breadcrumbs(YOUR_ACCOUNT, PEOPLE)}
      ${column(html`
        ${banner && mayChange.length > 0 ? successBanner(banner) : ''}
        <h1 class="govuk-heading-l govuk-!-text-break-word">${email}</h1>
        <dl class="govuk-summary-list">${[
          row('Role', html`${ROLES[role].title}: ${ROLES[role].can}`, 'role'),
          row('Daily budget', dollars(budget), 'budget'),
          row('Cost today', costWords(today)),
          row('Cost this month', costWords(month)),
          row('Claude', claude === 'on' ? 'On' : isOff, 'claude'),
          row('Signing in', signIn === 'on' ? 'On' : isOff, 'sign-in'),
        ]}
        </dl>
        ${role === 'root' ? html`<p class="govuk-body">The root admin is chosen by whoever hosts this site. Only their daily budget can be changed here.</p>` : ''}
        ${isYou && mayChange.length > 0 && role !== 'root' ? html`<p class="govuk-body">You cannot change your own role, or turn off signing in for yourself. Another admin can.</p>` : ''}`)}`)
  }

  /** The page that asks what to change something to, with what was `given`, if that was wrong. */
  const askPage = (status, person, tail, { given, error } = {}) => {
    const { id, email } = person
    const now = person[WHAT[tail]]
    const kept = 'Their prototypes are kept, and links to them go on working.'
    const { title, field } = {
      role: {
        title: `Which role should ${email} have?`,
        field: radios({
          hint: 'It counts at once.',
          chosen: given ?? now,
          options: ROLES_TO_GIVE.map(value => ({ value, text: ROLES[value].title, hint: capital(ROLES[value].can) })),
        }),
      },
      budget: {
        title: `Daily budget for ${email}`,
        field: dollarsInput({ hint: `The most Claude may cost for them in a day, in whole US dollars, up to ${dollars(MAX_BUDGET)}. With 0, Claude will not answer them. The monthly limit for everyone still counts.`, value: given ?? now ?? '' }),
      },
      claude: {
        title: `Can ${email} use Claude?`,
        field: radios({
          hint: kept,
          chosen: given ?? now,
          options: [
            { value: 'on', text: 'Yes', hint: 'Up to their daily budget' },
            { value: 'off', text: 'No', hint: 'Claude stops at once, even part-way through its work, and tells them it has been turned off' },
          ],
        }),
      },
      'sign-in': {
        title: `Can ${email} sign in?`,
        field: radios({
          hint: kept,
          chosen: given ?? now,
          options: [
            { value: 'on', text: 'Yes', hint: 'With a link sent to their email address' },
            { value: 'off', text: 'No', hint: 'They are signed out everywhere at once, and Claude stops working for them' },
          ],
        }),
      },
    }[tail]
    return page(status, `${error ? 'Error: ' : ''}${title}`, oneQuestion({ title, error, back: `/account/people/${id}`, field }))
  }

  const changesPage = ({ found, older }) => page(200, 'Who changed what', html`
      ${breadcrumbs(YOUR_ACCOUNT, PEOPLE)}
      ${column(html`
        <h1 class="govuk-heading-l">Who changed what</h1>
        <p class="govuk-body">Every change to someone's role, budget or access, and to the monthly limit. Nothing here can be changed or deleted.</p>
        ${found.length === 0 ? html`<p class="govuk-body">Nothing has been changed yet.</p>` : ''}`)}
      ${found.length === 0 ? '' : scrolls('Changes', html`
      <table class="govuk-table govuk-table--small-text-until-tablet app-managing">
        <caption class="govuk-table__caption govuk-visually-hidden">Changes, newest first</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header">When</th>
            <th scope="col" class="govuk-table__header">Changed by</th>
            <th scope="col" class="govuk-table__header">For</th>
            <th scope="col" class="govuk-table__header">Change</th>
          </tr>
        </thead>
        <tbody class="govuk-table__body">${found.map(({ at, by, person, what, was, became }) => html`
          <tr class="govuk-table__row">
            <td class="govuk-table__cell">${time(at)}</td>
            <td class="govuk-table__cell">${by}</td>
            <td class="govuk-table__cell">${person ?? 'Everyone'}</td>
            <td class="govuk-table__cell">${capital(CHANGED[what] ?? what)}: ${inWords(what, was)} to ${inWords(what, became)}</td>
          </tr>`)}
        </tbody>
      </table>`)}
      ${older === undefined ? '' : html`<p class="govuk-body"><a class="govuk-link" href="/account/people/changes?before=${older}">Older changes</a></p>`}
      ${MANAGING_STYLES}`)

  return async function handle(request, who) {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost')
    const method = request.method === 'HEAD' ? 'GET' : request.method
    const missing = () => {
      request.resume()
      return notFound()
    }

    if (pathname === '/account/people/') {
      const all = listPeople(who())
      if (all.notFound) return missing()
      return method === 'GET' ? peoplePage(all.found) : onlyMethods('GET')
    }

    if (pathname === '/account/people/changes') {
      const before = searchParams.get('before')
      if (before !== null && !/^[1-9]\d{0,14}$/.test(before)) return missing()
      const changes = listChanges(who(), before === null ? undefined : Number(before))
      if (changes.notFound) return missing()
      return method === 'GET' ? changesPage(changes) : onlyMethods('GET')
    }

    const [, id, tail] = /^\/account\/people\/([1-9]\d{0,14})(?:\/(role|budget|claude|sign-in))?$/.exec(pathname) ?? []
    const { found } = id ? findPerson(who(), Number(id)) : {}
    if (!found || tail && !found.mayChange.includes(WHAT[tail])) return missing()
    if (!tail) return method === 'GET' ? personPage(found, searchParams.get('changed')) : onlyMethods('GET')
    if (method === 'GET') return askPage(200, found, tail)

    const form = await readForm(request)
    if (form.refused) return form.refused
    const given = form.fields.get('value') ?? ''
    // Found again, as their role may have changed while the form came.
    const result = changePerson(who(), Number(id), WHAT[tail], given)
    if (result.notFound) return notFound()
    if (result.error) return askPage(422, found, tail, { given, error: result.error })
    return goTo(`/account/people/${id}?changed=${tail}`)
  }
}

const capital = text => text[0].toUpperCase() + text.slice(1)
