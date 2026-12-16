// A designer sees their prototypes in their account, with links to act on
// each, and each one's versions;
// invites people to see one, and withdraws invitations; and deletes one,
// which hides it and keeps it. As they do in a browser, against the server
// as `npm start` runs it, with a fake GOV.UK Notify to sign in through, and
// prototypes saved through the API, as their agent saves them.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { assertGovukPage, browser } from './helpers/browser.js'
import { API_KEY, TEMPLATE_ID, startNotify } from './helpers/notify.js'
import { saveVersion, startPrototype } from './helpers/prototypes.js'
import { removeStore, runToken, startServer, testStore } from './helpers/run.js'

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

/** A new designer: signed in, with a token for their agent. */
let people = 0
async function designer() {
  const email = `prototyper-${++people}@dsit.gov.uk`
  const cookie = await signIn(email)
  const { token } = await runToken({ STORE: store, ORIGIN }, email)
  emails.set(token, email)
  return { email, cookie, token }
}
/** Each designer's address, by their token. */
const emails = new Map()

/** A request to the API, as an agent makes it. */
function api(method, path, token, body) {
  const headers = { Authorization: `Bearer ${token}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return fetch(`${running.base}/api/prototypes${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
}

const prototype = title => ({ version: '0', id: 'hello', title, start: 'home', screens: { home: { components: [{ type: 'text', text: title }] } } })

/** Starts a new prototype for the designer whose token is `token`. Returns its id. */
async function saved(token, title = 'Hello') {
  return startPrototype(store, emails.get(token), prototype(title))
}

/** Saves a new version of one, as an agent does, through its draft. */
async function savedAgain(token, id, title) {
  assert.equal((await saveVersion(running.base, token, id, prototype(title))).status, 200)
}

/** Each row of a page's first table with ids on its rows: its id, its cells' text, and its HTML. */
function rows(page, which = 0) {
  const table = [...page.matchAll(/<table class="govuk-table">[\s\S]*?<\/table>/g)][which]?.[0] ?? ''
  return [...table.matchAll(/<tr class="govuk-table__row"(?: id="([^"]+)")?>([\s\S]*?)<\/tr>/g)].slice(1).map(([, id, row]) => ({
    id,
    cells: [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(([, cell]) => cell.replace(/<button[\s\S]*<\/button>/, 'BUTTON').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()),
    html: row,
  }))
}

const page = async (path, cookie) => {
  const response = await get(path, { cookie })
  assert.equal(response.status, 200, path)
  return response.text()
}

/** Makes an invitation, as the form on a prototype's page does. Returns the response, the page, the link and its key. */
async function invite(cookie, id, fields = {}) {
  const response = await send(`/account/prototypes/${id}/invitations`, fields, { cookie })
  assert.equal(response.status, 200)
  const html = await response.text()
  const [link] = html.match(/https:\/\/prototypes\.example\.gov\.uk\/viewer\/\?prototype=k[a-z2-7]{52}/) ?? []
  assert.ok(link, 'the page shows no link')
  return { response, html, link, key: link.split('=')[1] }
}

/**
 * The status of a browser going to an address, signed in with `cookie`, or
 * not, with node:http, as fetch says it isn't going to a page, whatever
 * it's told.
 */
const goingTo = (path, cookie) => new Promise((resolve, reject) => {
  const req = request(`${running.base}${path}`, { headers: { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', ...(cookie ? { Cookie: cookie } : {}) } }, response => {
    response.resume()
    resolve(response.statusCode)
  })
  req.on('error', reject)
  req.end()
})

/** Whether an invitation's key still opens its prototype, as the viewer loads it. */
const opens = async key => (await fetch(`${running.base}/prototypes/${key}.json`)).status === 200

/** A day a number of days from today, in London, as [year, month, day]. */
const dayFromToday = days => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(new Date(Date.now() + days * 24 * 60 * 60 * 1000)).map(({ type, value }) => [type, Number(value)]))
  return [parts.year, parts.month, parts.day]
}

