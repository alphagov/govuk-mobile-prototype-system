// What a host needs from the server: a health check, a clean stop, and
// backups, each as a host would use them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { request } from 'node:http'
import { SECURITY_HEADERS } from '../src/adapters/http.js'
import { openStore, storePath } from '../src/adapters/sqlite.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, runToken, startServer, testStore } from './helpers/run.js'

const app = readFileSync(`${ROOT}templates/empty-screen.json`, 'utf8')

/** An edit to a prototype's draft, as an agent sends one. */
const edit = JSON.stringify({ after: 0, text: '  ' })

async function npm(script, env, ...args) {
  const running = spawn('npm', ['run', script, '--silent', '--', ...args], { cwd: ROOT, env: { ...process.env, ...env } })
  let output = ''
  running.stdout.on('data', chunk => { output += chunk })
  running.stderr.on('data', chunk => { output += chunk })
  const [code] = await once(running, 'exit')
  return { code, output }
}

test('says it\'s working, at /health, when it and its store answer', async () => {
  const store = testStore()
  const running = await startServer({ STORE: store })
  try {
    const response = await fetch(`${running.base}/health`)
    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'OK\n')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('content-security-policy'), SECURITY_HEADERS['Content-Security-Policy'])
  } finally {
    running.stop()
    removeStore(store)
  }
})

test('asked to stop, finishes what it\'s doing, closes its store, and stops cleanly', async () => {
  const store = testStore()
  const token = (await runToken({ STORE: store }, 'ada@example.gov.uk')).token
  const running = await startServer({ STORE: store })
  try {
    const id = startPrototype(store, 'ada@example.gov.uk', app)

    // An edit under way when it's asked to stop: half sent, then the rest.
    const answer = new Promise((resolve, reject) => {
      const req = request(`${running.base}/api/prototypes/${id}/draft/insert`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' } }, resolve)
      req.on('error', reject)
      req.write(edit.slice(0, 10))
      setTimeout(() => {
        running.signal('SIGTERM')
        setTimeout(() => req.end(edit.slice(10)), 200)
      }, 200)
    })
    assert.equal((await answer).statusCode, 200, 'the edit under way is finished')

    const { code, output } = await running.exited
    assert.equal(code, 0, output)
    assert.match(output, /Stopping, as asked \(SIGTERM\)/)
    assert.doesNotMatch(output, /Couldn't listen/)
    assert.equal(existsSync(`${storePath(store)}-wal`), false, 'the store was closed, so its write-ahead log is gone')

    const reopened = openStore(storePath(store))
    assert.equal(reopened.draft(id).body, `  \n${app}`, 'the edit is kept')
    reopened.close()
  } finally {
    removeStore(store)
  }
})

test('backs up the store while the server is running, with everything in it', async () => {
  const store = testStore()
  const copy = testStore()
  const token = (await runToken({ STORE: store }, 'ada@example.gov.uk')).token
  const running = await startServer({ STORE: store })
  try {
    const id = startPrototype(store, 'ada@example.gov.uk', app)
    const edited = await fetch(`${running.base}/api/prototypes/${id}/draft/insert`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: edit })
    assert.equal(edited.status, 200)
    const result = await npm('backup', { STORE: store }, copy)
    assert.equal(result.code, 0, result.output)
    assert.match(result.output, new RegExp(`Copied ${store} to data/${copy}`))

    const backup = openStore(storePath(copy))
    assert.equal(backup.prototype(id).id, id)
    assert.equal(backup.latestVersion(id).body, app)
    assert.equal(backup.draft(id).body, `  \n${app}`)
    backup.close()
    assert.equal((await fetch(`${running.base}/health`)).status, 200, 'the server carries on')
  } finally {
    running.stop()
    removeStore(store)
    removeStore(copy)
  }
})

test('a backup goes only in data/, and never over the store itself', async () => {
  const store = testStore()
  try {
    openStore(storePath(store)).close()
    for (const name of ['../escaped.db', '/tmp/escaped.db', store]) {
      const result = await npm('backup', { STORE: store }, name)
      assert.notEqual(result.code, 0, name)
    }
    assert.equal(existsSync(`${ROOT}escaped.db`), false)
  } finally {
    removeStore(store)
  }
})
