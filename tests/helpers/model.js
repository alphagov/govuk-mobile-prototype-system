// A fake of Amazon Bedrock, for the agent built in to the Build page to ask:
// a node:http server that answers each request as a test says, and refuses
// what the real one would, so a test fails if the agent sends it. It gives
// the credentials ECS gives a task, too. It has never been compared with the
// real ones: it's written from their documentation,
// https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_InvokeModel.html
// https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html
// https://platform.claude.com/docs/en/build-with-claude/vision
// https://docs.aws.amazon.com/sdkref/latest/guide/feature-container-credentials.html
import { createServer } from 'node:http'
import { once } from 'node:events'
import { isDeepStrictEqual } from 'node:util'
import { signedHeaders } from '../../src/adapters/aws-signature.js'
import { checkImage } from '../../src/domain/image.js'

// Synthetic, and not in the form of real ones.
export const SECRET = 'not-a-real-secret-for-tests-only'
export const TOKEN = 'not-a-real-token-for-tests-only'
export const ID = 'not-a-real-id'
const CREDENTIALS_PATH = '/v2/credentials/for-tests-only'
export const MODEL = 'anthropic.claude-sonnet-5-5'

/** The settings that have the server ask this fake, `model`. */
export const agentSettings = model => ({
  AGENT_MODEL: MODEL, AGENT_TEST_URL: model.url, AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: CREDENTIALS_PATH,
})

/** An answer that's text: the agent's reply. */
export const says = (text, more = {}) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }], ...more })

let uses = 0

/** An answer that uses tools, each `[name, input]`, after thinking, as the model does. */
export const using = (...tools) => ({
  stop_reason: 'tool_use',
  content: [
    // Its thinking comes back empty, with a signature, and must be sent back as it came.
    { type: 'thinking', thinking: '', signature: `signature-${++uses}` },
    ...tools.map(([name, input]) => ({ type: 'tool_use', id: `toolu_${++uses}`, name, input })),
  ],
})

/**
 * Starts the fake. Returns its address, the requests it's been sent, and
 * `answer`, a function a test sets: given a request's body, and how many
 * times that conversation has asked before, it returns the answer,
 * `{ stop_reason, content }`; or `{ status, headers, error }`, for an error;
 * or a promise of one. `wrong` is what the real ones would have refused.
 * `lasts` is how long the credentials it gives last, in milliseconds, and
 * `given` how many times it's given them.
 */
