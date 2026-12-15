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
 * https://modelcontextprotocol.io/specification/2025-11-25/basic/transports.
 * It's stateless: no session is started, so every request stands alone,
 * and any task of the server could answer it. It speaks the versions in
 * PROTOCOL_VERSIONS, which start with `initialize`. A newer client tries
 * a newer version first, without it, such as 2026-07-28, and is told which
 * versions it speaks, so it uses one of those.
 *
 * Every request carries the designer's token, `Authorization: Bearer
 * <token>`, as the API's do. It's a header, never a cookie. A request from
 * a page on another site, with its Origin, is refused, as MCP asks.
 *
 * The messages it takes:
 *
 * - `initialize`: agrees a version, and gives the agent instructions,
 *   naming the prototype its token was made for, if it was
 * - `notifications/initialized`, and any other notification: noted
 * - `ping`: answered
 * - `tools/list`: the tools, below
 * - `tools/call`: calls one
 *
 * Each tool but list_prototypes takes the prototype's id. What's wrong with
 * what an agent asked for comes back as the tool's result, as an error,
 * with the API's own words. A tool on a prototype brings back, after its
 * own answer, anything the designer has said on the Build page that no
 * agent has read, which it reads, as asking the API for messages without
 * waiting does. So an agent hears the designer between steps of its work,
 * without asking. And each is the agent working, as the API's addresses
 * are, but for sending a message, which is the agent replying, and waiting
 * for one.
 */
import { MAX_WAIT } from '../domain/conversation.js'
import { PROTOTYPE_ID } from '../domain/prototype.js'
import { MAX_EDIT_BYTES, bearer, readBody } from './api.js'

/** The versions of MCP it speaks, latest first. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18']

/** Its name, which the command on the account's page names it with too. */
export const SERVER_NAME = 'govuk-prototypes'

const NO_STORE = { 'Cache-Control': 'no-store' }

/** JSON-RPC's errors, and MCP's for a version it doesn't speak. */
const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const UNSUPPORTED_VERSION = -32022

const NOT_YOURS = 'There\'s no such prototype of yours. list_prototypes lists them'

/** The prototype's id, which each tool but list_prototypes takes first. */
const PROTOTYPE = { type: 'string', description: 'The prototype\'s id, such as pabcdefghijklmnopqrst. list_prototypes lists them' }

/**
 * The tools. Each has the inputs it takes, and `run`, which calls its use
 * case and returns what it found, by `found`, or what went wrong.
 */
const TOOLS = [
  {
    name: 'list_prototypes',
    description: 'Lists the designer\'s prototypes, newest first: each one\'s id, latest version, title and when it was saved. A prototype is started in the designer\'s account, never here.',
    properties: {},
    run: ({ listPrototypes }, designer) => ({ found: listPrototypes(designer) }),
  },
  {
    name: 'view_draft',
    description: 'Shows the prototype\'s draft, as numbered lines: each line\'s number, a tab, then the line. All of it, or the lines from and to, at most 2,000 at once. Never copy the numbers or tabs into an edit. The draft starts as the latest version.',
    properties: {
      from: { type: 'integer', minimum: 1, description: 'The first line to show. 1 if left out' },
      to: { type: 'integer', minimum: 1, description: 'The last line to show. The end, or 2,000 lines on, if left out' },
    },
    run: ({ viewDraft }, designer, id, asked) => {
      const result = viewDraft(designer, id, new URLSearchParams(Object.entries(asked).map(([name, value]) => [name, String(value)])))
      return result.shown === undefined ? result : { found: result.shown }
    },
  },
  {
    name: 'replace_text',
    description: 'Replaces one piece of the draft\'s text, exactly as it is, with its spaces and line breaks, with another. It must be in the draft once, so include enough of the text around it. Keep each edit small. Answers how many lines the draft has, which lines hold what changed, and what the checks say of the draft now: the edit is made even if there are errors, so fix them next.',
    properties: {
      old: { type: 'string', description: 'The text to replace, exactly as it is in the draft' },
      new: { type: 'string', description: 'What to put in its place, or "" to take it out' },
    },
    required: ['old', 'new'],
    run: ({ replaceInDraft }, designer, id, asked) => edited(replaceInDraft(designer, id, asked)),
  },
  {
    name: 'insert_lines',
    description: 'Inserts lines in the draft, after a line, or 0 for the top. Keep each edit small. Answers as replace_text does.',
    properties: {
      after: { type: 'integer', minimum: 0, description: 'The number of the line to insert after, or 0 for the top' },
      text: { type: 'string', description: 'The lines to insert' },
    },
    required: ['after', 'text'],
    run: ({ insertInDraft }, designer, id, asked) => edited(insertInDraft(designer, id, asked)),
  },
  {
    name: 'save_draft',
    description: 'Saves the draft as a new version, if it passes the checks. Do it when a piece of work is done. Versions are what the designer\'s invitations show. Never tell the designer a change is done until it\'s saved.',
    properties: {},
    run: ({ saveDraft }, designer, id) => {
      const result = saveDraft(designer, id)
      return result.saved ? { found: result.saved } : result
    },
  },
  {
    name: 'restart_draft',
    description: 'Starts the draft again from the latest version, forgetting every edit since. For when you can\'t find your way back.',
    properties: {},
    run: ({ resetDraft }, designer, id) => {
      const result = resetDraft(designer, id)
      return result.reset ? { found: result.reset } : result
    },
  },
  {
    name: 'show',
    description: 'Shows the designer something on the prototype\'s Build page: a screen, a component, scrolled to, or a caption, at least one. The draft must pass the checks. Answers how many Build pages are open on it: if none, nobody saw it, so tell the designer in words.',
    properties: {
      screen: { type: 'string', description: 'A screen\'s name, to open it' },
      component: { type: 'string', description: 'Where a component is written, as a JSON pointer, as the checks name one, such as /screens/home/components/0. It opens its screen too' },
      caption: { type: 'string', description: 'A sentence saying what to look at, of up to 280 characters' },
    },
    run: ({ show }, designer, id, asked) => {
      const result = show(designer, id, asked)
      return result.watching === undefined ? result : { found: { watching: result.watching } }
    },
  },
  {
    name: 'send_message',
    description: 'Says something to the designer, in the conversation on the prototype\'s Build page: plain text, of up to 2,000 characters. Reply to each thing they ask, even in a few words: that\'s what tells them you\'ve finished.',
    properties: {
      text: { type: 'string', description: 'What to say' },
    },
    required: ['text'],
    replies: true,
    run: ({ reply }, designer, id, asked) => {
      const result = reply(designer, id, asked)
      return result.sent ? { found: result.sent } : result
    },
  },
  {
    name: 'wait_for_message',
    description: `Waits up to ${MAX_WAIT} seconds for the designer to say something on the prototype's Build page, and answers what they've said that you haven't read, at once if there's something already. Use it only when you've nothing else to do: every other tool on a prototype already brings what they've said.`,
    properties: {},
    listens: true,
    run: async ({ hearUnread }, designer, id, asked, signal) => {
      const result = await hearUnread(designer, id, MAX_WAIT, signal)
      return result.heard ? { found: result.heard } : result
    },
  },
]

/** An edit's result: what it found, `edited`, or what went wrong. */
function edited(result) {
  return result.edited ? { found: result.edited } : result
}

/**
 * The handler. `authenticate(token)` finds the designer; the others are the
 * use cases, with their ports already given, as the API's are. `origin()`
 * is the site's address.
 */
export function mcp(useCases) {
  const { authenticate, origin } = useCases

  const methods = {
    initialize: (designer, params) => ({
      result: {
        protocolVersion: PROTOCOL_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, title: 'GOV.UK app prototypes', version: '1.0.0' },
        instructions: instructions(designer),
      },
    }),
    ping: () => ({ result: {} }),
    'tools/list': () => ({
      result: {
        tools: TOOLS.map(({ name, description, properties, required = [] }) => ({
          name,
          description,
          inputSchema: {
            type: 'object',
            properties: name === 'list_prototypes' ? properties : { prototype: PROTOTYPE, ...properties },
            required: name === 'list_prototypes' ? required : ['prototype', ...required],
            additionalProperties: false,
          },
        })),
      },
    }),
    'tools/call': async (designer, params, signal) => {
      const tool = TOOLS.find(({ name }) => name === params?.name)
      if (!tool) return { error: { code: INVALID_PARAMS, message: `There's no tool called ${JSON.stringify(params?.name)}. tools/list lists them` } }
      return { result: await call(tool, designer, params.arguments ?? {}, signal) }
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
      return refused(400, UNSUPPORTED_VERSION, `This server speaks MCP ${PROTOCOL_VERSIONS.join(' and ')}`, { supported: PROTOCOL_VERSIONS, requested: version })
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

    const method = Object.hasOwn(methods, message.method) ? methods[message.method] : undefined
    if (!method) return respond(message.id, { error: { code: METHOD_NOT_FOUND, message: `There's no method ${JSON.stringify(message.method)}` } })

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

/** A tool's result, from what its use case found or what went wrong. */
function answer(result) {
  if (result.notFound) return failed(NOT_YOURS)
  if (result.errors) return failed(result.errors.join('\n'))
  if (result.tooMany) return failed(result.tooMany)
  return { content: [text(typeof result.found === 'string' ? result.found : JSON.stringify(result.found))], isError: false }
}

function failed(why) {
  return { content: [text(why)], isError: true }
}

function text(value) {
  return { type: 'text', text: value }
}

/** The response to the request `id`: `{ result }` or `{ error }`. */
function respond(id, outcome) {
  return json(200, { jsonrpc: '2.0', id, ...outcome })
}

/** Refuses a message, with an HTTP status, and a JSON-RPC error, to no request in particular. */
function refused(status, code, message, data) {
  return json(status, { jsonrpc: '2.0', id: null, error: { code, message, ...(data ? { data } : {}) } })
}

function json(status, value) {
  return { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE }, body: JSON.stringify(value) }
}
