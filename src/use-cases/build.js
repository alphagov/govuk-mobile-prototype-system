/**
 * The Build page: a designer watching their prototype change as Claude works
 * on it, Claude showing them things on it, and the conversation between them.
 *
 * Ports:
 *
 * - `store`: where prototypes and their versions are kept
 * - `watching`: the Build pages open on each prototype
 * - `conversations`: what the designer and Claude have said about each
 * - `images`, `uploads` and `logError`: what images in the chat need
 *   (images.js)
 * - `now()`: the time, as an ISO 8601 string
 * - `hasBuiltIn`: whether Claude is here, which it isn't without a model
 * - `uncounted`: what `costSoFar` needs (prototypes.js)
 * - `rootAdmin`: the root admin's address, or undefined
 *
 * A prototype that's someone else's is answered as one that doesn't exist,
 * as everywhere else.
 */
import { INTRODUCTION, WHY } from '../domain/built-in-agent.js'
import { SLOW_DOWN, readMessage, tooMany } from '../domain/conversation.js'
import { readLook } from '../domain/look.js'
import { personFrom } from '../domain/people.js'
import { mayTalk } from '../domain/prototype.js'
import { readShow } from '../domain/show.js'
import { draftOnShow, draftState } from './drafts.js'
import { checkSent, deleteImages, imagesOf, whyNoImages } from './images.js'
import { costSoFar, mayOpenPrototype } from './prototypes.js'

/**
 * Starts the designer watching their prototype `id`: `watcher`, `{ tell,
 * end }`, is told of each version saved, each change to its draft or its
 * look, each thing shown, each message, the chat being cleared, and what
 * Claude is doing, until `stop()`. Returns `{ latest, draft, look,
 * clearedTo, messages, agent, talk, claude, images, introduction, stop }`: the
 * latest version's number and when it was saved, whether the draft is that
 * version and passes the checks, how rough it looks, the last message
 * cleared, by its id, or 0, what's been said since, what Claude is doing now,
 * `{ working, delivered }`, whether they may talk to it: an admin only
 * watches; whether it's here; whether they may add images to what they say,
 * `{ add }`, which the watcher's told again as an admin turns them off or on,
 * or undefined if they never may; and what it says first, to who may talk to it,
 * if it's here and nothing's been said, which it says again when the chat's
 * cleared: its introduction, or that it's off for them. And `cost`, what Claude has cost on it so far, if they're to be
 * told: the watcher is told of each change to that, too. Or `{ notFound }`.
 */
export function watch(designer, id, watcher, ports) {
  const { store, watching, conversations, hasBuiltIn, rootAdmin, images } = ports
  if (!mayOpenPrototype(designer, id, store)) return { notFound: true }
  const { version, savedAt } = store.latestVersion(id)
  const messages = conversations.messages(id)
  const prototype = store.prototype(id)
  const talk = mayTalk(prototype, designer)
  // Asked again when the chat's cleared, as it may have been turned off since.
  const introduction = () => {
    if (!talk || !hasBuiltIn) return undefined
    return personFrom(store.person(designer.id), rootAdmin)?.claude === 'on' ? INTRODUCTION : WHY.claudeOff
  }
  // An admin never may, nor anyone where there's no bucket.
  const mayAdd = () => talk && hasBuiltIn && images !== undefined ? { add: whyNoImages(ports) === undefined } : undefined
  const tell = (event, data) => {
    if (event === 'images') {
      const may = mayAdd()
      if (may) watcher.tell(event, may)
      return
    }
    watcher.tell(event, data)
    const text = event === 'cleared' ? introduction() : undefined
    if (text !== undefined) watcher.tell('introduction', { text })
  }
  return {
    latest: { version, savedAt },
    draft: draftState(id, ports),
    look: prototype.look,
    cost: costSoFar(id, ports),
    clearedTo: conversations.clearedTo(id),
    messages,
    agent: conversations.agent(id),
    talk,
    claude: hasBuiltIn,
    images: mayAdd(),
    introduction: messages.length === 0 ? introduction() : undefined,
    stop: watching.add(id, { designer: designer.id, tell, end: watcher.end }),
  }
}

/**
 * Shows the Build pages open on the designer's prototype `id` what Claude
 * asked: a screen, a component, a caption, in its draft, which the pages
 * show, once it passes the checks. Nothing is kept. Returns `{ watching }`,
 * how many pages were shown it, or `{ errors }`, or `{ notFound }`.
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
 * The designer says something to Claude, from the Build page, with any images
 * they've uploaded to go with it, which are checked first. That takes a
 * moment, so `who()` finds the designer afresh, and is asked again after:
 * they may have signed out. Returns
 * `{ sent: { id } }`, or `{ errors }`, or `{ tooMany }` or
 * `{ unavailable }`, a sentence saying so, or `{ notFound }`. An admin may
 * watch someone else's prototype, but not talk to Claude there: to them it's
 * `{ notFound }`. Where Claude isn't, nothing would answer, so it's
 * `{ unavailable }`. Throws, having said nothing, if it can't be kept, so the
 * page can say it wasn't sent.
 */
export async function say(who, id, asked, ports) {
  const { store, watching, conversations, now, hasBuiltIn } = ports
  const may = () => mayTalk(store.prototype(id), who())
  if (!may()) return { notFound: true }
  if (!hasBuiltIn) return { unavailable: 'The agent is not set up on this site, so nothing would answer' }
  const read = readMessage(asked)
  if (read.errors) return read
  if (tooMany(conversations.sent(id), now())) return { tooMany: SLOW_DOWN }
  if (read.images.length > 0) {
    const checked = await checkSent(id, read.images, ports)
    if (checked.errors || checked.unavailable) return checked
    if (!may()) return { notFound: true }
    if (tooMany(conversations.sent(id), now())) return { tooMany: SLOW_DOWN }
  }
  const message = conversations.add(id, { from: 'designer', text: read.text, images: read.images, at: now() })
  watching.tell(id, 'message', message)
  return { sent: { id: message.id } }
}

/**
 * The designer clears the conversation on their prototype `id`'s Build page:
 * what's been said is deleted, for good, and its images, Claude stops, and
 * forgets it, and every page open on it is told. What it's cost, and the limits
 * on that, stay as they are. Returns `{ cleared: true }`, or `{ notFound }`, as
 * `say` does. Throws, having done nothing, if it can't.
 */
export function clearChat(designer, id, ports) {
  const { store, watching, conversations } = ports
  if (!mayTalk(store.prototype(id), designer)) return { notFound: true }
  const images = imagesOf(id, ports)
  watching.tell(id, 'cleared', { upTo: conversations.clear(id) })
  deleteImages(id, images, ports)
  return { cleared: true }
}

/**
 * Claude says something to the designer, `text`, no longer than a message
 * may be, on the Build page. If it can't be kept, the pages are still sent
 * it, with `kept: false`, so they say so. Nothing's said of a prototype
 * that's been deleted.
 */
export function reply(designer, id, text, { store, watching, conversations, now }) {
  if (!mayOpenPrototype(designer, id, store)) return
  watching.tell(id, 'message', conversations.add(id, { from: 'agent', text, at: now() }))
}
