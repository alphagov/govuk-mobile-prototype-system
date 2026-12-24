// The Admin section's place on the site, against the server as it's really
// run: Admin is in the navigation of every page, for those who may see the
// section, and no page with it is ever cached; everyone else gets each page
// exactly as it's built; and nothing of it is where it was, in the account.
// Who may see and change each thing in it is in tests/people.test.js.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ROOT, onSite } from './helpers/people.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT as REPO, askForLink, removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
const { get, post, change, join } = onSite(() => running, store)
const admin = { email: 'admin@dsit.gov.uk' }
const manager = { email: 'manager@dsit.gov.uk' }
const ada = { email: 'ada@dsit.gov.uk' }
let adas

/** The pages Eleventy builds, by where each is in `_site/`. */
const BUILT = { '/': 'index.html', '/index.html': 'index.html', '/get-started/': 'get-started/index.html', '/home-screen/': 'home-screen/index.html', '/sitemap/': 'sitemap/index.html', '/404.html': '404.html' }

before(async () => {
  running = await startServer({ STORE: store, ROOT_ADMIN: ROOT.email, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  await join(ROOT)
  await join(admin, 'admin')
  await join(manager, 'manager')
  await join(ada)
  adas = startPrototype(store, ada.email, { version: '0', id: 'a', title: 'Licence</ul>', start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } })
})

after(async () => {
  running.stop()
  await running.exited
  removeStore(store)
})

/** Each item in a page's navigation, as its HTML, without the spaces between. */
const itemsOf = html => [.../<ul class="govuk-service-navigation__list"[^>]*>([\s\S]*?)<\/ul>/.exec(html)[1].matchAll(/<li[\s\S]*?<\/li>/g)].map(([item]) => item.replace(/\s*\n\s*/g, ''))
const hrefOf = item => /href="([^"]+)"/.exec(item)[1]
const isMarked = item => item.includes('aria-current="true"')
const PLACES = ['/get-started/', '/account/prototypes/', '/account/']

test('Admin comes before Your account, on every page, for a manager, an admin and the root admin, and none of those pages is ever cached', async () => {
  const link = await askForLink(running, 'new@dsit.gov.uk')
  for (const who of [manager, admin, ROOT]) {
    const theirs = who === manager ? [] : [`/account/prototypes/${adas}`, `/account/prototypes/${adas}/delete`]
    for (const path of [...Object.keys(BUILT), '/account/', '/account/prototypes/', '/account/prototypes/new', '/account/no-such-page', '/sign-in/check-your-email', new URL(link).pathname, '/admin/', '/admin/no-such-page', ...theirs]) {
      const response = await get(path, who)
      const what = `${path} for ${who.email}`
      assert.equal(response.headers.get('cache-control'), 'no-store', what)
      const items = itemsOf(await response.text())
      assert.deepEqual(items.map(hrefOf), ['/get-started/', '/account/prototypes/', '/admin/', '/account/'], what)
      assert.equal(isMarked(items[2]), path.startsWith('/admin/'), what)
    }
  }
})

test('in the section, every page marks Admin, and nothing else', async () => {
  for (const path of ['/admin/', '/admin/people/', '/admin/people/changes', `/admin/people/${ada.id}`, `/admin/people/${ada.id}/role`, '/admin/costs/', '/admin/costs/limit', '/admin/prototypes/', '/admin/nothing-here']) {
    const items = itemsOf(await (await get(path, ROOT)).text())
    assert.deepEqual(items.filter(isMarked).map(hrefOf), ['/admin/'], path)
  }
  // A page that says what's wrong too, and one that refuses a form from another site.
  for (const [origin, status] of [[undefined, 422], ['https://evil.example.com', 403]]) {
    const response = await post(`/admin/people/${ada.id}/budget`, { value: 'lots' }, ROOT, origin)
    assert.equal(response.status, status)
    assert.deepEqual(itemsOf(await response.text()).filter(isMarked).map(hrefOf), ['/admin/'], String(status))
  }
})

