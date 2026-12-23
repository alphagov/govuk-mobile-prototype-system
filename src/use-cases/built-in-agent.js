/**
 * The agent built in to the Build page: the designer says something there,
 * and Claude changes the prototype and answers, with no agent of theirs.
 *
 * Its work is a loop. The model is sent the conversation, and answers with
 * tools to use, or a reply. The tools are used, their results added to the
 * conversation, and it's sent again, until there's a reply. The tools are
 * the MCP server's (tools.js), so its limits are any agent's.
 *
 * Ports:
 *
 * - `askModel({ system, tools, messages }, signal)`: asks the model, in the
 *   Messages API's shapes. Returns `{ content, stop_reason, usage }`, or
 *   `{ failed, detail }`, and never throws
 * - `useCases`: what an agent can do, as the MCP server's are, with their
 *   own ports given
 * - `conversations`: what's been said, which is kept, who's there, and the
 *   model's side of each conversation, which is only in memory
 * - `system`: what the model is told first, the same every time
 * - `references`: the skill's references, by name
 * - `store`: where what it's used is kept, so it outlasts the server
 * - `model`: the model's name, which that's kept by
 * - `uncounted`: the prototypes with tokens the store couldn't keep the
 *   count of, a set, in memory
 * - `watching`: the Build pages open on each prototype, told what it's cost
 * - `now()`: the time, as an ISO 8601 string
 * - `log` and `logError`: given only numbers, and the names of errors,
 *   never anything said
 *
 * The conversation is only ever added to. The API refuses one whose earlier
 * messages have changed, and the cache is only of use to one that hasn't.
 * Once the server has restarted, the model's side is gone, so it starts a new
 * one, from what was said.
 */
import { MAX_MESSAGE } from '../domain/conversation.js'
import { mayTalk } from '../domain/prototype.js'
import { pieces } from '../domain/reply.js'
import { CARRYING_ON, FORGETS, MAX_STEPS, MAX_TOKENS, MAX_TOKENS_A_DAY, READ_REFERENCE, REFERENCES, TOOL_NAMES, WAS_STOPPED, WHILE_WORKING, WHY, counts, dayOf, retold, tokensIn, usageLine } from '../domain/built-in-agent.js'
import { costSoFar } from './prototypes.js'
import { TOOLS, said } from './tools.js'

const OWN_TOOLS = TOOLS.filter(({ name }) => TOOL_NAMES.includes(name))

/** Its tools, as the Messages API takes them. None takes a prototype's id. */
export const TOOL_DEFINITIONS = [
  ...OWN_TOOLS.map(({ name, description, properties, required = [] }) => ({ name, description, input_schema: { type: 'object', properties, required, additionalProperties: false } })),
  READ_REFERENCE,
]

const text = words => ({ type: 'text', text: words })

/**
 * Answers what the designer has said about their prototype `id` that no
 * agent has read, and goes on until there's nothing more. Does nothing if
 * an agent of theirs is connected, as it's that agent's to answer, or if
 * it's working on the prototype already, as it hears them between steps.
 * `mayGoOn()` is whether they're still signed in, and may still talk to it.
 */
export async function answer(designer, id, mayGoOn, ports) {
  const { conversations, useCases, logError } = ports
  if (conversations.outside(id)) return
  const turn = conversations.begin(id)
  if (!turn) return
  const tell = words => {
    for (const piece of pieces(words, MAX_MESSAGE)) useCases.reply(designer, id, { text: piece })
  }
  try {
    for (;;) {
      // Before what it's now asked is read, and so counts as said.
      const earlier = turn.history.resumed ? retold(conversations.earlier(id)) : []
      const messages = await unread(designer, id, ports)
      if (messages.length === 0) return
      turn.history.resumed = false
      const asked = earlier.length > 0 ? [CARRYING_ON, ...messages] : messages
      turn.history.messages.push(...earlier, { role: 'user', content: asked.map(text) })
      const { reply, why } = await work(turn, designer, id, mayGoOn, ports)
      if (why === undefined) {
        tell(reply)
        continue
      }
      if (why === 'asked') turn.history.messages.push({ role: 'user', content: [text(WAS_STOPPED)] })
      // The server is stopping, the prototype's been deleted, or the chat's
      // been cleared: there's no one to tell, or nothing to say it about.
      if (turn.signal.aborted && turn.signal.reason !== 'asked') return
      if (FORGETS.includes(why)) {
        turn.history.messages = []
        conversations.forget(id)
      }
      tell(WHY[why])
      return
    }
  } catch (error) {
    // Its message could quote what was said.
    logError(`The built-in agent stopped: ${error.name}`)
    tell(WHY.broken)
  } finally {
    turn.finish()
  }
}

/**
 * Says it stopped, on each prototype it was part-way through its work on
 * when the server last stopped, so no one is left waiting for an answer. It
 * doesn't go on by itself, as that costs money: the designer asks it to.
 * `agentOn(id)` is whether it's still there.
 */
export function sayInterrupted(agentOn, { conversations, now }) {
  for (const id of conversations.interrupted()) {
    if (agentOn(id)) conversations.add(id, { from: 'agent', text: WHY.restarted, at: now() })
  }
}

/**
 * Stops it working on the designer's prototype `id`, as they asked. Returns
 * `{ stopped }`, whether it was, or `{ notFound }`, as `say` does.
 */
export function stopAnswering(designer, id, { store, conversations }) {
  return mayTalk(store.prototype(id), designer) ? { stopped: conversations.stop(id) } : { notFound: true }
}

