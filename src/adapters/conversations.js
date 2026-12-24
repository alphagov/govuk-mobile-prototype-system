/**
 * The conversation on each prototype's Build page, between the designer and
 * Claude, and what Claude is doing.
 *
 * What's said is kept in the store, with what's been read of it, so it's
 * there when the server restarts, as on each deploy, until the designer
 * clears it or deletes the prototype. The rest is held in this server's
 * memory. Like who's watching (watching.js), that needs one server task.
 *
 * It's a designer's own words, so it's never logged, and only the
 * prototype's designer, Claude, and an admin watching, can read it.
 *
 * What Claude is doing, for each prototype, `{ working, delivered }`:
 *
 * - `working`: whether it's in its turn, reading what the designer said,
 *   changing the prototype and answering
 * - `delivered`: the id of the designer's last message it has read: the ones
 *   after it are waiting to be
 *
 * Claude's side of each conversation is here too, in memory alone: its `turn`,
 * while it's working, and its `history`, what the model has been sent and has
 * answered, the tokens that took, and whether it's `resumed`: it's been started
 * again since something was said, as when the server restarts, so the model
 * must be told what was. It has the `images` the model's been sent too, each
 * when it was uploaded, `at`, and its `size` in bytes, as they're big, and kept
 * only for a day; and `unsent`, the tokens the images it hasn't been sent yet
 * will cost. The store only keeps that a turn is under way, so one a restart
 * cut short can be told from one that finished.
 */
import { MAX_HELD_BYTES, bytesIn } from '../domain/built-in-agent.js'
import { KEPT, nextId } from '../domain/conversation.js'
import { isKept } from '../domain/image.js'

/**
 * The record of conversations, with what's been said in `store`.
 * `onChange(id, agent)` is told what Claude is doing about the prototype
 * `id`, whenever it changes. `logError` is told when the store can't keep
 * something, never what it was.
 */
