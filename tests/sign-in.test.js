// Signing in, as a designer does in a browser: asking for a link, getting it
// by email from GOV.UK Notify (a fake one, which keeps the emails), using it,
// seeing their account, and signing out. Against the server as `npm start`
// runs it.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { ACCOUNT_REFERRER_POLICY, SECURITY_HEADERS } from '../src/adapters/http.js'
import { storePath } from '../src/adapters/sqlite.js'
import { API_KEY, TEMPLATE_ID, startNotify } from './helpers/notify.js'
import { assertGovukPage, browser } from './helpers/browser.js'
import { removeStore, runToken, startServer, testStore } from './helpers/run.js'

const store = testStore()
// The address people reach the site at. The server listens on another, as
// it does behind a load balancer.
const ORIGIN = 'https://prototypes.example.gov.uk'
let running
let notify
let base

before(async () => {
  notify = await startNotify()
  running = await startServer({ STORE: store, ORIGIN, NOTIFY_API_KEY: API_KEY, NOTIFY_TEMPLATE_ID: TEMPLATE_ID, NOTIFY_URL: notify.url })
  base = running.base
})

after(() => {
  running.stop()
  notify.stop()
  removeStore(store)
})

const { send, get, pathOf, askForLink, signInWith, signIn } = browser({ origin: ORIGIN, base: () => base, notify: () => notify })
const db = () => new DatabaseSync(storePath(store))

/** Makes a session's 7 days have passed, given its cookie. */
function expireSession(cookie) {
  const file = db()
  file.prepare('UPDATE sessions SET expires_at = ? WHERE hash = ?').run(new Date(Date.now() - 1000).toISOString(), createHash('sha256').update(cookie.split('=')[1]).digest('hex'))
  file.close()
}

/** A new address, for a test of its own, so none asks for more than 5 links an hour. */
let people = 0
const someone = () => `designer-${++people}@dsit.gov.uk`

test('the sign-in page asks for an email address', async () => {
  const response = await get('/sign-in/')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const page = await response.text()
  assert.match(page, /<title>Sign in - GOV\.UK app prototyping system<\/title>/)
  assert.match(page, /<h1[^>]*>Sign in<\/h1>/)
  assert.match(page, /<form method="post" action="\/sign-in\/" novalidate>/)
  assert.match(page, /<input class="govuk-input" id="email" name="email" type="email"/)
  assert.match(page, /<button type="submit" class="govuk-button"/)
})

test('/sign-in goes to /sign-in/', async () => {
  const response = await get('/sign-in')
  assert.equal(response.status, 301)
  assert.equal(response.headers.get('location'), '/sign-in/')
})

test('says when an address isn\'t one, or isn\'t at dsit.gov.uk, keeping what was typed, and sends nothing', async () => {
  const sent = notify.emails.length
  for (const [email, error] of [
    ['', 'Enter your email address'],
    ['ada', 'Enter an email address in the correct format, like name@dsit.gov.uk'],
    ['ada@gmail.com', 'You can only sign in with a dsit.gov.uk email address'],
    ['ada@sub.dsit.gov.uk', 'You can only sign in with a dsit.gov.uk email address'],
  ]) {
    const response = await send('/sign-in/', { email })
    assert.equal(response.status, 422, email)
    const page = await response.text()
    assert.match(page, /<title>Error: Sign in - /, email)
    assert.match(page, /<h2 class="govuk-error-summary__title">There is a problem<\/h2>/)
    assert.ok(page.includes(`<li><a href="#email">${error}</a></li>`), email)
    assert.ok(page.includes(`<p id="email-error" class="govuk-error-message"><span class="govuk-visually-hidden">Error:</span> ${error}</p>`), email)
    assert.match(page, /class="govuk-input govuk-input--error"/)
    assert.ok(page.includes(`value="${email}"`), email)
  }
  assert.equal(notify.emails.length, sent)
})

test('escapes what was typed, when it shows it again', async () => {
  const response = await send('/sign-in/', { email: '"><script>alert(1)</script>' })
  const page = await response.text()
  assert.ok(!page.includes('<script>alert(1)'))
  assert.ok(page.includes('value="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"'))
})

