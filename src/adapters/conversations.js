/**
 * The conversation on each prototype's Build page, between the designer and
 * their agent, and the agents waiting for the designer's next message. Held
 * in this server's memory, and never kept: it's gone when the server
 * restarts, as on each deploy. Like who's watching (watching.js), it needs
 * one server task.
 *
 * It's a designer's own words, so it's never logged, and only the
 * prototype's designer, and their agent, can read it.
 */
import { KEPT, nextId } from '../domain/conversation.js'

/** How long an agent counts as listening after it last waited for a message, as it reads one and asks again. */
const GRACE_MILLISECONDS = 10_000

/**
 * A new record of conversations, with none in it. `onListening(id,
 * listening)` is told when an agent starts or stops listening for messages
 * about the prototype `id`.
 */
export function conversations({ onListening = () => {} } = {}) {
  const all = new Map()
  const of = id => {
    if (!all.has(id)) all.set(id, { messages: [], last: 0, waiters: new Set(), listening: false, quiet: undefined, ended: false })
    return all.get(id)
  }
  let stopping = false

  const hear = (id, conversation, listening) => {
    if (conversation.listening === listening) return
    conversation.listening = listening
    onListening(id, listening)
  }

  return {
    /** What's been said about the prototype `id`, oldest first, each `{ id, from, text, at }`. */
    messages: id => all.get(id)?.messages ?? [],

    /**
     * Adds a message, `{ from, text, at }`, from the designer or the agent,
     * giving it its id. Wakes the agents waiting for one from the designer.
     * Returns it.
     */
    add(id, { from, text, at }) {
      const conversation = of(id)
      const message = { id: nextId(conversation.last, at), from, text, at }
      conversation.last = message.id
      conversation.messages.push(message)
      conversation.messages.splice(0, conversation.messages.length - KEPT)
      if (from === 'designer') for (const waiter of conversation.waiters) waiter()
      return message
    },

    /**
     * Waits for a message from the designer about the prototype `id`, for at
     * most `milliseconds`, or until `signal` is aborted, as when the agent
     * goes away, or the server stops. Resolves when it's time to answer.
     */
    wait(id, milliseconds, signal) {
      const conversation = of(id)
      clearTimeout(conversation.quiet)
      hear(id, conversation, true)
      return new Promise(resolve => {
        if (stopping) return resolve()
        const done = () => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', done)
          conversation.waiters.delete(done)
          if (conversation.waiters.size === 0 && !conversation.ended) {
            clearTimeout(conversation.quiet)
            conversation.quiet = setTimeout(() => hear(id, conversation, false), stopping ? 0 : GRACE_MILLISECONDS)
          }
          resolve()
        }
        const timer = setTimeout(done, milliseconds)
        signal?.addEventListener('abort', done)
        conversation.waiters.add(done)
      })
    },

    /** How many agents are waiting for a message about the prototype `id`. */
    waiting: id => all.get(id)?.waiters.size ?? 0,

    /** Whether an agent is listening for messages about the prototype `id`: waiting for one, or just asked. */
    listening: id => all.get(id)?.listening ?? false,

    /**
     * Forgets the conversation about the prototype `id`, as when it's
     * deleted, and answers every agent waiting for a message about it.
     */
    end(id) {
      const conversation = all.get(id)
      if (!conversation) return
      all.delete(id)
      conversation.ended = true
      clearTimeout(conversation.quiet)
      for (const waiter of conversation.waiters) waiter()
    },

    /** Answers every agent waiting, as the server stops, so it needn't wait for them. */
    endAll() {
      stopping = true
      for (const conversation of all.values()) {
        for (const waiter of conversation.waiters) waiter()
        clearTimeout(conversation.quiet)
      }
    },
  }
}
