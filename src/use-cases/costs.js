/**
 * What Claude has cost, for those who may see it: each month, each day of
 * one, and each designer's; and changing the limit on it for everyone. All
 * by UTC, from the tokens the store keeps, on deleted prototypes too, by
 * `costOf` alone, so what's shown is what's limited.
 *
 * To anyone without the right, each is `{ notFound }`. Ports: `store`,
 * `rootAdmin` and `now()`, as in people.js.
 */
import { dayOf } from '../domain/built-in-agent.js'
import { costOf } from '../domain/cost.js'
import { mayChangeMonthLimit, maySeePeople, monthLimitFrom, readChange } from '../domain/people.js'

/** The first and last days of a month, such as 2026-12, to ask the store between. No month has a day after its 31st. */
export function daysOf(month) {
  return [`${month}-01`, `${month}-31`]
}

/** What each of these comes to, a Map by its `key`, from what each model used. */
export function costsBy(used, key) {
  return new Map([...Map.groupBy(used, each => each[key])].map(([name, each]) => [name, costOf(each)]))
}

/** The four kinds of tokens, added up. */
function tokensOf(used) {
  const sum = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
  for (const each of used) for (const kind of Object.keys(sum)) sum[kind] += each[kind]
  return sum
}

/**
 * What a month has cost: `month`, such as 2026-12, or this one if it isn't
 * given. Returns `{ found }`: the `month`; its `cost`; each day it was used,
 * `days`, newest first, with its cost and tokens; and each designer it was
 * used for, `designers`, by what it cost, the most first. For this month,
 * `isNow`, each designer's `today`, the `limit`, whether they may change it,
 * `mayChangeLimit`, and the `earlier` months. An earlier one that nothing was
 * used in isn't found.
 */
export function costsIn(designer, month, { store, now }) {
  if (!maySeePeople(designer)) return { notFound: true }
  const today = dayOf(now())
  const thisMonth = today.slice(0, 7)
  const isNow = month === undefined
  const months = costsBy(store.usageByMonth(), 'month')
  if (!isNow && (month >= thisMonth || !months.has(month))) return { notFound: true }

  const between = daysOf(month ?? thisMonth)
  const emails = new Map(store.people().map(({ id, email }) => [id, email]))
  const costToday = costsBy(store.usageByDesigner(today, today), 'designer')
  const found = {
    month: month ?? thisMonth,
    isNow,
    cost: costOf(store.usageBetween(...between)),
    days: [...Map.groupBy(store.usageByDay(...between), ({ day }) => day)].map(([day, used]) => ({ day, cost: costOf(used), tokens: tokensOf(used) })),
    designers: [...costsBy(store.usageByDesigner(...between), 'designer')]
      .map(([id, cost]) => ({ id, email: emails.get(id), cost, today: costToday.get(id) ?? costOf([]) }))
      .sort((one, other) => other.cost.dollars - one.cost.dollars || one.email.localeCompare(other.email)),
  }
  if (!isNow) return { found }
  return {
    found: {
      ...found,
      limit: monthLimitFrom(store.monthLimit()),
      mayChangeLimit: mayChangeMonthLimit(designer),
      earlier: [...months].filter(([each]) => each < thisMonth).map(([each, cost]) => ({ month: each, cost })),
    },
  }
}

/** The month's limit, for whoever may change it: `{ found: { limit } }`. */
export function findMonthLimit(designer, { store }) {
  return mayChangeMonthLimit(designer) ? { found: { limit: monthLimitFrom(store.monthLimit()) } } : { notFound: true }
}

/**
 * Changes the month's limit to what a form gave, and records it. It counts
 * from the next request to the model. Returns `{ changed }`, the limit, or
 * `{ error }`, or `{ notFound }`. As with a person, asking for what's so
 * already isn't recorded, and `designer` must be as their session now is.
 */
export function changeMonthLimit(designer, given, { store, now }) {
  if (!mayChangeMonthLimit(designer)) return { notFound: true }
  const { value, error } = readChange('monthLimit', given)
  if (error) return { error }
  const limit = monthLimitFrom(store.monthLimit())
  if (value !== limit) store.changeMonthLimit({ was: limit ?? null, became: value, by: designer.id, at: now() })
  return { changed: value }
}
