/**
 * Adding images to a message to the agent, on the Build page, as other AI
 * chats do it: a small button in the box, or pasting or dropping one there.
 * Those added are small pictures along the top of the box, each with a button
 * in its corner to take it out.
 *
 * Each image is drawn again as it's added, on a canvas, no bigger than the
 * model uses (image.js). So what's sent is only its picture: nothing a phone
 * or camera keeps with one, such as where it was taken. The server never
 * relies on that, as it happens here.
 *
 * Nothing's sent until the message is. Then, for each, the server is asked
 * to let this page upload it, and it goes straight to the bucket images are
 * kept in, which is the one other address this page may connect to. The
 * message names them by the ids the server gave.
 */
import { IMAGE_TYPES, MAX_IMAGES, MAX_IMAGE_BYTES, MIN_EDGE, fitted } from './image.js'

/** How well a JPEG is drawn, from 0 to 1, each tried until one's small enough. */
const QUALITIES = [0.9, 0.75, 0.6, 0.4, 0.2]

/** Beside any images, as they're the likeliest way for real personal data to get in. */
const WARNING = 'Do not add screenshots with real people’s details.'
const TURNED_OFF = 'Images have been turned off for everyone on this site, so yours have been removed.'

/** What's wrong, in words to show. */
class Wrong extends Error {}

const blobOf = (canvas, type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality))

/**
 * `file`, an image the designer chose, drawn again: `{ canvas, blob }`. A PNG
 * stays one, which keeps words sharp, unless it would be too many bytes. A
 * JPEG, such as a photo, stays one too: as a PNG it would be far bigger, and
 * slow to make.
 */
async function redrawn(document, file) {
  if (!IMAGE_TYPES.includes(file.type)) throw new Wrong('The selected file must be a PNG or JPEG')
  const picture = await createImageBitmap(file).catch(() => { throw new Wrong('The selected file could not be opened. Choose another') })
  const { width, height } = fitted(picture.width, picture.height)
  if (Math.min(width, height) < MIN_EDGE) throw new Wrong('The selected file is too small to see. Choose a bigger image')
  const canvas = document.createElement('canvas')
  Object.assign(canvas, { width, height })
  const context = canvas.getContext('2d')
  context.imageSmoothingQuality = 'high'
  context.drawImage(picture, 0, 0, width, height)
  picture.close()
  let blob = file.type === 'image/png' ? await blobOf(canvas, 'image/png') : undefined
  if (!(blob?.size <= MAX_IMAGE_BYTES)) {
    // A JPEG has nothing see-through: what is would come out black.
    context.globalCompositeOperation = 'destination-over'
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    for (const quality of QUALITIES) {
      blob = await blobOf(canvas, 'image/jpeg', quality)
      if (blob.size <= MAX_IMAGE_BYTES) break
    }
  }
  if (blob.size > MAX_IMAGE_BYTES) throw new Wrong('The selected file is too big. Choose a smaller image')
  return { canvas, blob }
}

/** An icon of straight lines, `path`, in the colour of the words around it. */
function drawIcon(document, path) {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  icon.setAttribute('viewBox', '0 0 20 20')
  icon.setAttribute('aria-hidden', 'true')
  const lines = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  for (const [name, value] of Object.entries({ d: path, stroke: 'currentColor', 'stroke-width': 2 })) lines.setAttribute(name, value)
  icon.append(lines)
  return icon
}

/**
 * Whether what's pasted is only files. Words copied from a document or a
 * spreadsheet can come with a picture of them, and are pasted as words. A
 * file copied from a folder can come with its name, or where it is.
 */
function isOnlyFiles(data) {
  const names = [...data.files].map(({ name }) => name)
  const lines = data.getData('text/plain').split(/[\r\n]+/).filter(line => line !== '')
  return names.length > 0 && lines.every(line => names.some(name => line.endsWith(name) || name.startsWith(`${line}.`)))
}

