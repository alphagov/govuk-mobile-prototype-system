/**
 * The composition root: the one place the server is put together, and the
 * only place that reads its settings.
 *
 * `npm start` runs it under Node's permission model, allowed to read only
 * `src/`, the built site in `_site/`, `templates/`, the viewer app in
 * `viewer/`, the schema's and component library's packages, and `data/`, to
 * write only `data/`, and to use the network. The store is there, and its
 * nightly copy: see src/adapters/sqlite.js.
 *
 * PORT is the port to listen on, 8002 if not set, and 0 for any free one.
 * HOST is the address to listen on, 127.0.0.1 if not set, so it's reachable
 * only from this machine unless asked otherwise.
 * STORE is the name of the store's file in `data/`, system.db if not set.
 * ORIGIN is the address people reach the site at, such as
 * https://prototypes.example.gov.uk, which invitation and sign-in links start
 * with, and which a form's Origin must be. If it's not set, it's the address
 * it listens on.
 *
 * Signing in sends a link by email, through GOV.UK Notify.
 * NOTIFY_API_KEY is the API key, a secret. NOTIFY_TEMPLATE_ID is the email
 * template, which puts ((link)) where the link goes: see
 * docs/sign-in-email.md. NOTIFY_URL is Notify's API's address,
 * https://api.notifications.service.gov.uk if not set.
 * ALLOWED_EMAIL_DOMAINS are the domains people may sign in with an address
 * at, comma separated, dsit.gov.uk if not set. Without a key, the link is
 * printed here, on this machine; hosted, over HTTPS, signing in isn't
 * available yet.
 *
 * ROOT_ADMIN is the address of the one admin nobody can remove on the site,
 * a secret, as it's someone's address. Without it, or if it isn't an address
 * people may sign in with, there's no root admin, and the server still
 * starts. They make the other admins and the managers, on the site.
 *
 * Claude, on Amazon Bedrock, is built in to the Build page, and is what
 * changes prototypes. AGENT_MODEL is the model, such as
 * anthropic.claude-sonnet-5-5. Without one, nothing can change a prototype,
 * and the Build page says so. The server signs in to AWS as its ECS task's
 * role, from AWS_CONTAINER_CREDENTIALS_RELATIVE_URI, which ECS sets, so it
 * has no key.
 * AGENT_TEST_URL is only for tests: an address on this machine to use in
 * place of both ECS's, for credentials, and Bedrock's.
 *
 * IMAGE_BUCKET is the name of the private S3 bucket that images a designer
 * adds to the chat are kept in, for a day. Without it, or without a model to
 * look at them, nobody's asked for any, and everything else works. The server
 * signs in to it as the same role. IMAGE_TEST_URL is only for tests, too: an
 * address on this machine to use in place of the bucket's.
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SCHEMA_FILES, TABLES, checkPrototype, checkTables, createChecker } from 'govuk-mobile-prototype-schema/src/domain/check.js'
import { account } from './adapters/account.js'
import { withAdminLink } from './adapters/admin-link.js'
import { adminPages } from './adapters/admin-pages.js'
import { allPrototypesPages } from './adapters/all-prototypes-pages.js'
import { bedrock } from './adapters/bedrock.js'
import { costPages } from './adapters/cost-pages.js'
import { peoplePages } from './adapters/people-pages.js'
import { prototypePages } from './adapters/prototype-pages.js'
import { build } from './adapters/build.js'
import { guests, isDesigners } from './adapters/guests.js'
import { server } from './adapters/http.js'
import { nightlyFiles } from './adapters/nightly-files.js'
import { notify } from './adapters/notify.js'
import { imageBucket } from './adapters/image-bucket.js'
import { hash, newImageId, newInvitationId, newInvitationKey, newLinkSecret, newPrototypeId, newSessionSecret } from './adapters/secrets.js'
import { openStore, storePath } from './adapters/sqlite.js'
import { staticFiles } from './adapters/static.js'
import { viewer } from './adapters/viewer.js'
import { conversations } from './adapters/conversations.js'
import { taskCredentials } from './adapters/task-credentials.js'
import { watching } from './adapters/watching.js'
import { edits } from './adapters/edits.js'
import { uploads } from './adapters/uploads.js'
import { draftFor } from './use-cases/drafts.js'
import { answer, sayInterrupted, stopAnswering } from './use-cases/built-in-agent.js'
import { changeMonthLimit, costsIn, findMonthLimit } from './use-cases/costs.js'
import { changePerson, findPerson, listChanges, listPeople } from './use-cases/people.js'
import { chooseLook, clearChat, say, watch } from './use-cases/build.js'
import { allowUpload, changeChatImages, findChatImages, showImage } from './use-cases/images.js'
import { invite, linkToShare, listInvitations, lookForKey, prototypeForKey, withdraw } from './use-cases/invitations.js'
import { nightlyCopy } from './use-cases/nightly-copy.js'
import { allPrototypes, deletePrototype, deletedTitle, findPrototype, listPrototypesWithCosts, mayOpenPrototype, restorePrototype, startPrototype } from './use-cases/prototypes.js'
import { askForLink, designerForSession, findLink, signIn, signOut } from './use-cases/sign-in.js'
import { REFERENCES, systemPrompt } from './domain/built-in-agent.js'
import { INVITATION_KEY, readInvitationForm } from './domain/invitation.js'
import { maySeePeople } from './domain/people.js'
import { PROTOTYPE_ID, mayTalk } from './domain/prototype.js'
import { readEmail } from './domain/sign-in.js'

const port = Number(process.env.PORT ?? 8002)
const host = process.env.HOST ?? '127.0.0.1'

const allowedDomains = (process.env.ALLOWED_EMAIL_DOMAINS || 'dsit.gov.uk').split(',').map(domain => domain.trim().toLowerCase()).filter(domain => domain !== '')
// The root admin's address, or undefined. What's wrong with it is logged, and never what it is.
const { email: rootAdmin } = readEmail(process.env.ROOT_ADMIN, allowedDomains)
if (process.env.ROOT_ADMIN && !rootAdmin) console.error('ROOT_ADMIN isn\'t one email address people may sign in with, so there\'s no root admin')
const sendLink = linkSender()
const agentModel = process.env.AGENT_MODEL
const credentials = agentModel && roleCredentials()
const askModel = modelAsker(agentModel)
const images = imageKeeper()
// Whether Claude is on every designer's Build pages: not without a model.
const hasBuiltIn = askModel !== undefined

const storeName = process.env.STORE ?? 'system.db'
const store = openStore(storePath(storeName))
const now = () => new Date().toISOString()
// The store's nightly copy, which this server makes itself.
const nightly = nightlyCopy({ files: nightlyFiles(store, storeName), now, log: line => console.log(line), logError: line => console.error(line) })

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

// The link an invitation's key is in: the prototype's link to share.
const invitationUrl = key => `${origin()}/viewer/?prototype=${key}`

const ports = {
  store, check, newId: newPrototypeId, newInvitationId, newInvitationKey, invitationUrl, hash, now,
  // The bucket images for the chat are in, if there is one, and those asked
  // to be added to each chat in the last day, in memory.
  images, uploads: uploads(), newImageId, logError: line => console.error(line),
  newLinkSecret, newSessionSecret, allowedDomains, rootAdmin, sendLink, hasBuiltIn, linkFor: secret => `${origin()}/sign-in/${secret}`,
  // The Build pages open on each prototype, in memory: so one server task.
  watching: watching(),
  // When each draft was last edited, to cap how often it may be, in memory.
  edits: edits(),
  // What Claude has used that the store couldn't keep the count
  // of yet, in memory: nothing more is asked of the model until it can.
  uncounted: [],
}
// What's said on each, in the store, and what Claude is doing, in memory.
ports.conversations = conversations({ store, onChange: (id, agent) => ports.watching.tell(id, 'agent', agent), logError: line => console.error(line) })

// Whether the designer signed in with a session may open a prototype: it's
// theirs, or they're an admin. The one place that's decided, for the
// viewer's page, the prototype it loads, and the Build page.
const designerFor = session => designerForSession(session, ports)
const owns = (session, id) => mayOpenPrototype(designerFor(session), id, store)

// Claude, if there's a model for it: what its tools and its loop need, and
// its guidance, from this repository.
const guidance = path => readFileSync(new URL(`./guidance/${path}.md`, import.meta.url), 'utf8')
const builtIn = askModel && {
  ...ports,
  askModel,
  model: agentModel,
  // The requests the model hasn't answered yet, in memory.
  underWay: new Set(),
  system: systemPrompt(guidance('building')),
  references: Object.fromEntries(REFERENCES.map(name => [name, guidance(`references/${name}`)])),
  log: line => console.log(line),
}

// Before any page opens, or anything's asked of Claude.
sayInterrupted(ports)

/** The designer says something on the Build page. Claude starts on it, and carries on after this has answered. */
async function sayFrom(session, id, asked) {
  const result = await say(() => designerFor(session), id, asked, ports)
  if (result.sent) {
    // Asked again at each step, so signing out stops it.
    const mayGoOn = () => mayTalk(store.prototype(id), designerFor(session))
    answer(designerFor(session), id, mayGoOn, builtIn).catch(error => console.error(`The built-in agent couldn't say it had stopped: ${error.name}`))
  }
  return result
}
// The site's shell for the account's pages, the one for a designer's
// prototypes, under /account/prototypes/, whose navigation marks Prototypes,
// and the one for the Admin section, under /admin/.
const shell = readFileSync(new URL('../_site/account/shell.html', import.meta.url), 'utf8')
const prototypesShell = readFileSync(new URL('../_site/account/prototypes/shell.html', import.meta.url), 'utf8')
const adminShell = readFileSync(new URL('../_site/admin/shell.html', import.meta.url), 'utf8')
// The templates a designer may start a prototype from, in their account:
// the site's own, as /templates.json lists them.
const startingPoints = JSON.parse(readFileSync(new URL('../_site/templates.json', import.meta.url), 'utf8'))
const startPorts = {
  ...ports,
  templates: startingPoints.map(({ name }) => name),
  templateText: name => readFileSync(new URL(`../templates/${name}.json`, import.meta.url), 'utf8'),
}
const handleAccount = account({
  shell,
  origin: () => origin(),
  available: sendLink !== undefined,
  allowedDomains,
  askForLink: email => askForLink(email, ports),
  findLink: secret => findLink(secret, ports),
  signIn: secret => signIn(secret, ports),
  designerForSession: secret => designerForSession(secret, ports),
  signOut: secret => signOut(secret, ports),
  prototypePages: prototypePages({
    shell: prototypesShell,
    readInvitationForm,
    templates: startingPoints,
    hasBuiltIn,
    listPrototypes: designer => listPrototypesWithCosts(designer, ports),
    deletedTitle: (designer, id) => deletedTitle(designer, id, ports),
    startPrototype: (designer, asked) => startPrototype(designer, asked, startPorts),
    findPrototype: (designer, id) => findPrototype(designer, id, ports),
    deletePrototype: (designer, id) => deletePrototype(designer, id, ports),
    listInvitations: (designer, id) => listInvitations(designer, id, ports),
    invite: (designer, id, asked) => invite(designer, id, asked, ports),
    withdraw: (designer, id, invitation) => withdraw(designer, id, invitation, ports),
  }),
})
const handleAdmin = adminPages({
  shell: adminShell,
  origin: () => origin(),
  designerForSession: designerFor,
  findChatImages: person => findChatImages(person, ports),
  changeChatImages: (person, given) => changeChatImages(person, given, ports),
  peoplePages: peoplePages({
    shell: adminShell,
    listPeople: designer => listPeople(designer, ports),
    findPerson: (designer, id) => findPerson(designer, id, ports),
    changePerson: (designer, id, what, given) => changePerson(designer, id, what, given, ports),
    listChanges: (designer, before) => listChanges(designer, before, ports),
  }),
  costPages: costPages({
    shell: adminShell,
    costsIn: (designer, month) => costsIn(designer, month, ports),
    findMonthLimit: designer => findMonthLimit(designer, ports),
    changeMonthLimit: (designer, given) => changeMonthLimit(designer, given, ports),
  }),
  allPrototypesPages: allPrototypesPages({
    shell: adminShell,
    allPrototypes: designer => allPrototypes(designer, ports),
    restorePrototype: (designer, id) => restorePrototype(designer, id, ports),
  }),
})
const handleGuests = guests({
  prototypeForKey: key => prototypeForKey(key, ports),
  ownPrototype: (session, id) => owns(session, id) ? store.latestVersion(id) : undefined,
})
const handleBuild = build({
  owns,
  watch: (session, id, watcher) => watch(designerFor(session), id, watcher, ports),
  say: sayFrom,
  allowUpload: (session, id, asked) => allowUpload(designerFor(session), id, asked, ports),
  showImage: (session, id, image) => showImage(designerFor(session), id, image, ports),
  stop: (session, id) => stopAnswering(designerFor(session), id, ports),
  clear: (session, id) => clearChat(designerFor(session), id, ports),
  linkToShare: (session, id) => linkToShare(designerFor(session), id, ports),
  chooseLook: (session, id, asked) => chooseLook(designerFor(session), id, asked, ports),
  draft: (session, id) => draftFor(designerFor(session), id, ports).found?.body,
  origin: () => origin(),
})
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

