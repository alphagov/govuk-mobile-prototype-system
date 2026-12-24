/**
 * The agent built in to the Build page: the designer says something there,
 * and Claude changes the prototype and answers.
 *
 * Its work is a loop. The model is sent the conversation, and answers with
 * tools to use, or a reply. The tools are used, their results added to the
 * conversation, and it's sent again, until there's a reply. The tools are in
 * tools.js.
 *
 * Ports:
 *
 * - `askModel({ system, tools, messages }, signal)`: asks the model, in the
 *   Messages API's shapes. Returns `{ content, stop_reason, usage }`, or
 *   `{ failed, detail }`, and never throws
 * - `conversations`: what's been said, which is kept, and the model's
 *   side of each conversation, which is only in memory
 * - `system`: what the model is told first, the same every time
 * - `references`: the guidance's references, by name
 * - `store`, `rootAdmin`, `model`, `uncounted` and `underWay`: what counting
 *   what it costs needs, and holding it to its limits (spending.js)
 * - `watching`: the Build pages open on each prototype, told what it's cost
 * - `images`: the bucket images are in, or undefined (images.js)
 * - and what the tools' use cases need (drafts.js and build.js)
 * - `now()`: the time, as an ISO 8601 string
 * - `log` and `logError`: given only numbers, and the names of errors,
 *   never anything said
 *
 * The conversation is only ever added to. The API refuses one whose earlier
 * messages have changed, and the cache is only of use to one that hasn't.
 * Once the server has restarted, the model's side is gone, so it starts a new
 * one, from what was said. So it does once there's no room for another image,
 * or one has been kept as long as it may be, or an admin has turned images
 * off, and there's one in it that the model hasn't had.
 */
import { MAX_MESSAGE } from '../domain/conversation.js'
import { isKept } from '../domain/image.js'
import { mayTalk } from '../domain/prototype.js'
import { pieces } from '../domain/reply.js'
import { CARRYING_ON, FORGETS, IMAGE_GONE, IMAGE_WITHHELD, MAX_CONVERSATION_BYTES, MAX_STEPS, MAX_TOKENS, NOT_READ, NO_ROOM, READ_REFERENCE, REFERENCES, WAS_STOPPED, WHILE_WORKING, WHY, bytesIn, counts, retold, tokensIn, usageLine } from '../domain/built-in-agent.js'
import { visualTokens } from '../../viewer/image.js'
import { reply as say } from './build.js'
import { openImage, whyNoImages } from './images.js'
import { costSoFar } from './prototypes.js'
import { count, whyNotAsk } from './spending.js'
import { TOOLS, said } from './tools.js'

/** Its tools, as the Messages API takes them. */
export const TOOL_DEFINITIONS = [
  ...TOOLS.map(({ name, description, properties, required = [] }) => ({ name, description, input_schema: { type: 'object', properties, required, additionalProperties: false } })),
  READ_REFERENCE,
]

const text = words => ({ type: 'text', text: words })

/**
 * Answers what the designer has said about their prototype `id` that it
 * hasn't read, and goes on until there's nothing more. Does nothing if it's
 * working on the prototype already, as it hears them between steps.
 * `mayGoOn()` is whether they're still signed in, and may still talk to it.
 */
