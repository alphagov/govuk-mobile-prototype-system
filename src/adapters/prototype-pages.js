/**
 * The pages of a designer's prototypes, in their account: see account.js.
 * Made by the server, in the site's shell, as the rest of the account is:
 * see pages.js.
 *
 *   GET  /account/prototypes/                     your prototypes, newest first, with links to act on each, and
 *                                                 what the built-in agent has cost on it, if there is one
 *   GET  /account/prototypes/new                  asks which template to start one from, and what it's called
 *   POST /account/prototypes/new                  starts it, and shows a link for their agent to work on it, once,
 *                                                 or goes to its Build page, if there's an agent built in to it
 *   GET  /account/prototypes/<id>/agent           whether an agent has connected with that link, as JSON
 *   GET  /account/prototypes/<id>                 one: sharing it, by its invitations, each live one with its
 *                                                 link to copy, and links to open and delete it
 *   POST /account/prototypes/<id>/invitations     invites people, then goes back to its page, where the link is listed
 *   POST /account/prototypes/<id>/invitations/<invitation>/withdraw
 *                                                 withdraws one, then goes back to its page
 *   GET  /account/prototypes/<id>/delete          asks if they're sure
 *   POST /account/prototypes/<id>/delete          deletes it, then goes to your prototypes
 *
 * And for an admin:
 *
 *   GET  /account/all-prototypes/                 every designer's, deleted ones too, with what the
 *                                                 built-in agent has cost on each, and this month,
 *                                                 with a warning as that gets near its limit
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
 * its token's hash is kept, as the links made on their agents' links page
 * are. With it, the command that connects Claude Code to the MCP server, at
 * /mcp, with the same token, for an agent that can use its tools. Below it,
 * /assets/wait-for-agent.js says it's waiting for the agent to connect,
 * asking every couple of seconds, and goes to the Build page when it does.
 * Without the script, the page's button goes there.
 *
 * An invitation's link belongs to the prototype, so it's shown on the
 * prototype's page, in a row under the invitation's own, whenever it's live,
 * with a button to copy it, by /assets/copy-link.js. David decided on 17 December 2026 that
 * it isn't a secret given once. One made before then has only its key's
 * hash, so its row says its link can't be shown.
 */
import { MAX_DOLLARS_A_MONTH, monthWarning } from '../domain/built-in-agent.js'
import { costWords } from '../domain/cost.js'
import { COPY_LINK_SCRIPT, breadcrumbs, column, errorMessage, errorSummary, html, linkShownOnce, pagesIn, shownOnce, readForm, readableTime, successBanner, time, titled, warning } from './pages.js'

/** The breadcrumb back to a designer's list of their prototypes. */
const YOUR_PROTOTYPES = ['Your prototypes', '/account/prototypes/']

/**
 * The handler, for a request and the designer signed in. `shell` is the
 * site's shell for these pages, whose navigation marks Prototypes, and
 * `accountShell` the one for an admin's, which marks Your account, as they're
 * linked from there. `readInvitationForm(form)` reads the form to invite people.
 * `templates` are the site's templates, each `{ name,
 * title, screens, viewer }`, as /templates.json lists them, `viewer` being
 * where it opens to try it, under /preview/. `agentLink(token, id)`
 * is the link for an agent to work on the prototype `id` with a token, and
 * `mcpCommand(token)` the command that connects Claude Code to the MCP
 * server with it. `hasBuiltIn` is whether there's an agent
 * built in to the Build page, so they need no link. `listPrototypes(designer)` is
 * `listPrototypesWithCosts`, which says whether to show costs. The rest are the use cases, with their ports given.
 */
