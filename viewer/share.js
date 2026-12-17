/**
 * Sharing, on the Build page: a Share button, beside the notes', that opens
 * a small pop-up, where the designer gets the link to their prototype, and
 * copies it.
 *
 * The link belongs to the prototype, so it's the same each time:
 * /build/<id>/invitations (src/adapters/build.js) gives the prototype's
 * newest live invitation whose link can be shown, and makes one, with no
 * label, only if it has none, as the account's form to invite people makes
 * one. Each is listed, with its link, and can be withdrawn, on the
 * prototype's page in the account, which the pop-up links to.
 *
 * The pop-up is the browser's own popover, so Escape, or pressing outside
 * it, closes it, and it's above everything else on the page.
 *
 * `actions` is where the button goes, with the notes'. `id` is the
 * prototype's. `clipboard` is the browser's, or undefined where there's
 * none, as over HTTP: then the link is there to select and copy by hand.
 */
export function createShare(document, { actions, id, clipboard }) {
  const make = (name, className, text) => {
    const element = document.createElement(name)
    if (className) element.className = className
    if (text !== undefined) element.textContent = text
    return element
  }

  const pop = make('div', 'viewer-share')
  pop.id = 'viewer-share'
  pop.popover = 'auto'
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-labelledby', 'viewer-share-title')

  const toggle = make('button', 'govuk-button govuk-button--secondary viewer-share-toggle', 'Share')
  toggle.type = 'button'
  toggle.setAttribute('popovertarget', pop.id)

  const title = make('h2', 'govuk-heading-m viewer-share__title', 'Share this prototype')
  title.id = 'viewer-share-title'
  const about = make('p', 'govuk-body viewer-share__about', 'Anyone with the link can see the latest saved version, without an account.')
  const create = make('button', 'govuk-button viewer-share__button', 'Get link')
  create.type = 'button'

  const label = make('label', 'govuk-label govuk-label--s viewer-share__label', 'Link')
  label.htmlFor = 'viewer-share-link'
  const field = make('input', 'govuk-input viewer-share__link')
  field.id = 'viewer-share-link'
  field.type = 'text'
  field.readOnly = true
  const copy = make('button', 'govuk-button govuk-button--secondary viewer-share__button', 'Copy link')
  copy.type = 'button'
  const made = make('div', 'govuk-form-group viewer-share__made')
  made.append(label, field, ...(clipboard ? [copy] : []))
  made.hidden = true

  const said = make('p', 'govuk-body viewer-share__said')
  said.setAttribute('role', 'status')
  const manage = make('a', 'govuk-link govuk-body viewer-share__manage', 'See and withdraw links in your account')
  manage.href = `/account/prototypes/${id}`

  pop.append(title, about, create, made, said, manage)
  actions.prepend(toggle)
  document.body.append(pop)

  create.addEventListener('click', async () => {
    create.disabled = true
    said.textContent = ''
    try {
      const response = await fetch(`/build/${id}/invitations`, { method: 'POST' })
      if (!response.ok) throw new Error(`Answered ${response.status}`)
      const { url } = await response.json()
      field.value = url
      create.hidden = true
      made.hidden = false
      if (clipboard) copy.focus()
      else field.select()
    } catch {
      said.textContent = 'The link could not be shown. Check your connection, then try again.'
    } finally {
      create.disabled = false
    }
  })

  copy.addEventListener('click', async () => {
    try {
      await clipboard.writeText(field.value)
      said.textContent = 'Link copied'
    } catch {
      said.textContent = 'The link could not be copied. Select it, then copy it.'
    }
  })

  // Opened again, it says nothing of last time's copying.
  pop.addEventListener('toggle', event => {
    if (event.newState === 'open') said.textContent = ''
  })
}
