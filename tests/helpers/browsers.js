// Whether a test in a browser runs. Here, it's skipped, with a reason, where
// the browser isn't installed. In CI it always runs, so a browser that isn't
// where CHROME or FIREFOX says fails the run rather than quietly skipping
// every test that needs it.
import { existsSync } from 'node:fs'

/** The test's options, for `browser`, installed at `path`. */
export function needs(browser, path) {
  if (process.env.CI || existsSync(path)) return {}
  return { skip: `${browser} isn't installed at ${path}: set ${browser.toUpperCase()} to where it is` }
}

/**
 * Opens the viewer at `url` in `page`, and waits until it has drawn its
 * first screen, or said why it can't, and then for the page to settle.
 * The page's load event comes before the viewer has fetched and checked the
 * prototype, and a slow machine can be quiet long enough in between for the
 * page to look settled with nothing on it yet.
 */
export async function shown(page, url) {
  await page.open(url)
  await page.evaluate(`new Promise((resolve, reject) => {
    const done = () => document.getElementById('app')?.firstElementChild || document.getElementById('notice')?.hidden === false
    if (done()) return resolve(true)
    const observer = new MutationObserver(() => { if (done()) { observer.disconnect(); resolve(true) } })
    observer.observe(document, { subtree: true, childList: true, attributes: true })
    setTimeout(() => { observer.disconnect(); reject(new Error('The viewer drew nothing in 20 seconds')) }, 20000)
  })`)
  await page.settle()
}
