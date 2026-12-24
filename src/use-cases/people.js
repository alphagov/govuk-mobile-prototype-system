/**
 * The people who sign in, for those who may see them: their roles, what
 * Claude has cost for each, their budgets, changing those, and the record of
 * who changed what.
 *
 * Each takes the person signed in, `designer`, as their session gives them,
 * and answers `{ notFound }` to anyone without the right, so to them it's a
 * page that doesn't exist. Ports:
 *
 * - `store`: where people, what's been used, and the record are kept
 * - `rootAdmin`: the root admin's address, or undefined
 * - `now()`: the time, as an ISO 8601 string
 * - `watching` and `conversations`: the Build pages open, and Claude's turns,
 *   which a change may end
 *
 * The record holds addresses, so nothing here is ever logged.
 */
import { dayOf } from '../domain/built-in-agent.js'
import { costOf } from '../domain/cost.js'
import { mayChange, maySeePeople, personFrom, readChange } from '../domain/people.js'
import { mayOpen } from '../domain/prototype.js'
import { costsBy, daysOf } from './costs.js'

/** What can be changed about someone. */
export const CHANGEABLE = ['role', 'budget', 'claude', 'signIn']

/** How many changes are shown at once. */
export const CHANGES_SHOWN = 50

/** Everyone, by their addresses, each as `personFrom` gives them, with what Claude has cost on their prototypes `today` and this `month`, by UTC, deleted ones too. */
export function listPeople(designer, { store, rootAdmin, now }) {
  if (!maySeePeople(designer)) return { notFound: true }
  const today = dayOf(now())
  const costToday = costsBy(store.usageByDesigner(today, today), 'designer')
  const costThisMonth = costsBy(store.usageByDesigner(...daysOf(today.slice(0, 7))), 'designer')
  return {
    found: store.people().map(kept => ({
      ...personFrom(kept, rootAdmin),
      today: costToday.get(kept.id) ?? costOf([]),
      month: costThisMonth.get(kept.id) ?? costOf([]),
    })),
  }
}

/** One of them, by their id, with what of theirs `designer` may change, `mayChange`, a list, and whether it's them, `isYou`. */
export function findPerson(designer, id, ports) {
  const found = listPeople(designer, ports).found?.find(person => person.id === id)
  if (!found) return { notFound: true }
  return { found: { ...found, isYou: found.id === designer.id, mayChange: CHANGEABLE.filter(what => mayChange(designer, found, what)) } }
}

/**
 * Changes something about someone, `what`, one of CHANGEABLE, to what a form
 * gave, records it, and makes it count at once. Returns `{ changed }`, them
 * as they are now, or `{ error }`, a sentence to show, or `{ notFound }`.
 * Asking for what's so already changes nothing, and isn't recorded.
 *
 * `designer` must have been found from their session since the form came, as
 * their own role may have changed while it did.
 */
export function changePerson(designer, id, what, given, ports) {
  const { store, rootAdmin, now } = ports
  const person = personFrom(store.person(id), rootAdmin)
  if (!mayChange(designer, person, what)) return { notFound: true }
  const { value, error } = readChange(what, given)
  if (error) return { error }
  if (value === person[what]) return { changed: person }
  store.changePerson({ person: id, what, was: person[what] ?? null, became: value, by: designer.id, at: now() })
  const changed = personFrom(store.person(id), rootAdmin)
  takeEffect(changed, ports)
  return { changed }
}

/**
 * Ends what someone has open, or under way, that they may no longer: Build
 * pages, and Claude's turns on their prototypes. Their sessions ended as
 * signing in was turned off. A smaller budget needs nothing here, as it's
 * asked before each request to the model.
 */
function takeEffect(person, { store, watching, conversations }) {
  const signedIn = person.signIn === 'on' ? person : undefined
  watching.endFor(person.id, id => mayOpen(store.prototype(id), signedIn))
  const why = person.signIn === 'off' ? 'signInOff' : person.claude === 'off' ? 'claudeOff' : undefined
  if (why) for (const { id } of store.prototypesOf(person.id)) conversations.stop(id, why)
}

/**
 * The record of changes, newest first, CHANGES_SHOWN at a time: those before
 * the change with the id `before`, or the latest without one. And whether
 * there are `older` ones, by the id to ask for them before.
 */
export function listChanges(designer, before, { store }) {
  if (!maySeePeople(designer)) return { notFound: true }
  const changes = store.changesBefore(before ?? Number.MAX_SAFE_INTEGER, CHANGES_SHOWN + 1)
  const found = changes.slice(0, CHANGES_SHOWN)
  return { found, older: changes.length > found.length ? found.at(-1).id : undefined }
}
