/**
 * The composition root: the one place the server is put together, and the
 * only place that reads its settings.
 *
 * `npm start` runs it under Node's permission model, allowed to read only
 * `src/`, the built site in `_site/`, `templates/`, and the schema's and
 * component library's packages, to
 * write nothing, and to use the network. SQLite isn't
 * held by the permission model, so the store keeps itself to its one file in
 * `data/`: see src/adapters/sqlite.js.
 *
 * PORT is the port to listen on, 8002 if not set, and 0 for any free one.
 * HOST is the address to listen on, 127.0.0.1 if not set, so it's reachable
 * only from this machine unless asked otherwise.
 * STORE is the name of the store's file in `data/`, system.db if not set.
 * ORIGIN is the address people reach the site at, such as
 * https://prototypes.example.gov.uk, which invitation links start with. If
 * it's not set, it's the address it listens on.
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SCHEMA_FILES, TABLES, checkPrototype, checkTables, createChecker } from 'govuk-mobile-prototype-schema/src/domain/check.js'
import { api } from './adapters/api.js'
import { guests } from './adapters/guests.js'
import { server } from './adapters/http.js'
import { hash, newInvitationId, newInvitationKey, newPrototypeId, newToken } from './adapters/secrets.js'
import { openStore, storePath } from './adapters/sqlite.js'
import { staticFiles } from './adapters/static.js'
import { viewer } from './adapters/viewer.js'
import { authenticate } from './use-cases/designers.js'
import { invite, listInvitations, prototypeForKey, withdraw } from './use-cases/invitations.js'
import { checkWithoutSaving, createPrototype, getPrototype, listPrototypes, savePrototype } from './use-cases/prototypes.js'
import { INVITATION_KEY } from './domain/invitation.js'

const port = Number(process.env.PORT ?? 8002)
const host = process.env.HOST ?? '127.0.0.1'

const store = openStore(storePath(process.env.STORE ?? 'system.db'))
const now = () => new Date().toISOString()

// The schema's own checks, exactly as its viewer makes them, from the
// schema's files and the bank's tables in its package.
const schema = new URL('../node_modules/govuk-mobile-prototype-schema/', import.meta.url)
const readJson = path => JSON.parse(readFileSync(new URL(path, schema), 'utf8'))
const { validate, validateTable } = createChecker(SCHEMA_FILES.map(name => readJson(`schema/0/${name}.schema.json`)))
const bank = Object.fromEntries(TABLES.map(name => [name, readJson(`bank/${name}.json`)]))
const check = prototype => {
  const errors = checkPrototype(prototype, validate)
  return errors.length > 0 ? errors : checkTables(prototype, bank, validateTable)
}

const ports = { store, check, newId: newPrototypeId, newInvitationId, newInvitationKey, newToken, hash, now }

const handleApi = api({
  authenticate: token => authenticate(token, ports),
  checkWithoutSaving: text => checkWithoutSaving(text, ports),
  createPrototype: (designer, text) => createPrototype(designer, text, ports),
  savePrototype: (designer, id, text) => savePrototype(designer, id, text, ports),
  getPrototype: (designer, id) => getPrototype(designer, id, ports),
  listPrototypes: designer => listPrototypes(designer, ports),
  invite: (designer, id, asked) => invite(designer, id, asked, ports),
  listInvitations: (designer, id) => listInvitations(designer, id, ports),
  withdraw: (designer, id, invitation) => withdraw(designer, id, invitation, ports),
  invitationUrl: key => `${origin()}/viewer/?prototype=${key}`,
})
const handleGuests = guests({ prototypeForKey: key => prototypeForKey(key, ports) })
const site = await staticFiles(fileURLToPath(new URL('../_site', import.meta.url)))
const templates = await staticFiles(fileURLToPath(new URL('../templates', import.meta.url)))
// A prototype's title, for its own manifest: a designer's through a live
// invitation's key, a template's to anyone.
const titleOf = name => {
  let text
  if (INVITATION_KEY.test(name)) text = prototypeForKey(name, ports)?.body
  else {
    const file = [new URL(`../templates/${name}.json`, import.meta.url), new URL(`prototypes/${name}.json`, schema)].find(existsSync)
    if (file) text = readFileSync(file, 'utf8')
  }
  const title = text && JSON.parse(text).title
  return typeof title === 'string' ? title : undefined
}

const theViewer = await viewer({
  titleOf,
  opens: name => INVITATION_KEY.test(name) && prototypeForKey(name, ports) !== undefined,
  schema: fileURLToPath(schema),
  library: fileURLToPath(new URL('../node_modules/govuk-mobile-prototype-components', import.meta.url)),
})

const route = (request, { preview = false } = {}) => {
  const { pathname } = new URL(request.url, 'http://localhost')
  const [, first, second] = pathname.split('/')
  // A designer's prototype is behind an invitation's key. Templates and the
  // schema's examples, with names, are public.
  if (first === 'prototypes' && INVITATION_KEY.test(second?.replace(/\.json$/, '') ?? '')) return handleGuests(request)
  // This site's templates, public. The schema's own examples, served after
  // them by the viewer's handler, are there for its offline cache, which
  // keeps app.json and arcade.json; this site's copies of those come first.
  if (first === 'prototypes' && /^[a-z][a-z0-9-]*\.json$/.test(second ?? '') && existsSync(new URL(`../templates/${second}`, import.meta.url))) {
    return templates({ method: request.method, url: `/${second}` })
  }
  if (theViewer.serves(pathname)) return theViewer.handle(request, { preview })
  return undefined
}

const handle = request => {
  const { pathname, search } = new URL(request.url, 'http://localhost')
  // For whatever runs the server to ask whether it's working: it is if it
  // answers, and its store does.
  if (pathname === '/health') {
    const well = store.answers()
    return { status: well ? 200 : 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, body: well ? 'OK\n' : 'The store isn\'t answering\n' }
  }
  if (pathname.split('/')[1] === 'api') return handleApi(request)
  // The viewer again, for previewing any template, under /preview/, which
  // the host keeps behind a login with the site's pages: see AGENTS.md.
  if (pathname === '/preview' || pathname.startsWith('/preview/')) {
    const inner = { method: request.method, headers: request.headers, url: `${pathname.slice('/preview'.length) || '/'}${search}` }
    return route(inner, { preview: true }) ?? site({ method: request.method, url: '/no-such-page' })
  }
  return route(request) ?? site(request)
}

const origin = () => (process.env.ORIGIN ?? `http://${host}:${listening.address().port}`).replace(/\/$/, '')

const listening = server(handle).listen(port, host, () => {
  const { port } = listening.address()
  console.log(`Listening on http://${host}:${port}/`)
})

// Asked to stop, as a host does before replacing it: stop taking requests,
// finish those under way, then close the store, so its file is whole, and
// stop cleanly. Each save is one statement, made at once, so none is ever
// half made. Ten seconds is the most it waits for a slow request.
let stopping = false
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    if (stopping) return
    stopping = true
    console.log(`Stopping, as asked (${signal})`)
    setTimeout(() => {
      console.error('Stopped with requests unfinished, after 10 seconds')
      process.exit(1)
    }, 10_000).unref()
    listening.close(() => {
      store.close()
      process.exit(0)
    })
    listening.closeIdleConnections()
  })
}

// A server that never listened must not look as though it stopped cleanly.
// Node 26 can refuse to listen without a word: without --allow-net, after
// reading a file, it ends the process with nothing said and a status of 0.
process.on('exit', () => {
  if (listening.listening || stopping) return
  console.error(`Couldn't listen on ${host}:${port}`)
  process.exitCode = 1
})