export async function startModel() {
  const model = { requests: [], wrong: [], lasts: 6 * 60 * 60 * 1000, given: 0, credentialsPath: CREDENTIALS_PATH, answer: () => says('Hello'), stop: () => { server.closeAllConnections(); server.close() } }
  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const send = (status, value, headers = {}) => {
      if (response.destroyed) return
      response.writeHead(status, { 'Content-Type': 'application/json', 'x-amzn-requestid': 'test-request-id', ...headers })
      response.end(typeof value === 'string' ? value : JSON.stringify(value))
    }
    if (request.method === 'GET' && request.url === CREDENTIALS_PATH) {
      model.given++
      return send(200, { RoleArn: 'for tests only', AccessKeyId: ID, SecretAccessKey: SECRET, Token: TOKEN, Expiration: new Date(Date.now() + model.lasts).toISOString() })
    }
    const body = JSON.parse(text)
    const before = model.requests.filter(({ body: { messages } }) => isDeepStrictEqual(unmarked(messages[0]), unmarked(body.messages[0])))
    const problem = whatsWrong(request, text, body, before.at(-1))
    const asked = { body, answered: undefined }
    model.requests.push(asked)
    if (problem) {
      model.wrong.push(problem)
      return send(400, { message: problem }, { 'x-amzn-errortype': 'ValidationException' })
    }
    const answer = await model.answer(body, before.length)
    asked.answered = answer.content
    if (answer.raw !== undefined) return send(200, answer.raw)
    if (answer.status) return send(answer.status, { message: `Quoting: ${JSON.stringify(body.messages.at(-1))}` }, { 'x-amzn-errortype': answer.error, ...answer.headers })
    // It always says how many tokens went in and out, unless a test has it say nothing, with null.
    const usage = answer.usage === undefined ? usageOf(body, before.at(-1)?.body) : answer.usage && { input_tokens: 0, output_tokens: 0, ...answer.usage }
    send(200, { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', ...answer, usage })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  model.url = `http://127.0.0.1:${server.address().port}`
  return model
}

/** A message without where it's marked to be cached, which may move from one request to the next. */
const unmarked = message => ({ ...message, content: message.content.map(({ cache_control, ...block }) => block) })
const marksIn = blocks => blocks.filter(({ cache_control }) => cache_control !== undefined)

/** Whether a request is signed, just now, by these credentials, and is as it was when it was signed. */
function isSigned({ method, url, headers }, body) {
  const names = headers.authorization?.match(/SignedHeaders=([^,]+)/)?.[1].split(';') ?? []
  const at = headers['x-amz-date']?.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z')
  if (!(Math.abs(Date.now() - Date.parse(at)) < 5 * 60 * 1000) || headers['x-amz-security-token'] !== TOKEN) return false
  if (!['content-type', 'host', 'x-amz-date', 'x-amz-security-token'].every(name => names.includes(name))) return false
  const given = Object.fromEntries(names.filter(name => !['host', 'x-amz-date', 'x-amz-security-token'].includes(name)).map(name => [name, headers[name]]))
  const signed = signedHeaders({ method, host: headers.host, path: url, headers: given, body }, { id: ID, secret: SECRET, token: TOKEN }, { region: 'eu-west-2', service: 'bedrock', at: new Date(at) })
  return signed.authorization === headers.authorization
}

/** What the real API would refuse in a request, or undefined. `before` is the conversation's request before it, with what it was answered. */
function whatsWrong(request, text, body, before) {
  if (request.method !== 'POST' || request.url !== `/model/${MODEL}/invoke`) return `${request.method} ${request.url}`
  if (!isSigned(request, text)) return 'the wrong signature'
  if (text.length > 20_000_000) return 'the request is over 20 MB'
  const image = body.messages.flatMap(({ content }) => content).filter(({ type }) => type === 'image').map(whatsWrongWithImage).find(problem => problem !== undefined)
  if (image) return image
  if (body.anthropic_version !== 'bedrock-2023-05-31') return 'the wrong version'
  const known = ['anthropic_version', 'max_tokens', 'output_config', 'system', 'tools', 'messages']
  const unknown = Object.keys(body).find(key => !known.includes(key))
  if (unknown) return `${unknown}: Extra inputs are not permitted`
  const marks = marksIn([...body.system, ...body.tools, ...body.messages.flatMap(({ content }) => content)])
  if (marks.length > 4) return 'A maximum of 4 blocks with cache_control may be provided'
  if (marks.some(({ type, cache_control }) => !['text', 'tool_result'].includes(type) || !isDeepStrictEqual(cache_control, { type: 'ephemeral' }))) return 'cache_control: not here'
  if (body.messages[0]?.role !== 'user') return 'messages: the first must be the user\'s'
  if (body.messages.at(-1).role !== 'user') return 'This model does not support assistant message prefill'
  for (const [index, { role, content }] of body.messages.entries()) {
    if (!Array.isArray(content) || content.length === 0) return `messages.${index}: content must not be empty`
    if (content.some(block => block.type === 'text' && block.text.trim() === '')) return `messages.${index}: text must not be empty`
    if (role !== 'assistant') continue
    // Each tool used has its result first in the next message, all together.
    const used = content.filter(({ type }) => type === 'tool_use').map(({ id }) => id)
    const results = (body.messages[index + 1]?.content ?? []).slice(0, used.length).map(block => block.tool_use_id)
    if (!isDeepStrictEqual(used, results)) return `messages.${index}: tool_use ids were found without tool_result blocks immediately after`
  }
  // Append-only: what was sent before is sent again just as it was.
  const last = before?.body
  if (last && !(isDeepStrictEqual(body.system, last.system) && isDeepStrictEqual(body.tools, last.tools) && isDeepStrictEqual(body.messages.slice(0, last.messages.length).map(unmarked), last.messages.map(unmarked)))) return 'Invalid `signature` in `thinking` block. The block is bound to a different conversation'
  // And what the model answered, if it's sent back, is as it was answered.
  const next = last && body.messages[last.messages.length]
  if (next?.role === 'assistant' && !isDeepStrictEqual(next.content, before.answered)) return '`thinking` blocks in the latest assistant message cannot be modified'
  return undefined
}

/** What the real API would refuse in an image, or undefined. */
function whatsWrongWithImage({ type, source, ...rest }) {
  if (Object.keys(rest).length > 0 || source?.type !== 'base64' || Object.keys(source).length !== 3) return 'image: Extra inputs are not permitted'
  if (source.data.length > 5 * 1024 * 1024) return 'image exceeds 5 MB maximum'
  const bytes = Buffer.from(source.data, 'base64')
  if (bytes.toString('base64') !== source.data) return 'image: invalid base64'
  const { image, error } = checkImage(bytes)
  if (error) return `Could not process image: ${error}`
  return image.type === source.media_type ? undefined : `The image was specified using the ${source.media_type} media type, but appears to be ${image.type}`
}

/** The tokens an image uses, as Anthropic works them out: one for each 28 pixels square, or part of one. */
const imageTokens = ({ source }) => {
  const { image: { width, height } } = checkImage(Buffer.from(source.data, 'base64'))
  return Math.ceil(width / 28) * Math.ceil(height / 28)
}

/**
 * What a request uses, counting four characters as a token, and each image
 * as Anthropic does. It writes to the
 * cache up to its last mark. It reads up to the last of its marks where the
 * last request had one too: the real one looks a little further back.
 */
function usageOf(body, last) {
  const size = blocks => {
    let images = 0
    const words = JSON.stringify(blocks, (key, value) => {
      if (value?.type !== 'image') return value
      images += imageTokens(value)
      return undefined
    })
    return Math.ceil(words.length / 4) + images
  }
  // Each place marked, by how many messages are before it, and what's up to there.
  const marked = ({ system, tools, messages }) => messages.flatMap(({ content }, index) => marksIn(content).length > 0 ? [index] : [])
    .map(index => size([tools, system, ...messages.slice(0, index + 1).map(unmarked)]))
  const written = marked(body)
  const read = last ? written.filter(tokens => marked(last).includes(tokens)).at(-1) ?? 0 : 0
  return { input_tokens: 5, cache_read_input_tokens: read, cache_creation_input_tokens: (written.at(-1) ?? 0) - read, output_tokens: 50 }
}
