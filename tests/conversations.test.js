// The conversations held in the server's memory, ended one at a time, as
// when a prototype is deleted. What an agent and a page see of them is
// tested through the server, in build-chat.test.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conversations } from '../src/adapters/conversations.js'

const at = '2026-12-10T14:00:00.000Z'

test('ending a conversation forgets what was said, answers the agents waiting at once, and leaves the others as they were', async () => {
  const told = []
  const held = conversations({ onListening: (id, listening) => told.push([id, listening]) })
  held.add('p1', { from: 'designer', text: 'Make it blue', at })
  held.add('p2', { from: 'designer', text: 'Make it green', at })
  const waiting = held.wait('p1', 50_000)
  held.wait('p2', 50, undefined)
  assert.equal(held.waiting('p1'), 1)

  held.end('p1')
  await waiting
  assert.deepEqual(held.messages('p1'), [])
  assert.equal(held.waiting('p1'), 0)
  assert.equal(held.listening('p1'), false)
  assert.deepEqual(held.messages('p2').map(({ text }) => text), ['Make it green'])
  assert.equal(held.listening('p2'), true)
  assert.deepEqual(told, [['p1', true], ['p2', true]])

  // Ending one that has none does nothing.
  held.end('p3')
  held.endAll()
})