test('sends a link by email, through GOV.UK Notify, and says where it went', async () => {
  const response = await send('/sign-in/', { email: ' Ada@DSIT.gov.uk ' })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/sign-in/check-your-email')

  const email = notify.emails.at(-1)
  assert.deepEqual(Object.keys(email).sort(), ['email_address', 'personalisation', 'template_id'])
  assert.equal(email.email_address, 'ada@dsit.gov.uk')
  assert.equal(email.template_id, TEMPLATE_ID)
  assert.match(email.personalisation.link, /^https:\/\/prototypes\.example\.gov\.uk\/sign-in\/s[a-z2-7]{52}$/)

  // The page it goes to says where, from a cookie of its own: an address
  // is never put in an address.
  const cookies = response.headers.getSetCookie()
  const said = cookies.find(cookie => cookie.startsWith('__Host-sign-in-email='))
  assert.match(said, /; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=900$/)
  const page = await (await get('/sign-in/check-your-email', { cookie: said.split(';')[0] })).text()
  assert.match(page, /<h1[^>]*>Check your email<\/h1>/)
  assert.match(page, /We have sent a link to sign in to <strong>ada@dsit\.gov\.uk<\/strong>/)
  assert.match(page, /It works once, for 15 minutes\./)
  assert.match(page, /href="\/sign-in\/"/)
})

test('opening the link doesn\'t sign in: a button on the page does, so an email scanner opening it first doesn\'t use it up', async () => {
  const path = await askForLink('grace@dsit.gov.uk')
  for (let time = 0; time < 2; time++) {
    const response = await get(path)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(response.headers.getSetCookie(), [])
    const page = await response.text()
    assert.match(page, /<h1[^>]*>Sign in<\/h1>/)
    assert.ok(page.includes(`<form method="post" action="${path}" novalidate>`))
    assert.match(page, /<button type="submit" class="govuk-button" data-module="govuk-button">Sign in<\/button>/)
  }
  assert.ok(await signInWith(path))
})

test('signing in sets a session cookie, which the browser keeps to this site alone, for 7 days', async () => {
  const response = await send(await askForLink('hedy@dsit.gov.uk'))
  const cookie = response.headers.getSetCookie().find(header => header.startsWith('__Host-session='))
  assert.match(cookie, /^__Host-session=c[a-z2-7]{52}; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=604800$/)
  assert.doesNotMatch(cookie, /Domain/i)
  assert.equal(response.headers.get('cache-control'), 'no-store')
})

test('signed in, your account says who you are signed in as, with a button to sign out', async () => {
  const cookie = await signIn('mary@dsit.gov.uk')
  const response = await get('/account/', { cookie })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const page = await response.text()
  assert.match(page, /<title>Your account - GOV\.UK app prototyping system<\/title>/)
  assert.match(page, /<h1[^>]*>Your account<\/h1>/)
  assert.match(page, /mary@dsit\.gov\.uk/)
  assert.match(page, /<form method="post" action="\/sign-out" novalidate>/)
  assert.match(page, />Sign out<\/button>/)
})

test('signing in goes to your prototypes', async () => {
  const response = await send(await askForLink(someone()))
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/account/prototypes/')
})

test('not signed in, your account goes to the sign-in page', async () => {
  for (const cookie of [undefined, '__Host-session=cnotone', `__Host-session=c${'a'.repeat(52)}`]) {
    const response = await get('/account/', { cookie })
    assert.equal(response.status, 303, cookie)
    assert.equal(response.headers.get('location'), '/sign-in/')
    assert.equal(response.headers.get('cache-control'), 'no-store')
  }
})

/** Checks that the sign-in page is the form, and the page it would go to, signed in, comes back to it. */
async function assertAsksForEmail(cookie, what) {
  const response = await get('/sign-in/', { cookie })
  assert.equal(response.status, 200, what)
  assert.match(await response.text(), /<input class="govuk-input" id="email"/, what)
  const prototypes = await get('/account/prototypes/', { cookie })
  assert.equal(prototypes.status, 303, what)
  assert.equal(prototypes.headers.get('location'), '/sign-in/', what)
}

test('already signed in, the sign-in page goes to your prototypes, which opens', async () => {
  const cookie = await signIn(someone())
  const response = await get('/sign-in/', { cookie })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/account/prototypes/')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal((await get('/account/prototypes/', { cookie })).status, 200)
})

test('the sign-in page asks for an email address without a live session: signed out, or with a cookie that\'s made up, ended or expired', async () => {
  await assertAsksForEmail(undefined, 'signed out')
  await assertAsksForEmail('__Host-session=cnotone', 'made up')
  await assertAsksForEmail(`__Host-session=c${'a'.repeat(52)}`, 'made up, but the right shape')

  const ended = await signIn(someone())
  await send('/sign-out', {}, { cookie: ended })
  await assertAsksForEmail(ended, 'ended')

  const expired = await signIn(someone())
  expireSession(expired)
  await assertAsksForEmail(expired, 'expired')
})

