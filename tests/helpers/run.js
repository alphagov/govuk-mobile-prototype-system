// Runs the server and the token tool as they're really run, with npm, each
// test file with a store of its own in data/, removed afterwards.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** A store's name for one test file's run. */
export function testStore() {
  return `test-${randomBytes(6).toString('hex')}.db`
}

/** What a server on a store of this name calls its nightly copy, and one part made. */
export const nightlyOf = name => `nightly-${name}`
export const partOf = name => `part-${nightlyOf(name)}`

/** Removes a store's files, and its nightly copy's, which every server started on it makes. */
export function removeStore(name) {
  for (const file of [name, nightlyOf(name), partOf(name)]) {
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(`${ROOT}data/${file}${suffix}`, { force: true })
  }
}

/**
 * Starts the server, `npm run serve`, as `npm start` does once it's built the
 * site, with these settings, on a free port. `npm test` builds the site
 * first. Returns its address and a function that stops it. What's set here
 * for AWS, or the built-in agent, is never passed on, so no test can use
 * anyone's AWS account.
 */
export async function startServer(env) {
  const here = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(AWS|AGENT)_/i.test(name)))
  // Its own process group, so stopping it stops npm and node alike.
  const running = spawn('npm', ['run', 'serve', '--silent'], { cwd: ROOT, env: { ...here, PORT: '0', ...env }, detached: true })
  const base = await new Promise((resolve, reject) => {
    let output = ''
    running.stdout.on('data', chunk => {
      output += chunk
      const address = output.match(/Listening on (http:\S+?)\/?\s/)
      if (address) resolve(address[1])
    })
    running.stderr.on('data', chunk => { output += chunk })
    running.on('exit', code => reject(new Error(`npm run serve stopped, with ${code}:\n${output}`)))
  })
  let output = ''
  running.stdout.on('data', chunk => { output += chunk })
  running.stderr.on('data', chunk => { output += chunk })
  const exited = once(running, 'exit').then(([code, signal]) => ({ code, signal, output }))
  return {
    base,
    /** What it's printed so far, to its output and its errors. */
    output: () => output,
    stop: () => process.kill(-running.pid),
    /** Sends a signal to npm and the server alike, as a host stopping it does. */
    signal: name => process.kill(-running.pid, name),
    exited,
  }
}

/** Runs `npm run token` with these arguments. Returns its status and output. */
export async function runToken(env, ...args) {
  const running = spawn('npm', ['run', 'token', '--silent', '--', ...args], { cwd: ROOT, env: { ...process.env, ...env } })
  let stdout = ''
  let stderr = ''
  running.stdout.on('data', chunk => { stdout += chunk })
  running.stderr.on('data', chunk => { stderr += chunk })
  const [code] = await once(running, 'exit')
  // The link it prints for the designer's agent, and the token after its
  // `#token=`.
  const link = stdout.trim().split('\n').at(-1)
  return { code, stdout, stderr, link, token: link.split('#token=')[1] }
}

/**
 * Asks for a link to sign in as `email`, on a server started without
 * GOV.UK Notify, which prints it, as a browser on the site would. Returns
 * the link.
 */
export async function askForLink(running, email) {
  const before = running.output().length
  const asked = await fetch(`${running.base}/sign-in/`, { method: 'POST', redirect: 'manual', headers: { Origin: running.base }, body: new URLSearchParams({ email }) })
  if (asked.status !== 303) throw new Error(`Couldn't ask for a link for ${email}: ${asked.status}`)
  for (let tries = 0; tries < 50; tries++) {
    const link = running.output().slice(before).match(/(http:\S+\/sign-in\/s[a-z2-7]{52})/)?.[1]
    if (link) return link
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error(`No link was printed for ${email}`)
}

/** Signs in as `email`, with a link `askForLink` gets. Returns the session's cookie, as a browser sends it back. */
export async function signIn(running, email) {
  const link = await askForLink(running, email)
  const signedIn = await fetch(link, { method: 'POST', redirect: 'manual', headers: { Origin: running.base } })
  const cookie = signedIn.headers.getSetCookie().find(header => header.startsWith('__Host-session='))?.split(';')[0]
  if (!cookie) throw new Error(`Signing in as ${email} set no session`)
  return cookie
}
