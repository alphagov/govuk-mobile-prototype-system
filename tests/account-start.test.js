// A designer starts a new prototype in their account, from one of the
// site's templates, with a title, and is given a link for their agent to
// work on it: the instructions for agents, with a new token and the
// prototype's id after the `#`. As they do in a browser, against the server
// as `npm start` runs it, with a fake GOV.UK Notify to sign in through.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { assertGovukPage, browser } from './helpers/browser.js'
import { API_KEY, TEMPLATE_ID, startNotify } from './helpers/notify.js'
import { ROOT, removeStore, runToken, startServer, testStore } from './helpers/run.js'

const store = testStore()
const ORIGIN = 'https://prototypes.example.gov.uk'
let running
let notify

before(async () => {
  notify = await startNotify()
  running = await startServer({ STORE: store, ORIGIN, NOTIFY_API_KEY: API_KEY, NOTIFY_TEMPLATE_ID: TEMPLATE_ID, NOTIFY_URL: notify.url })
})

after(() => {
  running.stop()
  notify.stop()
  removeStore(store)
})

const { send, get, signIn } = browser({ origin: ORIGIN, base: () => running.base, notify: () => notify })
const db = () => new DatabaseSync(storePath(store))
const hashOf = token => createHash('sha256').update(token).digest('hex')

/** A new designer, signed in. Returns their session's cookie. */
let people = 0
const designer = () => signIn(`starter-${++people}@dsit.gov.uk`)

/** The site's templates, as /templates.json lists them. */
const templates = async () => (await fetch(`${running.base}/templates.json`)).json()

/** A template, as the site serves it. */
const template = async name => (await fetch(`${running.base}/prototypes/${name}.json`)).json()

/** A request to the API, as an agent makes it. */
const api = (path, token) => fetch(`${running.base}/api/prototypes${path}`, { headers: { Authorization: `Bearer ${token}` } })

/** How many prototypes and tokens the store has, to see nothing was made. */
const counts = () => {
  const file = db()
  const [prototypes, tokens] = ['prototypes', 'tokens'].map(table => file.prepare(`SELECT count(*) AS n FROM ${table}`).get().n)
  file.close()
  return { prototypes, tokens }
}

/** Starts a prototype, as the form does. Returns the page, the link, its token and the prototype's id. */
async function start(cookie, fields) {
  const response = await send('/account/prototypes/new', fields, { cookie })
  assert.equal(response.status, 200)
  const page = await assertGovukPage(response)
  const [link, token, id] = page.match(/https:\/\/prototypes\.example\.gov\.uk\/agents\.md#token=([A-Za-z0-9_-]+)&amp;prototype=(p[a-z2-7]{20})/) ?? []
  assert.ok(link, 'the page shows no link')
  return { response, page, link: link.replaceAll('&amp;', '&'), token, id }
}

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
  assert.match(page, />\s*Start it\s*<\/button>/)
})

test('starting one saves version 1 as yours: the template, with your title, and shows a link for your agent, once', async () => {
  const cookie = await designer()
  const { response, page, link, token, id } = await start(cookie, { template: 'empty-screen', title: '  Apply for a fishing licence ' })
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.match(page, /<h1 class="govuk-heading-l">Give your agent this link<\/h1>/)
  assert.ok(page.includes('<strong>Apply for a fishing licence</strong>'))
  assert.equal(link, `${ORIGIN}/agents.md#token=${token}&prototype=${id}`)
  assert.match(page, /<textarea class="govuk-textarea" id="link" rows="3" readonly/)
  assert.match(page, /We will not show it again\./)
  assert.match(page, /It is in <a class="govuk-link" href="\/account\/agents">links for your agents<\/a>, as Apply for a fishing licence\. If it leaks, or you lose it, withdraw it there\./)

  // Its token works for the API, and version 1 is the template, titled.
  const saved = await api(`/${id}`, token)
  assert.equal(saved.status, 200)
  assert.deepEqual(await saved.json(), { ...(await template('empty-screen')), title: 'Apply for a fishing licence' })
  const [listed] = await (await api('', token)).json()
  assert.deepEqual([listed.id, listed.version, listed.title], [id, 1, 'Apply for a fishing licence'])

  // It's yours, in your prototypes, and on the Build page.
  const account = await (await get('/account/prototypes/', { cookie })).text()
  assert.ok(account.includes('<th scope="row" class="govuk-table__header">Apply for a fishing licence</th>'))
  assert.ok(account.includes(`href="/account/prototypes/${id}#invitations">Share<span class="govuk-visually-hidden"> Apply for a fishing licence</span></a>`))
  assert.equal((await get(`/build/${id}`, { cookie })).status, 303)

  // The token is in your agents' links, labelled with the title, and only its hash is kept.
  assert.match(await (await get('/account/agents', { cookie })).text(), /<th scope="row" class="govuk-table__header">Apply for a fishing licence<\/th>/)
  const file = db()
  const row = file.prepare('SELECT label FROM tokens WHERE hash = ?').get(hashOf(token))
  assert.equal(row?.label, 'Apply for a fishing licence')
  file.close()
  assert.ok(!readFileSync(storePath(store)).includes(token), 'the token itself is in the store')
})

