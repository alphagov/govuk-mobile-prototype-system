/**
 * The composition root: the one place the server is put together, and the
 * only place that reads its settings.
 *
 * `npm start` runs it under Node's permission model, allowed to read only
 * `src/` and `public/`, to write nothing, and to use the network. SQLite isn't
 * held by the permission model, so the store keeps itself to its one file in
 * `data/`: see src/adapters/sqlite.js.
 *
 * PORT is the port to listen on, 8002 if not set, and 0 for any free one.
 * HOST is the address to listen on, 127.0.0.1 if not set, so it's reachable
 * only from this machine unless asked otherwise.
 * STORE is the name of the store's file in `data/`, system.db if not set.
 */
import { fileURLToPath } from 'node:url'
import { api } from './adapters/api.js'
import { server } from './adapters/http.js'
import { hash, newPrototypeId, newToken } from './adapters/secrets.js'
import { openStore, storePath } from './adapters/sqlite.js'
import { staticFiles } from './adapters/static.js'
import { authenticate } from './use-cases/designers.js'
import { createPrototype, getPrototype, listPrototypes, savePrototype } from './use-cases/prototypes.js'

const port = Number(process.env.PORT ?? 8002)
const host = process.env.HOST ?? '127.0.0.1'

const store = openStore(storePath(process.env.STORE ?? 'system.db'))
const now = () => new Date().toISOString()

// The schema's own checker goes here, once the schema has a release with it
// (PLAN.md). Until then nothing is checked against the schema, so this must
// not be deployed: a test that it refuses what the schema refuses is waiting
// in tests/prototypes.test.js.
const check = () => []

const ports = { store, check, newId: newPrototypeId, newToken, hash, now }

const handleApi = api({
  authenticate: token => authenticate(token, ports),
  createPrototype: (designer, text) => createPrototype(designer, text, ports),
  savePrototype: (designer, id, text) => savePrototype(designer, id, text, ports),
  getPrototype: (designer, id) => getPrototype(designer, id, ports),
  listPrototypes: designer => listPrototypes(designer, ports),
})
const site = await staticFiles(fileURLToPath(new URL('../public', import.meta.url)))

const handle = request => (request.url === '/api' || request.url.startsWith('/api/') ? handleApi(request) : site(request))

const listening = server(handle).listen(port, host, () => {
  const { port } = listening.address()
  console.log(`Listening on http://${host}:${port}/`)
})

// A server that never listened must not look as though it stopped cleanly.
// Node 26 can refuse to listen without a word: without --allow-net, after
// reading a file, it ends the process with nothing said and a status of 0.
process.on('exit', () => {
  if (listening.listening) return
  console.error(`Couldn't listen on ${host}:${port}`)
  process.exitCode = 1
})
