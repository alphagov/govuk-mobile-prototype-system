// The Build page's stream of events, over time: kept open through a load
// balancer that closes a connection quiet for 60 seconds, as AWS's does;
// ended once its designer signs out; and ended when the server stops, so it
// stops cleanly. In a file of its own, as it waits for the stream's first
// comment, 25 seconds in, while the other files run.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, runToken, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let token
let id

before(async () => {
  token = (await runToken({ STORE: store }, 'ada@dsit.gov.uk')).token
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  id = startPrototype(store, 'ada@dsit.gov.uk', readFileSync(`${ROOT}templates/empty-screen.json`, 'utf8'))
})

after(() => {
  running.stop()
  removeStore(store)
})

/**
 * The stream of events, as a signed-in designer's page opens it, from the
 * server `on`: `read` resolves to all it's sent by the time it ends, or
 * `close()` is called.
 */
async function listen(cookie, on = running) {
  const controller = new AbortController()
  const response = await fetch(`${on.base}/build/${id}/events`, { headers: { Cookie: cookie }, signal: controller.signal })
  assert.equal(response.status, 200)
  let text = ''
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  const read = (async () => {
    try {
      for (let part = await reader.read(); !part.done; part = await reader.read()) text += part.value
      return { text, ended: true }
    } catch {
      return { text, ended: false }
    }
  })()
  return { read, sent: () => text, close: () => controller.abort() }
}

test('a quiet stream is sent a comment every 25 seconds, and ends once its designer signs out', { timeout: 60_000 }, async () => {
  const staying = await listen(await signIn(running, 'ada@dsit.gov.uk'))
  const leaving = await signIn(running, 'ada@dsit.gov.uk')
  const left = await listen(leaving)
  await fetch(`${running.base}/sign-out`, { method: 'POST', redirect: 'manual', headers: { Origin: running.base, Cookie: leaving } })

  const started = Date.now()
  while (!staying.sent().includes(': still here') && Date.now() - started < 30_000) await new Promise(resolve => setTimeout(resolve, 250))
  const waited = (Date.now() - started) / 1000
  assert.ok(staying.sent().includes(': still here\n\n'), `no comment came in ${waited} seconds`)
  assert.ok(waited > 20, `a comment came after only ${waited} seconds`)

  // The one whose designer signed out is ended, at the same moment, having
  // been sent nothing more than what it opened with.
  const { text, ended } = await Promise.race([left.read, new Promise(resolve => setTimeout(() => resolve({ ended: false }), 2000))])
  assert.equal(ended, true, 'the stream of a designer who signed out wasn\'t ended')
  assert.match(text, /^event: talk\ndata: \{"talk":true\}\n\nevent: version\ndata: \{"version":1,"savedAt":"[^"]+"\}\n\nevent: draft\ndata: \{"changedAt":"[^"]+","saved":true,"passes":true\}\n\nevent: look\ndata: \{"look":null\}\n\nevent: agent\ndata: \{"listening":false,"working":false,"delivered":0\}\n\n$/)
  staying.close()
})

test('stopping the server ends every stream, answers every agent waiting, and it stops cleanly, at once', async () => {
  // Another server, on the same store, to stop.
  const stopping = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  const stream = await listen(await signIn(stopping, 'ada@dsit.gov.uk'), stopping)
  const waiting = fetch(`${stopping.base}/api/prototypes/${id}/messages?wait=50`, { headers: { Authorization: `Bearer ${token}` } })
  await new Promise(resolve => setTimeout(resolve, 200))
  const started = Date.now()
  stopping.signal('SIGTERM')
  const { code, output } = await stopping.exited
  assert.equal(code, 0, output)
  assert.ok(Date.now() - started < 5000, `it took ${Date.now() - started}ms to stop`)
  assert.equal((await stream.read).ended, true)
  const answer = await waiting
  assert.equal(answer.status, 200)
  assert.deepEqual((await answer.json()).messages, [])
})
