/**
 * The MCP server agents change prototypes through, at /mcp: the API's work
 * (api.js), as tools, so an agent never writes a piece of a prototype into
 * JSON, in a request, in a command. Each tool calls the same use case as
 * the API's address for it, so every rule and limit is the API's.
 *
 *   POST /mcp   one JSON-RPC 2.0 message: a request, answered with its
 *               response, as application/json, or a notification,
 *               answered 202, with nothing
 *
 * Anything else is a 405: there's no stream to open, as nothing is sent to
 * an agent but in answer.
 *
 * It's MCP's Streamable HTTP transport, written here, with no package:
 * https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http,
 * and, for older clients,
 * https://modelcontextprotocol.io/specification/2025-11-25/basic/transports.
 * It's stateless: no session is started, so every request stands alone,
 * and any task of the server could answer it.
 *
 * It speaks the versions in PROTOCOL_VERSIONS, of two kinds, as MCP allows:
 *
 * - 2026-07-28, in MODERN_VERSIONS, has no handshake. Every request says
 *   its version, who the client is and what it can do, in its `_meta`, and
 *   its version, method and tool's name in headers too, which must agree
 *   with it: see `unfit`. A request is this kind if its header or its
 *   `_meta` says one of these versions.
 * - 2025-11-25 and 2025-06-18, in LEGACY_VERSIONS, start with `initialize`,
 *   and send only the version's header after that, or, before 2025-06-18,
 *   nothing. A request is this kind otherwise, and is answered as before
 *   2026-07-28 was spoken.
 *
 * A version it doesn't speak, in the header, is refused, naming those it
 * does, so a client can pick one.
 *
 * Every request carries the designer's token, `Authorization: Bearer
 * <token>`, as the API's do. It's a header, never a cookie. A request from
 * a page on another site, with its Origin, is refused, as MCP asks. Both
 * are checked before the version.
 *
 * The messages it takes, in 2026-07-28:
 *
 * - `server/discover`: the versions it speaks, that it has tools, who it
 *   is, and the instructions `initialize` gives
 * - `tools/list` and `tools/call`, as below, each result saying it's
 *   complete, and the list how long it may be kept
 * - any notification: noted
 *
 * And in the older versions:
 *
 * - `initialize`: agrees a version, and gives the agent instructions,
 *   naming the prototype its token was made for, if it was
 * - `notifications/initialized`, and any other notification: noted
 * - `ping`: answered
 * - `tools/list`: the tools, below
 * - `tools/call`: calls one
 *
 * The tools are in src/use-cases/tools.js, which the agent built in to the
 * Build page uses too. Each tool but list_prototypes takes the prototype's
 * id. What's wrong with
 * what an agent asked for comes back as the tool's result, as an error,
 * with the API's own words. A tool on a prototype brings back, after its
 * own answer, anything the designer has said on the Build page that no
 * agent has read, which it reads, as asking the API for messages without
 * waiting does. So an agent hears the designer between steps of its work,
 * without asking. And each is the agent working, as the API's addresses
 * are, but for sending a message, which is the agent replying, and waiting
 * for one.
 */
import { PROTOTYPE_ID } from '../domain/prototype.js'
import { TOOLS, said } from '../use-cases/tools.js'
import { MAX_EDIT_BYTES, bearer, readBody } from './api.js'

/**
 * The versions of MCP it speaks, latest first: those where every request
 * says what it is, in `_meta`, and those that start with `initialize`.
 */
const MODERN_VERSIONS = ['2026-07-28']
const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18']
export const PROTOCOL_VERSIONS = [...MODERN_VERSIONS, ...LEGACY_VERSIONS]

/** Its name, which the command on the account's page names it with too. */
export const SERVER_NAME = 'govuk-prototypes'

const SERVER_INFO = { name: SERVER_NAME, title: 'GOV.UK app prototypes', version: '1.0.0' }

const NO_STORE = { 'Cache-Control': 'no-store' }

