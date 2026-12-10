// The server as it's run: `npm start`, under Node's permission model, asked
// for pages as a browser would ask for them.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT, removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let base

before(async () => {
  running = await startServer({ STORE: store })
  base = running.base
})

after(() => {
  running.stop()
  removeStore(store)
})

test('listens only on this machine unless asked otherwise', () => {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
})

test('without ORIGIN, as on this machine, serves any host, sending none elsewhere', async () => {
  const { request } = await import('node:http')
  const status = await new Promise((resolve, reject) => {
    const asked = request(`${base}/`, { headers: { Host: 'somewhere-else.example.com' } }, response => {
      response.resume()
      resolve(response.statusCode)
    })
    asked.on('error', reject)
    asked.end()
  })
  assert.equal(status, 200)
})

test('serves the home page', async () => {
  const response = await fetch(`${base}/`)
  assert.equal(response.status, 200)
  assert.match(await response.text(), /Prototype the GOV\.UK app/)
  assert.ok(response.headers.get('content-security-policy'))
})

test('asks search engines to stay away', async () => {
  const response = await fetch(`${base}/robots.txt`)
  assert.equal(await response.text(), 'User-agent: *\nDisallow: /\n')
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
})

test('fails loudly when it can\'t listen, never stopping as though all were well', async () => {
  // As npm start runs it, but without --allow-net.
  const { serve } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts
  const [, , ...args] = serve.split(/\s+/).filter(word => word !== '--allow-net')
  const stopped = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, PORT: '0', STORE: store } })
  let errors = ''
  stopped.stderr.on('data', chunk => { errors += chunk })
  const [code] = await once(stopped, 'exit')
  assert.notEqual(code, 0)
  assert.match(errors, /Couldn't listen on 127\.0\.0\.1:0|ERR_ACCESS_DENIED/)
})

test('says when there\'s no such page', async () => {
  assert.equal((await fetch(`${base}/no-such-page`)).status, 404)
})
