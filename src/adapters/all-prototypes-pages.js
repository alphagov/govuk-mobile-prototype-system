/**
 * The page of every designer's prototypes, in the Admin section: see
 * admin-pages.js, which has found whoever's signed in may see it, and refused
 * a form from anywhere but the site.
 *
 *   GET  /admin/prototypes/                 every designer's, deleted ones too, with what
 *                                           Claude has cost on each. A manager sees
 *                                           only this, with no link to open one
 *   POST /admin/prototypes/<id>/restore     restores one, then goes back to them, for an admin
 *
 * An admin opens, shares and deletes one from its own page, as its designer
 * does: see prototype-pages.js.
 */
import { costWords } from '../domain/cost.js'
import { mayManagePrototypes } from '../domain/people.js'
import { ADMIN, MANAGING_STYLES, breadcrumbs, html, pagesIn, scrolls, successBanner, time, titled } from './pages.js'

/** The handler, for a request and `who()`, as people-pages.js's is. */
export function allPrototypesPages({ shell, allPrototypes, restorePrototype }) {
  const { page, goTo, onlyMethods, notFound } = pagesIn(shell)

  const allPage = ({ found: all, mayManage }, { deleted, restored }) => {
    const gone = deleted && all.find(prototype => prototype.id === deleted && prototype.deletedAt)
    const back = restored && all.find(prototype => prototype.id === restored && !prototype.deletedAt)
    return page(200, 'All prototypes', html`
      ${breadcrumbs(ADMIN)}
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          ${gone ? successBanner(html`You have deleted <strong>${titled(gone.title)}</strong>.`) : ''}
          ${back ? successBanner(html`You have restored <strong>${titled(back.title)}</strong>. Its designer, ${back.email}, can see and change it again, and its invitations work again.`) : ''}
          <h1 class="govuk-heading-l">All prototypes</h1>
          ${all.length === 0
            ? html`<p class="govuk-body">No one has saved any prototypes yet.</p>`
            : mayManage
              ? html`<p class="govuk-body">Every designer's prototypes. You are an admin, so you can open any of them, invite people to see it, and delete it. A deleted prototype cannot be opened by anyone until you restore it.</p>`
              : html`<p class="govuk-body">Every designer's prototypes, with Bedrock's estimated cost on each. You are a manager, so you cannot open them.</p>`}
        </div>
      </div>
      ${all.length === 0 ? '' : scrolls('All prototypes', html`
      <table class="govuk-table govuk-table--small-text-until-tablet app-managing">
        <caption class="govuk-table__caption govuk-visually-hidden">All prototypes</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header">Prototype</th>
            <th scope="col" class="govuk-table__header">Designer</th>
            <th scope="col" class="govuk-table__header">Saved</th>
            <th scope="col" class="govuk-table__header">Cost estimate</th>
            <th scope="col" class="govuk-table__header">Status</th>${mayManage ? html`
            <th scope="col" class="govuk-table__header"><span class="govuk-visually-hidden">Action</span></th>` : ''}
          </tr>
        </thead>
        <tbody class="govuk-table__body">${all.map(prototype => html`
          <tr class="govuk-table__row" id="${prototype.id}">
            <th scope="row" class="govuk-table__header">${prototype.deletedAt || !mayManage ? titled(prototype.title) : html`<a class="govuk-link" href="/account/prototypes/${prototype.id}">${titled(prototype.title)}</a>`}</th>
            <td class="govuk-table__cell">${prototype.email}</td>
            <td class="govuk-table__cell">${time(prototype.savedAt)}</td>
            <td class="govuk-table__cell">${costWords(prototype.cost)}</td>
            <td class="govuk-table__cell">${prototype.deletedAt ? html`<strong class="govuk-tag govuk-tag--grey">Deleted</strong>` : html`<strong class="govuk-tag govuk-tag--green">Live</strong>`}</td>${mayManage ? html`
            <td class="govuk-table__cell">${prototype.deletedAt ? html`
              <form method="post" action="/admin/prototypes/${prototype.id}/restore" novalidate>
                <button type="submit" class="govuk-button govuk-button--secondary govuk-!-margin-bottom-0" data-module="govuk-button">Restore<span class="govuk-visually-hidden"> ${titled(prototype.title)}</span></button>
              </form>` : ''}</td>` : ''}
          </tr>`)}
        </tbody>
      </table>`)}
      ${MANAGING_STYLES}`)
  }

  return async function handle(request, who) {
    const designer = who()
    const { pathname, searchParams } = new URL(request.url, 'http://localhost')
    const method = request.method === 'HEAD' ? 'GET' : request.method
    if (pathname === '/admin/prototypes/') {
      if (method !== 'GET') return onlyMethods('GET')
      const all = allPrototypes(designer)
      if (all.notFound) return notFound()
      return allPage(all, { deleted: searchParams.get('deleted'), restored: searchParams.get('restored') })
    }
    const restoring = /^\/admin\/prototypes\/([^/]+)\/restore$/.exec(pathname)
    if (!restoring || !mayManagePrototypes(designer)) {
      request.resume()
      return notFound()
    }
    if (method !== 'POST') return onlyMethods('POST')
    request.resume()
    const result = restorePrototype(designer, restoring[1])
    if (result.notFound) return notFound()
    return goTo(`/admin/prototypes/?restored=${result.restored}`)
  }
}