test('Admin is written as the site writes its other items, marked or not', async () => {
  const [getStarted, , plain] = itemsOf(await (await get('/', admin)).text())
  assert.equal(plain, getStarted.replace('/get-started/', '/admin/').replace('Get started', 'Admin'))
  const marked = itemsOf(await (await get('/admin/', admin)).text())[2]
  const itself = itemsOf(await (await get('/get-started/', admin)).text())[0]
  assert.equal(marked, itself.replace('/get-started/', '/admin/').replace('Get started', 'Admin'))
})

test('a designer, and anyone not signed in, gets each built page exactly as it\'s built, cached as it was', async () => {
  for (const who of [ada, undefined, { cookie: '__Host-session=nonsense' }]) {
    for (const [path, file] of Object.entries(BUILT)) {
      const response = await get(path, who)
      assert.equal(response.status, 200, path)
      assert.equal(response.headers.get('cache-control'), 'no-cache', path)
      assert.ok(Buffer.from(await response.arrayBuffer()).equals(readFileSync(`${REPO}_site/${file}`)), `${path} isn't as it's built`)
    }
    for (const path of ['/account/', '/account/prototypes/', '/sign-in/check-your-email', '/admin/', '/admin/people/']) {
      const html = await (await get(path, who)).text()
      if (html !== '') assert.deepEqual(itemsOf(html).map(hrefOf), PLACES, path)
    }
  }
})

test('for those who may see it, a built page is the same but for the item, and what isn\'t a page is as it was', async () => {
  for (const [path, file] of Object.entries(BUILT)) {
    const html = await (await get(path, manager)).text()
    const without = html.replace(/<li class="govuk-service-navigation__item">\s*<a class="govuk-service-navigation__link" href="\/admin\/">\s*Admin\s*<\/a>\s*<\/li>\s*(?=<li)/, '')
    assert.notEqual(without, html, path)
    assert.equal(without.replace(/\s+/g, ' '), readFileSync(`${REPO}_site/${file}`, 'utf8').replace(/\s+/g, ' '), path)
  }
  for (const path of ['/templates.json', '/assets/managing.css', '/robots.txt', '/preview/viewer/?prototype=app', '/no-such-page']) {
    const [theirs, anyones] = [await get(path, manager), await get(path)]
    assert.equal(theirs.headers.get('cache-control'), anyones.headers.get('cache-control'), path)
    assert.equal(await theirs.text(), await anyones.text(), path)
  }
  const head = await fetch(`${running.base}/get-started/`, { method: 'HEAD', headers: { Cookie: manager.cookie } })
  assert.equal(head.headers.get('cache-control'), 'no-store')
})

test('it comes and goes with their role, and with their session', async () => {
  const sees = async who => itemsOf(await (await get('/get-started/', who)).text()).map(hrefOf).includes('/admin/')
  assert.equal(await sees(ada), false)
  await change(ROOT, ada, 'role', 'manager')
  assert.equal(await sees(ada), true)
  await change(ROOT, ada, 'role', 'designer')
  assert.equal(await sees(ada), false)
  const leaving = { email: 'leaving@dsit.gov.uk' }
  await join(leaving, 'manager')
  assert.equal(await sees(leaving), true)
  assert.equal((await post('/sign-out', {}, leaving)).status, 303)
  assert.equal(await sees(leaving), false)
})

test('nothing of managing is where it was, in the account, for anyone, by any method', async () => {
  for (const who of [ROOT, admin, manager, ada, undefined]) {
    const missing = await (await get('/account/no-such-page', who)).text()
    for (const path of ['people', 'people/', 'people/changes', `people/${ada.id}`, `people/${ada.id}/role`, 'costs', 'costs/', 'costs/2026-12', 'costs/limit', 'all-prototypes', 'all-prototypes/', `all-prototypes/${adas}/restore`]) {
      for (const response of [await get(`/account/${path}`, who), await post(`/account/${path}`, { value: 'admin' }, who)]) {
        assert.equal(response.status, 404, `${path} for ${who?.email}`)
        assert.equal(await response.text(), missing, `${path} for ${who?.email}`)
      }
    }
  }
})
