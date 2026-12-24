/**
 * Asks Claude, on Amazon Bedrock, for the agent built in to the Build page:
 * https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_InvokeModel.html
 *
 * It's the `askModel` port in src/use-cases/built-in-agent.js. Everything
 * that's only true of Bedrock is here: its address, how it's signed in to,
 * how it's asked to cache, and its errors.
 *
 * What's sent stays in London. The address is London's, and the model is
 * asked for by its own name, which Bedrock answers in that Region or not at
 * all. An inference profile, such as eu.anthropic.… or global.anthropic.…,
 * can send a request to another Region, so one is refused. The task's role
 * in infra/ecs.tf may use only this one model, in this one Region, too.
 *
 * What goes wrong is said without what was sent, or any credentials, as
 * that's what gets logged. A redirect is refused, as fetch would send what
 * was said on with it.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import { signedHeaders } from './aws-signature.js'

const REGION = 'eu-west-2'
const ADDRESS = `https://bedrock-runtime.${REGION}.amazonaws.com`

/** What Bedrock says the version of the Messages API must be. */
const VERSION = 'bedrock-2023-05-31'

/**
 * The most the model may write in one answer, its thinking included. The
 * answer comes all at once, not as it's written, so it's kept to what it
 * can write before TIMEOUT.
 */
const MAX_OUTPUT = 16_000

/**
 * How hard it thinks: where Anthropic says to start for work done with tools,
 * step by step. Always sent, as the model decides otherwise: Claude Sonnet
 * 5.5's own is `high`, which costs more.
 */
const EFFORT = 'medium'

/** How long to wait for an answer, in milliseconds: just less than the five minutes after which Node's fetch gives up. */
const TIMEOUT = 290_000

/** How many times to ask, if it's busy, and the longest to wait between, in seconds. */
const TRIES = 3
const LONGEST_WAIT = 20

/**
 * Returns `askModel({ system, tools, messages }, signal)`, which takes what
 * the Messages API takes, and returns what it answers, `{ content,
 * stop_reason, usage }`, or `{ failed, detail }`: why, as a name in WHY
 * (src/domain/built-in-agent.js), and what to log. It never throws.
 *
 * Aborting `signal` stops it asking, or asking again. It doesn't give up an
 * answer that's been asked for, as that may be paid for whether or not it's
 * heard, and only the answer says how much it used.
 *
 * `model` is the model's name on Bedrock. `credentials()` resolves to what
 * to sign with (task-credentials.js). `url` is only for tests.
 */
export function bedrock({ model, credentials, url = ADDRESS, timeout = TIMEOUT }) {
  if (!/^anthropic\.claude-[a-z0-9-]+$/.test(model)) throw new Error('AGENT_MODEL must be one of Claude\'s own names on Amazon Bedrock, such as anthropic.claude-sonnet-5-5. An inference profile, such as eu.anthropic.claude-sonnet-5-5, or an ARN, could send what designers say outside London')
  const { host } = new URL(url)
  const path = `/model/${model}/invoke`

  return async function askModel({ system, tools, messages }, signal) {
    const body = JSON.stringify({
      anthropic_version: VERSION,
      max_tokens: MAX_OUTPUT,
      output_config: { effort: EFFORT },
      tools,
      system: [{ type: 'text', text: system, cache_control: CACHE }],
      messages: cached(messages),
    })
    for (let tries = 1; ; tries++) {
      const { retryIn, ...answer } = await ask(body, signal)
      if (retryIn === undefined || retryIn > LONGEST_WAIT || tries === TRIES) return answer
      try {
        await sleep(retryIn * 1000 * tries, undefined, { signal })
      } catch {
        return { failed: 'asked' }
      }
    }
  }

  /** Asks once. Returns what `askModel` does, with `retryIn`, a number of seconds, if it's worth asking again. */
  async function ask(body, signal) {
    const signing = await credentials()
    if (signal.aborted) return { failed: 'asked' }
    if (!signing) return { failed: 'setUp', detail: 'no credentials from the task\'s role' }
    // Signed each time, as a signature is only good for a few minutes.
    const headers = signedHeaders(
      { method: 'POST', host, path, headers: { accept: 'application/json', 'content-type': 'application/json' }, body },
      signing,
      { region: REGION, service: 'bedrock', at: new Date() },
    )
    const late = AbortSignal.timeout(timeout)
    let response
    let text
    try {
      response = await fetch(`${url}${path}`, { method: 'POST', redirect: 'error', headers, body, signal: late })
      text = await response.text()
    } catch (error) {
      if (late.aborted) return { failed: 'timeout', detail: 'no answer in time' }
      return { failed: 'network', detail: error.cause?.code ?? error.name }
    }

    const answer = parsed(text)
    if (!response.ok) return refused(response, answer)
    if (!Array.isArray(answer?.content) || typeof answer.stop_reason !== 'string') return { failed: 'unavailable', detail: 'an answer that isn\'t a message' }
    const { content, stop_reason, usage } = answer
    // Not used, as it couldn't be counted towards what it costs.
    if (!Number.isFinite(usage?.input_tokens) || !Number.isFinite(usage.output_tokens)) return { failed: 'unavailable', detail: 'an answer that doesn\'t say what it used' }
    return { content, stop_reason, usage }
  }
}

/** Marks the end of something for Bedrock to cache, for five minutes, so the next request that starts the same pays less for it. */
const CACHE = { type: 'ephemeral' }

/**
 * The conversation, with the last two messages from our side marked to be
 * cached up to: the last, for the next request to read, and the one before,
 * which is where the last request's cache ends. Copies, as the
 * conversation itself is only ever added to.
 */
function cached(messages) {
  const ends = messages.flatMap(({ role }, index) => role === 'user' ? [index] : []).slice(-2)
  return messages.map((message, index) => ends.includes(index)
    ? { ...message, content: message.content.with(-1, { ...message.content.at(-1), cache_control: CACHE }) }
    : message)
}

/**
 * What an error from Bedrock means:
 * https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_InvokeModel.html#API_runtime_InvokeModel_Errors
 * Its message can quote what was sent, so only its status, its kind, and the
 * request's id, which AWS can find it by, are kept.
 */
function refused({ status, headers }, answer) {
  // Such as ThrottlingException, which can have an address before a # or after a :.
  const kind = (headers.get('x-amzn-errortype') ?? String(answer?.__type ?? '')).split(':')[0].split('#').at(-1)
  const detail = [status, kind, headers.get('x-amzn-requestid')].filter(word => /^[\w-]{1,80}$/.test(word ?? '')).join(' ')
  const after = headers.get('retry-after')
  const retryIn = /^\d+$/.test(after ?? '') ? Number(after) : 2

  // A limit on the account, which waiting a moment won't change.
  if (kind === 'ServiceQuotaExceededException') return { failed: 'busy', detail }
  if (kind === 'ModelNotReadyException') return { failed: 'unavailable', detail, retryIn }
  if (kind === 'ThrottlingException' || status === 429 || status === 529) return { failed: 'busy', detail, retryIn }
  // The role may not use the model, the account hasn't been given it, or London doesn't have it.
  if ([401, 403, 404].includes(status)) return { failed: 'setUp', detail }
  if (status === 408) return { failed: 'timeout', detail }
  // 424 is the model itself failing.
  if (status === 424 || status >= 500) return { failed: 'unavailable', detail, retryIn }
  return { failed: 'rejected', detail }
}

function parsed(text) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