// How rough a designer's prototype looks, to whoever may be given it, as
// handleGuests gives it: by a live invitation's key, or by its id, to its
// designer, signed in. Undefined for the app's own look, as a template has,
// and for anyone else.
const lookOf = (session, name) => {
  if (INVITATION_KEY.test(name)) return lookForKey(name, ports)
  if (PROTOTYPE_ID.test(name) && owns(session, name)) return store.prototype(name).look ?? undefined
  return undefined
}

const theViewer = await viewer({
  titleOf,
  lookOf,
  app: fileURLToPath(new URL('../viewer', import.meta.url)),
  invitationIsLive: key => prototypeForKey(key, ports) !== undefined,
  ownsPrototype: owns,
  uploadsTo: images?.address,
  schema: fileURLToPath(schema),
  library: fileURLToPath(new URL('../node_modules/govuk-mobile-prototype-components', import.meta.url)),
})

const route = (request, { preview = false } = {}) => {
  const { pathname } = new URL(request.url, 'http://localhost')
  const [, first, second] = pathname.split('/')
  // A designer's prototype is behind an invitation's key, or, to them, its
  // id. Templates, with names, are public. A name
  // that looks like a key or an id is never a template's, as this comes
  // first, and tests/site.test.js holds that none does.
  if (first === 'prototypes' && isDesigners(second?.replace(/\.json$/, '') ?? '')) return handleGuests(request)
  // This site's templates, public, which the viewer's offline cache keeps.
  // The schema's own examples aren't served.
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
  // Until 24 December 2026, designers could bring an agent of their own,
  // through these addresses, which agents still have. This says what to do
  // instead, to an agent, and sends a person somewhere useful. It can go
  // after March 2027.
  if (/^\/(api|mcp|skills|agents\.md)(\/|$)/.test(pathname)) {
    request.resume()
    return { status: 410, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, body: `Agents from outside this site can no longer change prototypes, so ask the designer to go to ${origin()}/get-started/ and work on theirs with the agent there.\n` }
  }
  if (/^\/(account\/)?agents\/?$/.test(pathname)) {
    request.resume()
    return { status: 303, headers: { Location: '/get-started/', 'Cache-Control': 'no-store' } }
  }
  if (['sign-in', 'sign-out', 'account'].includes(pathname.split('/')[1])) return handleAccount(request)
  if (pathname.split('/')[1] === 'admin') return handleAdmin(request)
  // Where the templates were listed, before a designer's prototypes took
  // its place in the navigation, on 17 December 2026. A 303, as a 301
  // would be cached, so the address can be used again.
  if (pathname === '/templates' || pathname === '/templates/') {
    return { status: 303, headers: { Location: '/account/prototypes/', 'Cache-Control': 'no-store' } }
  }
  if (pathname.split('/')[1] === 'build') return handleBuild(request).then(answer => answer ?? site({ method: request.method, url: '/no-such-page' }))
  // The viewer again, for previewing any template, under /preview/.
  if (pathname === '/preview' || pathname.startsWith('/preview/')) {
    const inner = { method: request.method, headers: request.headers, url: `${pathname.slice('/preview'.length) || '/'}${search}` }
    return route(inner, { preview: true }) ?? site({ method: request.method, url: '/no-such-page' })
  }
  return route(request) ?? site(request)
}