export function conversations({ store, onChange = () => {}, logError = () => {} }) {
  const all = new Map()
  const newHistory = resumed => ({ messages: [], tokens: 0, resumed, images: [], unsent: 0 })
  /** Has the model start a conversation again, from what was said, without the images it's been sent. What it's used still counts. */
  const startAgain = history => { Object.assign(history, { ...newHistory(true), tokens: history.tokens }) }
  /** A conversation as the store has it. `cleared` is when each message cleared was sent, and by whom, to count how many have been. `unkept` are messages the store couldn't keep. */
  const opened = id => {
    const { readTo, clearedTo, forgottenTo } = store.conversation(id)
    const last = store.messagesOf(id).at(-1)?.id
    return { last: last ?? clearedTo, clearedTo, forgottenTo, cleared: [], unkept: [], delivered: readTo, turn: undefined, history: newHistory(last !== undefined) }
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
  /** Keeps how a conversation stands, with whether Claude is part-way through its work. */
  const keepState = (id, { delivered, clearedTo, forgottenTo, turn }) => keep('how a conversation stands', () => {
    store.setConversation({ prototype: id, readTo: delivered, clearedTo, forgottenTo, working: turn !== undefined })
  })

  const agentOf = ({ turn, delivered }) => ({ working: turn !== undefined, delivered })
  const change = (id, conversation, changes) => {
    Object.assign(conversation, changes)
    onChange(id, agentOf(conversation))
  }

  return {
    /** What's been said about the prototype `id`, oldest first, each `{ id, from, text, at }`, with the ids of its `images`, if it has any, and `kept: false` if the store couldn't keep it. */
    messages: id => [...store.messagesOf(id), ...look(id).unkept].sort((one, other) => one.id - other.id),

    /** Who's sent messages about the prototype `id`, and when, each `{ from, at }`, with those since cleared, so clearing them doesn't let anyone send more. */
    sent: id => [...look(id).cleared, ...store.messagesOf(id)],

    /** What Claude is told was said, once the server has restarted: all but what it had to forget, and what the designer has said that it hasn't read, which it's still to be asked. */
    earlier(id) {
      const { forgottenTo, delivered } = look(id)
      return store.messagesOf(id).filter(message => message.id > forgottenTo && (message.from === 'agent' || message.id <= delivered))
    },

    /** The last message the designer has cleared about the prototype `id`: its id, or 0. */
    clearedTo: id => look(id).clearedTo,

    /** What Claude is doing about the prototype `id`: `{ working, delivered }`. */
    agent: id => agentOf(look(id)),

    /**
     * Adds a message, `{ from, text, images, at }`, from the designer or the
     * agent, which is Claude, giving it its id, and keeps it. Returns it.
     *
     * If the store can't keep it, the designer's is refused: this throws,
     * and nothing's been said, so they can send it again. Claude's is held
     * here instead, until the server stops, with `kept: false`.
     */
    add(id, { from, text, images = [], at }) {
      const conversation = of(id)
      const message = { id: nextId(conversation.last, at), from, text, at, ...(images.length > 0 ? { images } : {}) }
      const add = () => store.addMessage({ prototype: id, ...message, keep: KEPT })
      if (from === 'designer') add()
      else if (!keep('a message from Claude', add)) {
        message.kept = false
        conversation.unkept = [...conversation.unkept, message].slice(-KEPT)
      }
      conversation.last = message.id
      return message
    },

    /** Reads what the designer has said about the prototype `id` that Claude hasn't read: each message. They're then delivered. */
    read(id) {
      const conversation = of(id)
      const unread = store.messagesOf(id).filter(message => message.from === 'designer' && message.id > conversation.delivered)
      if (unread.length > 0) {
        change(id, conversation, { delivered: unread.at(-1).id })
        keepState(id, conversation)
      }
      return unread
    },

    /**
     * Starts Claude's turn on the prototype `id`, unless it's in one
     * already, when it returns undefined. Returns `{ history, signal,
     * startAgain, finish }`: the model's side of the conversation, which it
     * adds to, and how to have it started again, from what was said; a
     * signal, aborted when it must stop, its reason a name in WHY
     * (src/domain/built-in-agent.js) if the designer's to be told; and what to
     * call when the turn's over.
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
      change(id, conversation, { turn })
      keepState(id, conversation)
      const finish = () => {
        // Cleared or deleted since: another turn may have begun.
        if (conversation.turn !== turn) return
        change(id, conversation, { turn: undefined })
        if (!stopping) keepState(id, conversation)
      }
      return { history: conversation.history, signal: turn.signal, startAgain: () => startAgain(conversation.history), finish }
    },

    /** The ids of the prototypes Claude was part-way through its work on when a server last stopped. Asked once, as this one starts: after that, they're not. */
    interrupted() {
      const ids = store.interrupted()
      for (const id of ids) keepState(id, of(id))
      return ids
    },

    /** Claude has had to forget what's been said about the prototype `id` so far, so it's not told it again after a restart. */
    forget(id) {
      const conversation = of(id)
      conversation.forgottenTo = conversation.last
      keepState(id, conversation)
    },

    /**
     * Lets go of the images in this server's memory that have been kept a
     * day, `now`, and of the least recent, if there are more than it has room
     * for. Claude starts each of those conversations again when it's next
     * asked for something. Never one it's in the middle of.
     */
    letGo(now) {
      const idle = [...all.values()].filter(({ turn, history }) => turn === undefined && history.images.length > 0).map(({ history }) => history)
      for (const history of idle) if (!history.images.every(({ at }) => isKept(at, now))) startAgain(history)
      const latest = history => history.images.at(-1).at
      const held = idle.filter(({ images }) => images.length > 0).sort((one, other) => latest(one) < latest(other) ? -1 : 1)
      while (held.reduce((total, { images }) => total + bytesIn(images), 0) > MAX_HELD_BYTES) startAgain(held.shift())
    },

    /** Stops Claude's turn on the prototype `id`, as the designer asked, or for another reason, a name in WHY. Returns whether there was one. */
    stop(id, why = 'asked') {
      const turn = all.get(id)?.turn
      turn?.abort(why)
      return turn !== undefined
    },

    /**
     * Clears the conversation about the prototype `id`, as the designer
     * asked: deletes what's been said, for good, stops Claude, and has it
     * start afresh. Returns the last message cleared, its id, or 0. Throws,
     * having done nothing, if the store can't.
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
      if (conversation.turn) change(id, conversation, { turn: undefined })
      return conversation.clearedTo
    },

    /** Ends the conversation about the prototype `id`, as it's been deleted, and what was said with it, from the store. Stops Claude. */
    end(id) {
      const conversation = all.get(id)
      if (!conversation) return
      all.delete(id)
      conversation.turn?.abort('ended')
      conversation.turn = undefined
    },

    /** Stops Claude everywhere, as the server stops. */
    endAll() {
      stopping = true
      for (const { turn } of all.values()) turn?.abort('ended')
    },
  }
}
