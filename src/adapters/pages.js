/**
 * What the account pages are made of: the site's shell, with a page's title
 * and content put in at its markers, the answers every page gives, and GOV.UK
 * Frontend's components, as HTML in which every value is escaped, by `html`.
 * For the pages for signing in and a designer's account, in account.js, a
 * designer's prototypes, in prototype-pages.js, and the Admin section, in
 * admin-pages.js, people-pages.js, cost-pages.js and all-prototypes-pages.js.
 */
import { ACCOUNT_REFERRER_POLICY } from './http.js'

/** Where the shell's Eleventy template puts a page's title, and its content. */
export const TITLE_MARKER = 'ACCOUNT_PAGE_TITLE'
export const CONTENT_MARKER = '<!-- ACCOUNT_PAGE_CONTENT -->'

/** The most a form may be, in bytes: an email address, a label or a date, and room to spare. */
const MAX_FORM_BYTES = 4096

/**
 * The answers a page gives, in the shell, `shell`, the HTML Eleventy built
 * from site/account/shell.njk, or one of the others like it. None is ever
 * cached, and each sends the account pages' referrer policy.
 */
export function pagesIn(shell) {
  for (const marker of [TITLE_MARKER, CONTENT_MARKER]) {
    if (!shell.includes(marker)) throw new Error(`The account pages' shell has no ${marker}: build the site again`)
  }
  /** A page: the shell, with this title and content. */
  const page = (status, title, content, headers = {}) => ({
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': ACCOUNT_REFERRER_POLICY, ...headers },
    body: shell.split(TITLE_MARKER).join(escape(title)).split(CONTENT_MARKER).join(content.text),
  })
  const onlyMethods = (...methods) => ({ status: 405, headers: { Allow: methods.join(', '), 'Cache-Control': 'no-store' } })
  return {
    page,
    /**
     * The answer to a request that's refused before anything else is done, or
     * undefined: one by a method no page takes, or a form from anywhere but
     * this site, whose address is `origin`.
     */
    refused(request, origin) {
      if (!['GET', 'HEAD', 'POST'].includes(request.method)) return onlyMethods('GET', 'POST')
      if (request.method !== 'POST' || request.headers.origin === origin) return undefined
      request.resume()
      return page(403, 'Sorry, that did not work', column(html`
        <h1 class="govuk-heading-l">Sorry, that did not work</h1>
        <p class="govuk-body">This site takes forms only from its own pages.</p>
        <p class="govuk-body"><a class="govuk-link" href="/sign-in/">Go to the sign-in page</a></p>`))
    },
    goTo: (location, headers = {}) => ({ status: 303, headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': ACCOUNT_REFERRER_POLICY, ...headers } }),
    moved: location => ({ status: 301, headers: { Location: location } }),
    onlyMethods,
    notFound: () => page(404, 'Page not found', column(html`
      <h1 class="govuk-heading-l">Page not found</h1>
      <p class="govuk-body">If you typed the web address, check it is correct.</p>`)),
  }
}

/** A prototype's title, or what it's called without one. */
export function titled(title) {
  return title ?? 'Untitled prototype'
}

/** The breadcrumbs back to the Admin section, and to every designer's prototypes, in it. */
export const ADMIN = ['Admin', '/admin/']
export const ALL_PROTOTYPES = ['All prototypes', '/admin/prototypes/']

/** GOV.UK's breadcrumbs, each link [text, href]. */
export function breadcrumbs(...links) {
  return html`
    <div class="govuk-breadcrumbs">
      <ol class="govuk-breadcrumbs__list">${links.map(([text, href]) => html`
        <li class="govuk-breadcrumbs__list-item"><a class="govuk-breadcrumbs__link" href="${href}">${text}</a></li>`)}
      </ol>
    </div>`
}

/** A time, as GOV.UK writes it, in a `<time>` element. */
export function time(iso) {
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

/** GOV.UK's error summary, for errors, each `{ field, text }`, linking to the field it's about. */
export function errorSummary(errors) {
  return html`
    <div class="govuk-error-summary" data-module="govuk-error-summary">
      <div role="alert">
        <h2 class="govuk-error-summary__title">There is a problem</h2>
        <div class="govuk-error-summary__body">
          <ul class="govuk-list govuk-error-summary__list">${errors.map(({ field, text }) => html`
            <li><a href="#${field}">${text}</a></li>`)}
          </ul>
        </div>
      </div>
    </div>`
}

/** GOV.UK's error message, above a field. */
export function errorMessage(field, error) {
  return html`<p id="${field}-error" class="govuk-error-message"><span class="govuk-visually-hidden">Error:</span> ${error}</p>`
}

/**
 * A form on a page of its own, asking one thing, which its heading, `title`,
 * asks: posted back to where it is. `field(error)` is what's asked with,
 * given the class a group with an error has, and the message.
 */
export function oneQuestion({ title, error, back, field }) {
  return html`
    <a href="${back}" class="govuk-back-link">Back</a>
    ${column(html`
      ${error ? errorSummary([{ field: 'value', text: error }]) : ''}
      <form method="post" novalidate>
        <div class="govuk-form-group${error ? ' govuk-form-group--error' : ''}">
          ${field({ title, message: error ? errorMessage('value', error) : '', describedBy: `value-hint${error ? ' value-error' : ''}`, error })}
        </div>
        <button type="submit" class="govuk-button" data-module="govuk-button">Save</button>
      </form>`)}`
}

/** GOV.UK's text input for an amount in whole US dollars, for `oneQuestion`. */
export function dollarsInput({ hint, value }) {
  return ({ title, message, describedBy, error }) => html`
          <h1 class="govuk-label-wrapper"><label class="govuk-label govuk-label--l govuk-!-text-break-word" for="value">${title}</label></h1>
          <div id="value-hint" class="govuk-hint">${hint}</div>
          ${message}
          <div class="govuk-input__wrapper">
            <div class="govuk-input__prefix" aria-hidden="true">$</div>
            <input class="govuk-input govuk-input--width-5${error ? ' govuk-input--error' : ''}" id="value" name="value" type="text" inputmode="numeric" spellcheck="false" autocomplete="off" aria-describedby="${describedBy}" value="${value}">
          </div>`
}

/** GOV.UK's radios, for `oneQuestion`: `options`, each `{ value, text, hint }`, with `chosen` the value of the one that's checked. */
export function radios({ hint, options, chosen }) {
  return ({ title, message, describedBy }) => html`
          <fieldset class="govuk-fieldset" aria-describedby="${describedBy}">
            <legend class="govuk-fieldset__legend govuk-fieldset__legend--l">
              <h1 class="govuk-fieldset__heading govuk-!-text-break-word">${title}</h1>
            </legend>
            <div id="value-hint" class="govuk-hint">${hint}</div>
            ${message}
            <div class="govuk-radios" data-module="govuk-radios">${options.map(({ value, text, hint }, index) => {
              const id = index === 0 ? 'value' : `value-${value}`
              return html`
              <div class="govuk-radios__item">
                <input class="govuk-radios__input" id="${id}" name="value" type="radio" value="${value}" aria-describedby="${id}-item-hint"${value === chosen ? html` checked` : ''}>
                <label class="govuk-label govuk-radios__label" for="${id}">${text}</label>
                <div id="${id}-item-hint" class="govuk-hint govuk-radios__hint">${hint}</div>
              </div>`
            })}
            </div>
          </fieldset>`
}

/** A table that scrolls sideways by itself where it's wider than the page, rather than the page doing so, by keyboard too. */
export function scrolls(label, table) {
  return html`<div class="app-scrolls" role="region" aria-label="${label}" tabindex="0">${table}</div>`
}

/** Content in the two-thirds column GOV.UK pages with forms use. */
export function column(content) {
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

/** GOV.UK's success banner, saying what was just done. */
export function successBanner(content) {
  return html`
    <div class="govuk-notification-banner govuk-notification-banner--success" role="alert" aria-labelledby="govuk-notification-banner-title" data-module="govuk-notification-banner">
      <div class="govuk-notification-banner__header">
        <h2 class="govuk-notification-banner__title" id="govuk-notification-banner-title">Success</h2>
      </div>
      <div class="govuk-notification-banner__content">
        <p class="govuk-notification-banner__heading">${content}</p>
      </div>
    </div>`
}

/** GOV.UK's warning text. */
export function warning(text) {
  return html`
    <div class="govuk-warning-text">
      <span class="govuk-warning-text__icon" aria-hidden="true">!</span>
      <strong class="govuk-warning-text__text">
        <span class="govuk-visually-hidden">Warning</span>
        ${text}
      </strong>
    </div>`
}

/** GOV.UK's tag, in red, for something turned off. */
export const IS_OFF = html`<strong class="govuk-tag govuk-tag--red">Off</strong>`

/** What fits the Admin section's pages to a phone. */
export const MANAGING_STYLES = html`<link rel="stylesheet" href="/assets/managing.css">`

/** The script that makes the button to copy each link shown. */
export const COPY_LINK_SCRIPT = html`<script type="module" src="/assets/copy-link.js"></script>`

/**
 * A form's fields, as URLSearchParams, or `{ refused }`, if it isn't a form,
 * or is too big. A body that's too big is read to its end, so the browser
 * hears why.
 */
export async function readForm(request) {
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
