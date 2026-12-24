// A fake of the private S3 bucket images for the chat are kept in: a
// node:http server that takes an upload only as its presigned policy allows,
// and gives or deletes an image only to a request signed by the server. It
// has never been compared with the real one: it's written from AWS's
// documentation,
// https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-HTTPPOSTConstructPolicy.html
// https://docs.aws.amazon.com/AmazonS3/latest/developerguide/RESTObjectPOST.html
// https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html
//
// It checks a policy's signature with code of its own, not the server's.
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { signedHeaders } from '../../src/adapters/aws-signature.js'
import { ID, SECRET, TOKEN } from './model.js'

export const BUCKET = 'images-for-tests-only'
const REGION = 'eu-west-2'

/** The settings that have the server keep images in this fake, `bucket`. */
export const bucketSettings = bucket => ({ IMAGE_BUCKET: BUCKET, IMAGE_TEST_URL: bucket.url })

/**
 * Starts the fake. Returns its address, `url`; `kept`, a map of what's in it,
 * by key, each `{ bytes, type, at }`; `asked`, each request, as its method and
 * key; `refused`, why it refused each it did; `origin`, the site's address,
 * the only one whose pages may upload to it; `ahead`, how far ahead its clock
 * is, in milliseconds; `fails`, a status to answer everything with; and
 * `waits`, a promise to wait for before giving an image, only the one whose id
 * is `waitsFor`, if it's set; and `holds`, one to wait for before saying it's
 * kept an upload.
 */
export async function startBucket() {
  const bucket = { kept: new Map(), asked: [], refused: [], origin: undefined, ahead: 0, fails: undefined, waits: undefined, waitsFor: undefined, holds: undefined, stop: () => { server.closeAllConnections(); server.close() } }
  const now = () => Date.now() + bucket.ahead
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    // Only a page on the site may read an answer.
    const cors = request.method === 'POST' && request.headers.origin === bucket.origin ? { 'Access-Control-Allow-Origin': bucket.origin, Vary: 'Origin' } : {}
    const refuse = (status, code, why) => {
      bucket.refused.push(why)
      response.writeHead(status, { 'Content-Type': 'application/xml', ...cors })
      response.end(`<Error><Code>${code}</Code><Message>${why}</Message></Error>`)
    }
    const key = request.url.slice(1)
    if (bucket.fails) return refuse(bucket.fails, 'InternalError', 'told to fail')

    if (request.method === 'POST' && request.url === '/') {
      const read = fieldsOf(request.headers['content-type'], body)
      bucket.asked.push(`POST ${read.fields?.get('key')}`)
      const why = read.why ?? refusal(read, now())
      if (why) return refuse(why.startsWith('EntityToo') ? 400 : 403, why.split(':')[0], why)
      bucket.kept.set(read.fields.get('key'), { bytes: read.file, type: read.fields.get('Content-Type'), at: now() })
      await bucket.holds
      response.writeHead(204, cors)
      return response.end()
    }

    bucket.asked.push(`${request.method} ${key}`)
    if (!['GET', 'DELETE'].includes(request.method)) return refuse(405, 'MethodNotAllowed', request.method)
    if (!isSigned(request)) return refuse(403, 'SignatureDoesNotMatch', 'the wrong signature')
    if (request.method === 'DELETE') {
      bucket.kept.delete(key)
      response.writeHead(204)
      return response.end()
    }
    if (key.endsWith(bucket.waitsFor ?? '')) await bucket.waits
    const found = bucket.kept.get(key)
    // The server may not list what's in the bucket, so S3 won't say it isn't there.
    if (!found) return refuse(403, 'AccessDenied', 'nothing by that key')
    response.writeHead(200, { 'Content-Type': found.type, 'Content-Length': found.bytes.length, 'Last-Modified': new Date(found.at).toUTCString() })
    response.end(found.bytes)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  bucket.url = `http://127.0.0.1:${server.address().port}`
  return bucket
}

