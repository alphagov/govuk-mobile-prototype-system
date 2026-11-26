// The server as it's run: `npm start`, under Node's permission model, asked
// for pages as a browser would ask for them.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

let running
let base

before(async () => {
  // Its own process group, so stopping it stops npm and node alike.
  running = spawn('npm', ['start', '--silent'], { cwd: ROOT, env: { ...process.env, PORT: '0' }, detached: true })
  base = await new Promise((resolve, reject) => {
    let output = ''
    running.stdout.on('data', chunk => {
      output += chunk
      const address = output.match(/Listening on (http:\S+?)\/?\s/)
      if (address) resolve(address[1])
    })
    running.stderr.on('data', chunk => { output += chunk })
    running.on('exit', code => reject(new Error(`npm start stopped, with ${code}:\n${output}`)))
  })
})

after(() => process.kill(-running.pid))

test('listens only on this machine unless asked otherwise', () => {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
})

test('serves the home page', async () => {
  const response = await fetch(`${base}/`)
  assert.equal(response.status, 200)
  assert.match(await response.text(), /<h1>GOV\.UK app prototyping system<\/h1>/)
  assert.ok(response.headers.get('content-security-policy'))
})

test('asks search engines to stay away', async () => {
  const response = await fetch(`${base}/robots.txt`)
  assert.equal(await response.text(), 'User-agent: *\nDisallow: /\n')
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
})

test('fails loudly when it can\'t listen, never stopping as though all were well', async () => {
  // As npm start runs it, but without --allow-net.
  const { start } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts
  const [, ...args] = start.split(/\s+/).filter(word => word !== '--allow-net')
  const stopped = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, PORT: '0' } })
  let errors = ''
  stopped.stderr.on('data', chunk => { errors += chunk })
  const [code] = await once(stopped, 'exit')
  assert.notEqual(code, 0)
  assert.match(errors, /Couldn't listen on 127\.0\.0\.1:0|ERR_ACCESS_DENIED/)
})

test('says when there\'s no such page', async () => {
  assert.equal((await fetch(`${base}/no-such-page`)).status, 404)
})
