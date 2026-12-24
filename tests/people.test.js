// People's roles and budgets, as managers and admins see and change them on
// the site, against the server as it's really run: who may do each thing, by
// request, whatever a page shows; what nobody can do to the root admin; and
// the record of who changed what.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../src/adapters/sqlite.js'
import { assertGovukPage } from './helpers/browser.js'
import { bucketSettings, startBucket } from './helpers/bucket.js'
import { MODEL, agentSettings, startModel } from './helpers/model.js'
import { ROOT, onSite, rowsOf, summaryOf, textOf } from './helpers/people.js'
import { startPrototype } from './helpers/prototypes.js'
import { removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running, model, bucket
const { get, post, page, change, join, withStore } = onSite(() => running, store)
const root = ROOT
const admin = { email: 'admin@dsit.gov.uk' }
const other = { email: 'other-admin@dsit.gov.uk' }
const manager = { email: 'manager@dsit.gov.uk' }
const ada = { email: 'ada@dsit.gov.uk' }
const nobody = { email: 'no one signed in' }
let adas

before(async () => {
  // With somewhere to keep images, so that they can be turned off.
  model = await startModel()
  bucket = await startBucket()
  // Written as someone might, with spaces and capitals.
  running = await startServer({ STORE: store, ...agentSettings(model), ...bucketSettings(bucket), ROOT_ADMIN: ' Root@DSIT.gov.uk ', NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  await join(root)
  await join(admin, 'admin')
  await join(other, 'admin')
  await join(manager, 'manager')
  await join(ada)
  adas = startPrototype(store, ada.email, { version: '0', id: 'a', title: 'Ada\'s licence', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } })
  withStore(file => file.addUsage({ prototype: adas, day: '2026-01-31', model: MODEL, input: 0, cacheWrite: 0, cacheRead: 0, output: 100_000 }))
})

after(async () => {
  running.stop()
  await running.exited
  model.stop()
  bucket.stop()
  removeStore(store)
})

/** Everything that can be changed, and the record, as the store has it. */
function kept() {
  const db = new DatabaseSync(storePath(store), { readOnly: true })
  try {
    return ['SELECT * FROM designers ORDER BY id', 'SELECT * FROM month_limit', 'SELECT * FROM changes ORDER BY id', 'SELECT id, deleted_at FROM prototypes ORDER BY id', 'SELECT * FROM chat_images']
      .map(sql => db.prepare(sql).all().map(row => ({ ...row })))
  } finally {
    db.close()
  }
}

const EVERYONE = { nobody, designer: ada, manager, admin, root }

test('every address, by request, for every role: what someone may not do is a page that doesn\'t exist, and changes nothing', async () => {
  const missing = await (await get('/admin/no-such-page', ada)).text()
  const theirs = `/admin/people/${other.id}`
  const roots = `/admin/people/${root.id}`
  const see = ['manager', 'admin', 'root']
  const change = ['admin', 'root']
  const cases = [
    ['GET', '/admin/', see],
    ['GET', '/admin', see, 301],
    ['GET', '/admin/people/', see],
    ['GET', '/admin/people', see, 301],
    ['GET', '/admin/people/changes', see],
    ['GET', theirs, see],
    ['GET', roots, see],
    ['GET', '/admin/costs/', see],
    ['GET', '/admin/costs', see, 301],
    ['GET', '/admin/costs/2026-01', see],
    ['GET', '/admin/prototypes/', see],
    ['GET', '/admin/prototypes', see, 301],
    ['GET', `/admin/prototypes/${adas}/restore`, change, 405],
    // Hers isn't deleted, so there's nothing to restore: tests/admins.test.js restores one.
    ['POST', `/admin/prototypes/${adas}/restore`, []],
    ['GET', '/admin/costs/limit', ['root']],
    ['POST', '/admin/costs/limit', ['root'], 303, '450'],
    ['GET', '/admin/images', change],
    // On already, so it isn't a change: tests/images-switch.test.js makes some.
    ['POST', '/admin/images', change, 303, 'on'],
    ...[['role', 'admin'], ['budget', '7'], ['claude', 'on'], ['sign-in', 'on']].flatMap(([what, value]) => [
      ['GET', `${theirs}/${what}`, change],
      ['POST', `${theirs}/${what}`, change, 303, value],
      // Of the root admin, only their budget, and by any admin.
      ['GET', `${roots}/${what}`, what === 'budget' ? change : []],
      ['POST', `${roots}/${what}`, what === 'budget' ? change : [], 303, what === 'claude' || what === 'sign-in' ? 'off' : value],
    ]),
    // As before there were managers.
    ['GET', `/account/prototypes/${adas}`, ['designer', ...change]],
    ['GET', `/account/prototypes/${adas}/delete`, ['designer', ...change]],
    ['GET', `/build/${adas}`, ['designer', ...change], 303],
    ['GET', `/build/${adas}/draft`, ['designer', ...change]],
    ['GET', `/prototypes/${adas}.json`, ['designer', ...change]],
  ]
  for (const [method, path, may, status = 200, value] of cases) {
    for (const [role, who] of Object.entries(EVERYONE)) {
      const before = kept()
      const response = method === 'GET' ? await get(path, who) : await post(path, { value }, who)
      const what = `${method} ${path} as ${role}`
      if (may.includes(role)) {
        assert.equal(response.status, status, what)
        continue
      }
      // Someone's own pages send whoever isn't signed in to do so, as before.
      if (role === 'nobody' && path.startsWith('/account/prototypes/')) {
        assert.equal(response.headers.get('location'), '/sign-in/', what)
        continue
      }
      assert.equal(response.status, 404, what)
      // To someone who may see the section, a missing page has Admin in its navigation.
      if (path.startsWith('/admin') && !see.includes(role)) assert.equal(await response.text(), missing, what)
      assert.deepEqual(kept(), before, what)
    }
  }
})

test('a manager sees everyone\'s prototypes and what they cost, but can\'t open, share, delete or restore one, or watch or talk on its Build page', async () => {
  const html = (await page('/admin/prototypes/', manager)).match(/<main[\s\S]*<\/main>/)[0]
  assert.deepEqual(rowsOf(html, 'All prototypes').map(row => [row[0], row[1], row[3], row[4]]), [['Ada\'s licence', ada.email, '$1.10', 'Live']])
  assert.doesNotMatch(html, /href="\/(build|account\/prototypes)|<button|You are an admin/)
  const before = kept()
  for (const response of [
    await get(`/build/${adas}/events`, manager),
    await post(`/account/prototypes/${adas}/invitations`, { label: 'Mine' }, manager),
    await post(`/account/prototypes/${adas}/delete`, {}, manager),
    await post(`/build/${adas}/messages`, {}, manager),
    await post(`/build/${adas}/invitations`, {}, manager),
    await get(`/admin/prototypes/${adas}/restore`, manager),
    await post(`/admin/prototypes/${adas}/restore`, {}, manager),
  ]) assert.equal(response.status, 404, response.url)
  assert.deepEqual(kept(), before)
})

test('the Admin section\'s front page says what the person\'s role can do, with links to the rest, and their account says nothing of either', async () => {
  for (const [who, words, more = ['/admin/images']] of [[manager, 'Manager: can see costs and people, but cannot change anything.', []], [admin, 'Admin: can open and manage'], [root, 'Root admin: can do everything an admin can']]) {
    const html = await page('/admin/', who)
    assert.ok(textOf(html).includes(words), who.email)
    assert.deepEqual([...html.match(/<main[\s\S]*<\/main>/)[0].matchAll(/href="([^"]+)"/g)].map(([, href]) => href), ['/admin/people/', '/admin/costs/', '/admin/prototypes/', ...more], who.email)
    assert.doesNotMatch((await page('/account/', who)).match(/<main[\s\S]*<\/main>/)[0], /Managing|Manager|[Aa]dmin:|\/admin/, who.email)
  }
  assert.doesNotMatch(await page('/account/', ada), /Managing|Designer:|\/admin/)
})

test('people lists everyone, with their role, what Claude cost, their budget, and what\'s off', async () => {
  await change(admin, ada, 'claude', 'off')
  await change(admin, ada, 'sign-in', 'off')
  const rows = rowsOf(await page('/admin/people/', manager), 'People')
  assert.deepEqual(rows.map(([email]) => email), [ada, admin, manager, other, root].map(({ email }) => email))
  assert.deepEqual(rows[0], [ada.email, 'Designer Bedrock off Signing in off', 'None recorded of $5', 'None recorded'])
  assert.equal(rows.at(-1)[1], 'Root admin')
  await change(admin, ada, 'claude', 'on')
  await change(admin, ada, 'sign-in', 'on')
  await join(ada)
  assert.equal(rowsOf(await page('/admin/people/', manager), 'People')[0][1], 'Designer')
})

test('someone\'s page has a link to change each thing the person looking may, and no more', async () => {
  const links = async (who, person) => [...(await page(`/admin/people/${person.id}`, who)).matchAll(new RegExp(`href="/admin/people/${person.id}/([a-z-]+)"`, 'g'))].map(([, what]) => what)
  const all = ['role', 'budget', 'claude', 'sign-in']
  assert.deepEqual(await links(manager, ada), [])
  assert.deepEqual(await links(admin, ada), all)
  assert.deepEqual(await links(admin, other), all)
  assert.deepEqual(await links(admin, admin), ['budget', 'claude'])
  assert.deepEqual(await links(admin, root), ['budget'])
  assert.deepEqual(await links(root, root), ['budget'])
  assert.deepEqual(await links(root, admin), all)
  assert.match(textOf(await page(`/admin/people/${admin.id}`, admin)), /You cannot change your own role/)
  assert.match(textOf(await page(`/admin/people/${root.id}`, admin)), /Only their daily budget can be changed here/)
})

test('nobody can give the root role, or change their own, or turn off signing in for themselves', async () => {
  const before = kept()
  for (const [by, who] of [[admin, ada], [admin, admin], [root, ada], [root, admin]]) {
    const response = await change(by, who, 'role', 'root')
    assert.equal(response.status, by === who ? 404 : 422)
    if (by !== who) assert.match(textOf(await response.text()), /Select a role/)
  }
  for (const [what, value] of [['role', 'designer'], ['role', 'manager'], ['sign-in', 'off']]) assert.equal((await change(admin, admin, what, value)).status, 404, what)
  assert.deepEqual(kept(), before)
})

test('an admin can take another\'s role away, which counts on their next request, and theirs can no longer be used to answer', async () => {
  assert.equal((await change(other, manager, 'budget', '6')).status, 303)
  assert.equal((await change(admin, other, 'role', 'designer')).status, 303)
  const before = kept()
  assert.equal((await get('/admin/people/', other)).status, 404)
  assert.equal((await change(other, admin, 'role', 'designer')).status, 404)
  assert.equal((await get(`/account/prototypes/${adas}`, other)).status, 404)
  assert.deepEqual(kept(), before)
  // The root admin puts it right.
  assert.equal((await change(root, other, 'role', 'admin')).status, 303)
  assert.equal((await get('/admin/people/', other)).status, 200)
})

test('a budget is a whole number of dollars, from 0 to 100, and the monthly limit to 5,000; anything else changes nothing, and says why', async () => {
  const wrong = most => [
    ['', /Enter a/], ['  ', /Enter a/], ['-1', /whole number/], ['+5', /whole number/], ['5.5', /whole number/], ['$5', /whole number/], ['1e2', /whole number/], ['0x10', /whole number/],
    ['five', /whole number/], ['NaN', /whole number/], ['٥', /whole number/], ['5 5', /whole number/], [String(most + 1), /or less/], ['9'.repeat(400), /or less/],
  ]
  const before = kept()
  for (const [path, most] of [[`/admin/people/${ada.id}/budget`, 100], ['/admin/costs/limit', 5000]]) {
    for (const [value, says] of wrong(most)) {
      const response = await post(path, { value }, root)
      assert.equal(response.status, 422, `${path}: ${value}`)
      const html = await assertGovukPage(response)
      assert.match(html, /<title>Error: /)
      assert.match(textOf(html.match(/govuk-error-summary__list[\s\S]*?<\/ul>/)[0]), says, value)
    }
    // Nothing sent at all, or something sent by another name.
    for (const fields of [{}, { budget: '5' }]) assert.equal((await post(path, fields, root)).status, 422)
  }
  for (const [what, value] of [['role', 'owner'], ['role', ''], ['role', 'toString'], ['claude', 'maybe'], ['sign-in', '']]) assert.equal((await change(root, ada, what, value)).status, 422, `${what} ${value}`)
  assert.deepEqual(kept(), before)
  for (const [value, says] of [['0', '$0'], ['100', '$100'], [' 012 ', '$12'], ['5', '$5']]) {
    assert.equal((await change(admin, ada, 'budget', value)).status, 303)
    assert.equal(summaryOf(await page(`/admin/people/${ada.id}`, manager))['Daily budget'], says)
  }
})

test('the record says who changed what, for whom, from what to what, and when, newest first', async () => {
  const count = () => withStore(file => file.changesBefore(Number.MAX_SAFE_INTEGER, 1000).length)
  const before = count()
  await change(admin, ada, 'budget', '20')
  // The same again isn't a change.
  assert.equal((await change(admin, ada, 'budget', '20')).status, 303)
  await change(root, ada, 'role', 'manager')
  await change(root, ada, 'role', 'designer')
  await change(other, ada, 'claude', 'off')
  await change(other, ada, 'claude', 'on')
  await change(admin, root, 'budget', '9')
  await post('/admin/costs/limit', { value: '1000' }, root)
  assert.equal(count(), before + 7)
  const rows = rowsOf(await page('/admin/people/changes', manager), 'Changes, newest first').slice(0, 7)
  assert.deepEqual(rows.map(row => row.slice(1)), [
    [root.email, 'Everyone', 'Monthly limit: $450 to $1,000'],
    [admin.email, root.email, 'Daily budget: $7 to $9'],
    [other.email, ada.email, 'Bedrock: off to on'],
    [other.email, ada.email, 'Bedrock: on to off'],
    [root.email, ada.email, 'Role: Manager to Designer'],
    [root.email, ada.email, 'Role: Designer to Manager'],
    [admin.email, ada.email, 'Daily budget: $5 to $20'],
  ])
  assert.match(rows[0][0], /^\d{1,2} \w+ \d{4} at /)
  await change(admin, ada, 'budget', '5')
})

test('the record is a page at a time, and goes back to the first', async () => {
  withStore(file => {
    for (let index = 0; index < 60; index++) file.changePerson({ person: other.id, what: 'budget', was: String(index), became: index + 1, by: root.id, at: '2026-12-01T00:00:00.000Z' })
  })
  let path = '/admin/people/changes'
  let seen = 0
  let first
  while (path) {
    const html = await page(path, manager)
    const rows = rowsOf(html, 'Changes, newest first')
    assert.ok(rows.length <= 50)
    seen += rows.length
    first = rows.at(-1)
    path = html.match(/href="(\/admin\/people\/changes\?before=\d+)"/)?.[1]
  }
  assert.equal(seen, kept()[2].length)
  assert.deepEqual(first.slice(1), [root.email, admin.email, 'Role: Designer to Admin'])
  for (const before of ['0', '-1', 'x', '1 OR 1=1']) assert.equal((await get(`/admin/people/changes?before=${encodeURIComponent(before)}`, manager)).status, 404, before)
})

test('a form from another site, or one that doesn\'t say where it\'s from, changes nothing', async () => {
  const before = kept()
  for (const origin of ['https://evil.example.com', 'null', false]) {
    for (const [path, value] of [[`/admin/people/${ada.id}/role`, 'admin'], [`/admin/people/${ada.id}/budget`, '50'], ['/admin/costs/limit', '2000']]) {
      assert.equal((await post(path, { value }, root, origin)).status, 403, `${path} from ${origin}`)
    }
  }
  assert.deepEqual(kept(), before)
})

test('each is a GOV.UK page, never cached, and takes only what it should', async () => {
  for (const path of ['/admin/', '/admin/people/', `/admin/people/${ada.id}`, ...['role', 'budget', 'claude', 'sign-in'].map(what => `/admin/people/${ada.id}/${what}`), '/admin/people/changes', '/admin/costs/', '/admin/costs/2026-01', '/admin/costs/limit', '/admin/images']) {
    const response = await get(path, root)
    assert.equal(response.headers.get('cache-control'), 'no-store', path)
    assert.equal(response.headers.get('referrer-policy'), 'same-origin', path)
    const html = await assertGovukPage(response, path)
    const crumbs = [...html.matchAll(/govuk-breadcrumbs__link" href="([^"]+)"/g)].map(([, href]) => href)
    if (crumbs.length > 0) assert.equal(crumbs[0], '/admin/', path)
    // Someone's address is never in an address, where it could be logged or sent on.
    assert.doesNotMatch(html, /(href|action)="[^"]*@/, path)
  }
  for (const path of ['/admin/', '/admin/people/', `/admin/people/${ada.id}`, '/admin/people/changes', '/admin/costs/', '/admin/costs/2026-01']) {
    const response = await post(path, {}, root)
    assert.deepEqual([response.status, response.headers.get('allow')], [405, 'GET'], path)
  }
  for (const path of ['/admin/shell.html', '/admin/other', '/admin/people/99999', '/admin/people/0', '/admin/people/x', `/admin/people/${ada.id}/`, `/admin/people/${ada.id}/email`, `/admin/people/${ada.id}/role/x`, '/admin/costs/2026-13', '/admin/costs/2025-01', '/admin/costs/x', '/admin/costs/limit/', '/admin/images/', '/admin/images/x']) {
    assert.equal((await get(path, root)).status, 404, path)
  }
})

test('a page says only what\'s so of what was changed, and nothing to someone who can\'t change it', async () => {
  assert.match(textOf(await page(`/admin/people/${ada.id}?changed=budget`, admin)), /The daily budget for ada@dsit\.gov\.uk is now \$5\./)
  for (const [path, who] of [[`/admin/people/${ada.id}?changed=budget`, manager], [`/admin/people/${ada.id}?changed=constructor`, admin], ['/admin/costs/?changed=limit', admin]]) {
    assert.doesNotMatch(await page(path, who), /govuk-notification-banner/, path)
  }
})

test('logs no address, all the while', () => {
  assert.doesNotMatch(running.output(), /@dsit\.gov\.uk/i)
})
