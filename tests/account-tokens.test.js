// A designer makes and withdraws the links they give their agents, each with
// a token in it, on a page of their own in their account, as they do in a
// browser. And the API
// says when each was last used. Against the server as `npm start` runs it,
// with a fake GOV.UK Notify to sign in through.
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

/** A new address, for a test of its own. */
let people = 0
const someone = () => `agent-owner-${++people}@dsit.gov.uk`

/** Makes a link for an agent, as the form on the agents' links page does. Returns the page, the link and its token. */
async function makeLink(cookie, label) {
  const response = await send('/account/agents', label === undefined ? {} : { label }, { cookie })
  assert.equal(response.status, 200)
  const page = await response.text()
  const [link] = page.match(/https:\/\/prototypes\.example\.gov\.uk\/agents\.md#token=[A-Za-z0-9_-]+/) ?? []
  assert.ok(link, 'the page shows no link')
  return { response, page, link, token: link.split('#token=')[1] }
}

/** The agents' links page's HTML. */
const account = async cookie => (await get('/account/agents', { cookie })).text()

/** Each link's row in the account page's table, in order: its id, and its cells' text. */
function rows(page) {
  const table = page.match(/<table class="govuk-table">[\s\S]*?<\/table>/)?.[0] ?? ''
  return [...table.matchAll(/<tr class="govuk-table__row" id="(t[0-9a-f]{20})">([\s\S]*?)<\/tr>/g)].map(([, id, row]) => ({
    id,
    cells: [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(([, cell]) => cell.replace(/<button[\s\S]*<\/button>/, 'BUTTON').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()),
    html: row,
  }))
}

/** Withdraws a link by its id, as its button does. */
const withdraw = (cookie, id, options) => send(`/account/agents/${id}/withdraw`, {}, { cookie, ...options })

/** Whether a token works for the API. */
const works = async token => (await fetch(`${running.base}/api/prototypes`, { headers: { Authorization: `Bearer ${token}` } })).status === 200

test('your account links to a page of your agents\' links, and has none of them itself', async () => {
  const cookie = await signIn(someone())
  await makeLink(cookie, 'Not on the account page')
  const page = await (await get('/account/', { cookie })).text()
  assert.match(page, /<a class="govuk-link" href="\/account\/agents">Links for your agents<\/a>/)
  assert.doesNotMatch(page, /Not on the account page|Make a link|action="\/account\/agents/)
})

test('your agents\' links page has a form to make a link for an agent, with a label to tell it apart, and says you have none yet', async () => {
  const cookie = await signIn(someone())
  const response = await get('/account/agents', { cookie })
  assert.equal(response.status, 200)
  const page = await assertGovukPage(response)
  assert.match(page, /<title>Links for your agents - /)
  assert.match(page, /<h1 class="govuk-heading-l">Links for your agents<\/h1>/)
  assert.match(page, /<a class="govuk-breadcrumbs__link" href="\/account\/">Your account<\/a>/)
  assert.match(page, /You have not made any links yet\./)
  assert.match(page, /<form method="post" action="\/account\/agents" novalidate>/)
  assert.match(page, /<label class="govuk-label govuk-label--s" for="label">\s*Which agent is this for\? \(optional\)\s*<\/label>/)
  assert.match(page, /<div id="label-hint" class="govuk-hint">For example, Claude Code on my laptop<\/div>/)
  assert.match(page, /<input class="govuk-input[^"]*" id="label" name="label" type="text" aria-describedby="label-hint"/)
  assert.match(page, />\s*Make a link\s*<\/button>/)
})

test('making a link shows it once, on a page of its own, saying what to do with it, and its token works for the API', async () => {
  const cookie = await signIn(someone())
  const made = await makeLink(cookie, 'Claude Code on my laptop')
  assert.equal(made.response.headers.get('cache-control'), 'no-store')
  assert.match(made.link, /#token=[A-Za-z0-9_-]{43}$/)
  const page = made.page
  assert.match(page, /<h1 class="govuk-heading-l">Your new link<\/h1>/)
  assert.match(page, /For <strong>Claude Code on my laptop<\/strong>\./)
  assert.match(page, /Give this whole link to your agent at the start of each session\./)
  assert.ok(page.includes(`<textarea class="govuk-textarea" id="link" rows="3" readonly spellcheck="false" aria-describedby="link-hint" data-copy>${made.link}</textarea>`))
  assert.match(page, /Do not share it, or put it in a prototype, a document or a chat\. It lets an agent save prototypes as you\./)
  assert.match(page, /We will not show it again\./)
  assert.match(page, /If it leaks, or you lose it, withdraw it in <a class="govuk-link" href="\/account\/agents">links for your agents<\/a>, and make another\./)
  assert.ok(await works(made.token))

  // Only its hash is kept, and it's shown nowhere else.
  assert.doesNotMatch(await account(cookie), new RegExp(made.token))
  const file = db()
  const row = file.prepare('SELECT * FROM tokens WHERE hash = ?').get(hashOf(made.token))
  file.close()
  assert.ok(row)
  assert.doesNotMatch(JSON.stringify(row), new RegExp(made.token))
  assert.doesNotMatch(readFileSync(`${ROOT}data/${store}`, 'latin1') + readFileSync(`${ROOT}data/${store}-wal`, 'latin1'), new RegExp(made.token))
})

test('the new link\'s page has a button to copy it, from a script file, as no script may be inline', async () => {
  const cookie = await signIn(someone())
  const { page } = await makeLink(cookie)
  assert.match(page, /<script type="module" src="\/assets\/copy-link\.js"><\/script>/)
  const script = await get('/assets/copy-link.js')
  assert.equal(script.status, 200)
  assert.match(script.headers.get('content-type'), /^text\/javascript/)
  const code = await script.text()
  assert.match(code, /navigator\.clipboard\.writeText/)
  assert.match(code, /Copy link/)
})

test('your account lists your links: what each is for, when it was made and last used, and whether it\'s live, live ones first', async () => {
  const email = someone()
  const cookie = await signIn(email)
  const first = await makeLink(cookie, 'First')
  const second = await makeLink(cookie)
  const third = await makeLink(cookie, 'Third')
  // One npm run token made for them is theirs too.
  const fromTool = await runToken({ STORE: store, ORIGIN }, email, 'From the tool')
  assert.equal(fromTool.code, 0, fromTool.stderr)
  const listed = rows(await account(cookie))
  assert.deepEqual(listed.map(row => row.cells[0]), ['From the tool', 'Third', 'No label', 'First'])

  const file = db()
  const made = file.prepare('SELECT id, created_at AS createdAt FROM tokens WHERE hash = ?').get(hashOf(first.token))
  file.close()
  const firstRow = listed.find(row => row.id === made.id)
  assert.ok(firstRow.html.includes(`<time datetime="${made.createdAt}">`))
  assert.deepEqual(firstRow.cells.slice(2), ['Not used yet', 'Live', 'BUTTON'])
  assert.match(firstRow.html, /<strong class="govuk-tag govuk-tag--green">Live<\/strong>/)

  // Withdrawn ones go last.
  assert.equal((await withdraw(cookie, listed[0].id)).status, 303)
  const after = rows(await account(cookie))
  assert.deepEqual(after.map(row => row.cells[0]), ['Third', 'No label', 'First', 'From the tool'])
  assert.deepEqual(after.at(-1).cells.slice(3), ['Withdrawn', ''])
  assert.match(after.at(-1).html, /<strong class="govuk-tag govuk-tag--grey">Withdrawn<\/strong>/)
  assert.ok(await works(second.token))
  assert.ok(await works(third.token))
})

test('your account says when each link was last used, recorded at most once a minute, so the API doesn\'t write on every request', async () => {
  const cookie = await signIn(someone())
  const made = await makeLink(cookie, 'Used')
  const lastUsed = () => {
    const file = db()
    const row = file.prepare('SELECT id, last_used_at AS lastUsedAt FROM tokens WHERE hash = ?').get(hashOf(made.token))
    file.close()
    return row
  }
  assert.equal(lastUsed().lastUsedAt, null)
  assert.ok(await works(made.token))
  const { id, lastUsedAt } = lastUsed()
  assert.ok(Math.abs(Date.parse(lastUsedAt) - Date.now()) < 60_000, lastUsedAt)
  assert.ok(await works(made.token))
  assert.ok(await works(made.token))
  assert.equal(lastUsed().lastUsedAt, lastUsedAt)

  const row = rows(await account(cookie)).find(row => row.id === id)
  assert.ok(row.html.includes(`<time datetime="${lastUsedAt}">`), row.html)
})

test('withdrawing a link stops its token working for the API at once, and no other, and keeps it, marked', async () => {
  const cookie = await signIn(someone())
  const kept = await makeLink(cookie, 'Kept')
  const leaked = await makeLink(cookie, 'Leaked')
  const id = rows(await account(cookie)).find(row => row.cells[0] === 'Leaked').id

  const response = await withdraw(cookie, id)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), `/account/agents?withdrawn=${id}`)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(await works(leaked.token), false)
  assert.ok(await works(kept.token))

  const page = await (await get(`/account/agents?withdrawn=${id}`, { cookie })).text()
  assert.match(page, /<div class="govuk-notification-banner govuk-notification-banner--success" role="alert"/)
  assert.match(page, /You have withdrawn the link for <strong>Leaked<\/strong>\. It has stopped working\./)
  const file = db()
  const row = file.prepare('SELECT withdrawn_at AS withdrawnAt FROM tokens WHERE hash = ?').get(hashOf(leaked.token))
  file.close()
  assert.ok(row.withdrawnAt)

  // Again, it's already done.
  assert.equal((await withdraw(cookie, id)).status, 303)
  assert.equal(await works(leaked.token), false)
})

test('a withdrawn link has no button, and its banner says nothing for a link that isn\'t yours or isn\'t withdrawn', async () => {
  const cookie = await signIn(someone())
  const live = await makeLink(cookie, 'Live one')
  const id = rows(await account(cookie))[0].id
  for (const query of [`?withdrawn=${id}`, '?withdrawn=t00000000000000000000', '?withdrawn=nonsense', '?withdrawn=']) {
    const page = await (await get(`/account/agents${query}`, { cookie })).text()
    assert.doesNotMatch(page, /govuk-notification-banner/, query)
  }
  await withdraw(cookie, id)
  const row = rows(await account(cookie))[0]
  assert.doesNotMatch(row.html, /<button/)
  assert.ok(live)
})

test('someone else\'s link, or one that doesn\'t exist, can\'t be withdrawn: it\'s not found, and still works', async () => {
  const owner = await signIn(someone())
  const theirs = await makeLink(owner, 'Theirs')
  const id = rows(await account(owner))[0].id
  const other = await signIn(someone())
  for (const target of [id, 't00000000000000000000', 'nonsense']) {
    const response = await withdraw(other, target)
    assert.equal(response.status, 404, target)
    await assertGovukPage(response, target)
  }
  assert.ok(await works(theirs.token))
  assert.deepEqual(rows(await account(other)), [])
  assert.doesNotMatch(await account(other), /Theirs/)
})

test('a form from another site, or one that doesn\'t say where it\'s from, makes and withdraws nothing', async () => {
  const cookie = await signIn(someone())
  const made = await makeLink(cookie, 'Mine')
  const id = rows(await account(cookie))[0].id
  for (const origin of ['https://evil.example.com', 'null', false]) {
    const making = await send('/account/agents', { label: 'Evil' }, { cookie, origin })
    assert.equal(making.status, 403, String(origin))
    assert.doesNotMatch(await making.text(), /#token=/)
    assert.equal((await withdraw(cookie, id, { origin })).status, 403, String(origin))
  }
  assert.ok(await works(made.token))
  assert.deepEqual(rows(await account(cookie)).map(row => row.cells[0]), ['Mine'])
})

test('signed out, making or withdrawing a link goes to the sign-in page, and does nothing', async () => {
  const cookie = await signIn(someone())
  const made = await makeLink(cookie, 'Mine')
  const id = rows(await account(cookie))[0].id
  for (const response of [await send('/account/agents', { label: 'No one' }), await withdraw(undefined, id), await withdraw('__Host-session=cnope', id)]) {
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), '/sign-in/')
  }
  assert.ok(await works(made.token))
  assert.deepEqual(rows(await account(cookie)).map(row => row.cells[0]), ['Mine'])
})

test('a label that\'s too long is refused, saying why, keeping what was typed, and nothing is made', async () => {
  const cookie = await signIn(someone())
  const label = 'x'.repeat(101)
  const response = await send('/account/agents', { label }, { cookie })
  assert.equal(response.status, 422)
  const page = await assertGovukPage(response)
  assert.match(page, /<title>Error: Links for your agents - /)
  assert.ok(page.includes('<li><a href="#label">Which agent this is for must be 100 characters or fewer</a></li>'))
  assert.ok(page.includes('<p id="label-error" class="govuk-error-message"><span class="govuk-visually-hidden">Error:</span> Which agent this is for must be 100 characters or fewer</p>'))
  assert.ok(page.includes(`value="${label}"`))
  assert.doesNotMatch(page, /#token=/)
  assert.deepEqual(rows(await account(cookie)), [])
})

test('a label is shown as text, never as HTML', async () => {
  const cookie = await signIn(someone())
  const { page } = await makeLink(cookie, '<script>alert(1)</script>')
  for (const html of [page, await account(cookie)]) {
    assert.ok(!html.includes('<script>alert(1)'))
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  }
})

test('only POST makes or withdraws a link, and the page takes only GET and POST', async () => {
  const cookie = await signIn(someone())
  const response = await get('/account/agents/t00000000000000000000/withdraw', { cookie })
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('allow'), 'POST')
  const putting = await fetch(`${running.base}/account/agents`, { method: 'PUT', headers: { Cookie: cookie, Origin: ORIGIN } })
  assert.equal(putting.status, 405)
  assert.equal(putting.headers.get('allow'), 'GET, POST')
})

test('signed out, your agents\' links page goes to the sign-in page', async () => {
  const response = await get('/account/agents')
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/sign-in/')
})

test('the pages are GOV.UK pages, never cached', async () => {
  const cookie = await signIn(someone())
  await makeLink(cookie, 'Listed')
  const id = rows(await account(cookie))[0].id
  await withdraw(cookie, id)
  const pages = [
    await get('/account/agents', { cookie }),
    await send('/account/agents', { label: 'New' }, { cookie }),
    await get(`/account/agents?withdrawn=${id}`, { cookie }),
  ]
  for (const response of pages) {
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('referrer-policy'), 'same-origin')
    await assertGovukPage(response)
  }
})

test('logs no address or token, all the while', () => {
  const logged = running.output()
  assert.doesNotMatch(logged, /@dsit\.gov\.uk/i)
  assert.doesNotMatch(logged, /#token=|[A-Za-z0-9_-]{43}/)
})