/** What a form, multipart/form-data, has in it: its fields, in a Map, and its file, last. */
function fieldsOf(type, body) {
  const boundary = /^multipart\/form-data; boundary=(.+)$/.exec(type ?? '')?.[1]
  if (!boundary) return { why: 'MalformedPOSTRequest: not multipart/form-data' }
  const fields = new Map()
  const text = body.toString('latin1')
  const parts = text.split(`--${boundary}`).slice(1, -1).map(part => part.slice(2, -2))
  for (const [index, part] of parts.entries()) {
    const start = part.indexOf('\r\n\r\n') + 4
    const name = /name="([^"]+)"/.exec(part.slice(0, start))?.[1]
    if (name === 'file') return index === parts.length - 1 ? { fields, file: Buffer.from(part.slice(start), 'latin1') } : { why: 'InvalidArgument: file must be last' }
    fields.set(name, part.slice(start))
  }
  return { why: 'InvalidArgument: no file' }
}

/** Why a form's policy doesn't allow what it sends, or undefined if it does. */
function refusal({ fields, file }, now) {
  const hmac = (key, text) => createHmac('sha256', key).update(text).digest()
  const [id, day, ...scope] = fields.get('x-amz-credential')?.split('/') ?? []
  if (id !== ID || scope.join('/') !== `${REGION}/s3/aws4_request`) return 'InvalidAccessKeyId: the wrong credential'
  if (fields.get('x-amz-algorithm') !== 'AWS4-HMAC-SHA256' || fields.get('x-amz-security-token') !== TOKEN) return 'InvalidToken: the wrong algorithm or token'
  const key = hmac(hmac(hmac(hmac(`AWS4${SECRET}`, day), REGION), 's3'), 'aws4_request')
  if (hmac(key, fields.get('policy') ?? '').toString('hex') !== fields.get('x-amz-signature')) return 'SignatureDoesNotMatch: the wrong signature'

  const { expiration, conditions } = JSON.parse(Buffer.from(fields.get('policy'), 'base64').toString('utf8'))
  if (!(now < Date.parse(expiration))) return 'AccessDenied: Invalid according to Policy: Policy expired.'
  const covered = new Set(['policy', 'x-amz-signature'])
  let sized = false
  for (const condition of conditions) {
    if (Array.isArray(condition)) {
      const [kind, least, most] = condition
      if (kind !== 'content-length-range') return `AccessDenied: a condition this fake doesn't know, ${kind}`
      if (file.length < least) return 'EntityTooSmall: Your proposed upload is smaller than the minimum allowed size'
      if (file.length > most) return 'EntityTooLarge: Your proposed upload exceeds the maximum allowed size'
      sized = true
      continue
    }
    const [[name, value]] = Object.entries(condition)
    covered.add(name.toLowerCase())
    const given = name === 'bucket' ? BUCKET : [...fields].find(([field]) => field.toLowerCase() === name.toLowerCase())?.[1]
    if (given !== value) return `AccessDenied: Invalid according to Policy: Policy Condition failed: ["eq", "$${name}", "${value}"]`
  }
  const extra = [...fields.keys()].find(name => !covered.has(name.toLowerCase()))
  if (extra) return `AccessDenied: Invalid according to Policy: Extra input fields: ${extra}`
  // S3 would take one without. This site never should.
  return sized ? undefined : 'AccessDenied: no content-length-range'
}

/** Whether a request to read or delete an image is signed, just now, by the server's credentials. */
function isSigned({ method, url, headers }) {
  const at = headers['x-amz-date']?.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z')
  if (!(Math.abs(Date.now() - Date.parse(at)) < 5 * 60 * 1000) || headers['x-amz-security-token'] !== TOKEN) return false
  if (!headers['x-amz-content-sha256']) return false
  const signed = signedHeaders({ method, host: headers.host, path: url, headers: { 'x-amz-content-sha256': headers['x-amz-content-sha256'] }, body: '' }, { id: ID, secret: SECRET, token: TOKEN }, { region: REGION, service: 's3', at: new Date(at) })
  return signed.authorization === headers.authorization
}

/** Uploads `file` to where `ticket`, `{ url, fields }`, says, as the page does from `origin`. `more` changes the fields. Returns the answer. */
export function upload({ url, fields }, file, { origin, more = {} } = {}) {
  const form = new FormData()
  for (const [name, value] of Object.entries({ ...fields, ...more })) form.append(name, value)
  form.append('file', new Blob([file]))
  return fetch(url, { method: 'POST', body: form, headers: origin ? { Origin: origin } : {} })
}
