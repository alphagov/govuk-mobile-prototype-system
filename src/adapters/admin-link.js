/**
 * Admin, in the site's navigation, for those who may see that section, and
 * no one else.
 *
 * Eleventy builds each page once, for everyone, with a navigation without it.
 * So it's added to a page as it's sent, whichever handler made it, here
 * alone: the pages Eleventy built, and the ones the server makes. A page
 * with it is never cached, so no one else can be given it. Everyone else is
 * given each page exactly as it was.
 */
import { sessionOf } from './cookies.js'

/** Where the navigation's list starts, in a page the GOV.UK plugin's layout made. */
const LIST = '<ul class="govuk-service-navigation__list"'

/** The item, as the plugin writes its others. A test holds it to them. */
const ITEM = '<li class="govuk-service-navigation__item"><a class="govuk-service-navigation__link" href="/admin/">Admin</a></li>'
const MARKED = '<li class="govuk-service-navigation__item govuk-service-navigation__item--active"><a class="govuk-service-navigation__link" href="/admin/" aria-current="true"><strong class="govuk-service-navigation__active-fallback">Admin</strong></a></li>'

/**
 * `handle`, with Admin before Your account in the navigation of each page it
 * answers with, marked in the section itself, if `maySee(session)` says the
 * person signed in with that session, if any, may see the section.
 */
export function withAdminLink(handle, maySee) {
  return async function withLink(request) {
    const answer = await handle(request)
    if (!answer.body || !answer.headers?.['Content-Type']?.startsWith('text/html')) return answer
    const html = answer.body.toString('utf8')
    const list = html.indexOf(LIST)
    if (list === -1 || !maySee(sessionOf(request))) return answer
    // Before Your account, the last of the list's items.
    const place = html.lastIndexOf('<li', html.indexOf('</ul>', list))
    const item = /^\/admin(\/|$)/.test(new URL(request.url, 'http://localhost').pathname) ? MARKED : ITEM
    return { ...answer, headers: { ...answer.headers, 'Cache-Control': 'no-store' }, body: html.slice(0, place) + item + html.slice(place) }
  }
}
