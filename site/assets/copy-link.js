// The buttons to copy a new link for an agent, or the command to connect
// one, on the page that shows them, once, in your account: one for each
// field marked `data-copy`. Without a script, or a clipboard to copy to, each
// is there to select and copy by hand, so the buttons are made only when
// they will work.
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
  field.closest('.govuk-form-group').after(button, said)
}
