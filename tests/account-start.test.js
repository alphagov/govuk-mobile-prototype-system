// A designer starts a new prototype in their account, from one of the
// site's templates, with a title, and goes straight to its Build page, where
// Claude works on it with them. As they do in a browser, against the server
// as `npm start` runs it, with fakes of GOV.UK Notify, to sign in through, and
// of Amazon Bedrock.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { assertGovukPage, browser } from './helpers/browser.js'
import { agentSettings, startModel } from './helpers/model.js'
import { API_KEY, TEMPLATE_ID, startNotify } from './helpers/notify.js'
import { removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
const ORIGIN = 'https://prototypes.example.gov.uk'
let running
let notify
let model

before(async () => {
  notify = await startNotify()
  model = await startModel()
  running = await startServer({ STORE: store, ORIGIN, ...agentSettings(model), NOTIFY_API_KEY: API_KEY, NOTIFY_TEMPLATE_ID: TEMPLATE_ID, NOTIFY_URL: notify.url })
})

after(() => {
  running.stop()
  notify.stop()
  model.stop()
  removeStore(store)
})

const { send, get, signIn } = browser({ origin: ORIGIN, base: () => running.base, notify: () => notify })
const db = () => new DatabaseSync(storePath(store))

/** A new designer, signed in. Returns their session's cookie. */
let people = 0
const designer = () => signIn(`starter-${++people}@dsit.gov.uk`)

/** The site's templates, as /templates.json lists them. */
const templates = async () => (await fetch(`${running.base}/templates.json`)).json()

/** A template, as the site serves it. */
const template = async name => (await fetch(`${running.base}/prototypes/${name}.json`)).json()

/** How many prototypes the store has, to see nothing was made. */
const count = () => {
  const file = db()
  const { n } = file.prepare('SELECT count(*) AS n FROM prototypes').get()
  file.close()
  return n
}

/** Starts a prototype, as the form does. Returns the response, and the prototype's id, from the Build page it goes to. */
async function start(cookie, fields) {
  const response = await send('/account/prototypes/new', fields, { cookie })
  assert.equal(response.status, 303)
  const [, id] = response.headers.get('location').match(/^\/build\/(p[a-z2-7]{20})$/) ?? []
  assert.ok(id, `it goes to ${response.headers.get('location')}`)
  return { response, id }
}

/** The designer's own prototype, its latest version, as the viewer loads it. */
const latest = async (id, cookie) => (await fetch(`${running.base}/prototypes/${id}.json`, { headers: { Cookie: cookie } })).json()

test('your prototypes have a button to start a new one, whether you have any or not', async () => {
  const cookie = await designer()
  const page = await (await get('/account/prototypes/', { cookie })).text()
  assert.match(page, /<a href="\/account\/prototypes\/new" role="button" draggable="false" class="govuk-button" data-module="govuk-button">Start a new prototype<\/a>/)

  await start(cookie, { template: 'empty-screen', title: 'One of mine' })
  const again = await (await get('/account/prototypes/', { cookie })).text()
  assert.match(again, /href="\/account\/prototypes\/new"[^>]*>Start a new prototype<\/a>/)
})

test('the page to start one asks which of the site\'s templates to start from, each by its title, and what it\'s called', async () => {
  const cookie = await designer()
  const response = await get('/account/prototypes/new', { cookie })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const page = await assertGovukPage(response)
  assert.match(page, /<h1 class="govuk-heading-l">Start a new prototype<\/h1>/)
  assert.match(page, /<form method="post" action="\/account\/prototypes\/new" novalidate>/)
  assert.match(page, /<legend class="govuk-fieldset__legend govuk-fieldset__legend--m">\s*Which template do you want to start from\?\s*<\/legend>/)

  const listed = await templates()
  // The GOV.UK app, then the empty screen.
  assert.deepEqual(listed.map(({ name }) => name), ['app', 'empty-screen'])
  const radios = [...page.matchAll(/<input class="govuk-radios__input" id="([^"]+)" name="template" type="radio" value="([^"]+)"[^>]*>\s*<label class="govuk-label govuk-radios__label" for="([^"]+)">\s*([^<]+?)\s*<\/label>/g)]
  assert.deepEqual(radios.map(([, , value, , label]) => [value, label]), listed.map(({ name, title }) => [name, title]))
  // The first is the field the error summary links to.
  assert.equal(radios[0][1], 'template')
  for (const [, id, , forId] of radios) assert.equal(id, forId)
  for (const { screens } of listed) assert.ok(page.includes(`${screens} screens`))
  // Each can be tried first, in a new tab, where any template opens.
  for (const { viewer } of listed) {
    assert.ok(page.includes(`<a class="govuk-link" href="${viewer}" target="_blank" rel="noreferrer noopener">Try it (opens in new tab)</a>`), viewer)
    assert.match(viewer, /^\/preview\/viewer\/\?prototype=/)
    assert.equal((await get(viewer)).status, 200, viewer)
  }

  assert.match(page, /<label class="govuk-label govuk-label--m" for="title">\s*What is it called\?\s*<\/label>/)
  assert.match(page, /<input class="govuk-input" id="title" name="title" type="text" aria-describedby="title-hint" value="">/)
  assert.ok(page.includes('We will save it as yours, and open it with an AI agent, which will work on it with you.'), 'the form doesn\'t say what happens')
  assert.match(page, />\s*Start it\s*<\/button>/)
})

test('starting one saves version 1 as yours: the template, with your title, and goes straight to its Build page', async () => {
  const cookie = await designer()
  const { response, id } = await start(cookie, { template: 'empty-screen', title: '  Apply for a fishing licence ' })
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal((await get(`/build/${id}`, { cookie })).status, 303)
  assert.deepEqual(await latest(id, cookie), { ...(await template('empty-screen')), title: 'Apply for a fishing licence' })
  const file = db()
  assert.deepEqual(file.prepare('SELECT number FROM versions WHERE prototype = ?').all(id).map(({ number }) => number), [1])
  file.close()

  // It's in your prototypes.
  const list = await (await get('/account/prototypes/', { cookie })).text()
  assert.ok(list.includes('<th scope="row" class="govuk-table__header">Apply for a fishing licence</th>'))
  assert.ok(list.includes(`href="/account/prototypes/${id}#invitations">Share<span class="govuk-visually-hidden"> Apply for a fishing licence</span></a>`))
})

test('a title is shown as text, never as HTML, and saved as it was typed', async () => {
  const cookie = await designer()
  const title = 'Fish & <chips> "now"'
  const { id } = await start(cookie, { template: 'empty-screen', title })
  const page = await (await get('/account/prototypes/', { cookie })).text()
  assert.ok(page.includes('Fish &amp; &lt;chips&gt; &quot;now&quot;'))
  assert.ok(!page.includes('<chips>'))
  assert.equal((await latest(id, cookie)).title, title)
})

test('without a template, or a title, or with one that\'s too long, it\'s refused, saying why, keeping what was chosen and typed, and nothing is made', async () => {
  const cookie = await designer()
  const before = count()
  const cases = [
    [{ title: 'No template' }, [['template', 'Select a template to start from']]],
    [{ template: 'no-such-template', title: 'Not one of ours' }, [['template', 'Select a template to start from']]],
    [{ template: 'app', title: '   ' }, [['title', 'Enter what your prototype is called']]],
    [{ template: 'app', title: 'x'.repeat(101) }, [['title', 'What your prototype is called must be 100 characters or fewer']]],
    [{}, [['template', 'Select a template to start from'], ['title', 'Enter what your prototype is called']]],
  ]
  for (const [fields, errors] of cases) {
    const response = await send('/account/prototypes/new', fields, { cookie })
    assert.equal(response.status, 422, JSON.stringify(fields))
    const page = await assertGovukPage(response)
    assert.match(page, /<title>Error: Start a new prototype/)
    const summary = [...page.matchAll(/<li><a href="#([^"]+)">([^<]+)<\/a><\/li>/g)].map(([, field, text]) => [field, text])
    assert.deepEqual(summary, errors, JSON.stringify(fields))
    for (const [field, text] of errors) assert.ok(page.includes(`<p id="${field}-error" class="govuk-error-message"><span class="govuk-visually-hidden">Error:</span> ${text}</p>`))
    if (fields.title) assert.ok(page.includes(`value="${fields.title}"`))
    if (fields.template === 'app') assert.match(page, /value="app"[^>]*checked>/)
  }
  assert.equal(count(), before)
})

test('a form from another site, or one that doesn\'t say where it\'s from, starts nothing', async () => {
  const cookie = await designer()
  const before = count()
  for (const origin of ['https://evil.example.com', 'null', false]) {
    const response = await send('/account/prototypes/new', { template: 'app', title: 'Not from here' }, { cookie, origin })
    assert.equal(response.status, 403, String(origin))
  }
  assert.equal(count(), before)
})

test('signed out, the page to start one goes to the sign-in page, and nothing is started', async () => {
  const before = count()
  for (const response of [await get('/account/prototypes/new'), await send('/account/prototypes/new', { template: 'app', title: 'Signed out' })]) {
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), '/sign-in/')
  }
  assert.equal(count(), before)
})

test('only GET and POST start one', async () => {
  const cookie = await designer()
  const response = await fetch(`${running.base}/account/prototypes/new`, { method: 'PUT', headers: { Cookie: cookie, Origin: ORIGIN } })
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('allow'), 'GET, POST')
})