/**
 * Each prototype in the list in your account, in order: its id, its title,
 * what it says of it, and its links, each [text, address], with what a
 * screen reader hears of each.
 */
function listed(page) {
  const text = html => html.replace(/<[^>]+>/g, '').replace(/&#39;/g, '\'').replace(/\s+/g, ' ').trim()
  return [...page.matchAll(/<div class="govuk-summary-list__row" id="(p[a-z2-7]{20})">([\s\S]*?)<\/ul>\s*<\/dd>\s*<\/div>/g)].map(([, id, row]) => ({
    id,
    title: text(row.match(/<dt class="govuk-summary-list__key">([\s\S]*?)<\/dt>/)[1]),
    value: text(row.match(/<dd class="govuk-summary-list__value">([\s\S]*?)<\/dd>/)[1]),
    links: [...row.matchAll(/<a class="govuk-link" href="([^"]+)">([\s\S]*?)<\/a>/g)].map(([, href, link]) => [text(link.replace(/<span class="govuk-visually-hidden">[\s\S]*?<\/span>/, '')), href, text(link)]),
    html: row,
  }))
}

test('your prototypes are in your account, newest first: each one\'s title, latest version, and when it was saved, and no one else\'s', async () => {
  const ada = await designer()
  const grace = await designer()
  const first = await saved(ada.token, 'First')
  const second = await saved(ada.token, 'Second')
  await saved(grace.token, 'Not hers')
  await savedAgain(ada.token, first, 'First, again')

  const html = await page('/account/', ada.cookie)
  assert.match(html, /<h2 class="govuk-heading-m">Your prototypes<\/h2>/)
  const list = listed(html)
  assert.deepEqual(list.map(({ id, title }) => [id, title]), [[first, 'First, again'], [second, 'Second']])
  const file = db()
  const { savedAt } = file.prepare('SELECT saved_at AS savedAt FROM versions WHERE prototype = ? AND number = 2').get(first)
  file.close()
  assert.match(list[0].value, /^Version 2, saved \d{1,2} [A-Z][a-z]+ \d{4} at /)
  assert.ok(list[0].html.includes(`<time datetime="${savedAt}">`))
  assert.match(list[1].value, /^Version 1, saved /)
  assert.doesNotMatch(html, /Not hers/)
})

test('each of your prototypes has links to open it on the Build page, share it, see its versions and delete it, each naming it to a screen reader', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token, 'Fishing licence')
  const [row] = listed(await page('/account/', cookie))
  assert.deepEqual(row.links, [
    ['Open', `/build/${id}`, 'Open Fishing licence'],
    ['Share', `/account/prototypes/${id}#invitations`, 'Share Fishing licence'],
    ['Versions', `/account/prototypes/${id}`, 'Versions of Fishing licence'],
    ['Delete', `/account/prototypes/${id}/delete`, 'Delete Fishing licence'],
  ])
  assert.match(row.html, /<ul class="govuk-summary-list__actions-list">/)
  // Each goes where it says.
  assert.equal(await goingTo(`/build/${id}`, cookie), 303)
  assert.ok((await page(`/account/prototypes/${id}`, cookie)).includes('<h2 class="govuk-heading-m" id="invitations">Invitations</h2>'))
  assert.match(await page(`/account/prototypes/${id}/delete`, cookie), /Are you sure you want to delete Fishing licence\?/)
})

