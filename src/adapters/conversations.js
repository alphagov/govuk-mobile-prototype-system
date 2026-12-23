/**
 * The conversation on each prototype's Build page, between the designer and
 * their agent, the agents waiting for the designer's next message, and what
 * the agent is doing. Held in this server's memory, and never kept: it's
 * gone when the server restarts, as on each deploy. Like who's watching
 * (watching.js), it needs one server task.
 *
 * It's a designer's own words, so it's never logged, and only the
 * prototype's designer, and their agent, can read it.
 *
 * What the agent is doing, for each prototype, `{ listening, working,
 * delivered }`:
 *
 * - `listening`: an agent is waiting for a message, or has just asked
 * - `working`: it's done something with the prototype, such as saving it,
 *   or reading what the designer said, in the last WORKING_SECONDS, and
 *   hasn't replied since
 * - `delivered`: the id of the designer's last message an agent has read:
 *   the ones after it are waiting to be
 * - `answers`, only if there's an agent built in to the prototype's page
 *   (src/use-cases/built-in-agent.js): who the designer's next message is
 *   for, `'outside'`, if an agent of theirs is connected, by `outside`, or
 *   `'built-in'`
 *
 * The built-in agent's side of each conversation is here too, so it's
 * forgotten with it: its `turn`, while it's working, and its `history`,
 * what the model has been sent and has answered, and the tokens that took.
 */
import { KEPT, WORKING_SECONDS, nextId } from '../domain/conversation.js'

/** How long an agent counts as listening after it last waited for a message, as it reads one and asks again. */
const GRACE_MILLISECONDS = 10_000

/**
 * A new record of conversations, with none in it. `onChange(id, agent)` is
 * told what the agent is doing about the prototype `id`, whenever it
 * changes. `workingFor` is how long an agent counts as working, in
 * milliseconds. `builtIn(id)` is whether there's an agent built in to
 * the page of the prototype `id`, which never changes while the server runs.
 */
export function conversations({ onChange = () => {}, workingFor = WORKING_SECONDS * 1000, builtIn = () => false } = {}) {
  const all = new Map()
  const of = id => {
    if (!all.has(id)) all.set(id, { builtIn: builtIn(id), messages: [], last: 0, waiters: new Set(), listening: false, working: false, delivered: 0, quiet: undefined, idle: undefined, ended: false, turn: undefined, history: { messages: [], tokens: 0 } })
    return all.get(id)
  }
  let stopping = false

  // The built-in agent never listens, and it's what's working in its turn.
  const outside = ({ listening, working, turn }) => listening || (working && turn === undefined)
  const agentOf = ({ builtIn, listening, working, delivered, turn }) => ({ listening, working, delivered, ...(builtIn ? { answers: outside({ listening, working, turn }) ? 'outside' : 'built-in' } : {}) })
  const change = (id, conversation, changes) => {
    if (conversation.ended || Object.entries(changes).every(([name, value]) => conversation[name] === value)) return
    Object.assign(conversation, changes)
    onChange(id, agentOf(conversation))
  }
  const startWorking = (id, conversation, more = {}) => {
    clearTimeout(conversation.idle)
    change(id, conversation, { working: true, ...more })
    // In its turn, the built-in agent is working however long it thinks.
    if (conversation.turn) return
    conversation.idle = setTimeout(() => change(id, conversation, { working: false }), workingFor)
  }
  const stopWorking = (id, conversation) => {
    if (conversation.turn) return
    clearTimeout(conversation.idle)
    change(id, conversation, { working: false })
  }

  return {
    /** What's been said about the prototype `id`, oldest first, each `{ id, from, text, at }`. */
    messages: id => all.get(id)?.messages ?? [],

    /** What the agent is doing about the prototype `id`: `{ listening, working, delivered }`. */
    agent: id => agentOf(all.get(id) ?? { builtIn: builtIn(id), listening: false, working: false, delivered: 0 }),

    /**
     * Adds a message, `{ from, text, at }`, from the designer or the agent,
     * giving it its id. Wakes the agents waiting for one from the designer.
     * The agent's is it done working. Returns it.
     */
    add(id, { from, text, at }) {
      const conversation = of(id)
      const message = { id: nextId(conversation.last, at), from, text, at }
      conversation.last = message.id
      conversation.messages.push(message)
      conversation.messages.splice(0, conversation.messages.length - KEPT)
      if (from === 'designer') for (const waiter of conversation.waiters) waiter()
      else stopWorking(id, conversation)
      return message
    },

    /** The agent did something with the prototype `id`: it's working, for a while, unless it replies. */
    worked: id => startWorking(id, of(id)),

    /** An agent has read the designer's messages about the prototype `id`, up to the one `upTo`: so it's working on them. */
    delivered(id, upTo) {
      const conversation = of(id)
      startWorking(id, conversation, { delivered: Math.max(upTo, conversation.delivered) })
    },

    /**
     * Waits for a message from the designer about the prototype `id`, for at
     * most `milliseconds`, or until `signal` is aborted, as when the agent
     * goes away, or the server stops. Resolves when it's time to answer.
     */
    wait(id, milliseconds, signal) {
      const conversation = of(id)
      clearTimeout(conversation.quiet)
      change(id, conversation, { listening: true })
      return new Promise(resolve => {
        if (stopping) return resolve()
        const done = () => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', done)
          conversation.waiters.delete(done)
          if (conversation.waiters.size === 0 && !conversation.ended) {
            clearTimeout(conversation.quiet)
            conversation.quiet = setTimeout(() => change(id, conversation, { listening: false }), stopping ? 0 : GRACE_MILLISECONDS)
          }
          resolve()
        }
        const timer = setTimeout(done, milliseconds)
        signal?.addEventListener('abort', done)
        conversation.waiters.add(done)
      })
    },

    /** Whether an agent of the designer's own is connected to the prototype `id`: listening, or working on it. */
    outside: id => outside(all.get(id) ?? {}) === true,

    /**
     * Starts the built-in agent's turn on the prototype `id`, unless it's
     * in one already, when it returns undefined. Returns `{ history,
     * signal, finish }`: the model's side of the conversation, which it
     * adds to; a signal, aborted when it must stop, its reason `'asked'` if
     * the designer asked; and what to call when the turn's over.
     */
    begin(id) {
      const conversation = of(id)
      if (conversation.turn || stopping) return undefined
      const turn = new AbortController()
      clearTimeout(conversation.idle)
      change(id, conversation, { turn, working: true })
      return { history: conversation.history, signal: turn.signal, finish: () => change(id, conversation, { turn: undefined, working: false }) }
    },

    /** Stops the built-in agent's turn on the prototype `id`, as the designer asked. Returns whether there was one. */
    stop(id) {
      const turn = all.get(id)?.turn
      turn?.abort('asked')
      return turn !== undefined
    },

    /** How many agents are waiting for a message about the prototype `id`. */
    waiting: id => all.get(id)?.waiters.size ?? 0,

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
      clearTimeout(conversation.idle)
      conversation.turn?.abort('ended')
      for (const waiter of conversation.waiters) waiter()
    },

    /** Answers every agent waiting, and stops the built-in one, as the server stops, so it needn't wait for them. */
    endAll() {
      stopping = true
      for (const conversation of all.values()) {
        conversation.turn?.abort('ended')
        for (const waiter of conversation.waiters) waiter()
        clearTimeout(conversation.quiet)
        clearTimeout(conversation.idle)
      }
    },
  }
}
