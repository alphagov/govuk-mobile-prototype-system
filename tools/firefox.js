// Drives the Firefox already installed, headless, over WebDriver BiDi, with
// nothing but Node's own WebSocket: as tools/chrome.js drives Chrome, and
// with as much of the same page, so a test can run in both. Firefox draws
// some things its own way, such as an SVG filter around an element that
// scrolls, and a look must hold in it too.
//
// Began as a copy of the schema repo's tools/firefox.js, moved here with the
// viewer app, on 10 December 2026. Stops Firefox if it doesn't start, which
// the schema's doesn't.
//
// FIREFOX names the browser, if it isn't where macOS puts Firefox.

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { settle } from './chrome.js'

/** The keys `press` can press, by name, each as WebDriver names it. */
const KEYS = { Tab: '\uE004', Enter: '\uE006', ' ': ' ' }
const SHIFT = '\uE008'

export const FIREFOX = process.env.FIREFOX ?? '/Applications/Firefox.app/Contents/MacOS/firefox'

/**
 * Starts Firefox, and returns a page in it, and `close()` to stop it.
 * `scheme` is the colour scheme pages are told the device prefers, as
 * Firefox can't be told it once it's running.
 */
export async function launch({ width = 800, height = 1000, scale = 2, scheme = 'light' } = {}) {
  if (!existsSync(FIREFOX)) throw new Error(`Firefox isn't at ${FIREFOX}: set FIREFOX to where it is`)
  const profile = mkdtempSync(join(tmpdir(), 'firefox-'))
  writeFileSync(join(profile, 'user.js'), [
    // 0 is dark, 1 light.
    `user_pref("layout.css.prefers-color-scheme.content-override", ${scheme === 'dark' ? 0 : 1});`,
    'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("browser.startup.homepage_override.mstone", "ignore");',
    'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    'user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);',
  ].join('\n'))
  // Port 0: Firefox picks one, and says which.
  const firefox = spawn(FIREFOX, ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  async function stop() {
    if (firefox.exitCode === null && firefox.signalCode === null) {
      firefox.kill()
      await once(firefox, 'exit')
    }
    // Its helpers can still be writing to the profile for a moment after it
    // exits, so removing it retries, as rmSync does for ENOTEMPTY.
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }

  // If it doesn't start, it's stopped, or it would keep the tests running.
  try {
    const address = await new Promise((resolve, reject) => {
      let said = ''
      const timer = setTimeout(() => reject(new Error(`Firefox didn't start: ${said}`)), 30000)
      firefox.once('exit', code => { clearTimeout(timer); reject(new Error(`Firefox stopped as it started, with ${code}: ${said}`)) })
      firefox.stderr.on('data', chunk => {
        said += chunk
        const found = /WebDriver BiDi listening on (ws:\/\/[^\s]+)/.exec(said)
        if (found) { clearTimeout(timer); resolve(found[1]) }
      })
    })

    const socket = new WebSocket(`${address}/session`)
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
    let last = 0
    const pending = new Map()
    socket.onmessage = event => {
      const message = JSON.parse(event.data)
      const reply = pending.get(message.id)
      if (!reply) return
      pending.delete(message.id)
      if (message.type === 'error') reply.reject(new Error(`${reply.method}: ${message.error}: ${message.message}`))
      else reply.resolve(message.result)
    }
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++last
      pending.set(id, { method, resolve, reject })
      socket.send(JSON.stringify({ id, method, params }))
    })

    await send('session.new', { capabilities: {} })
    // A tab of its own, in front. In the one it starts with, headless, nothing
    // is ever :focus, and a key presses no button.
    const { context } = await send('browsingContext.create', { type: 'tab' })
    await send('browsingContext.setViewport', { context, viewport: { width, height }, devicePixelRatio: scale })

    /** What `expression` comes to in the page, awaited: anything JSON can carry. */
    async function evaluate(expression) {
      const { type, result, exceptionDetails } = await send('script.evaluate', {
        expression: `(async () => JSON.stringify(await (${expression})))()`,
        target: { context },
        awaitPromise: true,
      })
      if (type === 'exception') throw new Error(exceptionDetails.text)
      return result.value === undefined ? undefined : JSON.parse(result.value)
    }

    const page = {
      evaluate,

      /** Opens `url`, and waits until it has loaded and has nothing left to fetch or draw. */
      async open(url) {
        await send('browsingContext.navigate', { context, url, wait: 'complete' })
        await settle(evaluate)
      },

      /** Presses a key, such as Tab, as a person would, holding Shift or not. */
      async press(key, { shift = false } = {}) {
        const pressed = [{ type: 'keyDown', value: KEYS[key] }, { type: 'keyUp', value: KEYS[key] }]
        const actions = shift ? [{ type: 'keyDown', value: SHIFT }, ...pressed, { type: 'keyUp', value: SHIFT }] : pressed
        await send('input.performActions', { context, actions: [{ type: 'key', id: 'keyboard', actions }] })
      },

      /** Waits until the page has nothing left to fetch or draw. */
      settle: () => settle(evaluate),

      /** A PNG, as base64, of the part of the window `box` is, at the page's scale. */
      async capture({ x, y, width, height }) {
        const { data } = await send('browsingContext.captureScreenshot', { context, origin: 'viewport', clip: { type: 'box', x, y, width, height } })
        return data
      },
    }

    return {
      page,
      async close() {
        await send('session.end').catch(() => {})
        socket.close()
        await stop()
      },
    }
  } catch (error) {
    await stop()
    throw error
  }
}
