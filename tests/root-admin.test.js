// The root admin, whose address the server is given: without one, or with
// something that isn't one, the site starts, and nobody has more than was
// given them on the site.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { onSite, summaryOf } from './helpers/people.js'
import { removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
after(() => removeStore(store))

/** Runs a test with a server given this as its ROOT_ADMIN. */
async function given(ROOT_ADMIN, run) {
  const running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '', ...(ROOT_ADMIN === undefined ? {} : { ROOT_ADMIN }) })
  try {
    await run(onSite(() => running, store), running)
  } finally {
    running.stop()
    await running.exited
  }
}

const one = { email: 'one@dsit.gov.uk' }
const two = { email: 'two@dsit.gov.uk' }
let people = 0

test('without a root admin, or with what isn\'t one address people may sign in with, the site starts, there\'s none, and what\'s wrong is said without saying it', async () => {
  for (const [value, says] of [[undefined, false], ['', false], ['not an address', true], ['one@elsewhere.example', true], ['one@dsit.gov.uk,two@dsit.gov.uk', true]]) {
    await given(value, async ({ join, get }, running) => {
      // Someone new each time, as an address is only sent so many links an hour.
      const who = await join({ email: `someone-${++people}@dsit.gov.uk` })
      assert.equal((await get('/account/people/', who)).status, 404, value)
      const logged = running.output().replace(/^.*(sign in, rather|\/sign-in\/).*$/gm, '')
      assert.equal(/ROOT_ADMIN isn't one email address/.test(logged), says, value)
      if (value) assert.ok(!logged.includes(value), value)
    })
  }
})

test('the root admin is whoever the server is given, whatever was changed about them before, and only while it is', async () => {
  await given(one.email, async ({ join, change, page }) => {
    await join(one)
    await join(two)
    for (const [what, value] of [['role', 'manager'], ['claude', 'off'], ['sign-in', 'off']]) assert.equal((await change(one, two, what, value)).status, 303)
    assert.equal(summaryOf(await page(`/account/people/${two.id}`, one))['Signing in'], 'Off')
  })
  // Now it's the other, who can sign in, and use Claude, and nobody can stop them.
  await given(two.email, async ({ join, get, page }) => {
    await join(two)
    const summary = summaryOf(await page(`/account/people/${two.id}`, two))
    assert.deepEqual([summary.Claude, summary['Signing in']], ['On', 'On'])
    assert.match(summary.Role, /^Root admin/)
    await join(one)
    assert.equal((await get('/account/people/', one)).status, 404, 'the last root admin still has their rights')
  })
})
