/**
 * Adding images to a message to the agent, on the Build page: GOV.UK's file
 * upload, under the box, with a list of what's been chosen, each with a
 * button to take it out.
 *
 * Each image is drawn again as it's chosen, on a canvas, no bigger than the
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

/**
 * The control, for the prototype `id`: `element`, hidden until the server
 * says images can be added; `upload()`, which sends each image chosen, and
 * resolves to their ids, or to undefined, having said what's wrong;
 * `again()`, which has them all uploaded again the next time; `clear()`,
 * which takes them all out, once they've been sent; and `drop()`, which does
 * too, as an admin has turned images off, and resolves to words saying so, or
 * to undefined if there were none. `make` makes an element,
 * as build.js does.
 */
export function createImages(document, { id, make }) {
  const element = make('div', 'govuk-form-group viewer-build__images')
  element.hidden = true
  const label = make('label', 'govuk-label viewer-build__images-label', 'Add images')
  label.htmlFor = 'viewer-build-images'
  const hint = make('div', 'govuk-hint viewer-build__images-hint', `PNG or JPEG, up to ${MAX_IMAGES}. Do not add screenshots with real people’s details.`)
  hint.id = 'viewer-build-images-hint'
  const problem = make('p', 'govuk-error-message viewer-build__error')
  problem.id = 'viewer-build-images-error'
  problem.setAttribute('role', 'alert')
  problem.hidden = true
  const input = make('input', 'govuk-file-upload viewer-build__choose')
  Object.assign(input, { type: 'file', id: 'viewer-build-images', accept: IMAGE_TYPES.join(','), multiple: true })
  const list = make('ul', 'govuk-list viewer-build__chosen')
  list.setAttribute('aria-label', 'Images to send')
  list.hidden = true
  const status = make('p', 'govuk-visually-hidden')
  status.setAttribute('role', 'status')
  element.append(label, hint, problem, input, list, status)

  // Each `{ item, blob, uploaded }`, `uploaded` being its id, once it's in the bucket.
  let chosen = []

  /** Says what's wrong, as GOV.UK's error message does, or nothing. */
  function wrong(text) {
    problem.replaceChildren(...(text === undefined ? [] : [make('span', 'govuk-visually-hidden', 'Error: '), text]))
    problem.hidden = text === undefined
    element.classList.toggle('govuk-form-group--error', text !== undefined)
    input.classList.toggle('govuk-file-upload--error', text !== undefined)
    input.setAttribute('aria-describedby', text === undefined ? hint.id : `${hint.id} ${problem.id}`)
  }
  wrong(undefined)

  function change(images) {
    chosen = images
    list.replaceChildren(...chosen.map(({ item }) => item))
    list.hidden = chosen.length === 0
  }

  /** An image chosen, in the list: a small picture of it, its file's name, and a button to take it out. */
  function add(name, { canvas, blob }) {
    const image = { blob, item: make('li', 'viewer-build__picked') }
    canvas.className = 'viewer-build__preview'
    canvas.setAttribute('aria-hidden', 'true')
    const remove = make('button', 'govuk-link viewer-build__remove', 'Remove')
    remove.type = 'button'
    remove.append(make('span', 'govuk-visually-hidden', ` ${name}`))
    remove.addEventListener('click', () => {
      change(chosen.filter(other => other !== image))
      wrong(undefined)
      status.textContent = `${name} removed`
      input.focus()
    })
    image.item.append(canvas, make('span', 'viewer-build__file', name), remove)
    change([...chosen, image])
  }

  // One choice at a time, so images are never more than there may be.
  let adding = Promise.resolve()
  input.addEventListener('change', () => {
    const files = [...input.files]
    // So the same file can be chosen again, once it's been taken out.
    input.value = ''
    adding = adding.then(async () => {
      wrong(undefined)
      for (const file of files) {
        if (chosen.length === MAX_IMAGES) return wrong(`You can only add up to ${MAX_IMAGES} images to a message`)
        try {
          add(file.name, await redrawn(document, file))
          status.textContent = `${file.name} added`
        } catch (error) {
          return wrong(error instanceof Wrong ? error.message : 'The selected file could not be opened. Choose another')
        }
      }
    })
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
    element,
    async upload() {
      await adding
      wrong(undefined)
      const sending = chosen
      try {
        for (const image of sending) image.uploaded ??= await send(image.blob)
        return sending.map(({ uploaded }) => uploaded)
      } catch (error) {
        // Hidden, they've been turned off as these were sent, which drop() says.
        if (!element.hidden) wrong(error instanceof Wrong ? error.message : 'Your images could not be sent. Check your connection, then try again.')
        return undefined
      }
    },
    again() {
      for (const image of chosen) image.uploaded = undefined
    },
    clear: () => change([]),
    async drop() {
      await adding
      const any = chosen.length > 0
      change([])
      wrong(undefined)
      status.textContent = ''
      return any ? 'Images have been turned off for everyone on this site. The ones you chose have been taken out, so you can send your message without them.' : undefined
    },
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
