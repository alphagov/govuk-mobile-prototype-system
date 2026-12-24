/**
 * The Admin section, for managing the site: for managers, admins and the root
 * admin, by src/domain/people.js. Its pages are made by the server, in the
 * site's shell, as the account's are: see pages.js.
 *
 *   GET  /admin/                 what your role lets you do, with links to the rest, and
 *                                  whether images in the chat are on, for everyone
 *   GET  /admin/images           asks whether they should be, for admins and the root admin
 *   POST /admin/images           changes it, then goes back to the front page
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
import { ADMIN, IS_OFF, column, html, oneQuestion, pagesIn, radios, readForm, successBanner } from './pages.js'

const IMAGES = '/admin/images'

/**
 * The handler. `shell` is the shell's HTML, whose navigation marks nothing.
 * `origin()` is the site's address, which a form's Origin must be.
 * `peoplePages(request, who)`, `costPages` and `allPrototypesPages` answer for
 * their own pages, `who()` finding who's signed in, again each time it's
 * asked, as it can change while a form comes. `findChatImages(person)` and
 * `changeChatImages(person, given)` are the use cases, with their ports given.
 */
export function adminPages({ shell, origin, designerForSession, peoplePages, costPages, allPrototypesPages, findChatImages, changeChatImages }) {
  const { page, goTo, moved, onlyMethods, notFound, refused } = pagesIn(shell)
  const parts = { people: peoplePages, costs: costPages, prototypes: allPrototypesPages }

  const frontPage = ({ role }, { setting, mayChange }, changed) => page(200, 'Admin', column(html`
    ${changed && mayChange ? successBanner(html`Images in the chat are now ${setting} for everyone.`) : ''}
    <h1 class="govuk-heading-l">Admin</h1>
    <p class="govuk-body">${ROLES[role].title}: ${ROLES[role].can}.</p>
    <ul class="govuk-list">
      <li><a class="govuk-link" href="/admin/people/">People</a></li>
      <li><a class="govuk-link" href="/admin/costs/">Costs</a></li>
      <li><a class="govuk-link" href="/admin/prototypes/">All prototypes</a></li>
    </ul>
    <dl class="govuk-summary-list">
      <div class="govuk-summary-list__row">
        <dt class="govuk-summary-list__key">Images in the chat</dt>
        <dd class="govuk-summary-list__value">${{ on: 'On', off: IS_OFF }[setting] ?? 'Not set up on this site'}</dd>${mayChange ? html`
        <dd class="govuk-summary-list__actions"><a class="govuk-link" href="${IMAGES}">Change<span class="govuk-visually-hidden"> images in the chat</span></a></dd>` : ''}
      </div>
    </dl>`))

  /** The page that asks whether they should be on, with `chosen` which they are. */
  const imagesPage = (status, chosen, error) => {
    const title = 'Can images be added to the chat?'
    return page(status, `${error ? 'Error: ' : ''}${title}`, oneQuestion({
      title,
      error,
      back: ADMIN[1],
      field: radios({
        hint: 'This is for everyone, on every Build page. It takes effect straight away.',
        chosen,
        options: [
          { value: 'on', text: 'Yes', hint: 'Bedrock can work from screenshots and sketches' },
          { value: 'off', text: 'No', hint: 'Bedrock is not given any more images. Those already in a chat are still shown there, until they are a day old' },
        ],
      }),
    }))
  }

  /** Answers for that page, for a request by `person`, and `who()`, as they are once a form has come. */
  async function handleImages(request, person, who) {
    const { setting, mayChange } = findChatImages(person).found
    if (!mayChange) {
      request.resume()
      return notFound()
    }
    if (request.method !== 'POST') return imagesPage(200, setting)
    const form = await readForm(request)
    if (form.refused) return form.refused
    const result = changeChatImages(who(), form.fields.get('value') ?? '')
    if (result.notFound) return notFound()
    return result.error ? imagesPage(422, setting, result.error) : goTo(`${ADMIN[1]}?changed=images`)
  }

  return async function handle(request) {
    const no = refused(request, origin())
    if (no) return no

    const { pathname, searchParams } = new URL(request.url, 'http://localhost')
    const who = () => designerForSession(sessionOf(request))
    const person = who()
    const [, part] = /^\/admin\/(people|costs|prototypes)(\/|$)/.exec(pathname) ?? []
    if (!maySeePeople(person) || !part && !['/admin', '/admin/', IMAGES].includes(pathname)) {
      request.resume()
      return notFound()
    }
    if (pathname === '/admin' || pathname === `/admin/${part}`) return moved(`${pathname}/`)
    if (part) return parts[part](request, who)
    if (pathname === IMAGES) return handleImages(request, person, who)
    return request.method === 'POST' ? onlyMethods('GET') : frontPage(person, findChatImages(person).found, searchParams.get('changed') === 'images')
  }
}
