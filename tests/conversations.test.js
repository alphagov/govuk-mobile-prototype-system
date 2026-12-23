// The conversations on Build pages, with a fake store: ended one at a time,
// as when a prototype is deleted, and what the agent is doing, which goes
// quiet by itself. What an agent and a page see of them is tested through
// the server, in build-chat.test.js and kept-chat.test.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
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

test('ending a conversation answers the agents waiting at once, and leaves the others as they were', async () => {
  const store = fakeStore()
  const told = []
  const held = conversations({ store, onChange: (id, agent) => told.push([id, agent.listening]) })
  held.add('p1', { from: 'designer', text: 'Make it blue', at })
  held.add('p2', { from: 'designer', text: 'Make it green', at })
  const waiting = held.wait('p1', 50_000)
  held.wait('p2', 50, undefined)
  assert.equal(held.waiting('p1'), 1)

  store.clearConversation('p1')
  held.end('p1')
  await waiting
  assert.deepEqual(held.messages('p1'), [])
  assert.equal(held.waiting('p1'), 0)
  assert.equal(held.agent('p1').listening, false)
  assert.deepEqual(held.messages('p2').map(({ text }) => text), ['Make it green'])
  assert.equal(held.agent('p2').listening, true)
  assert.deepEqual(told, [['p1', true], ['p2', true]])

  // Ending one that has none does nothing.
  held.end('p3')
  held.endAll()
})

test('an agent is working from when it does something, or reads a message, until it replies, or goes quiet', async () => {
  const told = []
  const held = conversations({ store: fakeStore(), onChange: (id, agent) => told.push(agent), workingFor: 100 })
  const designers = held.add('p1', { from: 'designer', text: 'Make it blue', at })

  held.delivered('p1', designers.id)
  assert.deepEqual(held.agent('p1'), { listening: false, working: true, delivered: designers.id })
  // Doing more keeps it working, and says nothing new.
  await wait(60)
  held.worked('p1')
  await wait(60)
  assert.equal(held.agent('p1').working, true)
  // Its reply: done.
  held.add('p1', { from: 'agent', text: 'Done', at })
  assert.equal(held.agent('p1').working, false)

  // Quiet for long enough: done too.
  held.worked('p1')
  await wait(150)
  assert.equal(held.agent('p1').working, false)
  assert.deepEqual(told.map(({ working }) => working), [true, false, true, false])
  // An older message read again doesn't take back what's delivered.
  held.delivered('p1', designers.id - 1)
  assert.equal(held.agent('p1').delivered, designers.id)
  held.endAll()
})

test('the built-in agent works for as long as its turn takes, one at a time, and can be stopped', async () => {
  const told = []
  const held = conversations({ store: fakeStore(), builtIn: id => id !== 'p3', workingFor: 50, onChange: (id, agent) => told.push([agent.working, agent.answers]) })
  assert.deepEqual(held.agent('p1'), { listening: false, working: false, delivered: 0, answers: 'built-in' })
  // Only on a prototype whose designer has it.
  assert.deepEqual(held.agent('p3'), { listening: false, working: false, delivered: 0 })
  const turn = held.begin('p1')
  assert.equal(held.begin('p1'), undefined)
  // What it does, and says, as any agent, doesn't end its turn, and nor does time.
  held.worked('p1')
  held.add('p1', { from: 'agent', text: 'Nearly there', at })
  await wait(120)
  assert.equal(held.agent('p1').working, true)
  assert.equal(held.outside('p1'), false)

  assert.equal(held.stop('p1'), true)
  assert.equal(turn.signal.reason, 'asked')
  turn.finish()
  assert.equal(held.stop('p1'), false)
  assert.deepEqual(told, [[true, 'built-in'], [false, 'built-in']])

  // Its side of the conversation is kept for the next turn, and forgotten with the conversation.
  turn.history.tokens = 7
  const next = held.begin('p1')
  assert.equal(next.history.tokens, 7)
  held.end('p1')
  assert.equal(next.signal.reason, 'ended')
  const fresh = held.begin('p1')
  assert.equal(fresh.history.tokens, 0)
  held.endAll()
  assert.equal(fresh.signal.reason, 'ended')
  assert.equal(held.begin('p2'), undefined)
})

test('a conversation that\'s cleared stops the built-in agent, whose next turn starts afresh, and isn\'t ended by the last', async () => {
  const store = fakeStore()
  const held = conversations({ store, builtIn: () => true })
  const { id } = held.add('p1', { from: 'designer', text: 'Make it blue', at })
  const first = held.begin('p1')
  first.history.tokens = 7
  const waiting = held.wait('p1', 50_000)

  assert.equal(held.clear('p1'), id)
  assert.deepEqual([held.messages('p1'), first.signal.reason, held.agent('p1').working], [[], 'cleared', false])
  // An agent waiting for a message goes on waiting.
  assert.equal(held.waiting('p1'), 1)
  const second = held.begin('p1')
  assert.equal(second.history.tokens, 0)
  first.finish()
  assert.equal(held.agent('p1').working, true)
  // Its id is after the last, though it's cleared, and the clock hasn't moved.
  assert.ok(held.add('p1', { from: 'designer', text: 'Make it green', at }).id > id)
  await waiting
  held.endAll()
})

test('an agent of the designer\'s own is who answers, while it\'s listening or working', async () => {
  const held = conversations({ store: fakeStore(), builtIn: () => true, workingFor: 50 })
  held.worked('p1')
  assert.equal(held.outside('p1'), true)
  assert.equal(held.agent('p1').answers, 'outside')
  await wait(100)
  assert.equal(held.outside('p1'), false)
  const waiting = held.wait('p1', 20)
  assert.equal(held.agent('p1').answers, 'outside')
  await waiting
  held.endAll()
})
