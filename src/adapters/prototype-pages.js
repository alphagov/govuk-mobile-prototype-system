/**
 * The pages of a designer's prototypes, in their account. Made by the server,
 * in the site's shell, as the rest of the account is: see pages.js.
 *
 *   GET  /account/prototypes/                     their prototypes, newest first
 *   GET  /account/prototypes/new                  asks which template to start one from, and what it's called
 *   POST /account/prototypes/new                  starts it, and shows a link for their agent to work on it, once
 *   GET  /account/prototypes/<id>/agent           whether an agent has connected with that link, as JSON
 *   GET  /account/prototypes/<id>                 one: its versions, and its invitations
 *   POST /account/prototypes/<id>/invitations     invites people, and shows the link, once
 *   POST /account/prototypes/<id>/invitations/<invitation>/withdraw
 *                                                 withdraws one, then goes back to its page
 *   GET  /account/prototypes/<id>/delete          asks if they're sure
 *   POST /account/prototypes/<id>/delete          deletes it, then goes to their prototypes
 *
 * And for an admin:
 *
 *   GET  /account/all-prototypes/                 every designer's, deleted ones too
 *   POST /account/all-prototypes/<id>/restore     restores one, then goes back to them
 *
 * Every one is for the designer signed in, whom account.js has found, after
 * refusing a form from anywhere but the site. Someone else's prototype, or
 * one that's been deleted, is answered as a page that doesn't exist, unless
 * they're an admin, who may open any that isn't deleted. account.js answers
 * the admins' addresses to anyone else as pages that don't exist.
 *
 * Deleting a prototype hides it, and keeps it: see `deletePrototype`.
 *
 * The link for an agent to work on a prototype just started is the
 * instructions for agents, with a new token and the prototype's id after the
 * `#`. It's shown once, in the answer to the form that starts it, as only
 * its token's hash is kept, as the links made in their account are. With
 * it, the command that connects Claude Code to the MCP server, at /mcp,
 * with the same token, for an agent that can use its tools. Below it,
 * /assets/wait-for-agent.js says it's waiting for the agent to connect,
 * asking every couple of seconds, and goes to the Build page when it does.
 * Without the script, the page's button goes there.
 */
import { COPY_LINK_SCRIPT, column, errorMessage, errorSummary, html, linkShownOnce, pagesIn, shownOnce, readForm, readableDate, readableTime, successBanner, time, warning } from './pages.js'

/** The fields of the form to invite people. */
const INVITATION_FIELDS = ['label', 'ends-day', 'ends-month', 'ends-year']

/**
 * The handler, for a request and the designer signed in. `shell` is the
 * site's shell. `invitationUrl(key)` is the link an invitation's key is sent
 * in. `readInvitationForm(form)` reads the form to invite people, at the
 * time it's sent. `templates` are the site's templates, each `{ name,
 * title, screens }`, as /templates.json lists them. `agentLink(token, id)`
 * is the link for an agent to work on the prototype `id` with a token, and
 * `mcpCommand(token)` the command that connects Claude Code to the MCP
 * server with it. The rest are the use cases, with their ports given.
 */
