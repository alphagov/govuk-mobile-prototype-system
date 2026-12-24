// What each role may do, and what's read of someone.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_BUDGET, MAX_MONTH_LIMIT, ROLES, ROLES_TO_GIVE, dollars, mayChange, mayChangeMonthLimit, mayManagePrototypes, maySeePeople, monthLimitFrom, personFrom, readChange } from '../../src/domain/people.js'

const kept = { id: 1, email: 'ada@dsit.gov.uk', role: 'designer', budget: 5, claude: 'on', signIn: 'on' }

test('each right is only for its roles, and nobody without one of them', () => {
  const who = may => [undefined, {}, { role: 'ROOT' }, { admin: true }, ...Object.keys(ROLES).map(role => ({ role }))].filter(may).map(({ role }) => role)
  assert.deepEqual(who(maySeePeople), ['manager', 'admin', 'root'])
  assert.deepEqual(who(mayManagePrototypes), ['admin', 'root'])
  assert.deepEqual(who(mayChangeMonthLimit), ['root'])
})

test('who may change what, about whom', () => {
  const people = Object.keys(ROLES).map((role, id) => ({ id, role }))
  const other = { id: 9, role: 'admin' }
  const all = ['role', 'budget', 'claude', 'signIn']
  const can = (by, person) => all.filter(what => mayChange(by, person, what))
  const [designer, manager, admin, root] = people
  for (const person of [...people, other]) for (const by of [undefined, designer, manager]) assert.deepEqual(can(by, person), [])
  for (const person of [designer, manager, other]) for (const by of [admin, root]) assert.deepEqual(can(by, person), all)
  for (const by of [admin, root]) assert.deepEqual(can(by, root), ['budget'])
  assert.deepEqual(can(admin, admin), ['budget', 'claude'])
  assert.deepEqual(can(other, admin), all)
  assert.equal(mayChange(root, admin, 'email'), false)
  assert.equal(mayChange(root, undefined, 'budget'), false)
})

test('what\'s kept that isn\'t as it should be gives no role, no budget, and nothing on', () => {
  assert.deepEqual(personFrom(kept), kept)
  for (const role of ['root', 'Admin', 'owner', null, undefined, 1, ['admin'], 'constructor']) assert.equal(personFrom({ ...kept, role }).role, 'designer', String(role))
  for (const budget of ['5', null, undefined, -1, 0.5, NaN, Infinity]) assert.equal(personFrom({ ...kept, budget }).budget, undefined, String(budget))
  for (const on of ['off', 'ON', '', null, undefined, 1, true]) assert.deepEqual([personFrom({ ...kept, claude: on }).claude, personFrom({ ...kept, signIn: on }).signIn], ['off', 'off'], String(on))
  assert.equal(personFrom(undefined, undefined), undefined)
  for (const limit of ['500', null, undefined, -1]) assert.equal(monthLimitFrom(limit), undefined)
  assert.equal(monthLimitFrom(0), 0)
})

test('the root admin is whoever has the address, whatever\'s kept of them, but for their budget; and without one, nobody is', () => {
  const off = { ...kept, role: 'manager', budget: 0, claude: 'off', signIn: 'off' }
  assert.deepEqual(personFrom(off, kept.email), { ...kept, budget: 0, role: 'root' })
  assert.equal(personFrom(kept, 'grace@dsit.gov.uk').role, 'designer')
  assert.equal(personFrom({ ...kept, email: undefined }, undefined).role, 'designer')
})

test('a change is read strictly', () => {
  assert.deepEqual(ROLES_TO_GIVE.map(role => readChange('role', role)), ROLES_TO_GIVE.map(value => ({ value })))
  for (const role of ['root', 'Admin', '', undefined, 'constructor']) assert.deepEqual(Object.keys(readChange('role', role)), ['error'])
  for (const [what, most] of [['budget', MAX_BUDGET], ['monthLimit', MAX_MONTH_LIMIT]]) {
    for (const value of [0, 1, most]) assert.deepEqual(readChange(what, String(value)), { value })
    for (const text of [String(most + 1), '-1', '1.5', '1e1', '$1', '1,000', '', undefined, 'Infinity']) assert.deepEqual(Object.keys(readChange(what, text)), ['error'], text)
  }
  for (const what of ['claude', 'signIn']) {
    for (const value of ['on', 'off']) assert.deepEqual(readChange(what, value), { value })
    for (const text of ['ON', 'true', '', undefined]) assert.deepEqual(Object.keys(readChange(what, text)), ['error'])
  }
})

test('an amount someone set is in whole dollars', () => {
  assert.deepEqual([0, 5, 1000, undefined].map(dollars), ['$0', '$5', '$1,000', 'not known'])
})