test('the list has a stylesheet of its own, which gives its four links room on one line, from a file, as no style may be inline', async () => {
  const { cookie, token } = await designer()
  await saved(token, 'Styled')
  const html = await page('/account/', cookie)
  assert.match(html, /<dl class="govuk-summary-list app-prototype-list">/)
  assert.match(html, /<link rel="stylesheet" href="\/assets\/prototype-list\.css">/)
  const served = await get('/assets/prototype-list.css')
  assert.equal(served.status, 200)
  assert.equal(served.headers.get('content-type').split(';')[0], 'text/css')
  assert.match(await served.text(), /\.app-prototype-list \.govuk-summary-list__actions \{\s*width: 35%;/)
})

test('with none, your account says you have none', async () => {
  const { cookie } = await designer()
  const html = await page('/account/', cookie)
  assert.match(html, /You do not have any prototypes yet\./)
  assert.deepEqual(listed(html), [])
})

test('your prototypes\' old address goes to your account, so old links still work', async () => {
  const { cookie } = await designer()
  for (const path of ['/account/prototypes/', '/account/prototypes']) {
    for (const who of [cookie, undefined]) {
      const response = await get(path, { cookie: who })
      assert.equal(response.status, 303, path)
      assert.equal(response.headers.get('location'), '/account/', path)
      assert.equal(response.headers.get('cache-control'), 'no-store', path)
    }
  }
})

test('a prototype\'s page shows its title, its versions, newest first, and links to open it and to delete it', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token, 'Renew a licence')
  await savedAgain(token, id, 'Renew a licence, 2')
  await savedAgain(token, id, 'Renew a licence, 3')

  const html = await page(`/account/prototypes/${id}`, cookie)
  assert.match(html, /<title>Renew a licence, 3 - GOV\.UK app prototyping system<\/title>/)
  assert.match(html, /<h1 class="govuk-heading-l">Renew a licence, 3<\/h1>/)
  assert.ok(html.includes(`<a href="/build/${id}" role="button" draggable="false" class="govuk-button" data-module="govuk-button">Open it</a>`))
  assert.equal(await goingTo(`/build/${id}`, cookie), 303)
  assert.ok(html.includes(`href="/account/prototypes/${id}/delete"`))
  assert.match(html, /<h2 class="govuk-heading-m">Versions<\/h2>/)
  const versions = rows(html, 0)
  assert.deepEqual(versions.map(row => row.cells[0]), ['3', '2', '1'])
  const file = db()
  const times = file.prepare('SELECT saved_at AS savedAt FROM versions WHERE prototype = ? ORDER BY number DESC').all(id).map(row => row.savedAt)
  file.close()
  versions.forEach((row, index) => assert.ok(row.html.includes(`<time datetime="${times[index]}">`)))
  assert.match(html, /<a class="govuk-breadcrumbs__link" href="\/account\/">Your account<\/a>/)
  assert.doesNotMatch(html, /href="\/account\/prototypes\/"/)
})

test('someone else\'s prototype, or one that doesn\'t exist, is not found, wherever it\'s asked for, and nothing is done to it', async () => {
  const ada = await designer()
  const grace = await designer()
  const id = await saved(ada.token, 'Ada\'s')
  const { key } = await invite(ada.cookie, id, { label: 'Research' })
  const invitation = rows(await page(`/account/prototypes/${id}`, ada.cookie), 1)[0].id

  for (const target of [id, 'paaaaaaaaaaaaaaaaaaaa', 'nonsense']) {
    for (const response of [
      await get(`/account/prototypes/${target}`, { cookie: grace.cookie }),
      await get(`/account/prototypes/${target}/delete`, { cookie: grace.cookie }),
      await send(`/account/prototypes/${target}/invitations`, { label: 'Hers' }, { cookie: grace.cookie }),
      await send(`/account/prototypes/${target}/invitations/${invitation}/withdraw`, {}, { cookie: grace.cookie }),
      await send(`/account/prototypes/${target}/delete`, {}, { cookie: grace.cookie }),
    ]) {
      assert.equal(response.status, 404, `${target}: ${response.url}`)
      await assertGovukPage(response, target)
    }
  }
  assert.ok(await opens(key))
  assert.equal((await api('GET', `/${id}`, ada.token)).status, 200)
  assert.equal(rows(await page(`/account/prototypes/${id}`, ada.cookie), 1).length, 1)
})