export function prototypePages({ shell, accountShell, readInvitationForm, templates, agentLink, mcpCommand, hasBuiltIn, listPrototypes, deletedTitle, startPrototype, agentConnected, allPrototypes, restorePrototype, findPrototype, deletePrototype, listInvitations, invite, withdraw }) {
  const { page, goTo, onlyMethods, notFound } = pagesIn(shell)
  const admins = pagesIn(accountShell)

  const listPage = (designer, deleted) => {
    const { found: prototypes, showCosts } = listPrototypes(designer)
    const gone = deleted ? deletedTitle(designer, deleted) : undefined
    return page(200, 'Your prototypes', html`
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          ${gone !== undefined ? successBanner(html`You have deleted <strong>${titled(gone)}</strong>.`) : ''}
          <h1 class="govuk-heading-l">Your prototypes</h1>
          ${prototypes.length === 0 ? html`<p class="govuk-body">You do not have any prototypes yet.</p>` : ''}
          <a href="/account/prototypes/new" role="button" draggable="false" class="govuk-button" data-module="govuk-button">Start a new prototype</a>
        </div>
      </div>
      ${prototypes.length === 0 ? '' : html`
      <table class="govuk-table govuk-table--small-text-until-tablet app-prototype-list">
        <caption class="govuk-table__caption govuk-visually-hidden">Your prototypes</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header">Prototype</th>
            <th scope="col" class="govuk-table__header">Last saved</th>${showCosts ? html`
            <th scope="col" class="govuk-table__header">Cost estimate</th>` : ''}
            <th scope="col" class="govuk-table__header"><span class="govuk-visually-hidden">Actions</span></th>
          </tr>
        </thead>
        <tbody class="govuk-table__body">${prototypes.map(prototype => prototypeRow(prototype, showCosts))}
        </tbody>
      </table>
      <link rel="stylesheet" href="/assets/prototype-list.css">`}`)
  }

  /** A prototype in the list, with a link for each thing to do to it, each naming it to a screen reader. */
  const prototypeRow = ({ id, title, savedAt, cost }, showCosts) => {
    const action = (text, href) => html`
                <li><a class="govuk-link" href="${href}">${text}<span class="govuk-visually-hidden"> ${titled(title)}</span></a></li>`
    return html`
          <tr class="govuk-table__row" id="${id}">
            <th scope="row" class="govuk-table__header">${titled(title)}</th>
            <td class="govuk-table__cell">${time(savedAt)}</td>${showCosts ? html`
            <td class="govuk-table__cell">${costWords(cost)}</td>` : ''}
            <td class="govuk-table__cell">
              <ul class="app-prototype-list__actions">${[
                action('Open', `/build/${id}`),
                action('Share', `/account/prototypes/${id}#invitations`),
                action('Delete', `/account/prototypes/${id}/delete`),
              ]}
              </ul>
            </td>
          </tr>`
  }

  const allPage = ({ found: all, costThisMonth }, { deleted, restored }) => {
    const gone = deleted && all.find(prototype => prototype.id === deleted && prototype.deletedAt)
    const back = restored && all.find(prototype => prototype.id === restored && !prototype.deletedAt)
    const warned = monthWarning(costThisMonth)
    return admins.page(200, 'All prototypes', html`
      ${breadcrumbs(['Your account', '/account/'])}
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          ${gone ? successBanner(html`You have deleted <strong>${titled(gone.title)}</strong>.`) : ''}
          ${back ? successBanner(html`You have restored <strong>${titled(back.title)}</strong>. Its designer, ${back.email}, can see and change it again, and its invitations work again.`) : ''}
          <h1 class="govuk-heading-l">All prototypes</h1>
          ${all.length === 0
            ? html`<p class="govuk-body">No one has saved any prototypes yet.</p>`
            : html`<p class="govuk-body">Every designer's prototypes. You are an admin, so you can open any of them, invite people to see it, and delete it. A deleted prototype cannot be opened by anyone until you restore it.</p>
              <p class="govuk-body">Claude's estimated cost this month, for everyone: ${costWords(costThisMonth)} out of $${MAX_DOLLARS_A_MONTH}</p>
              ${warned === undefined ? '' : warning(warned)}`}
        </div>
      </div>
      ${all.length === 0 ? '' : html`
      <table class="govuk-table">
        <caption class="govuk-table__caption govuk-visually-hidden">All prototypes</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header">Prototype</th>
            <th scope="col" class="govuk-table__header">Designer</th>
            <th scope="col" class="govuk-table__header">Saved</th>
            <th scope="col" class="govuk-table__header">Cost estimate</th>
            <th scope="col" class="govuk-table__header">Status</th>
            <th scope="col" class="govuk-table__header"><span class="govuk-visually-hidden">Action</span></th>
          </tr>
        </thead>
        <tbody class="govuk-table__body">${all.map(prototype => html`
          <tr class="govuk-table__row" id="${prototype.id}">
            <th scope="row" class="govuk-table__header">${prototype.deletedAt ? titled(prototype.title) : html`<a class="govuk-link" href="/account/prototypes/${prototype.id}">${titled(prototype.title)}</a>`}</th>
            <td class="govuk-table__cell">${prototype.email}</td>
            <td class="govuk-table__cell">${time(prototype.savedAt)}</td>
            <td class="govuk-table__cell">${costWords(prototype.cost)}</td>
            <td class="govuk-table__cell">${prototype.deletedAt ? html`<strong class="govuk-tag govuk-tag--grey">Deleted</strong>` : html`<strong class="govuk-tag govuk-tag--green">Live</strong>`}</td>
            <td class="govuk-table__cell">${prototype.deletedAt ? html`
              <form method="post" action="/account/all-prototypes/${prototype.id}/restore" novalidate>
                <button type="submit" class="govuk-button govuk-button--secondary govuk-!-margin-bottom-0" data-module="govuk-button">Restore<span class="govuk-visually-hidden"> ${titled(prototype.title)}</span></button>
              </form>` : ''}</td>
          </tr>`)}
        </tbody>
      </table>`}`)
  }

  // An invitation, by the designer's note on it, or when it was made.
  const invitationName = invitation => invitation.label ? html`with the note ${invitation.label}` : html`made ${readableTime(invitation.createdAt)}`

  /**
   * The row under a live invitation's own, across the table, so there's
   * room on a phone: its link, to copy, or, for one made before links were
   * kept, why it can't be shown, and what to do; and the button to withdraw
   * it, in a group, which /assets/copy-link.js puts the button to copy it in.
   */
  const linkRow = (id, invitation) => html`
          <tr class="govuk-table__row app-invitation-link" id="${invitation.id}-link">
            <td class="govuk-table__cell" colspan="3">${invitation.url ? html`
              <div class="govuk-form-group">
                <label class="govuk-label govuk-label--s" for="link-${invitation.id}">
                  Link<span class="govuk-visually-hidden"> for the invitation ${invitationName(invitation)}</span>
                </label>
                <textarea class="govuk-textarea" id="link-${invitation.id}" rows="2" readonly spellcheck="false" data-copy data-copy-context="for the invitation ${invitationName(invitation)}">${invitation.url}</textarea>
              </div>` : html`
              <p class="govuk-body">We cannot show this link, as it was made before we kept links. To share the prototype again, make a new invitation. You can withdraw this one.</p>`}
              <div class="govuk-button-group">
                <button type="submit" form="withdraw-${invitation.id}" class="govuk-button govuk-button--secondary" data-module="govuk-button">Withdraw<span class="govuk-visually-hidden"> the invitation ${invitationName(invitation)}</span></button>
              </div>
              <form id="withdraw-${invitation.id}" method="post" action="/account/prototypes/${id}/invitations/${invitation.id}/withdraw" novalidate></form>
            </td>
          </tr>`

  const prototypePage = (status, designer, found, { fields = {}, errors = [], withdrawn, made } = {}) => {
    const { id, title } = found
    const theirs = found.madeBy === designer.email
    const { invitations } = listInvitations(designer, id)
    const gone = withdrawn && invitations.find(invitation => invitation.id === withdrawn && invitation.withdrawnAt)
    const added = made && invitations.find(invitation => invitation.id === made && invitation.url)
    const labelError = errors.find(error => error.field === 'label')
    return page(status, `${errors.length > 0 ? 'Error: ' : ''}Share ${titled(title)}`, html`
      ${theirs ? breadcrumbs(YOUR_PROTOTYPES) : breadcrumbs(['Your account', '/account/'], ['All prototypes', '/account/all-prototypes/'])}
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          ${gone ? successBanner(html`You have withdrawn the invitation ${gone.label ? html`with the note <strong>${gone.label}</strong>` : html`made ${readableTime(gone.createdAt)}`}. Its link has stopped working.`) : ''}
          ${added ? successBanner(html`You have made an invitation${added.label ? html` with the note <strong>${added.label}</strong>` : ''}. Copy its link below, and send it to the people you want to see the prototype.`) : ''}
          ${errors.length > 0 ? errorSummary(errors) : ''}
          <h1 class="govuk-heading-l">Share ${titled(title)}</h1>
          ${theirs ? '' : html`<p class="govuk-body">Made by ${found.madeBy}. You can see and change it because you are an admin.</p>`}
          <p class="govuk-body">Invite people to see it. Anyone with an invitation's link can see the latest saved version, without an account, until you withdraw it.</p>
          <p class="govuk-body">On a phone, they can <a class="govuk-link" href="/home-screen/">add it to their home screen</a>, to open it like an app.</p>
          <a href="/build/${id}" role="button" draggable="false" class="govuk-button govuk-button--secondary" data-module="govuk-button">Open it</a>
          <h2 class="govuk-heading-m" id="invitations">Invitations</h2>
          ${invitations.length === 0 ? html`<p class="govuk-body">No one has been invited yet.</p>` : ''}
        </div>
      </div>
      ${invitations.length === 0 ? '' : html`
      <table class="govuk-table">
        <caption class="govuk-table__caption govuk-visually-hidden">Invitations</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header">Note</th>
            <th scope="col" class="govuk-table__header">Made</th>
            <th scope="col" class="govuk-table__header">Status</th>
          </tr>
        </thead>
        <tbody class="govuk-table__body">${invitations.map(invitation => html`
          <tr class="govuk-table__row" id="${invitation.id}">
            <th scope="row" class="govuk-table__header">${invitation.label ?? 'No note'}</th>
            <td class="govuk-table__cell">${time(invitation.createdAt)}</td>
            <td class="govuk-table__cell">${invitation.live ? html`<strong class="govuk-tag govuk-tag--green">Live</strong>` : html`<strong class="govuk-tag govuk-tag--grey">${invitation.withdrawnAt ? 'Withdrawn' : 'Ended'}</strong>`}</td>
          </tr>${invitation.live ? linkRow(id, invitation) : ''}`)}
        </tbody>
      </table>
      <link rel="stylesheet" href="/assets/invitations.css">
      ${invitations.some(invitation => invitation.url) ? COPY_LINK_SCRIPT : ''}`}
      <div class="govuk-grid-row">
        <div class="govuk-grid-column-two-thirds">
          <h2 class="govuk-heading-m">Invite people</h2>
          <form method="post" action="/account/prototypes/${id}/invitations" novalidate>
            <div class="govuk-form-group${labelError ? ' govuk-form-group--error' : ''}">
              <label class="govuk-label govuk-label--s" for="label">
                Note for yourself (optional)
              </label>
              <div id="label-hint" class="govuk-hint">People you invite will not see it. It helps you find this link later, to share it again or withdraw it. For example, user research, 3 December</div>
              ${labelError ? errorMessage('label', labelError.text) : ''}
              <input class="govuk-input${labelError ? ' govuk-input--error' : ''}" id="label" name="label" type="text" aria-describedby="label-hint${labelError ? ' label-error' : ''}" value="${fields.label ?? ''}">
            </div>
            <button type="submit" class="govuk-button" data-module="govuk-button">Make an invitation</button>
          </form>
          <h2 class="govuk-heading-m">Delete it</h2>
          <p class="govuk-body"><a class="govuk-link" href="/account/prototypes/${id}/delete">Delete this prototype</a></p>
        </div>
      </div>`)
  }

  const startForm = (status, { fields = {}, errors = [] } = {}) => {
    const errorFor = field => errors.find(error => error.field === field)
    const templateError = errorFor('template')
    const titleError = errorFor('title')
    return page(status, `${errors.length > 0 ? 'Error: ' : ''}Start a new prototype`, html`
      ${breadcrumbs(YOUR_PROTOTYPES)}
      ${column(html`
        ${errors.length > 0 ? errorSummary(errors) : ''}
        <h1 class="govuk-heading-l">Start a new prototype</h1>
        <p class="govuk-body">We will save it as yours, and ${hasBuiltIn ? 'open it with Claude, who will work on it with you' : 'give you a link for your agent to work on it'}.</p>
        <form method="post" action="/account/prototypes/new" novalidate>
          <div class="govuk-form-group${templateError ? ' govuk-form-group--error' : ''}">
            <fieldset class="govuk-fieldset"${templateError ? html` aria-describedby="template-error"` : ''}>
              <legend class="govuk-fieldset__legend govuk-fieldset__legend--m">
                Which template do you want to start from?
              </legend>
              ${templateError ? errorMessage('template', templateError.text) : ''}
              <div class="govuk-radios" data-module="govuk-radios">${templates.map(({ name, title, screens, viewer }, index) => {
                const id = index === 0 ? 'template' : `template-${name}`
                return html`
                <div class="govuk-radios__item">
                  <input class="govuk-radios__input" id="${id}" name="template" type="radio" value="${name}" aria-describedby="${id}-hint"${fields.template === name ? html` checked` : ''}>
                  <label class="govuk-label govuk-radios__label" for="${id}">
                    ${title}
                  </label>
                  <div id="${id}-hint" class="govuk-hint govuk-radios__hint">${screens} ${screens === 1 ? 'screen' : 'screens'}. <a class="govuk-link" href="${viewer}" target="_blank" rel="noreferrer noopener">Try it (opens in new tab)</a></div>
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
    <p class="govuk-body">We will not show it again. It is in <a class="govuk-link" href="/account/agents">links for your agents</a>, as ${title}. If it leaks, or you lose it, withdraw it there.</p>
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
      ? html`<p class="govuk-body">It will leave your prototypes, and your agent will not be able to change it. If you need it back, ask whoever runs this site.</p>
        <p class="govuk-body">The chat on its Build page will be deleted for good.</p>`
      : html`<p class="govuk-body">It will leave ${found.madeBy}'s prototypes, and their agent will not be able to change it. You can restore it from all prototypes, but not the chat on its Build page, which will be deleted for good.</p>`}
    <form method="post" action="/account/prototypes/${found.id}/delete" novalidate>
      <div class="govuk-button-group">
        <button type="submit" class="govuk-button govuk-button--warning" data-module="govuk-button">Yes, delete it</button>
        <a class="govuk-link" href="/account/prototypes/${found.id}">No, keep it</a>
      </div>
    </form>`))

  return async function handle(request, designer) {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost')
    const method = request.method === 'HEAD' ? 'GET' : request.method
    // An admin's.
    if (pathname === '/account/all-prototypes/') {
      if (method !== 'GET') return onlyMethods('GET')
      const all = allPrototypes(designer)
      if (all.notFound) return admins.notFound()
      return allPage(all, { deleted: searchParams.get('deleted'), restored: searchParams.get('restored') })
    }
    const restoring = /^\/account\/all-prototypes\/([^/]+)\/restore$/.exec(pathname)
    if (restoring) {
      if (method !== 'POST') return onlyMethods('POST')
      request.resume()
      const result = restorePrototype(designer, restoring[1])
      if (result.notFound) return admins.notFound()
      return goTo(`/account/all-prototypes/?restored=${result.restored}`)
    }

    if (pathname === '/account/prototypes/') {
      if (method !== 'GET') return onlyMethods('GET')
      return listPage(designer, searchParams.get('deleted'))
    }

    if (pathname === '/account/prototypes/new') {
      if (method !== 'GET' && method !== 'POST') return onlyMethods('GET', 'POST')
      if (method === 'GET') return startForm(200)
      const form = await readForm(request)
      if (form.refused) return form.refused
      const fields = { template: form.fields.get('template') ?? '', title: form.fields.get('title') ?? '' }
      const result = startPrototype(designer, fields)
      if (result.errors) return startForm(422, { fields, errors: result.errors })
      // Without a token, there's no link to show: the agent's on its Build page.
      return result.started.token === undefined ? goTo(`/build/${result.started.id}`) : started(result.started)
    }

    // The prototype's page; inviting people to it; withdrawing an invitation; deleting it; whether an agent has connected.
    const [, id, tail = '', invitation] = /^\/account\/prototypes\/([^/]+)(\/invitations|\/invitations\/([^/]+)\/withdraw|\/delete|\/agent)?$/.exec(pathname) ?? []
    if (!id) return notFound()
    const what = invitation ? 'withdraw' : tail.slice(1)
    const allowed = { '': ['GET'], invitations: ['POST'], withdraw: ['POST'], delete: ['GET', 'POST'], agent: ['GET'] }[what]
    if (!allowed.includes(method)) return onlyMethods(...allowed)

    const found = findPrototype(designer, id).found
    if (!found) {
      request.resume()
      return notFound()
    }

    if (!what) return prototypePage(200, designer, found, { withdrawn: searchParams.get('withdrawn'), made: searchParams.get('made') })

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
    const fields = { label: form.fields.get('label') ?? '' }
    const read = readInvitationForm(fields)
    if (read.errors) return prototypePage(422, designer, found, { fields, errors: read.errors })
    const made = invite(designer, id, read.asked)
    return goTo(`/account/prototypes/${id}?made=${made.invitation.id}`)
  }
}
