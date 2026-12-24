/**
 * The server's own credentials for AWS: those of its ECS task's role, so
 * there's no key for anyone to make, keep or lose. ECS gives them, for a few
 * hours at a time, at an address only the task can reach:
 * https://docs.aws.amazon.com/sdkref/latest/guide/feature-container-credentials.html
 *
 * They're held here, in memory, and never logged. One holder is shared by all
 * that uses them: Amazon Bedrock (bedrock.js), and the bucket images are kept
 * in (image-bucket.js).
 */

/** Where ECS gives them. AWS_CONTAINER_CREDENTIALS_RELATIVE_URI is the path. */
const ECS = 'http://169.254.170.2'

/** New ones are asked for once these have this long left, in milliseconds: longer than a request to the model can take, or a page has to upload an image. */
const RENEW = 10 * 60_000

/** How long to wait for ECS, in milliseconds. */
const TIMEOUT = 5_000

/**
 * Returns `credentials()`, which resolves to `{ id, secret, token }`, or
 * undefined if there are none that work. It never throws. `path` is where
 * ECS said to ask, at `url`, and `now()` is the time, in milliseconds.
 */
export function taskCredentials({ path, url = ECS, now = Date.now }) {
  if (!/^\/[\x21-\x7e]+$/.test(path ?? '')) throw new Error('AWS_CONTAINER_CREDENTIALS_RELATIVE_URI isn\'t set to a path, as ECS sets it for a task with a role. The agent built in to the Build page signs in to AWS as that role, so it works only there')
  let held
  let asking

  async function ask() {
    try {
      const response = await fetch(`${url}${path}`, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) })
      const { AccessKeyId: id, SecretAccessKey: secret, Token: token, Expiration } = await response.json()
      const expires = Date.parse(Expiration)
      if (response.ok && [id, secret, token].every(part => /^[\x21-\x7e]+$/.test(part ?? '')) && expires > now()) held = { id, secret, token, expires }
    } catch {
      // Those it has may still work.
    }
  }

  return async function credentials() {
    if (!held || held.expires - now() < RENEW) {
      // Asked for once, however many are waiting.
      asking ??= ask().finally(() => { asking = undefined })
      await asking
    }
    if (!held || held.expires <= now()) return undefined
    const { id, secret, token } = held
    return { id, secret, token }
  }
}
