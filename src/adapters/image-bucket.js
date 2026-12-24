/**
 * The private S3 bucket that images for the chat are kept in, for a day
 * (infra/images.tf). The browser uploads each one straight to it, with a form
 * the server signs, and only the server reads or deletes one. There's never
 * an address anyone could read one from.
 *
 * Each is kept under its prototype's id and its own, so an image from one
 * prototype is never found under another.
 *
 * The server does it all as its ECS task's role, which may put, get and
 * delete these, and nothing else. It may not list them, so S3 answers 403,
 * not 404, for one that isn't there.
 *
 * What goes wrong is said without an image's id, or its address.
 */
import { MAX_IMAGE_BYTES } from '../../viewer/image.js'
import { MINUTES_TO_UPLOAD } from '../domain/image.js'
import { signedHeaders, signedUpload } from './aws-signature.js'

const REGION = 'eu-west-2'

/** How long to wait for S3, in milliseconds. */
const TIMEOUT = 10_000

/** The SHA-256 of nothing: what S3 must be told a request with no body has in it. */
const NOTHING = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

const keyOf = (prototype, image) => `images/${prototype}/${image}`

/**
 * The bucket called `bucket`. `credentials()` resolves to what to sign with
 * (task-credentials.js). `url` is only for tests. Its `address` is the only
 * one, besides this site's, that the Build page may connect to.
 */
export function imageBucket({ bucket, credentials, url }) {
  // It goes in the Build page's policy, so it can be nothing but a name.
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('IMAGE_BUCKET must be a bucket\'s name: 3 to 63 lower-case letters, digits and hyphens')
  const address = url ?? `https://${bucket}.s3.${REGION}.amazonaws.com`
  const { host } = new URL(address)

  /** Asks S3 about one image. Resolves to its answer, or to `{ failed }`, what to log. */
  async function ask(method, prototype, image) {
    const signing = await credentials()
    if (!signing) return { failed: 'no credentials from the task\'s role' }
    const path = `/${keyOf(prototype, image)}`
    const headers = signedHeaders({ method, host, path, headers: { 'x-amz-content-sha256': NOTHING }, body: '' }, signing, { region: REGION, service: 's3', at: new Date() })
    try {
      return await fetch(`${address}${path}`, { method, headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) })
    } catch (error) {
      return { failed: error.cause?.code ?? error.name }
    }
  }

  return {
    address,

    /** What the page needs to upload one image, itself: `{ url, fields }`, or undefined if there are no credentials. */
    async upload(prototype, image, type) {
      const signing = await credentials()
      if (!signing) return undefined
      const at = new Date()
      const until = new Date(at.getTime() + MINUTES_TO_UPLOAD * 60_000)
      return { url: `${address}/`, fields: signedUpload({ bucket, key: keyOf(prototype, image), type, most: MAX_IMAGE_BYTES, until }, signing, { region: REGION, at }) }
    },

    /**
     * Reads an image: `{ bytes, at }`, and when it was uploaded, an ISO 8601
     * time, or `{ gone: true }`, or `{ failed }`, what to log. No more is
     * read than one may be, whatever's there: more than that is as good as
     * gone.
     */
    async read(prototype, image) {
      const answer = await ask('GET', prototype, image)
      if (answer.failed) return answer
      if ([403, 404].includes(answer.status)) {
        await answer.body?.cancel()
        return { gone: true }
      }
      if (!answer.ok) {
        await answer.body?.cancel()
        return { failed: String(answer.status) }
      }
      const uploaded = Date.parse(answer.headers.get('last-modified'))
      const chunks = []
      let size = 0
      try {
        for await (const chunk of answer.body) {
          size += chunk.length
          // Leaving the loop stops the rest of it coming.
          if (size > MAX_IMAGE_BYTES) return { gone: true }
          chunks.push(chunk)
        }
      } catch (error) {
        return { failed: error.name }
      }
      return Number.isNaN(uploaded) ? { failed: 'no Last-Modified' } : { bytes: Buffer.concat(chunks), at: new Date(uploaded).toISOString() }
    },

    /** Deletes an image, if it's there. Resolves to undefined, or `{ failed }`, what to log. */
    async remove(prototype, image) {
      const answer = await ask('DELETE', prototype, image)
      if (answer.failed) return answer
      await answer.body?.cancel()
      return answer.ok ? undefined : { failed: String(answer.status) }
    },
  }
}