/** What a request in a modern version says of itself, in its `_meta`. */
const PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion'
const CLIENT_INFO = 'io.modelcontextprotocol/clientInfo'
const CLIENT_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities'

/**
 * How long a modern client may keep the tools' list: they change only when
 * the site is deployed. It's the same for everyone, so any cache may keep it.
 */
const TOOLS_KEPT_FOR = 60 * 60 * 1000

/** JSON-RPC's errors, and MCP's for headers that don't say what the message does, and a version it doesn't speak. */
const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const HEADER_MISMATCH = -32020
const UNSUPPORTED_VERSION = -32022

const NOT_YOURS = 'There\'s no such prototype of yours. list_prototypes lists them'

/** The prototype's id, which each tool but list_prototypes takes first. */
const PROTOTYPE = { type: 'string', description: 'The prototype\'s id, such as pabcdefghijklmnopqrst. list_prototypes lists them' }

/**
 * The handler. `authenticate(token)` finds the designer; the others are the
 * use cases, with their ports already given, as the API's are. `origin()`
 * is the site's address.
 */
export function mcp(useCases) {
  const { authenticate, origin } = useCases

  const tools = TOOLS.map(({ name, description, properties, required = [] }) => ({
    name,
    description,
    inputSchema: {
      type: 'object',
      properties: name === 'list_prototypes' ? properties : { prototype: PROTOTYPE, ...properties },
      required: name === 'list_prototypes' ? required : ['prototype', ...required],
      additionalProperties: false,
    },
  }))

  async function callTool(designer, params, signal) {
    const tool = TOOLS.find(({ name }) => name === params?.name)
    if (!tool) return { error: { code: INVALID_PARAMS, message: `There's no tool called ${JSON.stringify(params?.name)}. tools/list lists them` } }
    return { result: await call(tool, designer, params.arguments ?? {}, signal) }
  }

  /** The methods of the versions that start with `initialize`. */
  const legacy = {
    initialize: (designer, params) => ({
      result: {
        protocolVersion: LEGACY_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : LEGACY_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions: instructions(designer),
      },
    }),
    ping: () => ({ result: {} }),
    'tools/list': () => ({ result: { tools } }),
    'tools/call': callTool,
  }

  /**
   * The methods of 2026-07-28, which has no handshake and no ping. Every
   * result says it's complete, and lists say how long they may be kept.
   */
  const modern = {
    'server/discover': designer => ({
      result: {
        resultType: 'complete',
        supportedVersions: PROTOCOL_VERSIONS,
        capabilities: { tools: {} },
        instructions: instructions(designer),
        // They're the designer's, and name a prototype, whose title can change.
        ttlMs: 0,
        cacheScope: 'private',
        _meta: { 'io.modelcontextprotocol/serverInfo': SERVER_INFO },
      },
    }),
    'tools/list': () => ({ result: { resultType: 'complete', tools, ttlMs: TOOLS_KEPT_FOR, cacheScope: 'public' } }),
    'tools/call': async (designer, params, signal) => {
      const outcome = await callTool(designer, params, signal)
      return outcome.result ? { result: { resultType: 'complete', ...outcome.result } } : outcome
    },
  }

  /** What an agent is told as it connects: where the rules are, and the prototype its token was made for. */
  function instructions(designer) {
    const site = origin()
    const madeFor = designer.madeFor && useCases.listPrototypes(designer).find(({ id }) => id === designer.madeFor)
    return [
      `These tools change the designer's GOV.UK app prototypes on ${site}, as their agent, by editing each one's draft, a piece at a time. Read ${site}/agents.md for the rules, and ${site}/skills/prototype-build/SKILL.md for how to write a prototype. Use these tools rather than the API those describe.`,
      madeFor ? `This connection was made for their prototype ${madeFor.title ?? 'Untitled prototype'}, ${madeFor.id}. Work on that one, unless they ask for another. Get its draft straight away.` : 'Ask the designer which prototype to work on: list_prototypes lists them.',
      `The designer watches each change on its Build page, ${site}/build/<id>, and talks to you there. Every tool on a prototype brings back what they've said that you haven't read: act on it, and answer with send_message. When you've nothing to do, wait_for_message.`,
    ].join('\n\n')
  }

  /** Calls `tool` for the designer, with what the agent asked, `args`. Returns its result, as MCP has it. */
  async function call(tool, designer, args, signal) {
    if (args === null || typeof args !== 'object' || Array.isArray(args)) return failed('Send the tool\'s arguments as an object')
    const { prototype: id, ...asked } = args
    if (tool.name === 'list_prototypes') return Object.keys(args).length === 0 ? answer(tool.run(useCases, designer)) : failed('list_prototypes takes nothing')
    if (id === undefined) return failed('Say which prototype, by its id, as prototype. list_prototypes lists them')
    if (typeof id !== 'string' || !PROTOTYPE_ID.test(id)) return failed(NOT_YOURS)
    if (Object.keys(tool.properties).length === 0 && Object.keys(asked).length > 0) return failed(`${tool.name} takes only prototype`)

    // What the designer has said that no agent has read, read before the
    // tool runs, so a reply is the last thing the agent does.
    const unread = tool.listens ? undefined : await useCases.hearUnread(designer, id, 0, signal)
    if (!tool.listens && !tool.replies) useCases.worked(designer, id)
    const result = answer(await tool.run(useCases, designer, id, asked, signal))
    const messages = unread?.heard?.messages ?? []
    if (messages.length > 0) {
      result.content.push(text(`The designer said, on the Build page:\n${JSON.stringify(messages.map(({ id, text, at }) => ({ id, text, at })))}`))
    }
    return result
  }

  return async function handle(request) {
    if (request.method !== 'POST') {
      request.resume()
      return { status: 405, headers: { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'POST', ...NO_STORE }, body: 'Send MCP messages with POST.\n' }
    }
    // A browser says which site a page is on. Only this site's may ask.
    if (request.headers.origin !== undefined && request.headers.origin !== origin()) {
      request.resume()
      return refused(403, INVALID_REQUEST, 'Requests from pages on other sites are refused')
    }
    const designer = authenticate(bearer(request))
    if (!designer) {
      request.resume()
      const unknown = refused(401, INVALID_REQUEST, 'Send your token, as Authorization: Bearer <token>')
      unknown.headers['WWW-Authenticate'] = 'Bearer'
      return unknown
    }
    const version = request.headers['mcp-protocol-version']
    if (version !== undefined && !PROTOCOL_VERSIONS.includes(version)) {
      request.resume()
      return refused(400, UNSUPPORTED_VERSION, `This server speaks MCP ${PROTOCOL_VERSIONS.join(', ')}`, { supported: PROTOCOL_VERSIONS, requested: version })
    }

    const body = await readBody(request, MAX_EDIT_BYTES, 'A message')
    if (body.error) return refused(body.status === 422 ? 400 : body.status, body.status === 422 ? PARSE_ERROR : INVALID_REQUEST, body.error)
    let message
    try {
      message = JSON.parse(body.text)
    } catch {
      return refused(400, PARSE_ERROR, 'It isn\'t JSON')
    }
    if (Array.isArray(message)) return refused(400, INVALID_REQUEST, 'Send one message at a time')
    if (message === null || typeof message !== 'object' || message.jsonrpc !== '2.0') return refused(400, INVALID_REQUEST, 'Send a JSON-RPC 2.0 message')
    // A notification, or an answer to a request, which it never makes.
    if (message.id === undefined || (message.method === undefined && ('result' in message || 'error' in message))) return { status: 202, headers: NO_STORE }
    if (typeof message.method !== 'string' || !(typeof message.id === 'string' || Number.isSafeInteger(message.id))) return refused(400, INVALID_REQUEST, 'Send a JSON-RPC 2.0 request, with a method, and an id that\'s a string or a whole number')

    // A request says it's in a modern version with its header, or its _meta.
    const isModern = MODERN_VERSIONS.includes(version) || Object.hasOwn(metaOf(message), PROTOCOL_VERSION)
    if (isModern) {
      const wrong = unfit(request, message, version)
      if (wrong) return respond(message.id, { error: wrong }, 400)
    }
    const methods = isModern ? modern : legacy
    const method = Object.hasOwn(methods, message.method) ? methods[message.method] : undefined
    // A modern version answers a method it doesn't have with a 404.
    if (!method) return respond(message.id, { error: { code: METHOD_NOT_FOUND, message: `There's no method ${JSON.stringify(message.method)}` } }, isModern ? 404 : 200)

    // Waiting stops if the agent goes away.
    const gone = new AbortController()
    const abort = () => gone.abort()
    request.socket?.once('close', abort)
    try {
      return respond(message.id, await method(designer, message.params, gone.signal))
    } finally {
      request.socket?.off('close', abort)
    }
  }
}