/**
 * What adds images, for the prototype `id`, to `field`, the box as a whole,
 * around `box`, the text. `make` makes an element, and `wrong(text)` says
 * what's wrong, or nothing, as build.js does.
 *
 * Returns what build.js puts in the box: `list`, the images added; `note`,
 * the warning beside them; and `button`; and, for outside it, `hidden`. And
 * `allow(may)`, whether images may be added, which they may not until it says
 * so, and which takes out any there are once they may not; `upload()`, which
 * sends each image, and resolves to their ids, or to undefined, having said
 * what's wrong; `again()`, which has them all uploaded again the next time;
 * and `clear()`, which takes out those that have been sent.
 */
export function createImages(document, { id, make, field, box, wrong }) {
  const input = make('input')
  Object.assign(input, { type: 'file', id: 'viewer-build-images', accept: IMAGE_TYPES.join(','), multiple: true, hidden: true })
  const button = make('button', 'viewer-build__add')
  button.type = 'button'
  button.hidden = true
  // Its name, which is its tooltip too.
  button.append(drawIcon(document, 'M10 3v14M3 10h14'), make('span', 'viewer-build__tip', 'Add images'))
  button.addEventListener('click', () => input.click())
  const list = make('ul', 'viewer-build__chosen')
  list.setAttribute('aria-label', 'Images to send')
  list.hidden = true
  // Always there, though empty, so what it comes to say is announced.
  const note = make('p', 'govuk-body-s viewer-build__note')
  note.id = 'viewer-build-note'
  note.setAttribute('role', 'status')
  const status = make('p', 'govuk-visually-hidden viewer-build__added')
  status.setAttribute('role', 'status')

  let allowed = false
  // Each `{ name, item, remove, blob, uploaded }`, `uploaded` being its id, once it's in the bucket.
  let chosen = []

  function change(images) {
    // Only what's changed, so a button in it keeps its focus.
    for (const image of chosen) if (!images.includes(image)) image.item.remove()
    for (const image of images) if (!chosen.includes(image)) list.append(image.item)
    chosen = images
    list.hidden = chosen.length === 0
    const says = chosen.length === 0 ? '' : WARNING
    if (note.textContent !== says) note.textContent = says
  }

  /** An image, in the box: a small picture of it, and a button to take it out. Returns its name, which no other there has: every screenshot pasted is image.png. */
  function add(file, { canvas, blob }) {
    let name = file.name
    for (let count = 2; chosen.some(other => other.name === name); count++) name = `${file.name} (${count})`
    canvas.className = 'viewer-build__preview'
    canvas.setAttribute('aria-hidden', 'true')
    const remove = make('button', 'viewer-build__remove')
    remove.type = 'button'
    remove.append(drawIcon(document, 'M5 5l10 10M15 5L5 15'), make('span', 'govuk-visually-hidden', `Remove ${name}`))
    const image = { name, blob, remove, item: make('li', 'viewer-build__picked') }
    remove.addEventListener('click', () => {
      const at = chosen.indexOf(image)
      change(chosen.filter(other => other !== image))
      wrong(undefined)
      status.textContent = `${name} removed`
      // The one that's taken its place, or the last, or, with none left, the text.
      const next = chosen[at] ?? chosen.at(-1)
      if (next) next.remove.focus()
      else box.focus()
    })
    image.item.append(canvas, remove)
    change([...chosen, image])
    return name
  }

  // Some at a time, so images are never more than there may be.
  let adding = Promise.resolve()
  function addAll(files) {
    adding = adding.then(async () => {
      wrong(undefined)
      const added = []
      let problem
      for (const file of files) {
        if (chosen.length === MAX_IMAGES) {
          problem = `You can only add up to ${MAX_IMAGES} images to a message`
          break
        }
        try {
          const image = await redrawn(document, file)
          // They may have been turned off since.
          if (!allowed) return
          added.push(add(file, image))
        } catch (error) {
          problem = error instanceof Wrong ? error.message : 'The selected file could not be opened. Choose another'
          break
        }
      }
      if (added.length > 0) status.textContent = `${added.join(', ')} added`
      if (problem) wrong(problem)
    })
  }

  input.addEventListener('change', () => {
    const files = [...input.files]
    // So the same file can be chosen again, once it's been taken out.
    input.value = ''
    addAll(files)
  })
  field.addEventListener('paste', event => {
    if (!allowed || !isOnlyFiles(event.clipboardData)) return
    event.preventDefault()
    addAll([...event.clipboardData.files])
  })
  // Files dragged over the box can be dropped on it. Words dragged still go in the text.
  const dropping = is => field.classList.toggle('viewer-build__field--dropping', is)
  const hasFiles = event => allowed && event.dataTransfer.types.includes('Files')
  for (const type of ['dragenter', 'dragover']) {
    field.addEventListener(type, event => {
      if (!hasFiles(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      dropping(true)
    })
  }
  field.addEventListener('dragleave', event => {
    if (!field.contains(event.relatedTarget)) dropping(false)
  })
  field.addEventListener('drop', event => {
    dropping(false)
    if (!hasFiles(event)) return
    event.preventDefault()
    addAll([...event.dataTransfer.files])
  })

  /** Uploads one image, straight to the bucket, as the server allows. Returns its id. */
  async function send(blob) {
    const response = await fetch(`/build/${id}/images`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: blob.type }),
    })
    const { id: image, url, fields, errors } = await response.json()
    if (!response.ok) throw new Wrong(errors.join('. '))
    const form = new FormData()
    for (const [name, value] of Object.entries(fields)) form.append(name, value)
    // Last: S3 reads nothing after it.
    form.append('file', blob)
    const sent = await fetch(url, { method: 'POST', body: form })
    if (!sent.ok) throw new Error(`The bucket answered ${sent.status}`)
    return image
  }

  return {
    list,
    note,
    button,
    hidden: [input, status],
    allow(may) {
      if (may === allowed) return
      allowed = may
      const had = chosen.length > 0
      const focused = button.contains(document.activeElement) || list.contains(document.activeElement)
      button.hidden = !may
      dropping(false)
      change([])
      if (had) {
        wrong(undefined)
        note.textContent = TURNED_OFF
        status.textContent = ''
      }
      if (focused) box.focus()
    },
    async upload() {
      await adding
      wrong(undefined)
      const sending = chosen
      try {
        for (const image of sending) image.uploaded ??= await send(image.blob)
        // Turned off as they went, so the message isn't sent without them.
        if (sending.length > 0 && !allowed) return undefined
        // Without any taken out as they went, or added since.
        return chosen.flatMap(({ uploaded }) => uploaded ?? [])
      } catch (error) {
        // Turned off as they went, which the note already says.
        if (allowed) wrong(error instanceof Wrong ? error.message : 'Your images could not be sent. Check your connection, then try again.')
        return undefined
      }
    },
    again() {
      for (const image of chosen) image.uploaded = undefined
    },
    clear: () => change(chosen.filter(({ uploaded }) => uploaded === undefined)),
  }
}

/**
 * The images in a message, `ids`, drawn from this site's own addresses, each
 * a link to it, whole. `whose` says who added them. One that's gone says so.
 */
export function drawImages(id, ids, { make, whose }) {
  const pictures = make('div', 'viewer-build__pictures')
  for (const [index, image] of ids.entries()) {
    const address = `/build/${id}/images/${image}`
    const link = make('a', 'govuk-link viewer-build__picture')
    Object.assign(link, { href: address, target: '_blank', rel: 'noopener noreferrer' })
    const picture = make('img')
    picture.alt = `Image ${ids.length > 1 ? `${index + 1} of ${ids.length} ` : ''}${whose}`
    picture.addEventListener('error', async () => {
      const answer = await fetch(address, { cache: 'no-store' }).catch(() => undefined)
      link.replaceWith(make('p', 'viewer-build__gone', answer?.status === 404 ? 'This image is no longer kept.' : 'This image could not be shown. Reload the page to try again.'))
    })
    picture.src = address
    link.append(picture, make('span', 'govuk-visually-hidden', ' (opens in new tab)'))
    pictures.append(link)
  }
  return pictures
}
