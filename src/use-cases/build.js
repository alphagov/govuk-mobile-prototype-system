/**
 * The Build page: a designer watching their prototype change as their agent
 * works on it, and their agent showing them things on it.
 *
 * And the conversation on the page, between the designer and their agent.
 *
 * Ports:
 *
 * - `store`: where prototypes and their versions are kept
 * - `watching`: the Build pages open on each prototype
 * - `conversations`: what the designer and their agent have said about each,
 *   and the agents waiting for the designer's next message
 * - `now()`: the time, as an ISO 8601 string
 * - `hasBuiltIn` and `uncounted`: what `costSoFar` needs (prototypes.js)
 *
 * A prototype that's someone else's is answered as one that doesn't exist,
 * as everywhere else.
 */
import { introductionFor } from '../domain/built-in-agent.js'
import { readAsking, readMessage, slowDown, tooMany } from '../domain/conversation.js'
import { readLook } from '../domain/look.js'
import { mayTalk } from '../domain/prototype.js'
import { readShow } from '../domain/show.js'
import { draftOnShow, draftState } from './drafts.js'
import { costSoFar, mayOpenPrototype } from './prototypes.js'

/**
 * Starts the designer watching their prototype `id`: `watcher`, `{ tell,
 * end }`, is told of each version saved, each change to its draft or its
 * look, each thing shown, each message, the chat being cleared, and what
 * their agent is doing, until `stop()`. Returns `{ latest, draft, look,
 * clearedTo, messages, agent, talk, introduction, stop }`: the
 * latest version's number and when it was saved, whether the draft is that
 * version and passes the checks, how rough it looks, the last message
 * cleared, by its id, or 0, what's been said since, what their agent
 * is doing now, `{ listening, working, delivered }`, whether they may
 * talk to it: an admin only watches; and what the agent built in to the page
 * says first, if it's there and nothing's been said, which it says again
 * when the chat's cleared. And `cost`, what that agent has cost on it so far,
 * if they're to be told: the watcher is told of each change to that, too. Or
 * `{ notFound }`.
 */
export function watch(designer, id, watcher, ports) {
  const { store, watching, conversations } = ports
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const { version, savedAt } = store.latestVersion(id)
  const messages = conversations.messages(id)
  const agent = conversations.agent(id)
  const prototype = store.prototype(id)
  const talk = mayTalk(prototype, designer)
  const tell = (event, data) => {
    watcher.tell(event, data)
    const introduction = event === 'cleared' ? introductionFor({ answers: agent.answers, messages: [], talk }) : undefined
    if (introduction !== undefined) watcher.tell('introduction', { text: introduction })
  }
  return {
    latest: { version, savedAt },
    draft: draftState(id, ports),
    look: prototype.look,
    cost: costSoFar(id, ports),
    clearedTo: conversations.clearedTo(id),
    messages,
    agent,
    talk,
    introduction: introductionFor({ answers: agent.answers, messages, talk }),
    stop: watching.add(id, { tell, end: watcher.end }),
  }
}

/**
 * Shows the Build pages open on the designer's prototype `id` what their
 * agent asked: a screen, a component, a caption, in its draft, which the
 * pages show, once it passes the checks. Nothing is kept. Returns
 * `{ watching }`, how many pages were shown it, or `{ errors }`, or
 * `{ notFound }`.
 */
export function show(designer, id, asked, ports) {
  const { store, watching } = ports
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const draft = draftOnShow(id, ports)
  if (draft.errors) return draft
  const read = readShow(asked, draft.prototype)
  if (read.errors) return read
  return { watching: watching.tell(id, 'show', read.show) }
}

/**
 * Chooses how rough the prototype `id` looks to everyone it's shown to, and
 * keeps it, for anyone who may open its Build page, so an admin too. Every
 * Build page open on it hears. It's no part of the prototype, or of any
 * version of it. Returns `{ look }`, null for the app's own, or `{ errors }`,
 * or `{ notFound }`.
 */
export function chooseLook(designer, id, asked, { store, watching }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const read = readLook(asked)
  if (read.errors) return read
  store.setLook(id, read.look)
  watching.tell(id, 'look', read)
  return read
}

/**
 * The designer says something to their agent, from the Build page. Returns
 * `{ sent: { id } }`, or `{ errors }`, or `{ tooMany }`, a sentence saying
 * so, or `{ notFound }`. An admin may watch someone else's prototype, but
 * not talk to its agent: to them it's `{ notFound }`. Throws, having said
 * nothing, if it can't be kept, so the page can say it wasn't sent.
 */
