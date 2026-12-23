/**
 * The conversation on each prototype's Build page, between the designer and
 * their agent, the agents waiting for the designer's next message, and what
 * the agent is doing.
 *
 * What's said is kept in the store, with what's been read of it, so it's
 * there when the server restarts, as on each deploy, until the designer
 * clears it or deletes the prototype. The rest is held in this server's
 * memory. Like who's watching (watching.js), that needs one server task.
 *
 * It's a designer's own words, so it's never logged, and only the
 * prototype's designer, their agent, and an admin watching, can read it.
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
 * The built-in agent's side of each conversation is here too, in memory
 * alone: its `turn`, while it's working, and its `history`, what the model
 * has been sent and has answered, the tokens that took, and whether it's
 * `resumed`: the server has restarted since something was said, so the model
 * must be told what was. The store only keeps that a turn is under way, so
 * one a restart cut short can be told from one that finished.
 */
import { KEPT, WORKING_SECONDS, nextId } from '../domain/conversation.js'

/** How long an agent counts as listening after it last waited for a message, as it reads one and asks again. */
const GRACE_MILLISECONDS = 10_000

/**
 * The record of conversations, with what's been said in `store`.
 * `onChange(id, agent)` is told what the agent is doing about the prototype
 * `id`, whenever it changes. `workingFor` is how long an agent counts as
 * working, in milliseconds. `builtIn(id)` is whether there's an agent built
 * in to the page of the prototype `id`, which never changes while the server
 * runs. `logError` is told when the store can't keep something, never what
 * it was.
 */
