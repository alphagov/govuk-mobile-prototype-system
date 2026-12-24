/**
 * The pages of what Claude has cost, in the account: see account.js. Made by
 * the server, in the site's shell, as the rest of the account is: see
 * pages.js.
 *
 *   GET  /account/costs/          this month, against its limit, with a warning as it gets near it;
 *                                 each designer's, today and this month; each day's, with its tokens;
 *                                 and the months before
 *   GET  /account/costs/<month>   one of those, such as 2026-11, by designer and day
 *   GET  /account/costs/limit     asks what the month's limit should be, for the root admin alone
 *   POST /account/costs/limit     changes it, then goes back to this month
 *
 * What each prototype has cost is in the list of all of them, in
 * prototype-pages.js, and each designer's budget is in people-pages.js.
 *
 * As there, the use cases say who may see each, on every request, and to
 * anyone else it's a page that doesn't exist.
 */
import { monthWarning } from '../domain/built-in-agent.js'
import { costWords } from '../domain/cost.js'
import { MAX_MONTH_LIMIT, dollars } from '../domain/people.js'
import { MANAGING_STYLES, breadcrumbs, column, dollarsInput, html, oneQuestion, pagesIn, readForm, scrolls, successBanner, warning } from './pages.js'

const YOUR_ACCOUNT = ['Your account', '/account/']
const COSTS = ['Costs', '/account/costs/']

const NUMBER = new Intl.NumberFormat('en-GB')
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' })
const MONTH = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' })
/** A day, such as 2026-12-24, as "24 December", and a month, such as 2026-12, as "December 2026". */
const dayName = day => DAY.format(new Date(`${day}T00:00:00Z`))
const monthName = month => MONTH.format(new Date(`${month}-01T00:00:00Z`))

/** The handler, for a request and `who()`, as people-pages.js's is. */
export function costPages({ shell, costsIn, findMonthLimit, changeMonthLimit }) {
  const { page, goTo, onlyMethods, notFound } = pagesIn(shell)

  const heading = (text, numeric) => html`
            <th scope="col" class="govuk-table__header${numeric ? ' govuk-table__header--numeric' : ''}">${text}</th>`
  const cell = text => html`
            <td class="govuk-table__cell govuk-table__cell--numeric">${text}</td>`
  /** A table, its caption its heading, its first column a name and the rest numbers, which scrolls by itself. */
  const table = (caption, headings, rows) => scrolls(caption, html`
      <table class="govuk-table govuk-table--small-text-until-tablet app-managing">
        <caption class="govuk-table__caption govuk-table__caption--m">${caption}</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">${headings.map((text, index) => heading(text, index > 0))}
          </tr>
        </thead>
        <tbody class="govuk-table__body">${rows.map(([name, ...cells]) => html`
          <tr class="govuk-table__row">
            <th scope="row" class="govuk-table__header">${name}</th>${cells.map(cell)}
          </tr>`)}
        </tbody>
      </table>`)

  const costsPage = ({ month, isNow, cost, limit, mayChangeLimit, designers, days, earlier = [] }, changed) => {
    const warned = isNow ? monthWarning(cost, limit) : undefined
    const title = isNow ? 'Costs' : `Costs in ${monthName(month)}`
    return page(200, title, html`
      ${isNow ? breadcrumbs(YOUR_ACCOUNT) : breadcrumbs(YOUR_ACCOUNT, COSTS)}
      ${column(html`
        ${changed ? successBanner(html`The monthly limit is now ${dollars(limit)}.`) : ''}
        <h1 class="govuk-heading-l">${title}</h1>
        <p class="govuk-body-l">${isNow ? html`${monthName(month)} so far: ${costWords(cost)} of the ${dollars(limit)} limit` : costWords(cost)}</p>
        ${warned === undefined ? '' : warning(warned)}
        ${mayChangeLimit ? html`<p class="govuk-body"><a class="govuk-link" href="/account/costs/limit">Change the monthly limit</a></p>` : ''}
        <p class="govuk-body">What Claude has cost, for everyone. These are estimates, in US dollars, without VAT. Deleted prototypes count. Days and months are by UTC.</p>`)}
      ${designers.length === 0 ? '' : table('By designer', ['Designer', ...(isNow ? ['Today', 'This month'] : ['Cost'])],
        designers.map(({ id, email, today, cost }) => [html`<a class="govuk-link" href="/account/people/${id}">${email}</a>`, ...(isNow ? [costWords(today)] : []), costWords(cost)]))}
      ${days.length === 0 ? '' : table('By day', ['Day', 'Cost', 'Input tokens', 'Written to cache', 'Read from cache', 'Output tokens'],
        days.map(({ day, cost, tokens }) => [dayName(day), costWords(cost), ...[tokens.input, tokens.cacheWrite, tokens.cacheRead, tokens.output].map(count => NUMBER.format(count))]))}
      ${earlier.length === 0 ? '' : table('Earlier months', ['Month', 'Cost'],
        earlier.map(({ month, cost }) => [html`<a class="govuk-link" href="/account/costs/${month}">${monthName(month)}</a>`, costWords(cost)]))}
      ${MANAGING_STYLES}`)
  }

  const limitPage = (status, limit, { given, error } = {}) => {
    const title = 'Monthly limit for everyone'
    return page(status, `${error ? 'Error: ' : ''}${title}`, oneQuestion({
      title,
      error,
      back: '/account/costs/',
      field: dollarsInput({ hint: `The most Claude may cost for everyone together in a month, in whole US dollars, up to ${dollars(MAX_MONTH_LIMIT)}. When it is reached, Claude stops for everyone. With 0, it stops now.`, value: given ?? limit ?? '' }),
    }))
  }

  return async function handle(request, who) {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost')
    const method = request.method === 'HEAD' ? 'GET' : request.method
    const missing = () => {
      request.resume()
      return notFound()
    }

    if (pathname === '/account/costs/limit') {
      const { found } = findMonthLimit(who())
      if (!found) return missing()
      if (method === 'GET') return limitPage(200, found.limit)
      const form = await readForm(request)
      if (form.refused) return form.refused
      const given = form.fields.get('value') ?? ''
      // Found again, as in people-pages.js.
      const result = changeMonthLimit(who(), given)
      if (result.notFound) return notFound()
      if (result.error) return limitPage(422, found.limit, { given, error: result.error })
      return goTo('/account/costs/?changed=limit')
    }

    const [, month] = /^\/account\/costs\/(\d{4}-(?:0[1-9]|1[0-2]))?$/.exec(pathname) ?? [undefined, null]
    const { found } = month === null ? {} : costsIn(who(), month)
    if (!found) return missing()
    return method === 'GET' ? costsPage(found, found.mayChangeLimit && searchParams.get('changed') === 'limit') : onlyMethods('GET')
  }
}
