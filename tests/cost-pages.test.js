// What Claude has cost, as managers and admins see it, against the server as
// it's really run, with tokens put straight into its store. The sums are
// worked by hand, from the domain's prices: a million tokens in cost $2.20,
// written to the cache $2.75, read from it $0.11, and out $11.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MODEL } from './helpers/model.js'
import { ROOT, onSite, rowsOf, summaryOf, textOf } from './helpers/people.js'
import { startPrototype } from './helpers/prototypes.js'
import { removeStore, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
const { post, page, join, withStore } = onSite(() => running, store)
const manager = { email: 'manager@dsit.gov.uk' }
const ada = { email: 'ada@dsit.gov.uk' }
const bob = { email: 'bob@dsit.gov.uk' }

const day = (days = 0) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
/** The last day of the month so many before this one, by UTC. */
const lastDay = months => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1 - months, 0)).toISOString().slice(0, 10)
const named = (of, options) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options }).format(new Date(of))
const dayName = of => named(of, { day: 'numeric', month: 'long' })
const monthName = of => named(of, { month: 'long', year: 'numeric' })

const use = (prototype, on, tokens, model = MODEL) => withStore(file => file.addUsage({ prototype, day: on, model, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, ...tokens }))
const fresh = (who, title) => startPrototype(store, who.email, { version: '0', id: 'a', title, start: 'home', screens: { home: { components: [{ type: 'text', text: 'Home' }] } } })

before(async () => {
  running = await startServer({ STORE: store, ROOT_ADMIN: ROOT.email, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  await join(ROOT)
  await join(manager, 'manager')
  await join(ada)
  await join(bob)
})

after(async () => {
  running.stop()
  await running.exited
  removeStore(store)
})

const so = html => textOf(html.match(/<p class="govuk-body-l">([\s\S]*?)<\/p>/)[1])

test('with nothing used, it says so, and has no empty tables', async () => {
  const html = await page('/account/costs/', manager)
  assert.equal(so(html), `${monthName(day())} so far: None recorded of the $500 limit`)
  assert.doesNotMatch(html, /<table|govuk-warning-text/)
})

test('this month\'s, each designer\'s, each day\'s with its tokens, and the months before, all agreeing with each other and with people', async () => {
  const [adas, gone, bobs] = [fresh(ada, 'Ada\'s'), fresh(ada, 'Gone'), fresh(bob, 'Bob\'s')]
  // $2.20 + $2.75 + $0.22 + $1.10 = $6.27, on two prototypes, one of them deleted.
  use(adas, day(), { input: 1_000_000, cacheRead: 2_000_000 })
  use(gone, day(), { cacheWrite: 1_000_000, output: 100_000 })
  assert.equal((await post(`/account/prototypes/${gone}/delete`, {}, ada)).status, 303)
  use(bobs, day(), { output: 10_000 })
  // Last month's last day, and one before it.
  use(bobs, lastDay(1), { output: 1_000_000 })
  use(adas, `${lastDay(1).slice(0, 7)}-02`, { input: 1_234_567 })
  use(adas, lastDay(3), { output: 1 })

  const html = await page('/account/costs/', manager)
  assert.equal(so(html), `${monthName(day())} so far: $6.38 of the $500 limit`)
  // The most first.
  assert.deepEqual(rowsOf(html, 'By designer'), [[ada.email, '$6.27', '$6.27'], [bob.email, '$0.11', '$0.11']])
  assert.deepEqual(rowsOf(html, 'By day'), [[dayName(day()), '$6.38', '1,000,000', '1,000,000', '2,000,000', '110,000']])
  assert.deepEqual(rowsOf(html, 'Earlier months'), [[monthName(lastDay(1)), '$13.72'], [monthName(lastDay(3)), 'Less than $0.01']])
  assert.doesNotMatch(html, /Change the monthly limit/)

  const last = await page(`/account/costs/${lastDay(1).slice(0, 7)}`, manager)
  assert.match(last, new RegExp(`<h1 class="govuk-heading-l">Costs in ${monthName(lastDay(1))}</h1>`))
  assert.equal(so(last), '$13.72')
  assert.deepEqual(rowsOf(last, 'By designer'), [[bob.email, '$11.00'], [ada.email, '$2.72']])
  assert.deepEqual(rowsOf(last, 'By day'), [[dayName(lastDay(1)), '$11.00', '0', '0', '0', '1,000,000'], [`2 ${monthName(lastDay(1)).split(' ')[0]}`, '$2.72', '1,234,567', '0', '0', '0']])
  assert.equal(rowsOf(last, 'Earlier months'), undefined)

  const people = Object.fromEntries(rowsOf(await page('/account/people/', manager), 'People').map(([email, , today, month]) => [email, [today, month]]))
  assert.deepEqual(people[ada.email], ['$6.27 of $5', '$6.27'])
  assert.deepEqual(people[bob.email], ['$0.11 of $5', '$0.11'])
  assert.deepEqual(people[manager.email], ['None recorded of $5', 'None recorded'])
  const summary = summaryOf(await page(`/account/people/${ada.id}`, manager))
  assert.deepEqual([summary['Cost today'], summary['Cost this month']], ['$6.27', '$6.27'])
})

test('the root admin changes the month\'s limit, which it\'s then shown against, with the warning by it', async () => {
  const warned = async () => /govuk-warning-text/.test(await page('/account/costs/', manager))
  assert.match(await page('/account/costs/', ROOT), /href="\/account\/costs\/limit">Change the monthly limit/)
  assert.equal(await warned(), false)
  for (const [value, says, warns] of [['7', '$7', true], ['6', '$6', true], ['0', '$0', true], ['5000', '$5,000', false]]) {
    const response = await post('/account/costs/limit', { value }, ROOT)
    assert.deepEqual([response.status, response.headers.get('location')], [303, '/account/costs/?changed=limit'])
    assert.match(textOf(await page('/account/costs/?changed=limit', ROOT)), new RegExp(`The monthly limit is now \\${says}\\.`))
    assert.equal(so(await page('/account/costs/', manager)), `${monthName(day())} so far: $6.38 of the ${says} limit`)
    assert.equal(await warned(), warns, value)
  }
})

test('tokens of a model with no price are said, and that it\'s stopped', async () => {
  use(fresh(ada, 'No price'), day(), { input: 1234 }, 'anthropic.claude-not-real')
  const html = await page('/account/costs/', manager)
  assert.equal(so(html), `${monthName(day())} so far: $6.38 plus 1,234 tokens with no price of the $5,000 limit`)
  assert.match(textOf(html), /no price on this site, so its cost is not known\. It has stopped for everyone\./)
  assert.equal(rowsOf(html, 'By day')[0][2], '1,001,234')
})
