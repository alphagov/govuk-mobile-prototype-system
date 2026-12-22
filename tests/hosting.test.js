// What a host needs from the server: a health check, a clean stop, and
// backups, each as a host would use them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, utimesSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { SECURITY_HEADERS } from '../src/adapters/http.js'
import { checkCopy, openStore, storePath } from '../src/adapters/sqlite.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, nightlyOf, partOf, removeStore, runToken, startServer, testStore } from './helpers/run.js'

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

test('backs up the store by hand while the server is running, with everything in it', async () => {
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

/** Waits until the server has printed something. */
async function printed(running, pattern) {
  for (let tries = 0; tries < 200; tries++) {
    if (pattern.test(running.output())) return
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.fail(`It never printed ${pattern}, only:\n${running.output()}`)
}

test('makes its nightly copy itself, as soon as it starts if there isn\'t one, and says so without a word of what\'s in it', async () => {
  const store = testStore()
  const { token } = await runToken({ STORE: store }, 'ada@example.gov.uk')
  const id = startPrototype(store, 'ada@example.gov.uk', app)
  const running = await startServer({ STORE: store })
  try {
    await printed(running, new RegExp(`Made the nightly copy of the store, ${nightlyOf(store)}, and checked it: \\d+ pages, in \\d+ seconds`))
    await checkCopy(storePath(nightlyOf(store)))
    const copy = openStore(storePath(nightlyOf(store)))
    assert.equal(copy.latestVersion(id).body, app)
    copy.close()
    assert.equal(existsSync(storePath(partOf(store))), false)
    for (const secret of [token, id, 'ada@example.gov.uk', '#token=']) assert.ok(!running.output().includes(secret), 'nothing from the store is printed')
  } finally {
    running.stop()
    await running.exited
    removeStore(store)
  }
})

test('when it starts, leaves a copy made since the last 01:17, and replaces one older than a day', async () => {
  for (const [days, replaced] of [[0, false], [2, true]]) {
    const store = testStore()
    openStore(storePath(store)).close()
    const path = storePath(nightlyOf(store))
    writeFileSync(path, 'the last copy')
    const at = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    utimesSync(path, at, at)
    const running = await startServer({ STORE: store })
    try {
      if (replaced) await printed(running, /Made the nightly copy/)
      else await new Promise(resolve => setTimeout(resolve, 500))
      assert.equal(readFileSync(path, 'latin1') === 'the last copy', !replaced, `${days} days old`)
    } finally {
      running.stop()
      await running.exited
      removeStore(store)
    }
  }
})

test('a nightly copy that fails is logged, and the server carries on, and is still well', async () => {
  const store = testStore()
  openStore(storePath(store)).close()
  // Something in the way, which can't be cleared up as a file can.
  mkdirSync(storePath(partOf(store)))
  const running = await startServer({ STORE: store })
  try {
    await printed(running, /Couldn't make the nightly copy of the store: .+\. The last good copy is kept/)
    const health = await fetch(`${running.base}/health`)
    assert.equal(health.status, 200)
    assert.equal(existsSync(storePath(nightlyOf(store))), false)
  } finally {
    running.stop()
    await running.exited
    rmdirSync(storePath(partOf(store)))
    removeStore(store)
  }
})

test('asked to stop with a nightly copy under way, gives it up, and stops cleanly', async () => {
  const store = testStore()
  // Big enough, at about 100MB, that the copy can't be finished by the time
  // it's asked.
  const filling = openStore(storePath(store))
  const { id: designer } = filling.addDesigner({ email: 'ada@example.gov.uk', createdAt: '2026-12-01T00:00:00.000Z' })
  filling.addPrototype({ id: 'pabcdefghijklmnopqrst', designer, createdAt: '2026-12-01T00:00:00.000Z' })
  for (let version = 0; version < 25; version++) {
    filling.addVersion({ prototype: 'pabcdefghijklmnopqrst', body: 'synthetic '.repeat(400_000), title: 'Synthetic', savedAt: '2026-12-01T00:00:00.000Z' })
  }
  filling.close()
  const running = await startServer({ STORE: store })
  try {
    const asked = Date.now()
    running.signal('SIGTERM')
    const { code, output } = await running.exited
    assert.equal(code, 0, output)
    assert.ok(Date.now() - asked < 10_000)
    assert.match(output, /Gave up the nightly copy of the store under way, as the server is stopping/)
    assert.deepEqual(readdirSync(`${ROOT}data`).filter(file => file.includes(store)), [store], 'the store, closed, and nothing part made')
  } finally {
    removeStore(store)
  }
})

test('a backup by hand goes only in data/, and never over the store itself, or the server\'s own nightly copy', async () => {
  const store = testStore()
  try {
    openStore(storePath(store)).close()
    for (const name of ['../escaped.db', '/tmp/escaped.db', store, 'nightly.db', 'part-nightly.db', nightlyOf(store)]) {
      const result = await npm('backup', { STORE: store }, name)
      assert.notEqual(result.code, 0, name)
    }
    assert.equal(existsSync(`${ROOT}escaped.db`), false)
  } finally {
    removeStore(store)
  }
})