export function prototypePages({ shell, invitationUrl, readInvitationForm, templates, agentLink, mcpCommand, startPrototype, agentConnected, listPrototypes, allPrototypes, restorePrototype, prototypeVersions, deletePrototype, deletedTitle, listInvitations, invite, withdraw }) {
  const { page, goTo, onlyMethods, notFound } = pagesIn(shell)
  const titled = title => title ?? 'Untitled prototype'

  const breadcrumbs = (...links) => html`
    <div class="govuk-breadcrumbs">
      <ol class="govuk-breadcrumbs__list">${links.map(([text, href]) => html`
        <li class="govuk-breadcrumbs__list-item"><a class="govuk-breadcrumbs__link" href="${href}">${text}</a></li>`)}
      </ol>
    </div>`

  const listPage = (designer, deleted) => {
    const prototypes = listPrototypes(designer)
    const gone = deleted ? deletedTitle(designer, deleted) : undefined
    return page(200, 'Your prototypes', html`
      ${breadcrumbs(['Your account', '/account/'])}
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          ${gone !== undefined ? successBanner(html`You have deleted <strong>${titled(gone)}</strong>.`) : ''}
          <h1 class="govuk-heading-l">Your prototypes</h1>
          ${prototypes.length === 0
            ? html`<p class="govuk-body">You have not saved any prototypes yet. Start one here, from a template, and give your agent its link. Or ask your agent to start one: <a class="govuk-link" href="/get-started/">get started</a>.</p>`
            : html`<p class="govuk-body">Your agent saves them for you. Open one to see its versions, and invite people to see it.</p>`}
          <a href="/account/prototypes/new" role="button" draggable="false" class="govuk-button" data-module="govuk-button">Start a new prototype</a>
        </div>
      </div>
      ${prototypes.length === 0 ? '' : html`
      <table class="govuk-table">
        <caption class="govuk-table__caption govuk-visually-hidden">Your prototypes</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header">Prototype</th>
            <th scope="col" class="govuk-table__header">Version</th>
            <th scope="col" class="govuk-table__header">Saved</th>
          </tr>
        </thead>
        <tbody class="govuk-table__body">${prototypes.map(prototype => html`
          <tr class="govuk-table__row">
            <th scope="row" class="govuk-table__header"><a class="govuk-link" href="/account/prototypes/${prototype.id}">${titled(prototype.title)}</a></th>
            <td class="govuk-table__cell">${prototype.version}</td>
            <td class="govuk-table__cell">${time(prototype.savedAt)}</td>
          </tr>`)}
        </tbody>
      </table>`}`)
  }

  const allPage = (all, { deleted, restored }) => {
    const gone = deleted && all.find(prototype => prototype.id === deleted && prototype.deletedAt)
    const back = restored && all.find(prototype => prototype.id === restored && !prototype.deletedAt)
    return page(200, 'All prototypes', html`
      ${breadcrumbs(['Your account', '/account/'])}
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          ${gone ? successBanner(html`You have deleted <strong>${titled(gone.title)}</strong>.`) : ''}
          ${back ? successBanner(html`You have restored <strong>${titled(back.title)}</strong>. Its designer, ${back.email}, can see and change it again, and its invitations work again.`) : ''}
          <h1 class="govuk-heading-l">All prototypes</h1>
          ${all.length === 0
            ? html`<p class="govuk-body">No one has saved any prototypes yet.</p>`
            : html`<p class="govuk-body">Every designer's prototypes. You are an admin, so you can open any of them, invite people to see it, and delete it. A deleted prototype cannot be opened by anyone until you restore it.</p>`}
        </div>
      </div>
      ${all.length === 0 ? '' : html`
      <table class="govuk-table">
        <caption class="govuk-table__caption govuk-visually-hidden">All prototypes</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header">Prototype</th>
            <th scope="col" class="govuk-table__header">Designer</th>
            <th scope="col" class="govuk-table__header">Version</th>
            <th scope="col" class="govuk-table__header">Saved</th>
            <th scope="col" class="govuk-table__header">Status</th>
            <th scope="col" class="govuk-table__header"><span class="govuk-visually-hidden">Action</span></th>
          </tr>
        </thead>
        <tbody class="govuk-table__body">${all.map(prototype => html`
          <tr class="govuk-table__row" id="${prototype.id}">
            <th scope="row" class="govuk-table__header">${prototype.deletedAt ? titled(prototype.title) : html`<a class="govuk-link" href="/account/prototypes/${prototype.id}">${titled(prototype.title)}</a>`}</th>
            <td class="govuk-table__cell">${prototype.email}</td>
            <td class="govuk-table__cell">${prototype.version}</td>
            <td class="govuk-table__cell">${time(prototype.savedAt)}</td>
            <td class="govuk-table__cell">${prototype.deletedAt ? html`<strong class="govuk-tag govuk-tag--grey">Deleted</strong>` : html`<strong class="govuk-tag govuk-tag--green">Live</strong>`}</td>
            <td class="govuk-table__cell">${prototype.deletedAt ? html`
              <form method="post" action="/account/all-prototypes/${prototype.id}/restore" novalidate>
                <button type="submit" class="govuk-button govuk-button--secondary govuk-!-margin-bottom-0" data-module="govuk-button">Restore<span class="govuk-visually-hidden"> ${titled(prototype.title)}</span></button>
              </form>` : ''}</td>
          </tr>`)}
        </tbody>
      </table>`}`)
  }

  const invitationName = invitation => invitation.label ? html`for ${invitation.label}` : html`made ${readableTime(invitation.createdAt)}`

  const prototypePage = (status, designer, found, { fields = {}, errors = [], withdrawn } = {}) => {
    const { id, title, versions } = found
    const theirs = found.madeBy === designer.email
    const { invitations } = listInvitations(designer, id)
    const gone = withdrawn && invitations.find(invitation => invitation.id === withdrawn && invitation.withdrawnAt)
    const dateError = errors.find(error => error.parts)
    const labelError = errors.find(error => error.field === 'label')
    const value = name => fields[name] ?? ''
    const datePart = (part, label, width) => html`
              <div class="govuk-date-input__item">
                <div class="govuk-form-group">
                  <label class="govuk-label govuk-date-input__label" for="ends-${part}">${label}</label>
                  <input class="govuk-input govuk-date-input__input govuk-input--width-${width}${dateError?.parts.includes(part) ? ' govuk-input--error' : ''}" id="ends-${part}" name="ends-${part}" type="text" inputmode="numeric" value="${value(`ends-${part}`)}">
                </div>
              </div>`
    return page(status, `${errors.length > 0 ? 'Error: ' : ''}${titled(title)}`, html`
      ${breadcrumbs(['Your account', '/account/'], theirs ? ['Your prototypes', '/account/prototypes/'] : ['All prototypes', '/account/all-prototypes/'])}
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          ${gone ? successBanner(html`You have withdrawn the invitation ${gone.label ? html`for <strong>${gone.label}</strong>` : html`made ${readableTime(gone.createdAt)}`}. Its link has stopped working.`) : ''}
          ${errors.length > 0 ? errorSummary(errors) : ''}
          <h1 class="govuk-heading-l">${titled(title)}</h1>
          ${theirs ? '' : html`<p class="govuk-body">Made by ${found.madeBy}. You can see and change it because you are an admin.</p>`}
          <a href="/build/${id}" role="button" draggable="false" class="govuk-button" data-module="govuk-button">Open it</a>
          <h2 class="govuk-heading-m">Versions</h2>
          <p class="govuk-body">Each time ${theirs ? 'your' : 'its designer\'s'} agent saves it, it's a new version. Open it to see the latest, and watch it change as ${theirs ? 'your' : 'their'} agent works on it.</p>
        </div>
      </div>
      <table class="govuk-table">
        <caption class="govuk-table__caption govuk-visually-hidden">Versions</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header">Version</th>
            <th scope="col" class="govuk-table__header">Title</th>
            <th scope="col" class="govuk-table__header">Saved</th>
          </tr>
        </thead>
        <tbody class="govuk-table__body">${versions.map(version => html`
          <tr class="govuk-table__row">
            <th scope="row" class="govuk-table__header">${version.version}</th>
            <td class="govuk-table__cell">${titled(version.title)}</td>
            <td class="govuk-table__cell">${time(version.savedAt)}</td>
          </tr>`)}
        </tbody>
      </table>
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          <h2 class="govuk-heading-m">Invitations</h2>
          <p class="govuk-body">Anyone with an invitation's link can see the latest version, without an account, until it stops working or you withdraw it.</p>
          ${invitations.length === 0 ? html`<p class="govuk-body">No one has been invited yet.</p>` : ''}
        </div>
      </div>
      ${invitations.length === 0 ? '' : html`
      <table class="govuk-table">
        <caption class="govuk-table__caption govuk-visually-hidden">Invitations</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header">Who it is for</th>
            <th scope="col" class="govuk-table__header">Made</th>
            <th scope="col" class="govuk-table__header">Stops working</th>
            <th scope="col" class="govuk-table__header">Status</th>
            <th scope="col" class="govuk-table__header"><span class="govuk-visually-hidden">Action</span></th>
          </tr>
        </thead>
        <tbody class="govuk-table__body">${invitations.map(invitation => html`
          <tr class="govuk-table__row" id="${invitation.id}">
            <th scope="row" class="govuk-table__header">${invitation.label ?? 'No label'}</th>
            <td class="govuk-table__cell">${time(invitation.createdAt)}</td>
            <td class="govuk-table__cell">${invitation.endsAt ? time(invitation.endsAt) : 'No end date'}</td>
            <td class="govuk-table__cell">${invitation.live ? html`<strong class="govuk-tag govuk-tag--green">Live</strong>` : html`<strong class="govuk-tag govuk-tag--grey">${invitation.withdrawnAt ? 'Withdrawn' : 'Ended'}</strong>`}</td>
            <td class="govuk-table__cell">${invitation.live ? html`
              <form method="post" action="/account/prototypes/${id}/invitations/${invitation.id}/withdraw" novalidate>
                <button type="submit" class="govuk-button govuk-button--secondary govuk-!-margin-bottom-0" data-module="govuk-button">Withdraw<span class="govuk-visually-hidden"> the invitation ${invitationName(invitation)}</span></button>
              </form>` : ''}</td>
          </tr>`)}
        </tbody>
      </table>`}
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          <h2 class="govuk-heading-m">Invite people</h2>
          <form method="post" action="/account/prototypes/${id}/invitations" novalidate>
            <div class="govuk-form-group${labelError ? ' govuk-form-group--error' : ''}">
              <label class="govuk-label govuk-label--s" for="label">
                Who is it for? (optional)
              </label>
              <div id="label-hint" class="govuk-hint">For example, Research, 3 December</div>
              ${labelError ? errorMessage('label', labelError.text) : ''}
              <input class="govuk-input${labelError ? ' govuk-input--error' : ''}" id="label" name="label" type="text" aria-describedby="label-hint${labelError ? ' label-error' : ''}" value="${value('label')}">
            </div>
            <div class="govuk-form-group${dateError ? ' govuk-form-group--error' : ''}">
              <fieldset class="govuk-fieldset" role="group" aria-describedby="ends-hint${dateError ? ' ends-error' : ''}">
                <legend class="govuk-fieldset__legend govuk-fieldset__legend--s">
                  When should it stop working? (optional)
                </legend>
                <div id="ends-hint" class="govuk-hint">It works until the end of that day. For example, 27 3 2027</div>
                ${dateError ? errorMessage('ends', dateError.text) : ''}
                <div class="govuk-date-input" id="ends">${datePart('day', 'Day', 2)}${datePart('month', 'Month', 2)}${datePart('year', 'Year', 4)}
                </div>
              </fieldset>
            </div>
            <button type="submit" class="govuk-button" data-module="govuk-button">Make an invitation</button>
          </form>
          <h2 class="govuk-heading-m">Delete it</h2>
          <p class="govuk-body"><a class="govuk-link" href="/account/prototypes/${id}/delete">Delete this prototype</a></p>
        </div>
      </div>`)
  }

  const newInvitation = (found, invitation, link) => page(200, 'Your invitation link', column(html`
    <h1 class="govuk-heading-l">Your invitation link</h1>
    <p class="govuk-body">Anyone with this link can see the latest version of <strong>${titled(found.title)}</strong>, without an account, ${invitation.endsAt ? `until the end of ${readableDate(invitation.endsAt)}, or ` : ''}until you withdraw it.</p>
    ${linkShownOnce(link, 'Send it to the people you want to see it.')}
    ${warning('Treat it as a secret. Anyone you send it to can send it on.')}
    <p class="govuk-body">We will not show it again. If it reaches someone it should not, withdraw it on the prototype's page.</p>
    <p class="govuk-body"><a class="govuk-link" href="/account/prototypes/${found.id}">Go back to ${titled(found.title)}</a></p>
    ${COPY_LINK_SCRIPT}`))

  const startForm = (status, { fields = {}, errors = [] } = {}) => {
    const errorFor = field => errors.find(error => error.field === field)
    const templateError = errorFor('template')
    const titleError = errorFor('title')
    return page(status, `${errors.length > 0 ? 'Error: ' : ''}Start a new prototype`, html`
      ${breadcrumbs(['Your account', '/account/'], ['Your prototypes', '/account/prototypes/'])}
      ${column(html`
        ${errors.length > 0 ? errorSummary(errors) : ''}
        <h1 class="govuk-heading-l">Start a new prototype</h1>
        <p class="govuk-body">We will save it as yours, and give you a link for your agent to work on it.</p>
        <form method="post" action="/account/prototypes/new" novalidate>
          <div class="govuk-form-group${templateError ? ' govuk-form-group--error' : ''}">
            <fieldset class="govuk-fieldset"${templateError ? html` aria-describedby="template-error"` : ''}>
              <legend class="govuk-fieldset__legend govuk-fieldset__legend--m">
                Which template do you want to start from?
              </legend>
              ${templateError ? errorMessage('template', templateError.text) : ''}
              <div class="govuk-radios" data-module="govuk-radios">${templates.map(({ name, title, screens }, index) => {
                const id = index === 0 ? 'template' : `template-${name}`
                return html`
                <div class="govuk-radios__item">
                  <input class="govuk-radios__input" id="${id}" name="template" type="radio" value="${name}" aria-describedby="${id}-hint"${fields.template === name ? html` checked` : ''}>
                  <label class="govuk-label govuk-radios__label" for="${id}">
                    ${title}
                  </label>
                  <div id="${id}-hint" class="govuk-hint govuk-radios__hint">${screens} ${screens === 1 ? 'screen' : 'screens'}. <a class="govuk-link" href="/preview/viewer/?prototype=${name}" target="_blank" rel="noreferrer noopener">Try it (opens in new tab)</a></div>
                </div>`
              })}
              </div>
            </fieldset>
          </div>
          <div class="govuk-form-group${titleError ? ' govuk-form-group--error' : ''}">
            <label class="govuk-label govuk-label--m" for="title">
              What is it called?
            </label>
            <div id="title-hint" class="govuk-hint">For example, Apply for a fishing licence</div>
            ${titleError ? errorMessage('title', titleError.text) : ''}
            <input class="govuk-input${titleError ? ' govuk-input--error' : ''}" id="title" name="title" type="text" aria-describedby="title-hint${titleError ? ' title-error' : ''}" value="${fields.title ?? ''}">
          </div>
          <button type="submit" class="govuk-button" data-module="govuk-button">Start it</button>
        </form>`)}`)
  }

  const started = ({ id, title, token }) => page(200, 'Give your agent this link', column(html`
    <h1 class="govuk-heading-l">Give your agent this link</h1>
    <p class="govuk-body">We have saved <strong>${title}</strong> as yours. Give your agent this link, and it will work on it with you.</p>
    ${linkShownOnce(agentLink(token, id), 'Give your agent the whole link.')}
    <details class="govuk-details">
      <summary class="govuk-details__summary">
        <span class="govuk-details__summary-text">If your agent is Claude Code</span>
      </summary>
      <div class="govuk-details__text">
        ${shownOnce({ id: 'command', label: 'Or connect it with this command', hint: 'Run it in the folder you work in, then start Claude Code there, and ask it to work on your prototype.', value: mcpCommand(token) })}
      </div>
    </details>
    <div class="app-waiting" id="agent-waiting" data-asks="/account/prototypes/${id}/agent" data-goes-to="/build/${id}">
      <p class="govuk-body app-waiting__status" id="agent-status" aria-live="polite"></p>
    </div>
    ${warning('Do not share it, or put it in a prototype, a document or a chat. It lets an agent change any of your prototypes, as you.')}
    <p class="govuk-body">We will not show it again. It is in your agents' links, as ${title}. If it leaks, or you lose it, withdraw it in <a class="govuk-link" href="/account/">your account</a>.</p>
    <p class="govuk-body">Open the Build page to watch your prototype change as your agent works on it, and talk to your agent there.</p>
    <div class="govuk-button-group">
      <a href="/build/${id}" role="button" draggable="false" class="govuk-button" data-module="govuk-button">Open the Build page</a>
      <a class="govuk-link" href="/account/prototypes/${id}">Go to ${title}</a>
    </div>
    ${COPY_LINK_SCRIPT}
    <link rel="stylesheet" href="/assets/wait-for-agent.css">
    <script type="module" src="/assets/wait-for-agent.js"></script>`))

  const areYouSure = (designer, found) => page(200, `Are you sure you want to delete ${titled(found.title)}?`, column(html`
    <h1 class="govuk-heading-l">Are you sure you want to delete ${titled(found.title)}?</h1>
    ${warning('Everyone you have invited will stop being able to see it at once.')}
    ${found.madeBy === designer.email
      ? html`<p class="govuk-body">It will leave your prototypes, and your agent will not be able to change it. If you need it back, ask whoever runs this site.</p>`
      : html`<p class="govuk-body">It will leave ${found.madeBy}'s prototypes, and their agent will not be able to change it. You can restore it from all prototypes.</p>`}
    <form method="post" action="/account/prototypes/${found.id}/delete" novalidate>
      <div class="govuk-button-group">
        <button type="submit" class="govuk-button govuk-button--warning" data-module="govuk-button">Yes, delete it</button>
        <a class="govuk-link" href="/account/prototypes/${found.id}">No, keep it</a>
      </div>
    </form>`))

  return async function handle(request, designer) {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost')
    const method = request.method === 'HEAD' ? 'GET' : request.method
    if (pathname === '/account/prototypes/') {
      if (method !== 'GET') return onlyMethods('GET')
      return listPage(designer, searchParams.get('deleted'))
    }

    // An admin's.
    if (pathname === '/account/all-prototypes/') {
      if (method !== 'GET') return onlyMethods('GET')
      const all = allPrototypes(designer)
      if (all.notFound) return notFound()
      return allPage(all.found, { deleted: searchParams.get('deleted'), restored: searchParams.get('restored') })
    }
    const restoring = /^\/account\/all-prototypes\/([^/]+)\/restore$/.exec(pathname)
    if (restoring) {
      if (method !== 'POST') return onlyMethods('POST')
      request.resume()
      const result = restorePrototype(designer, restoring[1])
      if (result.notFound) return notFound()
      return goTo(`/account/all-prototypes/?restored=${result.restored}`)
    }

    if (pathname === '/account/prototypes/new') {
      if (method !== 'GET' && method !== 'POST') return onlyMethods('GET', 'POST')
      if (method === 'GET') return startForm(200)
      const form = await readForm(request)
      if (form.refused) return form.refused
      const fields = { template: form.fields.get('template') ?? '', title: form.fields.get('title') ?? '' }
      const result = startPrototype(designer, fields)
      if (result.errors) return startForm(422, { fields, errors: result.errors })
      return started(result.started)
    }

    // The prototype's page; inviting people to it; withdrawing an invitation; deleting it; whether an agent has connected.
    const [, id, tail = '', invitation] = /^\/account\/prototypes\/([^/]+)(\/invitations|\/invitations\/([^/]+)\/withdraw|\/delete|\/agent)?$/.exec(pathname) ?? []
    if (!id) return notFound()
    const what = invitation ? 'withdraw' : tail.slice(1)
    const allowed = { '': ['GET'], invitations: ['POST'], withdraw: ['POST'], delete: ['GET', 'POST'], agent: ['GET'] }[what]
    if (!allowed.includes(method)) return onlyMethods(...allowed)

    const found = prototypeVersions(designer, id).found
    if (!found) {
      request.resume()
      return notFound()
    }

    if (!what) return prototypePage(200, designer, found, { withdrawn: searchParams.get('withdrawn') })

    if (what === 'agent') {
      const { connected } = agentConnected(designer, id)
      return { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify({ connected }) }
    }

    if (what === 'delete') {
      if (method === 'GET') return areYouSure(designer, found)
      request.resume()
      deletePrototype(designer, id)
      return goTo(found.madeBy === designer.email ? `/account/prototypes/?deleted=${id}` : `/account/all-prototypes/?deleted=${id}`)
    }

    if (what === 'withdraw') {
      request.resume()
      const result = withdraw(designer, id, invitation)
      if (result.notFound) return notFound()
      return goTo(`/account/prototypes/${id}?withdrawn=${invitation}`)
    }

    const form = await readForm(request)
    if (form.refused) return form.refused
    const fields = Object.fromEntries(INVITATION_FIELDS.map(name => [name, form.fields.get(name) ?? '']))
    const read = readInvitationForm({ label: fields.label, day: fields['ends-day'], month: fields['ends-month'], year: fields['ends-year'] })
    if (read.errors) return prototypePage(422, designer, found, { fields, errors: read.errors })
    const made = invite(designer, id, read.asked)
    return newInvitation(found, made.invitation, invitationUrl(made.key))
  }
}