export function conversations({ store, onChange = () => {}, workingFor = WORKING_SECONDS * 1000, builtIn = () => false, logError = () => {} }) {
  const all = new Map()
  const newHistory = resumed => ({ messages: [], tokens: 0, resumed })
  /** A conversation as the store has it, with no one in it yet. `cleared` is when each message cleared was sent, and by whom, to count how many have been. `unkept` are messages the store couldn't keep. */
  const opened = id => {
    const { readTo, clearedTo, forgottenTo } = store.conversation(id)
    const last = store.messagesOf(id).at(-1)?.id
    return { builtIn: builtIn(id), last: last ?? clearedTo, clearedTo, forgottenTo, cleared: [], unkept: [], waiters: new Set(), listening: false, working: false, delivered: readTo, quiet: undefined, idle: undefined, ended: false, turn: undefined, history: newHistory(last !== undefined) }
  }
  const of = id => {
    if (!all.has(id)) all.set(id, opened(id))
    return all.get(id)
  }
  /** The same, to look at: a prototype anyone could ask about isn't remembered. */
  const look = id => all.get(id) ?? opened(id)
  let stopping = false

  /**
   * Has the store keep something, `what`. If it can't, the log says so, and
   * the conversation goes on without. Returns whether it could.
   */
  const keep = (what, change) => {
    try {
      change()
      return true
    } catch (error) {
      // SQLite's own words for the kind of error, such as "database is locked".
      logError(`Couldn't keep ${what}: ${error.errstr ?? error.name}`)
      return false
    }
  }
  /** Keeps how a conversation stands, with whether the built-in agent is part-way through its work. */
  const keepState = (id, { delivered, clearedTo, forgottenTo, turn }) => keep('how a conversation stands', () => {
    store.setConversation({ prototype: id, readTo: delivered, clearedTo, forgottenTo, working: turn !== undefined })
  })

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
    /** What's been said about the prototype `id`, oldest first, each `{ id, from, text, at }`, with `kept: false` if the store couldn't keep it. */
    messages: id => [...store.messagesOf(id), ...look(id).unkept].sort((one, other) => one.id - other.id),

    /** Who's sent messages about the prototype `id`, and when, each `{ from, at }`, with those since cleared, so clearing them doesn't let anyone send more. */
    sent: id => [...look(id).cleared, ...store.messagesOf(id)],

    /** What the built-in agent is told was said, once the server has restarted: all but what it had to forget, and what the designer has said that no agent has read, which it's still to be asked. */
    earlier(id) {
      const { forgottenTo, delivered } = look(id)
      return store.messagesOf(id).filter(message => message.id > forgottenTo && (message.from === 'agent' || message.id <= delivered))
    },

    /** The last message the designer has cleared about the prototype `id`: its id, or 0. */
    clearedTo: id => look(id).clearedTo,

    /** What the agent is doing about the prototype `id`: `{ listening, working, delivered }`. */
    agent: id => agentOf(look(id)),

    /**
     * Adds a message, `{ from, text, at }`, from the designer or the agent,
     * giving it its id, and keeps it. Wakes the agents waiting for one from
     * the designer. The agent's is it done working. Returns it.
     *
     * If the store can't keep it, the designer's is refused: this throws,
     * and nothing's been said, so they can send it again. The agent's is
     * held here instead, until the server stops, with `kept: false`.
     */
    add(id, { from, text, at }) {
      const conversation = of(id)
      const message = { id: nextId(conversation.last, at), from, text, at }
      const add = () => store.addMessage({ prototype: id, ...message, keep: KEPT })
      if (from === 'designer') add()
      else if (!keep('a message from an agent', add)) {
        message.kept = false
        conversation.unkept = [...conversation.unkept, message].slice(-KEPT)
      }
      conversation.last = message.id
      if (from === 'designer') for (const waiter of conversation.waiters) waiter()
      else stopWorking(id, conversation)
      return message
    },

    /** The agent did something with the prototype `id`: it's working, for a while, unless it replies. */
    worked: id => startWorking(id, of(id)),

    /** An agent has read the designer's messages about the prototype `id`, up to the one `upTo`: so it's working on them. */
    delivered(id, upTo) {
      const conversation = of(id)
      const isNew = upTo > conversation.delivered
      startWorking(id, conversation, { delivered: Math.max(upTo, conversation.delivered) })
      if (isNew) keepState(id, conversation)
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
     *
     * The store keeps that it's begun, until it's over. One the server
     * stops, or asked for as it does, is never over: `interrupted` finds it.
     */
    begin(id) {
      const conversation = of(id)
      if (conversation.turn) return undefined
      const turn = new AbortController()
      if (stopping) {
        keepState(id, { ...conversation, turn })
        return undefined
      }
      clearTimeout(conversation.idle)
      change(id, conversation, { turn, working: true })
      keepState(id, conversation)
      const finish = () => {
        // Cleared or deleted since: another turn may have begun.
        if (conversation.turn !== turn) return
        change(id, conversation, { turn: undefined, working: false })
        if (!stopping) keepState(id, conversation)
      }
      return { history: conversation.history, signal: turn.signal, finish }
    },

    /** The ids of the prototypes the built-in agent was part-way through its work on when a server last stopped. Asked once, as this one starts: after that, they're not. */
    interrupted() {
      const ids = store.interrupted()
      for (const id of ids) keepState(id, of(id))
      return ids
    },

    /** The built-in agent has had to forget what's been said about the prototype `id` so far, so it's not told it again after a restart. */
    forget(id) {
      const conversation = of(id)
      conversation.forgottenTo = conversation.last
      keepState(id, conversation)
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
     * Clears the conversation about the prototype `id`, as the designer
     * asked: deletes what's been said, for good, stops the built-in agent,
     * and has it start afresh. Agents waiting for a message go on waiting.
     * Returns the last message cleared, its id, or 0. Throws, having done
     * nothing, if the store can't.
     */
    clear(id) {
      const conversation = of(id)
      const sent = store.messagesOf(id).map(({ from, at }) => ({ from, at }))
      store.clearConversation(id)
      conversation.cleared = [...conversation.cleared, ...sent].slice(-KEPT)
      conversation.unkept = []
      conversation.clearedTo = conversation.last
      conversation.history = newHistory(false)
      conversation.turn?.abort('cleared')
      if (conversation.turn) change(id, conversation, { turn: undefined, working: false })
      return conversation.clearedTo
    },

    /**
     * Ends the conversation about the prototype `id`, as it's been deleted,
     * and what was said with it, from the store. Answers every agent waiting
     * for a message about it.
     */
    end(id) {
      const conversation = all.get(id)
      if (!conversation) return
      all.delete(id)
      conversation.ended = true
      clearTimeout(conversation.quiet)
      clearTimeout(conversation.idle)
      conversation.turn?.abort('ended')
      conversation.turn = undefined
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
