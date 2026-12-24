// The conversations on Build pages, with a fake store: Claude's turns, one at
// a time, and what ends them. What Claude and a page see of them is tested
// through the server, in build-chat.test.js and kept-chat.test.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conversations } from '../src/adapters/conversations.js'

const at = '2026-12-10T14:00:00.000Z'

/** A store that keeps what's said in memory. Deleting a prototype empties it, as the real one's does. */
function fakeStore() {
  const said = new Map()
  return {
    addMessage: ({ prototype, id, from, text, at }) => said.set(prototype, [...(said.get(prototype) ?? []), { id, from, text, at }]),
    messagesOf: id => said.get(id) ?? [],
    conversation: () => ({ readTo: 0, clearedTo: 0, forgottenTo: 0 }),
    setConversation: () => {},
    clearConversation: id => said.delete(id),
  }
}

test('Claude works for as long as its turn takes, one at a time, and can be stopped', () => {
  const told = []
  const held = conversations({ store: fakeStore(), onChange: (id, agent) => told.push([id, agent.working]) })
  assert.deepEqual(held.agent('p1'), { working: false, delivered: 0 })
  const turn = held.begin('p1')
  assert.equal(held.begin('p1'), undefined)
  // What it says doesn't end its turn.
  held.add('p1', { from: 'agent', text: 'Nearly there', at })
  assert.equal(held.agent('p1').working, true)

  assert.equal(held.stop('p1'), true)
  assert.equal(turn.signal.reason, 'asked')
  turn.finish()
  assert.equal(held.stop('p1'), false)
  assert.deepEqual(told, [['p1', true], ['p1', false]])

  // Its side of the conversation is kept for the next turn, and forgotten with the conversation.
  turn.history.tokens = 7
  const next = held.begin('p1')
  assert.equal(next.history.tokens, 7)
  held.end('p1')
  assert.equal(next.signal.reason, 'ended')
  const fresh = held.begin('p1')
  assert.equal(fresh.history.tokens, 0)
  // Ending one that has none does nothing.
  held.end('p3')
  held.endAll()
  assert.equal(fresh.signal.reason, 'ended')
  assert.equal(held.begin('p2'), undefined)
})

test('ending a conversation, as when its prototype is deleted, leaves the others as they were', () => {
  const store = fakeStore()
  const held = conversations({ store })
  held.add('p1', { from: 'designer', text: 'Make it blue', at })
  held.add('p2', { from: 'designer', text: 'Make it green', at })
  const other = held.begin('p2')
  store.clearConversation('p1')
  held.end('p1')
  assert.deepEqual(held.messages('p1'), [])
  assert.deepEqual(held.messages('p2').map(({ text }) => text), ['Make it green'])
  assert.deepEqual([other.signal.aborted, held.agent('p2').working], [false, true])
  held.endAll()
})

test('Claude reads each of the designer\'s messages once, never its own, and pages hear it\'s read', () => {
  const told = []
  const held = conversations({ store: fakeStore(), onChange: (id, agent) => told.push(agent.delivered) })
  held.add('p1', { from: 'designer', text: 'Make it blue', at })
  held.add('p1', { from: 'agent', text: 'Which part?', at })
  const { id } = held.add('p1', { from: 'designer', text: 'The button', at })
  assert.deepEqual(held.read('p1'), ['Make it blue', 'The button'])
  assert.deepEqual(held.agent('p1'), { working: false, delivered: id })
  assert.deepEqual(held.read('p1'), [])
  assert.deepEqual(told, [id])
  held.endAll()
})

test('a conversation that\'s cleared stops Claude, whose next turn starts afresh, and isn\'t ended by the last', () => {
  const held = conversations({ store: fakeStore() })
  const { id } = held.add('p1', { from: 'designer', text: 'Make it blue', at })
  const first = held.begin('p1')
  first.history.tokens = 7

  assert.equal(held.clear('p1'), id)
  assert.deepEqual([held.messages('p1'), first.signal.reason, held.agent('p1').working], [[], 'cleared', false])
  const second = held.begin('p1')
  assert.equal(second.history.tokens, 0)
  first.finish()
  assert.equal(held.agent('p1').working, true)
  // Its id is after the last, though it's cleared, and the clock hasn't moved.
  assert.ok(held.add('p1', { from: 'designer', text: 'Make it green', at }).id > id)
  held.endAll()
})
