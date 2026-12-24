/**
 * Serves the viewer, and everything it loads, at the paths it expects. The
 * viewer is two things: the app, this repo's, in viewer/, at /viewer/; and
 * the engine it runs, the schema's, from its package, beside it, with the
 * directories of the component library's code it loads, under
 * ../node_modules/govuk-mobile-prototype-components/src/.
 *
 * The app is the page around the phone: the notes, the looks, the home
 * screen, working offline. The engine is the language and what a prototype
 * does: the checks, the journey, drawing screens with the library, and the
 * sandbox custom components run in, whose runtime the app fetches from
 * /viewer/sandbox/, where the schema's package has it. Nothing else of the
 * package's viewer/ is served: its page and modules are the app as it was
 * before it moved here.
 *
 * Which of the engine's directories are the schema package's own `files`
 * list: what a release installs is what the engine reads, which the schema's
 * tests hold to. All but its `prototypes`, its examples: the prototypes at
 * `/prototypes/<name>.json` are this site's templates, which the server
 * serves itself. A designer's prototype, `/prototypes/<id>.json` with an id
 * the server made, is the guests' handler's, behind an invitation.
 *
 * The viewer's page states its own Content Security Policy, in a <meta> tag:
 * it needs more than the site's, such as its sandbox's runtime by its hash.
 * Its pages are sent that policy as their header, read from the page itself
 * so there's only one copy, with `frame-ancestors 'none'`, which a <meta>
 * tag can't say.
 *
 * One page may do one thing more: the Build page may connect to the bucket
 * its designer's images are uploaded to, by its exact address. Its policy is
 * the same one, with that address added to its `connect-src`, in its header
 * and its <meta> tag alike, as a browser holds it to both. Every other page is
 * sent it as it's written.
 *
 * Added to a phone's home screen, the viewer must open the prototype it was
 * showing, not the viewer's default: its own manifest starts at `./`, so
 * every icon would open the same thing, called "Prototypes". So the page for
 * `?prototype=<name>` links to a manifest of its own,
 * `manifest.webmanifest?prototype=<name>`: the viewer's, starting at that
 * prototype, with an id of its own so a phone can have several, and named
 * for the prototype's title. A designer's prototype's name is an
 * invitation's key, so its title is given only for a live one. Only the manifest's
 * link in the page changes; a test checks the page still has it. Opened by
 * its designer, by its id, it's named nothing of its own: a browser asks
 * for a manifest without the cookie that says who they are.
 *
 * How rough a prototype looks is its designer's choice, kept with it, so its
 * page is sent with it: a class on its root, which viewer/looks.css draws, so
 * the look is right from the page's first paint, without waiting for a
 * script. `?look=` in an address does nothing.
 *
 * The Build page is the viewer, opened on a designer's own prototype with
 * `&build=on`: its page then says so, in a <meta name="viewer-build">, and
 * the app shows the panel beside the phone, and follows what Claude
 * saves and shows (viewer/build.js). Only the server says it, and only
 * to the signed-in owner, so it never happens on an invitation's link or
 * under /preview/, whatever the address says.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { INVITATION_KEY } from '../domain/invitation.js'
import { PROTOTYPE_ID } from '../domain/prototype.js'
import { lookClass } from '../../viewer/look.js'
import { sessionOf } from './cookies.js'
import { staticFiles } from './static.js'

/** The viewer page's link to its manifest, which a prototype's page points at its own. */
const MANIFEST_LINK = '<link rel="manifest" href="manifest.webmanifest">'

/** The root of the viewer's page, which a prototype's look is put on. */
const ROOT_TAG = '<html lang="en">'

/**
 * Icons a phone can put on its home screen, beside the viewer's SVG, which
 * an iPhone won't: the site's, drawn by tools/icons.js. An iPhone takes
 * /apple-touch-icon.png, which it asks for by that name.
 */
