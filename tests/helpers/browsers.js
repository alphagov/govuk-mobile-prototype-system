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
