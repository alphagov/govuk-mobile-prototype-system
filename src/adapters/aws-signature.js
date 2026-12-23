/**
 * Signs a request to AWS, with Signature Version 4, so AWS knows who sent
 * it, and that nobody changed it on the way:
 * https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html
 *
 * Only what this site needs of it: a path that needs no escaping, no query,
 * and headers whose values have no spaces to tidy. tests/aws-signature.test.js
 * checks it against AWS's own examples.
 */
import { createHash, createHmac } from 'node:crypto'

const ALGORITHM = 'AWS4-HMAC-SHA256'

const sha256 = text => createHash('sha256').update(text).digest('hex')
const hmac = (key, text) => createHmac('sha256', key).update(text).digest()

/**
 * The headers to send a request with: those given, with when it was signed,
 * the token of the credentials it's signed with, if they have one, and the
 * signature. The request is `{ method, host, path, headers, body }`, its
 * headers' names in lower case. `host` is signed too, and fetch sends it.
 * `credentials` are `{ id, secret, token }`, and `at` is the time, a Date.
 */
export function signedHeaders({ method, host, path, headers, body }, { id, secret, token }, { region, service, at }) {
  if (!/^[\w\-.~/]+$/.test(path)) throw new Error('A path to sign can\'t have anything in it that needs escaping')
  // 2015-08-30T12:36:00.000Z is written 20150830T123600Z.
  const time = at.toISOString().replace(/[-:]|\.\d{3}/g, '')
  const day = time.slice(0, 8)
  const all = { ...headers, 'x-amz-date': time, ...(token ? { 'x-amz-security-token': token } : {}) }

  const signing = Object.entries({ ...all, host }).sort(([a], [b]) => a < b ? -1 : 1)
  const names = signing.map(([name]) => name).join(';')
  // The empty line is the query, which there never is.
  const request = [method, path, '', ...signing.map(([name, value]) => `${name}:${value}`), '', names, sha256(body)].join('\n')

  const scope = `${day}/${region}/${service}/aws4_request`
  const toSign = [ALGORITHM, time, scope, sha256(request)].join('\n')
  const key = [day, region, service, 'aws4_request'].reduce(hmac, `AWS4${secret}`)
  const signature = hmac(key, toSign).toString('hex')
  return { ...all, authorization: `${ALGORITHM} Credential=${id}/${scope}, SignedHeaders=${names}, Signature=${signature}` }
}