test('an invitation can be withdrawn only from its own prototype\'s page', async () => {
  const { cookie, token } = await designer()
  const one = await saved(token, 'One')
  const other = await saved(token, 'Other')
  const { key } = await invite(cookie, one)
  const invitation = rows(await page(`/account/prototypes/${one}`, cookie), 1)[0].id
  for (const path of [`/account/prototypes/${other}/invitations/${invitation}/withdraw`, `/account/prototypes/${one}/invitations/inothing/withdraw`]) {
    assert.equal((await send(path, {}, { cookie })).status, 404, path)
  }
  assert.ok(await opens(key))
})

test('a prototype\'s page has a form to invite people, with a label and an end date, both optional', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token)
  const html = await page(`/account/prototypes/${id}`, cookie)
  assert.match(html, /<h2 class="govuk-heading-m" id="invitations">Invitations<\/h2>/)
  assert.match(html, /No one has been invited yet\./)
  assert.ok(html.includes(`<form method="post" action="/account/prototypes/${id}/invitations" novalidate>`))
  assert.match(html, /<label class="govuk-label govuk-label--s" for="label">\s*Who is it for\? \(optional\)\s*<\/label>/)
  assert.match(html, /<fieldset class="govuk-fieldset" role="group" aria-describedby="ends-hint">/)
  assert.match(html, /When should it stop working\? \(optional\)/)
  for (const part of ['day', 'month', 'year']) {
    assert.match(html, new RegExp(`<input class="govuk-input govuk-date-input__input govuk-input--width-${part === 'year' ? 4 : 2}" id="ends-${part}" name="ends-${part}" type="text" inputmode="numeric"`))
  }
  assert.match(html, />\s*Make an invitation\s*<\/button>/)
})

test('making an invitation shows its link once, on a page of its own, and the link opens the prototype at once', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token, 'Apply for a permit')
  const made = await invite(cookie, id, { label: 'Research, 3 December' })
  assert.equal(made.response.headers.get('cache-control'), 'no-store')
  const html = made.html
  assert.match(html, /<h1 class="govuk-heading-l">Your invitation link<\/h1>/)
  assert.ok(html.includes(`<textarea class="govuk-textarea" id="link" rows="3" readonly spellcheck="false" aria-describedby="link-hint" data-copy>${made.link}</textarea>`))
  assert.match(html, /Anyone with this link can see the latest version of <strong>Apply for a permit<\/strong>, without an account, until you withdraw it\./)
  assert.match(html, /<script type="module" src="\/assets\/copy-link\.js"><\/script>/)
  assert.match(html, /We will not show it again\./)
  assert.ok(html.includes(`<a class="govuk-link" href="/account/prototypes/${id}">Go back to Apply for a permit</a>`))
  assert.ok(await opens(made.key))

  const listed = rows(await page(`/account/prototypes/${id}`, cookie), 1)
  assert.equal(listed.length, 1)
  assert.match(listed[0].id, /^i[a-z2-7]{16}$/)
  assert.deepEqual([listed[0].cells[0], ...listed[0].cells.slice(2)], ['Research, 3 December', 'No end date', 'Live', 'BUTTON'])
  assert.doesNotMatch(await page(`/account/prototypes/${id}`, cookie), new RegExp(made.key))
})

test('an invitation given an end date works until the end of that day, in London', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token)
  const [year, month, day] = dayFromToday(30)
  const made = await invite(cookie, id, { 'ends-day': String(day), 'ends-month': String(month), 'ends-year': String(year) })
  assert.match(made.html, /until the end of \d{1,2} [A-Z][a-z]+ \d{4}, or until you withdraw it\./)
  const file = db()
  const { endsAt } = file.prepare('SELECT ends_at AS endsAt FROM invitations WHERE prototype = ?').get(id)
  file.close()
  const london = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(endsAt)).map(({ type, value }) => [type, Number(value)]))
  assert.deepEqual([london.year, london.month, london.day, london.hour, london.minute, london.second], [year, month, day, 23, 59, 59])
  assert.match(endsAt, /\.999Z$/)
  const row = rows(await page(`/account/prototypes/${id}`, cookie), 1)[0]
  assert.ok(row.html.includes(`<time datetime="${endsAt}">`))
  assert.match(row.cells[2], /at 11:59pm$/)

  // Today works too, until tonight.
  const [ty, tm, td] = dayFromToday(0)
  const today = await invite(cookie, id, { 'ends-day': String(td), 'ends-month': String(tm), 'ends-year': String(ty) })
  assert.ok(await opens(today.key))
})

