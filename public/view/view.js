// Stands in for the viewer until it's served here: loads the prototype from
// where the viewer will, ../prototypes/<id>.json, and lists its screens. What
// it shows is the designer's, so it's only ever set as text.
const id = new URLSearchParams(location.search).get('prototype') ?? ''
const status = document.getElementById('status')

const response = /^[a-z][a-z0-9-]*$/.test(id) ? await fetch(`../prototypes/${id}.json`) : undefined
if (!response?.ok) {
  status.textContent = "There's no prototype here you've been invited to see."
} else {
  const prototype = await response.json()
  document.getElementById('title').textContent = typeof prototype.title === 'string' ? prototype.title : id
  document.title = `${document.getElementById('title').textContent} – GOV.UK app prototyping system`
  const screens = Object.keys(prototype.screens ?? {})
  status.textContent = `It starts on "${prototype.start}", and has ${screens.length} screens.`
  for (const screen of screens) {
    const item = document.createElement('li')
    item.textContent = screen
    document.getElementById('screens').append(item)
  }
}
