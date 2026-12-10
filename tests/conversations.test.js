// The conversations held in the server's memory: ended one at a time, as
// when a prototype is deleted, and what the agent is doing, which goes
// quiet by itself. What an agent and a page see of them is tested through
// the server, in build-chat.test.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { conversations } from '../src/adapters/conversations.js'

const at = '2026-12-10T14:00:00.000Z'

test('ending a conversation forgets what was said, answers the agents waiting at once, and leaves the others as they were', async () => {
  const told = []
  const held = conversations({ onChange: (id, agent) => told.push([id, agent.listening]) })
  held.add('p1', { from: 'designer', text: 'Make it blue', at })
  held.add('p2', { from: 'designer', text: 'Make it green', at })
  const waiting = held.wait('p1', 50_000)
  held.wait('p2', 50, undefined)
  assert.equal(held.waiting('p1'), 1)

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
  const held = conversations({ onChange: (id, agent) => told.push(agent), workingFor: 100 })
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