/** A message's `_meta`, or nothing. */
function metaOf(message) {
  const meta = isObject(message.params) ? message.params._meta : undefined
  return isObject(meta) ? meta : {}
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * What's wrong with a request in a modern version, by 2026-07-28's rules,
 * as a JSON-RPC error, or nothing. Its `_meta` must say its version and
 * what the client can do, and who it is, if it says, correctly. Its
 * headers must say the version, the method and the tool's name the
 * message does, so nothing between the client and here can be told one
 * thing while this server does another.
 */
function unfit(request, message, version) {
  const meta = metaOf(message)
  const said = meta[PROTOCOL_VERSION]
  const info = meta[CLIENT_INFO]
  if (typeof said !== 'string') return { code: INVALID_PARAMS, message: `Say the version of MCP in _meta, as ${PROTOCOL_VERSION}` }
  if (!isObject(meta[CLIENT_CAPABILITIES])) return { code: INVALID_PARAMS, message: `Say what the client can do in _meta, as ${CLIENT_CAPABILITIES}, an object` }
  if (info !== undefined && !(isObject(info) && typeof info.name === 'string' && typeof info.version === 'string')) return { code: INVALID_PARAMS, message: `${CLIENT_INFO} must have a name and a version` }
  if (version === undefined) return { code: HEADER_MISMATCH, message: 'Send the MCP-Protocol-Version header' }
  if (version !== said) return { code: HEADER_MISMATCH, message: `The MCP-Protocol-Version header says ${version}, and _meta says ${said}` }
  if (request.headers['mcp-method'] !== message.method) return { code: HEADER_MISMATCH, message: 'Send the Mcp-Method header, the same as the method' }
  if (message.method === 'tools/call' && decoded(request.headers['mcp-name']) !== message.params.name) return { code: HEADER_MISMATCH, message: 'Send the Mcp-Name header, the same as the tool\'s name' }
  return undefined
}

/** A header's value, which may be written =?base64?…?=, as it was before it was encoded. */
function decoded(value) {
  const encoded = /^=\?base64\?(.*)\?=$/.exec(value ?? '')
  return encoded ? Buffer.from(encoded[1], 'base64').toString('utf8') : value
}

/** A tool's result, from what its use case found or what went wrong. */
function answer(result) {
  if (result.notFound) return failed(NOT_YOURS)
  const { text: words, isError } = said(result)
  return { content: [text(words)], isError }
}

function failed(why) {
  return { content: [text(why)], isError: true }
}

function text(value) {
  return { type: 'text', text: value }
}

/** The response to the request `id`: `{ result }` or `{ error }`. */
function respond(id, outcome, status = 200) {
  return json(status, { jsonrpc: '2.0', id, ...outcome })
}

/** Refuses a message, with an HTTP status, and a JSON-RPC error, to no request in particular. */
function refused(status, code, message, data) {
  return json(status, { jsonrpc: '2.0', id: null, error: { code, message, ...(data ? { data } : {}) } })
}

function json(status, value) {
  return { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE }, body: JSON.stringify(value) }
}
