// The tools that drive Chrome and Firefox for the tests in a browser. A
// browser that doesn't start is stopped, so a test that fails there fails,
// and doesn't keep every test after it waiting for a browser left running.
// Each is tried with a stand-in for the browser, which starts but never
// answers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT } from './helpers/run.js'

// Chrome writes the port it listens on to DevToolsActivePort, in its
// profile, and lists its page there. This one lists a page nothing answers
// at.
const CHROME = `
import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'
const profile = process.argv.find(arg => arg.startsWith('--user-data-dir=')).split('=')[1]
const server = createServer((request, response) => response.end(JSON.stringify([{ type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/1' }])))
server.listen(0, '127.0.0.1', () => writeFileSync(profile + '/DevToolsActivePort', server.address().port + '\\n/devtools/browser/1'))
`

// Firefox says where it listens. Nothing answers there.
const FIREFOX = `
process.stderr.write('WebDriver BiDi listening on ws://127.0.0.1:1\\n')
setInterval(() => {}, 1000)
`

for (const [browser, tool, variable, script] of [['Chrome', 'chrome', 'CHROME', CHROME], ['Firefox', 'firefox', 'FIREFOX', FIREFOX]]) {
  test(`if ${browser} doesn't start, it's stopped, and nothing is left running`, async () => {
    const directory = mkdtempSync(join(tmpdir(), 'browser-'))
    try {
      const pid = join(directory, 'pid')
      const stand = join(directory, 'browser')
      writeFileSync(stand, `#!${process.execPath}\nimport('node:fs').then(({ writeFileSync }) => writeFileSync(${JSON.stringify(pid)}, String(process.pid)))\n${script}`)
      chmodSync(stand, 0o755)

      // Launching it, as a test does, in a process of its own: it ends,
      // as nothing is left running in it.
      const launching = spawn(process.execPath, ['--input-type=module', '-e', `
        const { launch } = await import(${JSON.stringify(join(ROOT, 'tools', `${tool}.js`))})
        await launch().then(() => console.log('started'), error => console.log('failed:', error.message))
      `], { env: { ...process.env, [variable]: stand } })
      let said = ''
      launching.stdout.on('data', chunk => { said += chunk })
      const timer = setTimeout(() => launching.kill(), 20000)
      const [code, signal] = await once(launching, 'exit')
      clearTimeout(timer)
      assert.equal(signal, null, `launching ${browser} was still running after 20 seconds`)
      assert.equal(code, 0)
      assert.match(said, /^failed: /)

      // The stand-in was stopped.
      assert.throws(() => process.kill(Number(readFileSync(pid, 'utf8')), 0), { code: 'ESRCH' })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
}