test('an end date that isn\'t one, or is past, or more than a year away, or a label that\'s too long, is refused, saying why, keeping what was typed', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token)
  const [year, month, day] = dayFromToday(0)
  const [lastYear] = dayFromToday(-400)
  const [nextYear] = dayFromToday(400)
  const cases = [
    [{ 'ends-day': '3', 'ends-month': '', 'ends-year': String(year) }, 'ends-month', 'The date it stops working must include a month'],
    [{ 'ends-day': '', 'ends-month': '', 'ends-year': String(year) }, 'ends-day', 'The date it stops working must include a day and month'],
    [{ 'ends-day': '31', 'ends-month': '2', 'ends-year': String(year) }, 'ends-day', 'The date it stops working must be a real date'],
    [{ 'ends-day': 'x', 'ends-month': '2', 'ends-year': String(year) }, 'ends-day', 'The date it stops working must be a real date'],
    [{ 'ends-day': '1', 'ends-month': '2', 'ends-year': '26' }, 'ends-year', 'Year must include 4 numbers'],
    [{ 'ends-day': String(day), 'ends-month': String(month), 'ends-year': String(lastYear) }, 'ends-day', 'The date it stops working must be today or in the future'],
    [{ 'ends-day': String(day), 'ends-month': String(month), 'ends-year': String(nextYear) }, 'ends-day', 'The date it stops working must be within a year'],
    [{ label: 'x'.repeat(101) }, 'label', 'Who it is for must be 100 characters or fewer'],
  ]
  for (const [fields, field, error] of cases) {
    const response = await send(`/account/prototypes/${id}/invitations`, fields, { cookie })
    assert.equal(response.status, 422, error)
    const html = await assertGovukPage(response, error)
    assert.match(html, /<title>Error: Hello - /, error)
    assert.ok(html.includes(`<li><a href="#${field}">${error}</a></li>`), `${error}\n${html.match(/govuk-error-summary__list[\s\S]*?<\/ul>/)?.[0]}`)
    assert.ok(html.includes(`<span class="govuk-visually-hidden">Error:</span> ${error}</p>`), error)
    for (const [name, value] of Object.entries(fields)) assert.ok(html.includes(`name="${name}" `) && html.includes(`value="${value}"`), `${error}: ${name}`)
    assert.doesNotMatch(html, /prototype=k[a-z2-7]{52}/)
  }
  assert.equal(rows(await page(`/account/prototypes/${id}`, cookie), 1).length, 0)
})

test('withdrawing an invitation stops its link working at once, and no other, and keeps it, marked', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token)
  const kept = await invite(cookie, id, { label: 'Kept' })
  const gone = await invite(cookie, id, { label: 'Gone' })
  const invitation = rows(await page(`/account/prototypes/${id}`, cookie), 1).find(row => row.cells[0] === 'Gone').id

  const response = await send(`/account/prototypes/${id}/invitations/${invitation}/withdraw`, {}, { cookie })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), `/account/prototypes/${id}?withdrawn=${invitation}`)
  assert.equal(await opens(gone.key), false)
  assert.ok(await opens(kept.key))

  const html = await page(`/account/prototypes/${id}?withdrawn=${invitation}`, cookie)
  assert.match(html, /<div class="govuk-notification-banner govuk-notification-banner--success" role="alert"/)
  assert.match(html, /You have withdrawn the invitation for <strong>Gone<\/strong>\. Its link has stopped working\./)
  const row = rows(html, 1).find(row => row.id === invitation)
  assert.equal(row.cells[3], 'Withdrawn')
  assert.doesNotMatch(row.html, /<button/)
  assert.doesNotMatch(await page(`/account/prototypes/${id}?withdrawn=${rows(html, 1).find(row => row.cells[0] === 'Kept').id}`, cookie), /govuk-notification-banner/)
})