test('the link\'s page has a button to copy it, and one to open the Build page', async () => {
  const cookie = await designer()
  const { page, id } = await start(cookie, { template: 'app', title: 'Check a vehicle' })
  assert.match(page, /<script type="module" src="\/assets\/copy-link\.js"><\/script>/)
  assert.match(page, new RegExp(`<a href="/build/${id}" role="button" draggable="false" class="govuk-button" data-module="govuk-button">Open the Build page</a>`))
  assert.match(page, new RegExp(`<a class="govuk-link" href="/account/prototypes/${id}">Go to Check a vehicle</a>`))
})

test('the link\'s page also gives, behind a details, the command that connects Claude Code to the MCP server, with the same token, to copy', async () => {
  const cookie = await designer()
  const { page, token } = await start(cookie, { template: 'empty-screen', title: 'Fish for a licence' })
  assert.match(page, /<details class="govuk-details">\s*<summary class="govuk-details__summary">\s*<span class="govuk-details__summary-text">If your agent is Claude Code<\/span>/)
  const command = `claude mcp add --transport http govuk-prototypes ${ORIGIN}/mcp --header "Authorization: Bearer ${token}"`
  assert.ok(page.includes(`<textarea class="govuk-textarea" id="command" rows="3" readonly spellcheck="false" aria-describedby="command-hint" data-copy>${command.replaceAll('"', '&quot;')}</textarea>`), 'the page has no command')
  assert.match(page, /<textarea class="govuk-textarea" id="link" [^>]*data-copy>/)
  const code = await (await get('/assets/copy-link.js')).text()
  assert.match(code, /Copy command/)
})

test('the link\'s page has a place to say whether the agent has connected, filled by a script and a stylesheet from files, and keeps its button to the Build page, for a browser without the script', async () => {
  const cookie = await designer()
  const { page, id } = await start(cookie, { template: 'empty-screen', title: 'Waited for' })
  assert.ok(page.includes(`<div class="app-waiting" id="agent-waiting" data-asks="/account/prototypes/${id}/agent" data-goes-to="/build/${id}">`))
  assert.match(page, /<p class="govuk-body app-waiting__status" id="agent-status" aria-live="polite"><\/p>/)
  assert.match(page, /<script type="module" src="\/assets\/wait-for-agent\.js"><\/script>/)
  assert.match(page, /<link rel="stylesheet" href="\/assets\/wait-for-agent\.css">/)
  assert.ok(page.indexOf('id="agent-waiting"') > page.indexOf('id="link"'), 'it comes after the link')
  assert.match(page, new RegExp(`<a href="/build/${id}" role="button"[^>]*>Open the Build page</a>`))
  for (const [file, type] of [['wait-for-agent.js', 'text/javascript'], ['wait-for-agent.css', 'text/css']]) {
    const served = await get(`/assets/${file}`)
    assert.equal(served.status, 200, file)
    assert.equal(served.headers.get('content-type').split(';')[0], type, file)
  }
})

test('whether the agent has connected: not until it first asks the API something with its link\'s token, and then it has', async () => {
  const cookie = await designer()
  const { token, id } = await start(cookie, { template: 'empty-screen', title: 'Connecting' })
  const asked = () => get(`/account/prototypes/${id}/agent`, { cookie })

  const before = await asked()
  assert.equal(before.status, 200)
  assert.equal(before.headers.get('content-type'), 'application/json')
  assert.equal(before.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await before.json(), { connected: false })

  // Reading the instructions isn't connecting: the token is after the #, so it's never sent.
  assert.equal((await fetch(`${running.base}/agents.md`)).status, 200)
  // Nor is another of the designer's links being used.
  const { token: other } = await runToken({ STORE: store, ORIGIN }, `starter-${people}@dsit.gov.uk`)
  assert.equal((await api(`/${id}`, other)).status, 200)
  assert.deepEqual(await (await asked()).json(), { connected: false })

  assert.equal((await api(`/${id}`, token)).status, 200)
  assert.deepEqual(await (await asked()).json(), { connected: true })
})

