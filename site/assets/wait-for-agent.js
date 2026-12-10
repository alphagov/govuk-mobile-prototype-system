// On the page that shows, once, the link for an agent to work on a
// prototype just started: says it's waiting for the agent to connect,
// asking the site every couple of seconds, and goes to the Build page as
// soon as it has. It stops after 10 minutes, and says what to do. Without
// this script, the page's button goes to the Build page, so nobody is stuck.
const waiting = document.getElementById('agent-waiting')
const status = document.getElementById('agent-status')

/** How often to ask, and how long to wait at most, in milliseconds. */
const EVERY = 2000
const AT_MOST = 10 * 60 * 1000

if (waiting && status) {
  const started = Date.now()
  const spinner = document.createElement('span')
  spinner.className = 'app-waiting__spinner'
  spinner.setAttribute('aria-hidden', 'true')
  waiting.prepend(spinner)
  // A moment later, so it's read out: a live region is announced when what's in it changes.
  setTimeout(() => { status.textContent = 'Waiting for your agent to connect. Paste the link into your agent.' }, 100)

  const ask = async () => {
    if (Date.now() - started >= AT_MOST) {
      spinner.remove()
      status.textContent = 'Your agent has not connected in 10 minutes. Check you pasted the whole link into your agent. Or open the Build page anyway.'
      return
    }
    try {
      const response = await fetch(waiting.dataset.asks, { cache: 'no-store', headers: { Accept: 'application/json' } })
      if (response.ok && (await response.json()).connected) {
        status.textContent = 'Your agent has connected. Opening the Build page.'
        location.assign(waiting.dataset.goesTo)
        return
      }
    } catch {
      // Signed out, or offline, or not an answer: ask again, until it's time to stop.
    }
    setTimeout(ask, EVERY)
  }
  setTimeout(ask, EVERY)
}