/** Takes steps until the model replies, `{ reply }`, or something stops it, `{ why }`, a name in WHY. */
async function work({ history, signal }, designer, id, mayGoOn, ports) {
  const { system, store, now, log } = ports
  const stopped = () => signal.aborted ? 'asked' : mayGoOn() ? undefined : 'signedOut'
  const aborted = new Promise(resolve => signal.addEventListener('abort', () => resolve({ failed: 'asked' }), { once: true }))
  for (let step = 0; step < MAX_STEPS; step++) {
    if (stopped()) return { why: stopped() }
    if (history.tokens >= MAX_TOKENS) return { why: 'tokens' }
    if (store.tokensOn(dayOf(now())) >= MAX_TOKENS_A_DAY) return { why: 'today' }

    // Told to stop, it stops at once, and the answer is still counted when
    // it comes.
    const request = { system, tools: TOOL_DEFINITIONS, messages: history.messages }
    const { content, stop_reason, failed } = await Promise.race([ask(request, history, signal, id, ports), aborted])
    if (failed === 'asked') log('The built-in agent was stopped while it waited for the model, whose answer is counted if it comes')
    if (failed) return { why: failed }
    // Stopped while it was thinking: what it answered isn't used.
    if (stopped()) return { why: stopped() }

    // An answer that was cut off or refused isn't kept: a tool in it may be
    // only half written, and is never used.
    if (stop_reason === 'refusal') return { why: 'refusal' }
    if (stop_reason === 'max_tokens') return { why: 'tooLong' }
    if (stop_reason === 'end_turn') {
      if (content.length > 0) history.messages.push({ role: 'assistant', content })
      const reply = content.filter(({ type }) => type === 'text').map(block => block.text).join('\n\n').trim()
      return reply === '' ? { why: 'silent' } : { reply }
    }
    const asked = content.filter(({ type }) => type === 'tool_use')
    if (stop_reason !== 'tool_use' || asked.length === 0) return { why: 'unknown' }

    // Every result goes back in one message, with what the designer has
    // said meanwhile after them, never in them. Both are added at once, so
    // a tool's use is never kept without its result.
    const results = []
    for (const { id: use, name, input } of asked) {
      const result = stopped() ? { text: 'This wasn\'t done, as the designer stopped you', isError: true } : await useTool(name, input, designer, id, ports)
      results.push({ type: 'tool_result', tool_use_id: use, content: result.text, is_error: result.isError })
    }
    const meanwhile = stopped() ? [] : await unread(designer, id, ports)
    history.messages.push({ role: 'assistant', content }, { role: 'user', content: [...results, ...meanwhile.map(words => text(`${WHILE_WORKING}\n\n${words}`))] })
  }
  return { why: 'steps' }
}

/** Asks the model, about the prototype `id`, and counts what its answer used as it comes: it's paid for, whatever's done with it. */
async function ask(request, history, signal, id, ports) {
  const answer = await ports.askModel(request, signal)
  if (!answer.failed) count(counts(answer.usage), history, id, ports)
  else if (answer.detail) ports.logError(`The built-in agent couldn't ask the model: ${answer.detail}`)
  return answer
}

/**
 * Counts the tokens an answer used: towards its conversation's limit, in
 * memory; and in the store, towards what the prototype has cost and the
 * day's limit. If the store can't keep them, the designer still gets the
 * answer, the log says so, the line after it saying how many, and so do the
 * Build pages open on it, which are told what it's cost so far either way.
 */
function count(used, history, prototype, ports) {
  const { store, watching, uncounted, model, now, log, logError } = ports
  history.tokens += tokensIn(used)
  const day = dayOf(now())
  let today
  try {
    store.addUsage({ prototype, day, model, ...used })
    today = store.tokensOn(day)
  } catch (error) {
    uncounted.add(prototype)
    // SQLite's own words for the kind of error, such as "database is locked".
    logError(`The built-in agent couldn't keep the count of these tokens, so they're missing from costs and the daily limit: ${error.errstr ?? error.name}`)
  }
  log(usageLine(used, history.tokens, today))
  watching.tell(prototype, 'cost', costSoFar(prototype, ports))
}

/** Uses a tool on the prototype `id`, with what the model asked, `input`. Returns `{ text, isError }`. */
async function useTool(name, input, designer, id, { useCases, references }) {
  const failed = words => ({ text: words, isError: true })
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return failed('Send the tool\'s arguments as an object')
  if (name === READ_REFERENCE.name) {
    return REFERENCES.includes(input.name) ? { text: references[input.name], isError: false } : failed(`There's no reference called that. There are ${REFERENCES.join(', ')}`)
  }
  const tool = OWN_TOOLS.find(tool => tool.name === name)
  if (!tool) return failed(`There's no tool called that. There are ${TOOL_DEFINITIONS.map(({ name }) => name).join(', ')}`)
  if (Object.keys(tool.properties).length === 0 && Object.keys(input).length > 0) return failed(`${name} takes nothing`)
  const result = await tool.run(useCases, designer, id, input)
  return result.notFound ? failed('The prototype has been deleted') : said(result)
}

/**
 * What the designer has said that no agent has read, each message's text,
 * which reads it. Nothing, if an agent of theirs is listening: it's that
 * agent's to answer.
 */
async function unread(designer, id, { conversations, useCases }) {
  if (conversations.outside(id)) return []
  const { heard } = await useCases.hearUnread(designer, id, 0)
  return heard?.messages.map(message => message.text) ?? []
}