/**
 * How a sign-in link is sent: through GOV.UK Notify, if there's a key; if
 * not, printed here, on this machine; and hosted, over HTTPS, not at all,
 * so signing in isn't available until Notify is set up.
 */
function linkSender() {
  const apiKey = process.env.NOTIFY_API_KEY
  if (apiKey) {
    const templateId = process.env.NOTIFY_TEMPLATE_ID
    if (!templateId) throw new Error('NOTIFY_API_KEY is set, so NOTIFY_TEMPLATE_ID must be too: the id of the sign-in email\'s template in GOV.UK Notify')
    return notify({ apiKey, templateId, url: process.env.NOTIFY_URL || 'https://api.notifications.service.gov.uk' })
  }
  if (process.env.ORIGIN?.startsWith('https:')) return undefined
  return async ({ link }) => {
    console.log(`GOV.UK Notify isn't set up, so here's the link to sign in, rather than sending it by email:\n${link}`)
  }
}

/**
 * How the agent built in to the Build page asks its model, if one's set:
 * on Amazon Bedrock, signed in to as the ECS task's role.
 */
function modelAsker(model) {
  if (!model) return undefined
  return bedrock({ model, url: testUrl('AGENT_TEST_URL'), credentials })
}

/** The ECS task's role's credentials: one holder of them, for the model and the images. */
function roleCredentials() {
  return taskCredentials({ path: process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI, url: testUrl('AGENT_TEST_URL') })
}

