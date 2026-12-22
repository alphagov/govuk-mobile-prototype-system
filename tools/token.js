// Makes the link a designer gives their agent, with a token in it, so it can
// save prototypes as them. And withdraws tokens. Designers make and withdraw
// their own, in their account; this is for whoever runs the site:
//
//   npm run token -- designer@digital.cabinet-office.gov.uk "Claude Code"
//   npm run token -- --withdraw <the link, or its token>
//   npm run token -- --withdraw-all designer@digital.cabinet-office.gov.uk
//
// The link is the instructions for agents, with the token after `#token=`.
// Nothing after a # is ever sent to a site, so it isn't logged on the way.
// It's shown once, and only the token's hash is kept. STORE names the store,
// and ORIGIN the site's address, as for the server.
//
// Run it only on the server's own machine: hosted, inside the server's running
// task, never in a task of its own. SQLite's write-ahead log needs every
// process that has the store open to be on one machine:
// https://sqlite.org/wal.html
import { hash, newToken, newTokenId } from '../src/adapters/secrets.js'
import { openStore, storePath } from '../src/adapters/sqlite.js'
import { linkFor, makeToken, withdrawToken, withdrawTokensOf } from '../src/use-cases/designers.js'

const USAGE = [
  'Make a link for a designer, with a label for it if you like: npm run token -- <email> [label]',
  'Withdraw one token: npm run token -- --withdraw <link or token>',
  'Withdraw all of a designer\'s: npm run token -- --withdraw-all <email>',
].join('\n')

const [first, second] = process.argv.slice(2)
if (!first || (first.startsWith('--') && !second)) fail([USAGE])

const origin = process.env.ORIGIN ?? `http://${process.env.HOST ?? '127.0.0.1'}:${process.env.PORT ?? 8002}`
const now = () => new Date().toISOString()
const store = openStore(storePath(process.env.STORE ?? 'system.db'))
const ports = { store, newToken, newTokenId, hash, now }

if (first === '--withdraw') {
  const result = finish(withdrawToken(second, ports))
  const { email, label, createdAt } = result.withdrawn
  console.log(`Withdrawn: a token for ${email}${label ? `, labelled "${label}"` : ''}, made ${createdAt}. It stops working now.`)
} else if (first === '--withdraw-all') {
  const result = finish(withdrawTokensOf(second, ports))
  console.log(`Withdrawn: ${result.count} token${result.count === 1 ? '' : 's'} for ${result.email}. They stop working now.`)
} else if (first.startsWith('--')) {
  store.close()
  fail([USAGE])
} else {
  const result = finish(makeToken(first, second, ports))
  console.log(`A link for ${result.designer.email} to give their agent, with their token in it. It won't be shown again.`)
  console.log('Tell them: it lets an agent save prototypes as you. Don\'t share it, or put it in a prototype, a document or a chat. Paste it into your agent when you start.\n')
  console.log(linkFor(result.token, origin))
}

function finish(result) {
  store.close()
  if (result.errors) fail(result.errors)
  return result
}

function fail(lines) {
  console.error(lines.join('\n'))
  process.exit(1)
}
