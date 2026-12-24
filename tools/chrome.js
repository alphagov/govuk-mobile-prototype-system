// Drives the Chrome already installed, headless, over the DevTools protocol,
// with nothing but Node's own fetch and WebSocket. Enough for the viewer's
// tests in a browser: open a page, tap something on it, run a script in it
// and screenshot part of it.
//
// Began as a copy of the schema repo's tools/chrome.js, which its own tests
// and tools/compare.js use, as its package doesn't carry its tools. Moved
// here with the viewer app, on 10 December 2026. Stops Chrome if it doesn't
// start, which the schema's doesn't.
//
// CHROME names the browser, if it isn't where macOS puts Google Chrome.

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

export const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

/**
 * Starts Chrome, and returns a page in it, and `close()` to stop it.
 * `scheme`, if given, is the colour scheme pages are told the device prefers.
 */
export async function launch({ width = 800, height = 1000, scale = 2, scheme } = {}) {
  if (!existsSync(CHROME)) throw new Error(`Chrome isn't at ${CHROME}: set CHROME to where it is`)
  const profile = mkdtempSync(join(tmpdir(), 'compare-'))
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
  async function stop() {
    if (chrome.exitCode === null && chrome.signalCode === null) {
      chrome.kill()
      await once(chrome, 'exit')
    }
    // Its helpers can still be writing to the profile for a moment after it
    // exits, so removing it retries, as rmSync does for ENOTEMPTY.
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }

  // If it doesn't start, it's stopped, or it would keep the tests running.
  try {
    // Port 0: Chrome picks one, and writes it to DevToolsActivePort. Its
    // page is listed a moment later.
    const port = await until(chrome, () => readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0])
    const target = await until(chrome, async () => {
      const found = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(target => target.type === 'page')
      if (!found) throw new Error("Chrome hasn't listed its page")
      return found
    })
    const page = await connect(target.webSocketDebuggerUrl)
    await page.send('Page.enable')
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
    if (scheme) await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })

    return {
      page,
      async close() {
        page.close()
        await stop()
      },
    }
  } catch (error) {
    await stop()
    throw error
  }
}

/**
 * Calls `attempt` until it returns without throwing, for up to 30 seconds, as
 * Chrome starts slowly beside other tests. Gives up at once if Chrome stops.
 */
async function until(chrome, attempt) {
  for (let tries = 0; ; tries++) {
    if (chrome.exitCode !== null || chrome.signalCode !== null) throw new Error(`Chrome stopped as it started, with ${chrome.exitCode ?? chrome.signalCode}`)
    try { return await attempt() } catch (error) { if (tries > 300) throw error }
    await wait(100)
  }
}

/** The keys `press` can press, by name, each as Chrome is told of it. */
const KEYS = {
  Tab: { code: 'Tab', windowsVirtualKeyCode: 9 },
  Enter: { code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  ' ': { code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
}

async function connect(url) {
  const socket = new WebSocket(url)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  let last = 0
  const pending = new Map()
  const loads = []
  socket.onmessage = event => {
    const message = JSON.parse(event.data)
    if (message.method === 'Page.loadEventFired') loads.splice(0).forEach(resolve => resolve())
    const reply = pending.get(message.id)
    if (!reply) return
    pending.delete(message.id)
    if (message.error) reply.reject(new Error(`${reply.method}: ${message.error.message}`))
    else reply.resolve(message.result)
  }

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++last
    pending.set(id, { method, resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })

  /** What `expression` comes to in the page, awaited. */
  async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }

  return {
    send,
    evaluate,
    close: () => socket.close(),

    /** Opens `url`, and waits until it has loaded and has nothing left to fetch or draw. */
    async open(url) {
      const loaded = new Promise(resolve => loads.push(resolve))
      await send('Page.navigate', { url })
      await loaded
      await settle(evaluate)
    },

    /**
     * Taps, as a person would, the button or link whose text includes `text`,
     * leaving out any a person can't use, such as those behind a sheet.
     */
    async tap(text) {
      const box = await evaluate(`(() => {
        const pressable = [...document.querySelectorAll('a, button')].find(element => !element.closest('[inert]') && element.textContent.includes(${JSON.stringify(text)}))
        if (!pressable) throw new Error('Nothing to tap says ' + ${JSON.stringify(JSON.stringify(text))})
        pressable.scrollIntoView({ block: 'center' })
        const { x, y, width, height } = pressable.getBoundingClientRect()
        return { x: x + width / 2, y: y + height / 2 }
      })()`)
      for (const type of ['mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { type, ...box, button: 'left', clickCount: 1 })
      }
      await settle(evaluate)
    },

    /** Presses a key, such as Tab, as a person would, holding Shift or not. */
    async press(key, { shift = false } = {}) {
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, ...KEYS[key], modifiers: shift ? 8 : 0 })
    },

    /** Waits until the page has nothing left to fetch or draw. */
    settle: () => settle(evaluate),

    /** A PNG, as base64, of the part of the window `box` is, at the page's scale. */
    async capture({ x, y, width, height }) {
      const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x, y, width, height, scale: 1 } })
      return data
    },

    /** A PNG of the element `selector` finds, at the page's scale. */
    async screenshot(selector) {
      const { x, y, width, height } = await evaluate(`(() => {
        const { x, y, width, height } = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
        return { x, y, width, height }
      })()`)
      const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x, y, width, height, scale: 1 } })
      return Buffer.from(data, 'base64')
    },
  }
}

/**
 * Waits for what a page draws after it loads: its fonts, the library's
 * templates, fetched when each element is first used, and anything moving,
 * such as a sheet coming up. Done when nothing has changed in the page for a
 * while.
 */
export async function settle(evaluate) {
  await evaluate(`new Promise(resolve => {
    let quiet
    const done = () => { observer.disconnect(); resolve() }
    const observer = new MutationObserver(() => { clearTimeout(quiet); quiet = setTimeout(done, 300) })
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
    quiet = setTimeout(done, 300)
  }).then(() => document.fonts.ready)
    // Only those that run on time and end: one driven by scrolling, such as
    // the crown's, or one that repeats for ever, such as Chat's loading dots,
    // never finishes.
    .then(() => Promise.all(document.getAnimations()
      .filter(animation => animation.timeline === document.timeline && animation.effect?.getComputedTiming().iterations !== Infinity)
      .map(animation => animation.finished)))
    .then(() => new Promise(requestAnimationFrame))`)
}
