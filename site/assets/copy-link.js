// The buttons to copy a link, or the command to connect an agent: one for
// each field marked `data-copy`, after it, or first in the group of buttons
// that follows it, if one does. There may be several on a page, as
// on a prototype's, with a link for each of its invitations: each button
// copies its own field's, and says so by it. A field's `data-copy-context`
// names it to a screen reader, in the button, as "Copy link for the
// invitation with the note Research". Without a script, or a clipboard to copy
// to, each is there to select and copy by hand, so the buttons are made only
// when they will work.
const WORDS = {
  link: { copy: 'Copy link', copied: 'Link copied', failed: 'The link could not be copied. Select it, then copy it.' },
  command: { copy: 'Copy command', copied: 'Command copied', failed: 'The command could not be copied. Select it, then copy it.' },
}

for (const field of navigator.clipboard ? document.querySelectorAll('textarea[data-copy]') : []) {
  const words = WORDS[field.id] ?? WORDS.link
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'govuk-button govuk-button--secondary'
  button.textContent = words.copy
  if (field.dataset.copyContext) {
    const hidden = document.createElement('span')
    hidden.className = 'govuk-visually-hidden'
    hidden.textContent = ` ${field.dataset.copyContext}`
    button.append(hidden)
  }
  const said = document.createElement('p')
  said.className = 'govuk-body'
  said.setAttribute('role', 'status')
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(field.value)
      said.textContent = words.copied
    } catch {
      said.textContent = words.failed
    }
  })
  const group = field.closest('.govuk-form-group')
  const buttons = group.nextElementSibling?.matches('.govuk-button-group') ? group.nextElementSibling : undefined
  if (buttons) {
    buttons.prepend(button)
    buttons.after(said)
  } else {
    group.after(button, said)
  }
}