test('an invitation that has ended says so', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token)
  const made = await invite(cookie, id)
  const file = db()
  file.prepare('UPDATE invitations SET ends_at = ? WHERE prototype = ?').run(new Date(Date.now() - 1000).toISOString(), id)
  file.close()
  const row = rows(await page(`/account/prototypes/${id}`, cookie), 1)[0]
  assert.equal(row.cells[3], 'Ended')
  assert.doesNotMatch(row.html, /<button/)
  assert.equal(await opens(made.key), false)
})

test('deleting a prototype asks first, saying what will happen', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token, 'Book a test')
  const response = await get(`/account/prototypes/${id}/delete`, { cookie })
  assert.equal(response.status, 200)
  const html = await assertGovukPage(response)
  assert.match(html, /<h1 class="govuk-heading-l">Are you sure you want to delete Book a test\?<\/h1>/)
  assert.match(html, /<div class="govuk-warning-text">/)
  assert.match(html, /Everyone you have invited will stop being able to see it at once\./)
  assert.ok(html.includes(`<form method="post" action="/account/prototypes/${id}/delete" novalidate>`))
  assert.match(html, /<button type="submit" class="govuk-button govuk-button--warning" data-module="govuk-button">Yes, delete it<\/button>/)
  assert.ok(html.includes(`<a class="govuk-link" href="/account/prototypes/${id}">No, keep it</a>`))
  // Asking deletes nothing.
  assert.equal((await api('GET', `/${id}`, token)).status, 200)
})

test('a deleted prototype leaves every list, its invitations stop working at once, the API answers it as one that doesn\'t exist, and it\'s kept, marked', async () => {
  const { cookie, token } = await designer()
  const kept = await saved(token, 'Kept')
  const id = await saved(token, 'Deleted')
  await savedAgain(token, id, 'Deleted, 2')
  const made = await invite(cookie, id, { label: 'Research' })
  const invitation = rows(await page(`/account/prototypes/${id}`, cookie), 1)[0].id
  const other = await invite(cookie, kept)
  assert.equal(await goingTo(`/viewer/?prototype=${made.key}`), 200)

  const response = await send(`/account/prototypes/${id}/delete`, {}, { cookie })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), `/account/?deleted=${id}`)

  const list = await page(`/account/?deleted=${id}`, cookie)
  assert.match(list, /You have deleted <strong>Deleted, 2<\/strong>\./)
  assert.deepEqual(listed(list).map(row => row.title), ['Kept'])
  assert.doesNotMatch(await page('/account/', cookie), /govuk-notification-banner|Deleted/)
  assert.doesNotMatch(await page(`/account/?deleted=${kept}`, cookie), /govuk-notification-banner/)

  // The invitation's link, as the viewer loads it and as a browser goes to it.
  assert.equal(await opens(made.key), false)
  assert.equal(await goingTo(`/viewer/?prototype=${made.key}`), 404)
  assert.ok(await opens(other.key))
  assert.equal(await goingTo(`/viewer/?prototype=${other.key}`), 200)

  // The API, as though it never was.
  assert.deepEqual((await (await api('GET', '', token)).json()).map(each => each.title), ['Kept'])
  for (const [method, path, body] of [
    ['GET', `/${id}`],
    ['GET', `/${id}/draft`],
    ['POST', `/${id}/draft/replace`, { old: 'Deleted', new: 'Back again' }],
    ['POST', `/${id}/draft/save`],
    ['GET', `/${id}/invitations`],
    ['POST', `/${id}/invitations`, {}],
    ['DELETE', `/${id}/invitations/${invitation}`],
  ]) {
    const answer = await api(method, path, token, body)
    assert.equal(answer.status, 404, `${method} ${path}`)
  }

  // The site, likewise.
  for (const response of [
    await get(`/account/prototypes/${id}`, { cookie }),
    await get(`/account/prototypes/${id}/delete`, { cookie }),
    await send(`/account/prototypes/${id}/delete`, {}, { cookie }),
    await send(`/account/prototypes/${id}/invitations`, {}, { cookie }),
  ]) assert.equal(response.status, 404, response.url)

  // Nothing about it is removed.
  const file = db()
  const row = file.prepare('SELECT deleted_at AS deletedAt FROM prototypes WHERE id = ?').get(id)
  const versions = file.prepare('SELECT COUNT(*) AS count FROM versions WHERE prototype = ?').get(id).count
  const invitations = file.prepare('SELECT withdrawn_at AS withdrawnAt FROM invitations WHERE prototype = ?').all(id).map(row => ({ ...row }))
  file.close()
  assert.ok(Math.abs(Date.parse(row.deletedAt) - Date.now()) < 60_000)
  assert.equal(versions, 2)
  assert.deepEqual(invitations, [{ withdrawnAt: null }])
})