export function say(designer, id, asked, ports) {
  if (!mayTalk(ports.store.prototype(id), designer)) return { notFound: true }
  const result = send('designer', designer, id, asked, ports)
  return result.sent ? { sent: { id: result.sent.id } } : result
}

/**
 * The designer clears the conversation on their prototype `id`'s Build page:
 * what's been said is deleted, for good, the agent built in to the page
 * stops, and forgets it, and every page open on it is told. What it's cost,
 * and the limits on that, stay as they are. Returns `{ cleared: true }`, or
 * `{ notFound }`, as `say` does. Throws, having done nothing, if it can't.
 */
export function clearChat(designer, id, { store, watching, conversations }) {
  if (!mayTalk(store.prototype(id), designer)) return { notFound: true }
  watching.tell(id, 'cleared', { upTo: conversations.clear(id) })
  return { cleared: true }
}

/**
 * The designer's agent says something to them, on the Build page. Returns
 * `{ sent: { id, watching } }`, with how many pages it reached, or what
 * `say` does. If it can't be kept, the pages are still sent it, with `kept:
 * false`, so they say so.
 */
export function reply(designer, id, asked, ports) {
  return send('agent', designer, id, asked, ports)
}

function send(from, designer, id, asked, { store, watching, conversations, now }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const read = readMessage(asked)
  if (read.errors) return read
  const at = now()
  if (tooMany(conversations.sent(id), from, at)) return { tooMany: slowDown(from) }
  const message = conversations.add(id, { from, text: read.text, at })
  return { sent: { id: message.id, watching: watching.tell(id, 'message', message) } }
}

/**
 * The designer's agent did something with their prototype `id` through the
 * API, other than waiting for a message or sending one: their Build pages
 * hear it's working. Someone else's prototype is left alone.
 */
export function worked(designer, id, { store, conversations }) {
  if (mayOpenPrototype(designer, id, store)) conversations.worked(id)
}

/** The most agents that may wait for messages about one prototype at once. */
export const MAX_WAITING = 3

/**
 * What's been said about the designer's prototype `id` since the message
 * `after`, as the agent asks, in `query`. If the designer has said nothing
 * since, it waits up to `wait` seconds for them to, or until `signal` is
 * aborted. Returns `{ heard: { messages, next, watching } }`: the messages,
 * both sides', oldest first; the id to ask after next time; and how many
 * Build pages are open. Or `{ errors }`, `{ tooMany }` or `{ notFound }`.
 *
 * The designer's messages it returns are delivered, and the agent is
 * working on them. Asking without waiting, as an agent does between steps
 * of its work, is working too. Waiting for a message isn't.
 */
export async function hear(designer, id, query, signal, { store, watching, conversations }) {
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const asked = readAsking(query)
  if (asked.errors) return asked
  const since = () => conversations.messages(id).filter(message => message.id > asked.after)
  if (asked.wait > 0 && !since().some(message => message.from === 'designer')) {
    if (conversations.waiting(id) >= MAX_WAITING) return { tooMany: `You're already waiting for messages about this prototype ${MAX_WAITING} times. Wait for one of those to answer` }
    await conversations.wait(id, asked.wait * 1000, signal)
    // It may have been deleted while the agent waited.
    if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  }
  const messages = since()
  const theirs = messages.filter(message => message.from === 'designer')
  if (theirs.length > 0) conversations.delivered(id, theirs.at(-1).id)
  else if (asked.wait === 0) conversations.worked(id)
  return { heard: { messages, next: messages.at(-1)?.id ?? asked.after, watching: watching.count(id) } }
}

/**
 * What the designer has said about their prototype `id` that no agent has
 * read yet, as `hear` hears it, after the last message of theirs an agent
 * read: so an agent that doesn't keep the id of the last message it has,
 * as one using the MCP server's tools, hears each once. Waits up to `wait`
 * seconds, or none, for them to say something, if they haven't. Returns
 * `{ heard: { messages, watching } }`, the designer's messages alone, or
 * what `hear` does.
 */
export async function hearUnread(designer, id, wait, signal, ports) {
  const query = new URLSearchParams({ after: String(ports.conversations.agent(id).delivered), wait: String(wait) })
  const result = await hear(designer, id, query, signal, ports)
  if (!result.heard) return result
  const { messages, watching } = result.heard
  return { heard: { messages: messages.filter(message => message.from === 'designer'), watching } }
}
