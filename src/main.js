/**
 * The composition root: the one place the server is put together, and the
 * only place that reads its settings.
 *
 * `npm start` runs it under Node's permission model, allowed to read only
 * `src/` and `public/`, to write nothing, and to use the network.
 *
 * PORT is the port to listen on, 8002 if not set, and 0 for any free one.
 * HOST is the address to listen on, 127.0.0.1 if not set, so it's reachable
 * only from this machine unless asked otherwise.
 */
import { fileURLToPath } from 'node:url'
import { server } from './adapters/http.js'
import { staticFiles } from './adapters/static.js'

const port = Number(process.env.PORT ?? 8002)
const host = process.env.HOST ?? '127.0.0.1'

const site = await staticFiles(fileURLToPath(new URL('../public', import.meta.url)))

const listening = server(site).listen(port, host, () => {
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