const HOME_SCREEN_ICONS = [192, 512].map(size => ({ src: `/icons/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any maskable' }))

/** A prototype's name, in `?prototype=`: an invitation's key, a designer's prototype's id, or a template's name. */
const NAME = /^[a-z][a-z0-9-]*$/

/**
 * The library's code, where the viewer loads it from: only the directories
 * of its src/ that the viewer loads. Its src/ also has whole pages, such as
 * its templates, which look like GOV.UK and mustn't be open to anyone.
 */
const LIBRARY = 'node_modules/govuk-mobile-prototype-components/src'
const LIBRARY_DIRECTORIES = ['components', 'foundation', 'frame']

/** Where the schema's package keeps the runtime each custom component's frame runs first, and where the app fetches it from. */
const SANDBOX = 'viewer/sandbox'

/** What the Build page's page says, for the app to see. */
const BUILD_MARK = '<meta name="viewer-build" content="on">'

/** What the viewer's page may connect to, as its policy says it. */
const CONNECTS = "connect-src 'self';"

const NOT_FOUND = { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: 'Not found\n' }

/**
 * The handler, for the app at `app`, the schema package at `schema` and the
 * component library at `library`, each a directory. `titleOf(name)` is the title of the
 * prototype of that name, if there's one to be seen, or undefined.
 * `invitationIsLive(key)` is whether an invitation's key is live.
 * `ownsPrototype(session, id)` is whether the designer signed in with that
 * session, if any, may open the prototype with that id as their own.
 * `lookOf(session, name)` is how rough the prototype of that name looks, if
 * it's a designer's, and they may see it, or undefined for the app's own.
 * `uploadsTo` is the bucket's address, or undefined if there isn't one.
 *
 * The viewer looks like the GOV.UK app, with fields to fill in, on an
 * address that isn't gov.uk, which is what phishing looks like. So its page
 * opens, to someone going to it, only as `opensAs` says: never bare, or for
 * a template, which the viewer would show, except under /preview/. Fetched
 * by the viewer's own service worker, to keep for use offline, it's served
 * as it is. A request that doesn't say how it was made, as a crawler's
 * doesn't, counts as going to it. Under /preview/, it opens for any name:
 * `handle(request, { preview })`.
 */
export async function viewer({ app, schema, library, titleOf, invitationIsLive, ownsPrototype, lookOf, uploadsTo }) {
  /**
   * How the viewer's page opens for the prototype called `name`, to the
   * person who sent `request`, or undefined if it doesn't. There are three
   * ways, and no other:
   *
   * - 'invitation': for a live invitation's key, to anyone who has it
   * - 'preview': for any template, or none, under /preview/
   * - 'own': for a designer's own prototype, by its id, to them, signed in.
   *   Who may open one is `ownsPrototype`'s to say, so it can be widened,
   *   such as to admins, without changing this
   */
  const opensAs = (name, request, preview) => {
    if (preview) return 'preview'
    if (!name || !NAME.test(name)) return undefined
    if (INVITATION_KEY.test(name)) return invitationIsLive(name) ? 'invitation' : undefined
    if (PROTOTYPE_ID.test(name)) return ownsPrototype(sessionOf(request), name) ? 'own' : undefined
    return undefined
  }

  const { files } = JSON.parse(await readFile(join(schema, 'package.json'), 'utf8'))
  const mounts = []
  for (const directory of LIBRARY_DIRECTORIES) mounts.push([`${LIBRARY}/${directory}`, await staticFiles(join(library, 'src', directory))])
  for (const directory of files.filter(directory => !['viewer', 'prototypes'].includes(directory))) mounts.push([directory, await staticFiles(join(schema, directory))])
  // The sandbox's runtime, before the app, which is around it.
  mounts.push([SANDBOX, await staticFiles(join(schema, SANDBOX))])
  mounts.push(['viewer', await staticFiles(app)])

  const policy = await viewerPolicy(join(app, 'index.html'))
  if (!policy.includes(CONNECTS)) throw new Error(`The viewer's page doesn't say ${CONNECTS}`)
  /** `text`, the policy or the page it's stated in, letting the Build page upload images. */
  const forBuilding = text => uploadsTo ? text.replace(CONNECTS, `connect-src 'self' ${uploadsTo};`) : text
  const manifest = JSON.parse(await readFile(join(app, 'manifest.webmanifest'), 'utf8'))
  const index = await readFile(join(app, 'index.html'), 'utf8')
  for (const [part, what] of [[MANIFEST_LINK, 'link its manifest as'], [ROOT_TAG, 'start with']]) {
    if (!index.includes(part)) throw new Error(`The viewer's page doesn't ${what} ${part}`)
  }

  return {
    /** Whether a path is one of the viewer's. */
    serves: pathname => mounts.some(([directory]) => pathname.startsWith(`/${directory}/`) || pathname === `/${directory}`),

    async handle(request, { preview = false } = {}) {
      const { pathname, search } = new URL(request.url, 'http://localhost')
      const [directory, files] = mounts.find(([directory]) => pathname.startsWith(`/${directory}/`) || pathname === `/${directory}`)
      if (pathname === `/${directory}`) return { status: 301, headers: { Location: `/${directory}/${search}` } }
      const answer = await files({ method: request.method, url: pathname.slice(directory.length + 1) })
      if (answer.status === 301) return { ...answer, headers: { ...answer.headers, Location: `/${directory}${answer.headers.Location}${search}` } }

      // Going to a page: the viewer's opens only for a live invitation, or
      // under /preview/. Any other, such as a component's template, which
      // the viewer fetches, is never one to go to. Addresses are plain (see
      // plainAddress in http.js), so the viewer's page has only these two.
      const query = new URLSearchParams(search)
      const name = query.get('prototype')
      const page = pathname === '/viewer/' || pathname === '/viewer/index.html'
      const goingTo = (request.headers?.['sec-fetch-mode'] ?? 'navigate') === 'navigate'
      const html = answer.status === 200 && answer.headers['Content-Type'].startsWith('text/html')
      if (html && goingTo && !page) return NOT_FOUND
      const opened = html && page ? opensAs(name, request, preview) : undefined
      if (html && goingTo && !opened) return notOpen()
      if (directory !== 'viewer' && directory !== SANDBOX) return answer
      if (answer.status === 200 && name && NAME.test(name)) {
        if (page) {
          const link = `<link rel="manifest" href="manifest.webmanifest?prototype=${name}">`
          const building = opened === 'own' && query.get('build') === 'on'
          // Whichever way it opens, even under /preview/, a designer's
          // prototype has the look they chose.
          const look = lookOf(sessionOf(request), name)
          const stated = answer.body.toString('utf8')
          const html = (building ? forBuilding(stated) : stated)
            .replace(MANIFEST_LINK, building ? `${BUILD_MARK}\n  ${link}` : link)
            .replace(ROOT_TAG, look ? `<html lang="en" class="${lookClass(look)}">` : ROOT_TAG)
          return { ...answer, headers: { ...answer.headers, 'Content-Security-Policy': building ? forBuilding(policy) : policy, 'Cache-Control': 'no-store' }, body: html }
        }
        if (pathname === '/viewer/manifest.webmanifest') {
          const title = await titleOf(name)
          const own = {
            ...manifest,
            id: `./?prototype=${name}`,
            start_url: `./?prototype=${name}`,
            ...(title ? { name: title, short_name: title } : {}),
            icons: [...manifest.icons, ...HOME_SCREEN_ICONS],
          }
          return { ...answer, headers: { ...answer.headers, 'Cache-Control': 'no-store' }, body: JSON.stringify(own) }
        }
      }
      return { ...answer, headers: { ...answer.headers, 'Content-Security-Policy': policy } }
    },
  }
}

/** The answer to going to the viewer without a live invitation. Plain, and nothing like GOV.UK. */
function notOpen() {
  return {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    body: 'This prototype isn\'t open. Open it from the invitation link you were sent.\n',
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