test('deleting a prototype closes it to its designer too, at once: the viewer, the prototype it loads, the Build page, and the Build page\'s stream of events', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token, 'Watched')
  const json = () => fetch(`${running.base}/prototypes/${id}.json`, { headers: { Cookie: cookie } })
  const events = signal => fetch(`${running.base}/build/${id}/events`, { headers: { Cookie: cookie }, signal })
  assert.equal(await goingTo(`/viewer/?prototype=${id}`, cookie), 200)
  assert.equal((await json()).status, 200)
  assert.equal(await goingTo(`/build/${id}`, cookie), 303)

  // A Build page open on it, hearing its events.
  const controller = new AbortController()
  const stream = await events(controller.signal)
  assert.equal(stream.status, 200)
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
  assert.match((await reader.read()).value, /^event: talk\n/)
  const ended = (async () => {
    try {
      for (let part = await reader.read(); !part.done; part = await reader.read()) { /* to its end */ }
      return true
    } catch {
      return false
    }
  })()

  assert.equal((await send(`/account/prototypes/${id}/delete`, {}, { cookie })).status, 303)
  // Ended at once, not when the stream next checks, 25 seconds in.
  const closed = await Promise.race([ended, new Promise(resolve => setTimeout(() => resolve('still open'), 2000))])
  controller.abort()
  assert.equal(closed, true)

  assert.equal(await goingTo(`/viewer/?prototype=${id}`, cookie), 404)
  assert.equal((await json()).status, 404)
  assert.equal(await goingTo(`/build/${id}`, cookie), 404)
  assert.equal((await events()).status, 404)
})

test('deleting a prototype ends its conversation: an agent waiting for a message hears at once that there\'s no such prototype, and it can say nothing more', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token, 'Talked about')
  const say = text => fetch(`${running.base}/build/${id}/messages`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
  assert.equal((await say('Make it blue')).status, 201)
  const { next } = await (await api('GET', `/${id}/messages`, token)).json()

  const started = Date.now()
  const waiting = api('GET', `/${id}/messages?after=${next}&wait=50`, token)
  await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal((await send(`/account/prototypes/${id}/delete`, {}, { cookie })).status, 303)

  const heard = await waiting
  assert.ok(Date.now() - started < 5000, 'answered at once, not at the end of its wait')
  assert.equal(heard.status, 404)
  assert.deepEqual(await heard.json(), { errors: ['There\'s no such prototype of yours'] })
  assert.equal((await api('GET', `/${id}/messages`, token)).status, 404)
  assert.equal((await api('POST', `/${id}/messages`, token, { text: 'Done' })).status, 404)
  assert.equal((await say('Are you there?')).status, 404)
})