test('already signed in, you can still ask for a link, and use it to sign in with a different address', async () => {
  const cookie = await signIn(someone())
  const other = someone()
  const asked = await send('/sign-in/', { email: other }, { cookie })
  assert.equal(asked.status, 303)
  assert.equal(asked.headers.get('location'), '/sign-in/check-your-email')
  assert.equal((await get('/sign-in/check-your-email', { cookie })).status, 200)

  const path = pathOf(notify.linkFor(other))
  const opened = await get(path, { cookie })
  assert.equal(opened.status, 200)
  assert.ok((await opened.text()).includes(`Sign in as <strong>${other}</strong>`))
  const signedIn = await send(path, {}, { cookie })
  assert.equal(signedIn.status, 303)
  const session = signedIn.headers.getSetCookie().find(header => header.startsWith('__Host-session=')).split(';')[0]
  assert.ok((await (await get('/account/', { cookie: session })).text()).includes(other))
})

test('there\'s nothing else under /account/', async () => {
  const cookie = await signIn('mary@dsit.gov.uk')
  for (const path of ['/account/shell.html', '/account/prototypes/shell.html', '/account/other', '/account']) {
    const response = await get(path, { cookie })
    assert.ok([301, 404].includes(response.status), path)
  }
  assert.equal((await get('/account')).headers.get('location'), '/account/')
})

test('a link works once', async () => {
  const path = await askForLink(someone())
  await signInWith(path)
  for (const response of [await get(path), await send(path)]) {
    assert.equal(response.status, 410)
    assert.deepEqual(response.headers.getSetCookie(), [])
    const page = await response.text()
    assert.match(page, /<h1[^>]*>This link has been used<\/h1>/)
    assert.match(page, /<a class="govuk-link" href="\/sign-in\/">Get another link<\/a>/)
  }
})

test('a link works for 15 minutes', async () => {
  const path = await askForLink(someone())
  const secret = path.split('/').at(-1)
  const file = db()
  file.prepare('UPDATE sign_in_links SET expires_at = ? WHERE hash = ?').run(new Date(Date.now() - 1000).toISOString(), createHash('sha256').update(secret).digest('hex'))
  file.close()
  for (const response of [await get(path), await send(path)]) {
    assert.equal(response.status, 410)
    assert.deepEqual(response.headers.getSetCookie(), [])
    assert.match(await response.text(), /<h1[^>]*>This link has expired<\/h1>[\s\S]*href="\/sign-in\/">Get another link/)
  }
})

test('says so when a link isn\'t one', async () => {
  for (const path of [`/sign-in/s${'a'.repeat(52)}`, '/sign-in/nothing', '/sign-in/s']) {
    for (const response of [await get(path), await send(path)]) {
      assert.equal(response.status, 404, path)
      assert.deepEqual(response.headers.getSetCookie(), [])
      assert.match(await response.text(), /<h1[^>]*>This link does not work<\/h1>[\s\S]*href="\/sign-in\/">Get another link/, path)
    }
  }
})

test('signing out ends the session at once, and goes to the home page', async () => {
  const cookie = await signIn(someone())
  const response = await send('/sign-out', {}, { cookie })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/')
  assert.ok(response.headers.getSetCookie().includes('__Host-session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0'))
  // The same cookie, as someone who kept a copy would send it.
  assert.equal((await get('/account/', { cookie })).status, 303)
})

test('an ended session is kept, marked, and only as its hash', async () => {
  const cookie = await signIn(someone())
  await send('/sign-out', {}, { cookie })
  const secret = cookie.split('=')[1]
  const file = db()
  const row = file.prepare('SELECT * FROM sessions WHERE hash = ?').get(createHash('sha256').update(secret).digest('hex'))
  const all = JSON.stringify(file.prepare('SELECT * FROM sessions').all())
  file.close()
  assert.ok(row.ended_at)
  assert.ok(!all.includes(secret))
})

test('signing out without a session goes to the home page too', async () => {
  const response = await send('/sign-out')
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/')
})

test('a session lasts 7 days', async () => {
  const cookie = await signIn(someone())
  expireSession(cookie)
  assert.equal((await get('/account/', { cookie })).status, 303)
})

test('a sign-in link is kept only as its hash', async () => {
  const path = await askForLink(someone())
  const file = db()
  const all = JSON.stringify(file.prepare('SELECT * FROM sign_in_links').all())
  file.close()
  assert.ok(!all.includes(path.split('/').at(-1)))
})

test('the session\'s cookie doesn\'t work for the API, which takes only tokens', async () => {
  const cookie = await signIn(someone())
  const draft = `/api/prototypes/p${'a'.repeat(20)}/draft`
  for (const [method, path, body] of [['GET', '/api/prototypes'], ['GET', draft], ['POST', `${draft}/insert`, '{"after":0,"text":"x"}']]) {
    const response = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: ORIGIN }, body })
    assert.equal(response.status, 401, path)
  }
})

