// Signing in before GOV.UK Notify is set up: on this machine the link is
// printed, for whoever's running it; hosted, signing in isn't available yet.
// And the settings Notify needs, checked when the server starts.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { API_KEY, TEMPLATE_ID } from './helpers/notify.js'
import { removeStore, startServer, testStore } from './helpers/run.js'

const stores = [testStore(), testStore(), testStore()]
let local
let hosted
const HOSTED = 'https://prototypes.example.gov.uk'

before(async () => {
  // Without a key, even if one's set where the server's run.
  local = await startServer({ STORE: stores[0], NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  hosted = await startServer({ STORE: stores[1], ORIGIN: HOSTED, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
})

after(() => {
  local.stop()
  hosted.stop()
  for (const store of stores) removeStore(store)
})

const send = (running, path, fields, origin) => fetch(`${running.base}${path}`, { method: 'POST', redirect: 'manual', headers: { Origin: origin }, body: new URLSearchParams(fields) })

test('on this machine, prints the link, saying why, and it signs in', async () => {
  const response = await send(local, '/sign-in/', { email: 'ada@dsit.gov.uk' }, local.base)
  assert.equal(response.status, 303)
  const printed = local.output()
  assert.match(printed, /GOV\.UK Notify isn't set up, so here's the link to sign in, rather than sending it by email:/)
  const link = printed.match(/(http:\S+\/sign-in\/s[a-z2-7]{52})/)?.[1]
  assert.ok(link?.startsWith(local.base), printed)
  // Only the link: never the address it's for.
  assert.doesNotMatch(printed, /ada@/)

  const signedIn = await send(local, new URL(link).pathname, {}, local.base)
  assert.equal(signedIn.status, 303)
  const cookie = signedIn.headers.getSetCookie().find(header => header.startsWith('__Host-session=')).split(';')[0]
  assert.match(await (await fetch(`${local.base}/account/`, { headers: { Cookie: cookie } })).text(), /ada@dsit\.gov\.uk/)
})

test('hosted, says signing in isn\'t available yet, and sends nothing', async () => {
  const page = await (await fetch(`${hosted.base}/sign-in/`)).text()
  assert.match(page, /<h1[^>]*>Sign in<\/h1>/)
  assert.match(page, /You cannot sign in yet\./)
  assert.doesNotMatch(page, /<form/)

  const response = await send(hosted, '/sign-in/', { email: 'ada@dsit.gov.uk' }, HOSTED)
  assert.equal(response.status, 503)
  assert.match(await response.text(), /You cannot sign in yet\./)
  assert.doesNotMatch(hosted.output(), /sign-in\/s|ada@/)
})

test('won\'t start with a key but no template, or a key that isn\'t one, saying why but never the key', async () => {
  for (const [env, says] of [
    [{ NOTIFY_API_KEY: API_KEY, NOTIFY_TEMPLATE_ID: '' }, /NOTIFY_TEMPLATE_ID/],
    [{ NOTIFY_API_KEY: 'not-a-key', NOTIFY_TEMPLATE_ID: TEMPLATE_ID }, /NOTIFY_API_KEY isn't a GOV\.UK Notify API key/],
  ]) {
    const started = await startServer({ STORE: stores[2], ...env }).catch(error => error)
    if (!(started instanceof Error)) {
      started.stop()
      assert.fail('it started')
    }
    assert.match(started.message, says)
    assert.ok(!started.message.includes(env.NOTIFY_API_KEY.slice(-36)))
  }
})
