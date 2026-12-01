/**
 * Serves the schema's viewer, and everything it loads, at the paths it
 * expects: the viewer at /viewer/, and beside it the schema's own directories
 * and the component library's code, at
 * ../node_modules/govuk-mobile-prototype-components/src/.
 * The viewer runs as it is, unchanged.
 *
 * Which directories are the schema package's own `files` list: what a
 * release installs is exactly what the viewer reads, which the schema's tests
 * hold to. Its `prototypes` are its examples, synthetic and public, served
 * here as they are. A designer's prototype, `/prototypes/<id>.json` with an
 * id the server made, is the guests' handler's, behind an invitation.
 *
 * The viewer's page states its own Content Security Policy, in a <meta> tag:
 * it needs more than the site's, such as its sandbox's runtime by its hash.
 * Its pages are sent that policy as their header, read from the page itself
 * so there's only one copy, with `frame-ancestors 'none'`, which a <meta>
 * tag can't say.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { staticFiles } from './static.js'

/** The library's code, where the viewer loads it from: only its src/. */
const LIBRARY = 'node_modules/govuk-mobile-prototype-components/src'

/**
 * The handler, for the schema package at `schema` and the component library
 * at `library`, each a directory. Answers `undefined` for a path that isn't
 * the viewer's, so the caller can try another handler.
 */
export async function viewer({ schema, library }) {
  const { files } = JSON.parse(await readFile(join(schema, 'package.json'), 'utf8'))
  const mounts = [[LIBRARY, await staticFiles(join(library, 'src'))]]
  for (const directory of files) mounts.push([directory, await staticFiles(join(schema, directory))])

  const policy = await viewerPolicy(join(schema, 'viewer', 'index.html'))

  return {
    /** Whether a path is one of the viewer's. */
    serves: pathname => mounts.some(([directory]) => pathname.startsWith(`/${directory}/`) || pathname === `/${directory}`),

    async handle(request) {
      const { pathname, search } = new URL(request.url, 'http://localhost')
      const [directory, files] = mounts.find(([directory]) => pathname.startsWith(`/${directory}/`) || pathname === `/${directory}`)
      if (pathname === `/${directory}`) return { status: 301, headers: { Location: `/${directory}/${search}` } }
      const answer = await files({ method: request.method, url: pathname.slice(directory.length + 1) })
      if (answer.status === 301) return { ...answer, headers: { ...answer.headers, Location: `/${directory}${answer.headers.Location}${search}` } }
      if (directory !== 'viewer') return answer
      return { ...answer, headers: { ...answer.headers, 'Content-Security-Policy': policy } }
    },
  }
}

/** The policy the viewer's page states, with framing refused. */
async function viewerPolicy(page) {
  const html = await readFile(page, 'utf8')
  const stated = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1]
  if (!stated) throw new Error(`${page} doesn't state its Content Security Policy`)
  if (/unsafe-inline|unsafe-eval|\*/.test(stated)) throw new Error(`${page}'s Content Security Policy allows too much: ${stated}`)
  return `${stated}; frame-ancestors 'none'`
}
