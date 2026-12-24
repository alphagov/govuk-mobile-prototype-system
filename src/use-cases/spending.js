/**
 * What the agent built in to the Build page costs, as it works: keeping the
 * count of what the model uses, and whether it may be asked for more.
 *
 * The count is the store's, the one every cost shown is worked out from
 * (src/domain/cost.js), so what's shown and what's limited always agree. If
 * the limits can't be checked, for any reason, the model isn't asked.
 *
 * Ports:
 *
 * - `store`: where the tokens used are kept, and the limits on them
 * - `rootAdmin`: the root admin's address, or undefined
 * - `model`: the model's name, which they're kept by
 * - `uncounted`: a list, in memory, of what's been used that the store
 *   couldn't keep yet. If the server stops first, those are lost
 * - `underWay`: a set, in memory, of the requests the model hasn't answered,
 *   each `{ designer }`, their id
 * - `now()`: the time, as an ISO 8601 string
 * - `logError`: given only the kind of an error, and a model's name
 */
import { MAX_AT_ONCE, dayOf, limitReached } from '../domain/built-in-agent.js'
import { costOf, hasPrice } from '../domain/cost.js'
import { monthLimitFrom, personFrom } from '../domain/people.js'
import { daysOf } from './costs.js'

/** What everyone's prototypes have cost this month, by UTC, deleted ones too. */
export function costThisMonth({ store, now }) {
  return costOf(store.usageBetween(...daysOf(now().slice(0, 7))))
}

/**
 * Why the model mustn't be asked for this designer, `{ why, limit }`: a name
 * in WHY (src/domain/built-in-agent.js), and the limit it's about, if it is
 * one. Or undefined if it may be. What they may do is read each time, so a
 * change to it counts from the next request. `unsent` is how many tokens the
 * images it hasn't been sent yet are, which count as if they'd been used.
 */
export function whyNotAsk(designer, ports, unsent = 0) {
  const { store, model, rootAdmin, underWay, now, logError } = ports
  try {
    const person = personFrom(store.person(designer.id), rootAdmin)
    if (person?.claude === 'off') return { why: 'claudeOff' }
    if (!keepCounts(ports)) return { why: 'uncounted' }
    if ([...underWay].filter(request => request.designer === designer.id).length >= MAX_AT_ONCE) return { why: 'atOnce' }
    const reached = limitReached(model, {
      today: costOf(store.usageOn(designer.id, dayOf(now()))),
      budget: person?.budget,
      month: costThisMonth(ports),
      monthLimit: monthLimitFrom(store.monthLimit()),
      // They're written to the cache, for the next request to read.
      coming: costOf([{ model, input: 0, cacheWrite: unsent, cacheRead: 0, output: 0 }]).dollars,
    })
    if (reached?.why === 'noLimit') logError('The built-in agent has stopped, as a daily budget, or the monthly limit, can\'t be read')
    if (reached?.why === 'noPrice') logError(hasPrice(model) ? 'The built-in agent has stopped, as a model used this month has no price in src/domain/cost.js' : `The built-in agent has stopped, as ${model} has no price in src/domain/cost.js`)
    return reached
  } catch (error) {
    logError(`The built-in agent has stopped, as the store can't say what it's used: ${error.errstr ?? error.name}`)
    return { why: 'uncounted' }
  }
}

/** Counts the tokens an answer about a prototype used, today: `used`, one of each kind. */
export function count(prototype, used, ports) {
  ports.uncounted.push({ prototype, day: dayOf(ports.now()), model: ports.model, ...used })
  keepCounts(ports)
}

/** Has the store keep every count it hasn't yet. Returns whether it could. */
function keepCounts({ store, uncounted, logError }) {
  try {
    while (uncounted.length > 0) {
      store.addUsage(uncounted[0])
      uncounted.shift()
    }
    return true
  } catch (error) {
    // SQLite's own words for the kind of error, such as "database is locked".
    logError(`The built-in agent couldn't keep the count of these tokens. It asks the model nothing more until it can: ${error.errstr ?? error.name}`)
    return false
  }
}
