// The guidance's examples, run: tests/guidance.test.js holds that each passes the
// checks, but the checks don't know where Back goes, or that a table that's
// looked up isn't named in `uses`. So these run them through the schema's own
// engine, as the viewer does, pressing what a person would.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { TABLES } from 'govuk-mobile-prototype-schema/src/domain/check.js'
import { back, change, press, showing, start, view } from 'govuk-mobile-prototype-schema/src/domain/journey.js'
import { examples, parse } from './helpers/examples.js'
import { ROOT } from './helpers/run.js'

const REFERENCES = `${ROOT}src/guidance/references`
const bank = Object.fromEntries(TABLES.map(name => [name, JSON.parse(readFileSync(`${ROOT}node_modules/govuk-mobile-prototype-schema/bank/${name}.json`, 'utf8'))]))
const from = file => examples(REFERENCES).filter(example => example.file.endsWith(`/${file}`))

/** Every component a screen shows, those inside others too. */
const all = components => components.flatMap(component => [component, ...all(component.children ?? [])])

/**
 * `prototype`, opened, with what a person can do on it: `press` what says
 * `words`, or `type` in, or choose, what's called `name`. `row` is what the
 * row that says `words` shows, and `errors` the screen's, by field.
 */
function open(prototype) {
  // Only the tables it names, as the viewer loads.
  const tables = Object.fromEntries(Object.keys(prototype.uses ?? {}).map(name => [name, bank[name]]))
  const journey = { prototype, tables }
  let state = start(prototype)
  const shown = () => all(view(journey, state).components)
  const saying = words => shown().find(({ text }) => text === words) ?? assert.fail(`nothing on ${showing(state)} says "${words}"`)
  return {
    showing: () => showing(state),
    row: words => saying(words).attributes.detail,
    errors: () => Object.fromEntries(shown().filter(({ error }) => error).map(({ name, error }) => [name, error])),
    type: (name, value) => { state = change(state, name, value) },
    back: () => { state = back(state) },
    press: words => {
      const { name, attributes, action } = saying(words)
      if (name !== undefined) state = change(state, name, attributes.value)
      if (action !== undefined) state = press(journey, state, action)
    },
    /** The screens Back goes to from here, one press after another. */
    behind: () => {
      const screens = []
      for (let at = state, to = back(at); to !== at; at = to, to = back(at)) screens.push(showing(to))
      return screens
    },
  }
}

const form = JSON.parse(from('questions.md').find(({ marked }) => marked === '').source)

/** The form, answered as far as "Check your answers", for `kind`. */
function answered(kind, prototype = form) {
  const person = open(prototype)
  if (person.showing() !== 'start') person.press('Plant a shrub')
  person.press('Continue')
  person.press(kind)
  person.press('Continue')
  if (kind === 'Hedge') { person.type('length', '12'); person.press('Continue') }
  person.type('height', '1.5')
  person.press('Continue')
  assert.equal(person.showing(), 'check')
  return person
}

test('in the guidance\'s form, Back from the answers goes to the last question, whichever answer is changed first', () => {
  const person = answered('Hedge')
  const before = ['height', 'hedge-length', 'kind', 'start']
  assert.deepEqual(person.behind(), before)

  // Each in turn, so an answer changed after another is tried too.
  for (const [row, change, shows] of [
    ['What you’re planting', () => person.press('Topiary'), 'Topiary'],
    ['Height', () => person.type('height', '2'), '2 metres'],
    ['What you’re planting', () => person.press('Hedge'), 'Hedge'],
    ['Length', () => person.type('length', '9'), '9 metres'],
  ]) {
    person.press(row)
    change()
    person.press('Continue')
    assert.equal(person.showing(), 'check', row)
    assert.equal(person.row(row), shows)
    assert.deepEqual(person.behind(), before, `after changing "${row}"`)
  }
})

test('in the guidance\'s form, a question asked only because of a change isn\'t left behind the answers', () => {
  const person = answered('Topiary')
  person.press('What you’re planting')
  person.press('Hedge')
  person.press('Continue')
  assert.equal(person.showing(), 'hedge-length')
  person.type('length', '9')
  person.press('Continue')
  assert.equal(person.showing(), 'check')
  assert.deepEqual(person.behind(), ['height', 'kind', 'start'])
})

test('the guidance\'s form ends where it started, and Back from there goes where it did before, wherever the form is put', () => {
  const home = { components: [{ type: 'button', text: 'Plant a shrub', action: { go: 'start' } }] }
  for (const [prototype, behind] of [[form, []], [{ ...form, start: 'home', screens: { home, ...form.screens } }, ['home']]]) {
    const person = answered('Hedge', prototype)
    person.press('Register shrub')
    assert.equal(person.showing(), 'done')
    const bar = prototype.screens.done.components.find(({ type }) => type === 'nav-bar')
    assert.notEqual(bar?.attributes?.back, true, 'the end has no back button, to go back into what was sent')
    person.press('Done')
    assert.equal(person.showing(), 'start')
    assert.deepEqual(person.behind(), behind)
  }
})

/** The guidance's date question, from patterns.md, with what data.md says to add to show it in words. */
function dateQuestion() {
  const fields = from('patterns.md').map(({ source }) => parse(source)).find(pieces => Array.isArray(pieces) && pieces.some(({ name }) => name === 'birth-day'))
  const pieces = from('data.md').filter(({ source }) => /typed-(day|month)/.test(source)).map(({ source }) => parse(source))
  const { uses, derived } = pieces.find(piece => piece.derived) ?? assert.fail('data.md doesn\'t show a typed date in words')
  const { next } = pieces.find(piece => piece.next)
  const row = pieces.find(piece => piece.type === 'grouped-list-row')
  const submit = { type: 'button', attributes: { type: 'submit' }, text: 'Continue', action: 'submit' }
  return {
    version: '0', id: 'birth', title: 'Birth', start: 'birth', uses, derived,
    screens: { birth: { next, components: [...fields, submit] }, [next.at(-1).go]: { components: [{ type: 'grouped-list', children: [row] }] } },
  }
}

test('a date typed as the guidance asks for it is shown in words', () => {
  for (const [typed, words] of [
    [['19', '11', '2027'], '19 November 2027'],
    [['03', '03', '1980'], '3 March 1980'],
    [[' 1 ', 'sept', '1980'], '1 September 1980'],
    // As the guidance says: nothing here can tell that this isn't a date.
    [['31', '2', '1980'], '31 February 1980'],
  ]) {
    const person = open(dateQuestion())
    ;['birth-day', 'birth-month', 'birth-year'].forEach((name, at) => person.type(name, typed[at]))
    person.press('Continue')
    assert.deepEqual(person.errors(), {}, typed.join(' '))
    assert.equal(person.row('Date of birth'), words)
  }
})

test('a day or a month that isn\'t one is refused, against its own field', () => {
  for (const [typed, field] of [[['32', '11', '1980'], 'birth-day'], [['19', '13', '1980'], 'birth-month'], [['19', 'Movember', '1980'], 'birth-month']]) {
    const person = open(dateQuestion())
    ;['birth-day', 'birth-month', 'birth-year'].forEach((name, at) => person.type(name, typed[at]))
    person.press('Continue')
    assert.deepEqual(person.errors(), { [field]: 'Date of birth must be a real date' }, typed.join(' '))
  }
})
