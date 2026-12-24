/**
 * Signs a request to AWS, with Signature Version 4, so AWS knows who sent
 * it, and that nobody changed it on the way. And signs what a browser may
 * upload to S3 by itself:
 * https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html
 *
 * Only what this site needs of it: a path that needs no escaping, no query,
 * and headers whose values have no spaces to tidy. tests/aws-signature.test.js
 * checks it against AWS's own examples.
 */
import { createHash, createHmac } from 'node:crypto'

const ALGORITHM = 'AWS4-HMAC-SHA256'

/** When it's signed, as AWS writes it: 2015-08-30T12:36:00.000Z is 20150830T123600Z. */
const timeOf = at => at.toISOString().replace(/[-:]|\.\d{3}/g, '')

const sha256 = text => createHash('sha256').update(text).digest('hex')
const hmac = (key, text) => createHmac('sha256', key).update(text).digest()

/** Where and when a signature is good for, and the signature of `text` for it. */
const scopeOf = (time, region, service) => `${time.slice(0, 8)}/${region}/${service}/aws4_request`
const sign = (text, secret, scope) => hmac(scope.split('/').reduce(hmac, `AWS4${secret}`), text).toString('hex')

/**
 * The headers to send a request with: those given, with when it was signed,
 * the token of the credentials it's signed with, if they have one, and the
 * signature. The request is `{ method, host, path, headers, body }`, its
 * headers' names in lower case. `host` is signed too, and fetch sends it.
 * `credentials` are `{ id, secret, token }`, and `at` is the time, a Date.
 */
export function signedHeaders({ method, host, path, headers, body }, { id, secret, token }, { region, service, at }) {
  if (!/^[\w\-.~/]+$/.test(path)) throw new Error('A path to sign can\'t have anything in it that needs escaping')
  const time = timeOf(at)
  const all = { ...headers, 'x-amz-date': time, ...(token ? { 'x-amz-security-token': token } : {}) }

  const signing = Object.entries({ ...all, host }).sort(([a], [b]) => a < b ? -1 : 1)
  const names = signing.map(([name]) => name).join(';')
  // The empty line is the query, which there never is.
  const request = [method, path, '', ...signing.map(([name, value]) => `${name}:${value}`), '', names, sha256(body)].join('\n')

  const scope = scopeOf(time, region, service)
  const toSign = [ALGORITHM, time, scope, sha256(request)].join('\n')
  const signature = sign(toSign, secret, scope)
  return { ...all, authorization: `${ALGORITHM} Credential=${id}/${scope}, SignedHeaders=${names}, Signature=${signature}` }
}

/**
 * The fields of a form that lets a browser with no credentials upload one
 * file, itself, to one S3 bucket, as S3's POST takes it:
 * https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-HTTPPOSTConstructPolicy.html
 *
 * What it may upload is in its policy, which is signed, so S3 refuses
 * anything else: only as `key`, only of `type`, of 1 to `most` bytes, and only
 * until `until`, a Date. It acts with the rights of the credentials it's
 * signed with, and stops working when they do.
 */
export function signedUpload({ bucket, key, type, most, until }, { id, secret, token }, { region, at }) {
  const time = timeOf(at)
  const scope = scopeOf(time, region, 's3')
  const fields = {
    key,
    'Content-Type': type,
    'x-amz-algorithm': ALGORITHM,
    'x-amz-credential': `${id}/${scope}`,
    'x-amz-date': time,
    ...(token ? { 'x-amz-security-token': token } : {}),
  }
  const conditions = [{ bucket }, ...Object.entries(fields).map(([name, value]) => ({ [name]: value })), ['content-length-range', 1, most]]
  const policy = Buffer.from(JSON.stringify({ expiration: until.toISOString(), conditions })).toString('base64')
  return { ...fields, policy, 'x-amz-signature': signedPolicy(policy, secret, { region, at }) }
}

/** The signature of a policy for S3's POST, itself in base 64. */
export function signedPolicy(policy, secret, { region, at }) {
  return sign(policy, secret, scopeOf(timeOf(at), region, 's3'))
}