test('refuses a form sent from another site, or one that doesn\'t say where it\'s from, and does nothing', async () => {
  const sent = notify.emails.length
  const path = await askForLink(someone())
  const cookie = await signIn('grace@dsit.gov.uk')
  // false sends no Origin at all.
  for (const origin of [false, 'null', 'https://evil.example.com', `${ORIGIN}.evil.example.com`, base]) {
    for (const [to, fields] of [['/sign-in/', { email: 'ada@dsit.gov.uk' }], [path, {}], ['/sign-out', {}]]) {
      const response = await send(to, fields, { origin, cookie })
      assert.equal(response.status, 403, `${to} from ${origin}`)
      assert.deepEqual(response.headers.getSetCookie(), [], `${to} from ${origin}`)
      assert.match(await response.text(), /<h1[^>]*>Sorry, that did not work<\/h1>/)
    }
  }
  assert.equal(notify.emails.length, sent + 2)
  assert.equal((await get(path)).status, 200, 'the link wasn\'t used')
  assert.equal((await get('/account/', { cookie })).status, 200, 'the session didn\'t end')
})

test('sends an address at most 5 links an hour, then says so, and sends no more', async () => {
  const email = 'katherine@dsit.gov.uk'
  for (let time = 0; time < 5; time++) assert.equal((await send('/sign-in/', { email })).status, 303)
  const sent = notify.emails.length
  const response = await send('/sign-in/', { email })
  assert.equal(response.status, 422)
  assert.match(await response.text(), /You have asked for 5 links in the last hour\. Wait an hour, then try again/)
  assert.equal(notify.emails.length, sent)
  // Someone else still can.
  assert.equal((await send('/sign-in/', { email: 'dorothy@dsit.gov.uk' })).status, 303)
})

test('the first sign-in adds the designer; after that, and for one npm run token made, it finds them', async () => {
  const made = await runToken({ STORE: store, ORIGIN }, 'Annie@dsit.gov.uk')
  await signIn('annie@DSIT.gov.uk')
  await signIn('joan@dsit.gov.uk')
  await signIn('Joan@dsit.gov.uk')
  const file = db()
  const count = email => file.prepare('SELECT COUNT(*) AS count FROM designers WHERE email = ?').get(email).count
  assert.equal(count('annie@dsit.gov.uk'), 1)
  assert.equal(count('joan@dsit.gov.uk'), 1)
  file.close()
  // The token made for annie is still hers.
  assert.equal((await fetch(`${base}/api/prototypes`, { headers: { Authorization: `Bearer ${made.token}` } })).status, 200)
})

test('when Notify can\'t send the email, says there\'s a problem with the service, logging nothing that says who or what', async () => {
  notify.refuse(400)
  try {
    const before = running.output().length
    const response = await send('/sign-in/', { email: 'barbara@dsit.gov.uk' })
    assert.equal(response.status, 500)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const page = await response.text()
    assert.match(page, /<h1[^>]*>Sorry, there is a problem with the service<\/h1>/)
    assert.match(page, /Try again later\./)
    assert.match(page, /We have not sent you a link\./)
    const logged = running.output().slice(before)
    assert.match(logged, /GOV\.UK Notify/)
    assert.doesNotMatch(logged, /barbara/)
    assert.doesNotMatch(logged, /sign-in\/s/)
  } finally {
    notify.refuse()
  }
})

test('account pages send their address only to this site, as a referrer, so forms say where they\'re from; every other page sends none', async () => {
  assert.equal(ACCOUNT_REFERRER_POLICY, 'same-origin')
  const cookie = await signIn(someone())
  for (const path of ['/sign-in/', '/sign-in/check-your-email', await askForLink(someone()), '/account/']) {
    assert.equal((await get(path, { cookie })).headers.get('referrer-policy'), 'same-origin', path)
  }
  for (const path of ['/', '/get-started/', '/agents/', '/agents.md', '/viewer/?prototype=app', '/preview/viewer/?prototype=app', '/api/prototypes', '/no-such-page']) {
    assert.equal((await get(path, { cookie })).headers.get('referrer-policy'), SECURITY_HEADERS['Referrer-Policy'], path)
  }
  assert.equal(SECURITY_HEADERS['Referrer-Policy'], 'no-referrer')
})

test('account pages are GOV.UK pages: one main heading, no script but GOV.UK Frontend\'s, nothing styled inline, and the site\'s security headers', async () => {
  const cookie = await signIn(someone())
  const pages = [
    await get('/sign-in/'),
    await send('/sign-in/', { email: 'nope' }),
    await get('/sign-in/check-your-email'),
    await get(await askForLink(someone())),
    await get('/sign-in/nothing'),
    await get('/account/', { cookie }),
    await send('/sign-in/', {}, { origin: 'https://evil.example.com' }),
  ]
  for (const response of pages) await assertGovukPage(response)
})

test('logs no address, link or session, all the while', () => {
  const logged = running.output()
  assert.doesNotMatch(logged, /@dsit\.gov\.uk/i)
  assert.doesNotMatch(logged, /\/sign-in\/s|s[a-z2-7]{52}|c[a-z2-7]{52}/)
})
