// Makes a token for a designer to give their agent, so it can save
// prototypes as them. Until designers can sign in to the site and make their
// own, someone who runs the server makes them:
//
//   npm run token -- designer@digital.cabinet-office.gov.uk "Claude Code"
//
// The token is shown once, and only its hash is kept. STORE names the store,
// as for the server.
import { hash, newToken } from '../src/adapters/secrets.js'
import { openStore, storePath } from '../src/adapters/sqlite.js'
import { makeToken } from '../src/use-cases/designers.js'

const [email, label] = process.argv.slice(2)
if (!email) {
  console.error('Give the designer\'s email address, and a label for the token if you like: npm run token -- <email> [label]')
  process.exit(1)
}

const store = openStore(storePath(process.env.STORE ?? 'system.db'))
const result = makeToken(email, label, { store, newToken, hash, now: () => new Date().toISOString() })
store.close()

if (result.errors) {
  console.error(result.errors.join('\n'))
  process.exit(1)
}
console.log(`A token for ${result.designer.email}. Give it to their agent. It won't be shown again.\n`)
console.log(result.token)
