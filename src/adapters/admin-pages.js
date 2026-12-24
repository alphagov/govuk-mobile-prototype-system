/**
 * The Admin section, for managing the site: for managers, admins and the root
 * admin, by src/domain/people.js. Its pages are made by the server, in the
 * site's shell, as the account's are: see pages.js.
 *
 *   GET  /admin/                 what your role lets you do, with links to the rest
 *   /admin/people/...            everyone, their roles and budgets: see people-pages.js
 *   /admin/costs/...             what Claude has cost: see cost-pages.js
 *   /admin/prototypes/...        every designer's prototypes: see all-prototypes-pages.js
 *
 * To anyone else, signed in or not, every address under /admin/ is a page
 * that doesn't exist. A form is taken only from this site, as the account's
 * are: see `refused`, in pages.js.
 *
 * admin-link.js puts the section in the site's navigation.
 */
import { ROLES, maySeePeople } from '../domain/people.js'
import { sessionOf } from './cookies.js'
import { column, html, pagesIn } from './pages.js'

/**
 * The handler. `shell` is the shell's HTML, whose navigation marks nothing.
 * `origin()` is the site's address, which a form's Origin must be.
 * `peoplePages(request, who)`, `costPages` and `allPrototypesPages` answer for
 * their own pages, `who()` finding who's signed in, again each time it's
 * asked, as it can change while a form comes.
 */
export function adminPages({ shell, origin, designerForSession, peoplePages, costPages, allPrototypesPages }) {
  const { page, moved, onlyMethods, notFound, refused } = pagesIn(shell)
  const parts = { people: peoplePages, costs: costPages, prototypes: allPrototypesPages }

  const frontPage = ({ role }) => page(200, 'Admin', column(html`
    <h1 class="govuk-heading-l">Admin</h1>
    <p class="govuk-body">${ROLES[role].title}: ${ROLES[role].can}.</p>
    <ul class="govuk-list">
      <li><a class="govuk-link" href="/admin/people/">People</a></li>
      <li><a class="govuk-link" href="/admin/costs/">Costs</a></li>
      <li><a class="govuk-link" href="/admin/prototypes/">All prototypes</a></li>
    </ul>`))

  return async function handle(request) {
    const no = refused(request, origin())
    if (no) return no

    const { pathname } = new URL(request.url, 'http://localhost')
    const who = () => designerForSession(sessionOf(request))
    const person = who()
    const [, part] = /^\/admin\/(people|costs|prototypes)(\/|$)/.exec(pathname) ?? []
    if (!maySeePeople(person) || !part && pathname !== '/admin' && pathname !== '/admin/') {
      request.resume()
      return notFound()
    }
    if (pathname === '/admin' || pathname === `/admin/${part}`) return moved(`${pathname}/`)
    if (part) return parts[part](request, who)
    return request.method === 'POST' ? onlyMethods('GET') : frontPage(person)
  }
}