export async function answer(designer, id, mayGoOn, ports) {
  const { conversations, logError } = ports
  const turn = conversations.begin(id)
  if (!turn) return
  const tell = words => {
    for (const piece of pieces(words, MAX_MESSAGE)) say(designer, id, piece, ports)
  }
  try {
    for (;;) {
      // Before what it's now asked is read, and so counts as said.
      const before = conversations.earlier(id)
      const messages = conversations.read(id)
      if (messages.length === 0) return
      const { history } = turn
      const { content, images } = await heard(messages, MAX_CONVERSATION_BYTES, id, ports)
      // One it hasn't had: a limit stopped it being asked, or it couldn't be.
      const off = whyNoImages(ports) !== undefined
      if (bytesIn([...history.images, ...images]) > MAX_CONVERSATION_BYTES || !history.images.every(({ at }) => isKept(at, ports.now())) || (off && history.unsent > 0)) turn.startAgain()
      const earlier = history.resumed ? retold(before, off ? IMAGE_WITHHELD : IMAGE_GONE) : []
      history.resumed = false
      history.messages.push(...earlier, { role: 'user', content: earlier.length > 0 ? [text(CARRYING_ON), ...content] : content })
      addTo(history, images)
      const { reply, why, limit } = await work(turn, designer, id, mayGoOn, ports)
      if (why === undefined) {
        tell(reply)
        continue
      }
      if (why === 'asked') turn.history.messages.push({ role: 'user', content: [text(WAS_STOPPED)] })
      // The server is stopping, the prototype's been deleted, or the chat's
      // been cleared: there's no one to tell, or nothing to say it about.
      if (turn.signal.aborted && !Object.hasOwn(WHY, turn.signal.reason)) return
      if (FORGETS.includes(why)) {
        Object.assign(turn.history, { messages: [], images: [], unsent: 0 })
        conversations.forget(id)
      }
      tell(typeof WHY[why] === 'function' ? WHY[why](limit) : WHY[why])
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
 * What the designer said, `messages`, as the Messages API takes it: each one's
 * images, then its words, after `before`, if there's something to say of them.
 * Returns `{ content, images }`, the blocks, and what's kept of the images
 * there were. Each is read from the bucket, and checked, only now. One that's
 * gone, or that there's no `room` for, in bytes, is said to be, in its place.
 * So is every one, if images are off by the time they've all been read.
 */
async function heard(messages, room, id, ports, before = '') {
  const content = []
  const images = []
  for (const { text: words, images: named = [] } of messages) {
    for (const each of named) {
      const { image, failed } = ports.images ? await openImage(id, each, ports) : {}
      if (!image) {
        content.push(text(failed ? NOT_READ : IMAGE_GONE))
        continue
      }
      const { type, width, height, bytes, at } = image
      if (bytesIn(images) + bytes.length > room) {
        content.push(text(NO_ROOM))
        continue
      }
      images.push({ at, size: bytes.length, tokens: visualTokens(width, height) })
      content.push({ type: 'image', source: { type: 'base64', media_type: type, data: bytes.toString('base64') } })
    }
    content.push(text(`${before}${words}`))
  }
  if (images.length > 0 && whyNoImages(ports)) return { content: content.map(block => block.type === 'image' ? text(IMAGE_WITHHELD) : block), images: [] }
  return { content, images }
}

/** Keeps, with the model's side of a conversation, what images have been added to it, and that it hasn't been sent them yet. */
function addTo(history, images) {
  history.images.push(...images)
  history.unsent += images.reduce((total, { tokens }) => total + tokens, 0)
}

/**
 * Says it stopped, on each prototype it was part-way through its work on
 * when the server last stopped, so no one is left waiting for an answer. It
 * doesn't go on by itself, as that costs money: the designer asks it to.
 * `hasBuiltIn` is whether it's still there.
 */
export function sayInterrupted({ conversations, now, hasBuiltIn }) {
  for (const id of conversations.interrupted()) {
    if (hasBuiltIn) conversations.add(id, { from: 'agent', text: WHY.restarted, at: now() })
  }
}

/**
 * Stops it working on the designer's prototype `id`, as they asked. Returns
 * `{ stopped }`, whether it was, or `{ notFound }`, as `say` does.
 */
export function stopAnswering(designer, id, { store, conversations }) {
  return mayTalk(store.prototype(id), designer) ? { stopped: conversations.stop(id) } : { notFound: true }
}

/** Takes steps until the model replies, `{ reply }`, or something stops it, `{ why }`, a name in WHY, with the `limit` it's about, if it is one. */
async function work({ history, signal }, designer, id, mayGoOn, ports) {
  const { system, conversations, log } = ports
  const stopped = () => signal.aborted ? signal.reason : mayGoOn() ? undefined : 'signedOut'
  const aborted = new Promise(resolve => signal.addEventListener('abort', () => resolve({ failed: signal.reason }), { once: true }))
  for (let step = 0; step < MAX_STEPS; step++) {
    if (stopped()) return { why: stopped() }
    // Before the conversation's own limit, as clearing the chat wouldn't help.
    const reached = whyNotAsk(designer, ports, history.unsent)
    if (reached !== undefined) return reached
    if (history.tokens >= MAX_TOKENS) return { why: 'tokens' }

    // Told to stop, it stops at once, and the answer is still counted when
    // it comes.
    const request = { system, tools: TOOL_DEFINITIONS, messages: history.messages }
    const { content, stop_reason, failed } = await Promise.race([ask(request, history, signal, designer, id, ports), aborted])
    if (signal.aborted) log('The built-in agent was stopped while it waited for the model, whose answer is counted if it comes')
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
      const result = stopped() ? { text: 'This wasn\'t done, as the designer stopped you', isError: true } : useTool(name, input, designer, id, ports)
      results.push({ type: 'tool_result', tool_use_id: use, content: result.text, is_error: result.isError })
    }
    const meanwhile = stopped() ? [] : conversations.read(id)
    const { content: more, images } = await heard(meanwhile, MAX_CONVERSATION_BYTES - bytesIn(history.images), id, ports, `${WHILE_WORKING}\n\n`)
    history.messages.push({ role: 'assistant', content }, { role: 'user', content: [...results, ...more] })
    addTo(history, images)
  }
  return { why: 'steps' }
}

/** Asks the model, about the prototype `id`, and counts what its answer used as it comes: it's paid for, whatever's done with it. */
async function ask(request, history, signal, designer, id, ports) {
  const asked = { designer: designer.id }
  ports.underWay.add(asked)
  const sent = history.unsent
  const answer = await ports.askModel(request, signal)
  ports.underWay.delete(asked)
  // What its images cost is in what it used, from now on.
  if (!answer.failed) history.unsent = Math.max(0, history.unsent - sent)
  if (!answer.failed) used(counts(answer.usage), history, id, ports)
  else if (answer.detail) ports.logError(`The built-in agent couldn't ask the model: ${answer.detail}`)
  return answer
}

/**
 * Counts the tokens an answer used: towards its conversation's limit, in
 * memory; and in the store, towards what the prototype has cost, and the
 * limits on that. If the store can't keep them, the designer still gets the
 * answer. The Build pages open on it are told what it's cost so far.
 */
function used(tokens, history, prototype, ports) {
  history.tokens += tokensIn(tokens)
  count(prototype, tokens, ports)
  ports.log(usageLine(tokens, history.tokens))
  ports.watching.tell(prototype, 'cost', costSoFar(prototype, ports))
}

/** Uses a tool on the prototype `id`, with what the model asked, `input`. Returns `{ text, isError }`. */
function useTool(name, input, designer, id, ports) {
  const failed = words => ({ text: words, isError: true })
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return failed('Send the tool\'s arguments as an object')
  if (name === READ_REFERENCE.name) {
    return REFERENCES.includes(input.name) ? { text: ports.references[input.name], isError: false } : failed(`There's no reference called that. There are ${REFERENCES.join(', ')}`)
  }
  const tool = TOOLS.find(tool => tool.name === name)
  if (!tool) return failed(`There's no tool called that. There are ${TOOL_DEFINITIONS.map(({ name }) => name).join(', ')}`)
  if (Object.keys(tool.properties).length === 0 && Object.keys(input).length > 0) return failed(`${name} takes nothing`)
  return said(tool.run(designer, id, input, ports))
}