test('a form from another site, or one that doesn\'t say where it\'s from, invites, withdraws and deletes nothing', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token)
  const made = await invite(cookie, id)
  const invitation = rows(await page(`/account/prototypes/${id}`, cookie), 1)[0].id
  for (const origin of ['https://evil.example.com', 'null', false]) {
    for (const path of [`/account/prototypes/${id}/invitations`, `/account/prototypes/${id}/invitations/${invitation}/withdraw`, `/account/prototypes/${id}/delete`]) {
      const response = await send(path, {}, { cookie, origin })
      assert.equal(response.status, 403, `${origin} ${path}`)
      assert.doesNotMatch(await response.text(), /prototype=k/)
    }
  }
  assert.ok(await opens(made.key))
  assert.equal(rows(await page(`/account/prototypes/${id}`, cookie), 1).length, 1)
  assert.equal((await api('GET', `/${id}`, token)).status, 200)
})

test('signed out, every page of your prototypes goes to the sign-in page, and nothing is done', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token)
  const made = await invite(cookie, id)
  const invitation = rows(await page(`/account/prototypes/${id}`, cookie), 1)[0].id
  for (const response of [
    await get('/account/'),
    await get(`/account/prototypes/${id}`),
    await get(`/account/prototypes/${id}/delete`),
    await send(`/account/prototypes/${id}/invitations`),
    await send(`/account/prototypes/${id}/invitations/${invitation}/withdraw`),
    await send(`/account/prototypes/${id}/delete`),
  ]) {
    assert.equal(response.status, 303, response.url)
    assert.equal(response.headers.get('location'), '/sign-in/')
  }
  assert.ok(await opens(made.key))
  assert.equal((await api('GET', `/${id}`, token)).status, 200)
})

test('each address takes only its method', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token)
  for (const [path, allowed] of [
    ['/account/', 'GET'],
    [`/account/prototypes/${id}`, 'GET'],
    [`/account/prototypes/${id}/invitations`, 'POST'],
    [`/account/prototypes/${id}/invitations/iaaaaaaaaaaaaaaaa/withdraw`, 'POST'],
  ]) {
    const response = allowed === 'GET' ? await send(path, {}, { cookie }) : await get(path, { cookie })
    assert.equal(response.status, 405, path)
    assert.equal(response.headers.get('allow'), allowed)
  }
  const deleting = await fetch(`${running.base}/account/prototypes/${id}/delete`, { method: 'PUT', headers: { Cookie: cookie, Origin: ORIGIN } })
  assert.equal(deleting.status, 405)
  assert.equal(deleting.headers.get('allow'), 'GET, POST')
})

test('titles and labels are shown as text, never as HTML', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token, '<script>alert(1)</script>')
  const made = await invite(cookie, id, { label: '<b>bold</b>' })
  for (const html of [await page('/account/', cookie), await page(`/account/prototypes/${id}`, cookie), made.html, await page(`/account/prototypes/${id}/delete`, cookie)]) {
    assert.ok(!html.includes('<script>alert(1)'))
    assert.ok(!html.includes('<b>bold'))
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  }
})

test('the pages are GOV.UK pages, never cached', async () => {
  const { cookie, token } = await designer()
  const id = await saved(token)
  await invite(cookie, id)
  const pages = [
    await get('/account/', { cookie }),
    await get(`/account/prototypes/${id}`, { cookie }),
    await send(`/account/prototypes/${id}/invitations`, { label: 'Again' }, { cookie }),
    await get(`/account/prototypes/${id}/delete`, { cookie }),
  ]
  for (const response of pages) {
    assert.equal(response.status, 200, response.url)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('referrer-policy'), 'same-origin')
    await assertGovukPage(response)
  }
})

test('logs no address, token or invitation key, all the while', () => {
  const logged = running.output()
  assert.doesNotMatch(logged, /@dsit\.gov\.uk/i)
  assert.doesNotMatch(logged, /k[a-z2-7]{52}|#token=/)
})
