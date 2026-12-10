// The button to copy a new link for an agent, on the page that shows it,
// once, in your account. Without a script, or a clipboard to copy to, the
// link is there to select and copy by hand, so the button is made only when
// it will work.
const field = document.getElementById('link')

if (field && navigator.clipboard) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'govuk-button govuk-button--secondary'
  button.textContent = 'Copy link'
  const said = document.createElement('p')
  said.className = 'govuk-body'
  said.setAttribute('role', 'status')
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(field.value)
      said.textContent = 'Link copied'
    } catch {
      said.textContent = 'The link could not be copied. Select it, then copy it.'
    }
  })
  field.closest('.govuk-form-group').after(button, said)
}