test('it records when the token was first used, once, and the agent stays connected', async () => {
  const cookie = await designer()
  const { token, id } = await start(cookie, { template: 'empty-screen', title: 'First use' })
  const firstUse = () => {
    const file = db()
    const { firstUsedAt } = file.prepare('SELECT first_used_at AS firstUsedAt FROM tokens WHERE hash = ?').get(hashOf(token))
    file.close()
    return firstUsedAt
  }
  assert.equal(firstUse(), null)
  await api('', token)
  const first = firstUse()
  assert.ok(Math.abs(Date.parse(first) - Date.now()) < 60_000)
  await new Promise(resolve => setTimeout(resolve, 20))
  await api('', token)
  assert.equal(firstUse(), first)
  assert.deepEqual(await (await get(`/account/prototypes/${id}/agent`, { cookie })).json(), { connected: true })
})

test('whether an agent has connected is for the prototype\'s designer alone: anyone else is not found, signed out goes to sign in, and only GET asks', async () => {
  const cookie = await designer()
  const { id } = await start(cookie, { template: 'empty-screen', title: 'Mine alone' })
  const someoneElse = await designer()
  assert.equal((await get(`/account/prototypes/${id}/agent`, { cookie: someoneElse })).status, 404)
  assert.equal((await get('/account/prototypes/pnosuchprototypeatall2/agent', { cookie })).status, 404)
  const signedOut = await get(`/account/prototypes/${id}/agent`)
  assert.equal(signedOut.status, 303)
  assert.equal(signedOut.headers.get('location'), '/sign-in/')
  const posted = await send(`/account/prototypes/${id}/agent`, {}, { cookie })
  assert.equal(posted.status, 405)
  assert.equal(posted.headers.get('allow'), 'GET')
})

test('a title is shown as text, never as HTML, and saved as it was typed', async () => {
  const cookie = await designer()
  const title = 'Fish & <chips> "now"'
  const { page, token, id } = await start(cookie, { template: 'empty-screen', title })
  assert.ok(page.includes('<strong>Fish &amp; &lt;chips&gt; &quot;now&quot;</strong>'))
  assert.ok(!page.includes('<chips>'))
  assert.equal((await (await api(`/${id}`, token)).json()).title, title)
})

test('without a template, or a title, or with one that\'s too long, it\'s refused, saying why, keeping what was chosen and typed, and nothing is made', async () => {
  const cookie = await designer()
  const before = counts()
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
  assert.deepEqual(counts(), before)
})

test('a form from another site, or one that doesn\'t say where it\'s from, starts nothing', async () => {
  const cookie = await designer()
  const before = counts()
  for (const origin of ['https://evil.example.com', 'null', false]) {
    const response = await send('/account/prototypes/new', { template: 'app', title: 'Not from here' }, { cookie, origin })
    assert.equal(response.status, 403, String(origin))
    assert.doesNotMatch(await response.text(), /#token=/)
  }
  assert.deepEqual(counts(), before)
})

test('signed out, the page to start one goes to the sign-in page, and nothing is started', async () => {
  const before = counts()
  for (const response of [await get('/account/prototypes/new'), await send('/account/prototypes/new', { template: 'app', title: 'Signed out' })]) {
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), '/sign-in/')
  }
  assert.deepEqual(counts(), before)
})

test('only GET and POST start one', async () => {
  const cookie = await designer()
  const response = await fetch(`${running.base}/account/prototypes/new`, { method: 'PUT', headers: { Cookie: cookie, Origin: ORIGIN } })
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('allow'), 'GET, POST')
})

test('the link can be withdrawn by whoever runs the site, as any agent\'s link can', async () => {
  const cookie = await designer()
  const { link, token } = await start(cookie, { template: 'empty-screen', title: 'Withdrawn soon' })
  assert.equal((await api('', token)).status, 200)
  const withdrawn = await runToken({ STORE: store, ORIGIN }, '--withdraw', link)
  assert.equal(withdrawn.code, 0, withdrawn.stderr)
  assert.equal((await api('', token)).status, 401)
})

test('logs no token, all the while', () => {
  assert.doesNotMatch(running.output(), /#token=|token=[A-Za-z0-9_-]{20}/)
})