/** Where images in the chat are kept, if there's a bucket for them, and a model to look at them. */
function imageKeeper() {
  const bucket = process.env.IMAGE_BUCKET
  return bucket && askModel ? imageBucket({ bucket, credentials, url: testUrl('IMAGE_TEST_URL') }) : undefined
}

/**
 * An address on this machine a test has the server use in place of one of
 * AWS's, from the setting called `name`, or undefined. Never anywhere else,
 * so neither credentials nor what designers say, or add, can go to another
 * address by accident.
 */
function testUrl(name) {
  const url = process.env[name] || undefined
  if (url && !/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) throw new Error(`${name} is only for tests, so it must be an address on this machine, http://127.0.0.1: and a port`)
  return url
}

const origin = () => (process.env.ORIGIN ?? `http://${host}:${listening.address().port}`).replace(/\/$/, '')

// Each page has Admin in its navigation, for those who may see that section.
const handleWithAdmin = withAdminLink(handle, session => maySeePeople(designerFor(session)))

const listening = server(handleWithAdmin).listen(port, host, () => {
  const { port } = listening.address()
  console.log(`Listening on http://${host}:${port}/`)
  // Whether a copy is due is asked each minute, and now, in case one was
  // missed while no server was running.
  nightly.check()
  setInterval(nightly.check, 60_000)
  // Images in memory are let go of a day after they're added, too.
  setInterval(() => ports.conversations.letGo(now()), 60_000).unref()
})

// Asked to stop, as a host does before replacing it: stop taking requests,
// finish those under way, give up any nightly copy being made, then close
// the store, so its file is whole, and stop cleanly. Each save is one
// statement, made at once, so none is ever half made. Ten seconds is the most
// it waits.
let stopping = false
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    if (stopping) return
    stopping = true
    console.log(`Stopping, as asked (${signal})`)
    setTimeout(() => {
      console.error('Stopped with requests or the nightly copy unfinished, after 10 seconds')
      process.exit(1)
    }, 10_000).unref()
    const copyStopped = nightly.stop()
    listening.close(async () => {
      await copyStopped
      store.close()
      process.exit(0)
    })
    listening.closeIdleConnections()
    // A Build page's stream never ends by itself. Ended, the page opens
    // another, to whichever server is there by then. Claude stops, and says
    // so when the next server starts.
    ports.watching.endAll()
    ports.conversations.endAll()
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
