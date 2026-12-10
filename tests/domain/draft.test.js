// A prototype's draft: how it's shown to an agent, and how it's changed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EDITS_A_MINUTE, MAX_LINES_SHOWN, MAX_LINE_SHOWN, fits, insertAfter, linesOf, numbered, readInsert, readRange, readReplace, replaceOnce, tooManyEdits } from '../../src/domain/draft.js'
import { MAX_BYTES } from '../../src/domain/prototype.js'

const query = text => new URLSearchParams(text)
const draft = '{\n  "title": "Hello",\n  "start": "home"\n}\n'

test('a draft\'s lines leave out the line break at the end', () => {
  assert.deepEqual(linesOf(draft), ['{', '  "title": "Hello",', '  "start": "home"', '}'])
  assert.deepEqual(linesOf('{}'), ['{}'])
  assert.deepEqual(linesOf(''), [])
  assert.deepEqual(linesOf('\n'), [''])
})

test('shows every line, numbered, as a tool that shows a file does', () => {
  assert.equal(numbered(draft, { from: 1, to: 4 }), '1\t{\n2\t  "title": "Hello",\n3\t  "start": "home"\n4\t}\n')
  assert.equal(numbered('', { from: 1, to: 0 }), 'The draft is empty.\n')
})

test('shows some of the lines, saying which, and how to see the next', () => {
  assert.equal(numbered(draft, { from: 2, to: 3 }), '2\t  "title": "Hello",\n3\t  "start": "home"\n\nThese are lines 2 to 3 of 4. Ask from=4 for the next.\n')
  assert.equal(numbered(draft, { from: 3, to: 4 }), '3\t  "start": "home"\n4\t}\n\nThese are lines 3 to 4 of 4.\n')
  const long = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join('\n')
  assert.match(numbered(long, { from: 9, to: 10 }), /^ 9\tline 9\n10\tline 10\n/)
})

test('cuts a line too long to show, saying how much more there is', () => {
  const line = 'a'.repeat(MAX_LINE_SHOWN + 1234)
  assert.equal(numbered(line, { from: 1, to: 1 }), `1\t${'a'.repeat(MAX_LINE_SHOWN)} [cut: 1,234 more characters]\n`)
  assert.equal(numbered('a'.repeat(MAX_LINE_SHOWN), { from: 1, to: 1 }), `1\t${'a'.repeat(MAX_LINE_SHOWN)}\n`)
})

test('reads which lines to show, every one by default, up to a limit', () => {
  assert.deepEqual(readRange(query(''), 4), { from: 1, to: 4 })
  assert.deepEqual(readRange(query('from=2'), 4), { from: 2, to: 4 })
  assert.deepEqual(readRange(query('from=2&to=3'), 4), { from: 2, to: 3 })
  assert.deepEqual(readRange(query('to=99'), 4), { from: 1, to: 4 })
  assert.deepEqual(readRange(query(''), 0), { from: 1, to: 0 })
  assert.deepEqual(readRange(query(''), MAX_LINES_SHOWN * 3), { from: 1, to: MAX_LINES_SHOWN })
  assert.deepEqual(readRange(query('from=1000'), MAX_LINES_SHOWN * 3), { from: 1000, to: 999 + MAX_LINES_SHOWN })
  assert.deepEqual(readRange(query(`from=1000&to=${MAX_LINES_SHOWN * 2}`), MAX_LINES_SHOWN * 3), { from: 1000, to: 999 + MAX_LINES_SHOWN })
})

test('refuses lines that aren\'t the draft\'s, in sentences an agent can act on', () => {
  assert.deepEqual(readRange(query('from=5'), 4), { errors: ['from must be a line of the draft, from 1 to 4'] })
  for (const asked of ['from=0', 'from=-1', 'from=1.5', 'from=', 'from=x']) {
    assert.deepEqual(readRange(query(asked), 4), { errors: ['from must be a line of the draft, from 1 to 4'] }, asked)
  }
  assert.deepEqual(readRange(query('from=3&to=2'), 4), { errors: ['to must be a line of the draft, no earlier than from'] })
  assert.deepEqual(readRange(query('lines=3'), 4), { errors: ['Ask with from and to, not "lines"'] })
})

test('replaces one exact piece of text, saying which lines hold it now', () => {
  assert.deepEqual(replaceOnce(draft, '"Hello"', '"Renew a passport"'), { text: draft.replace('"Hello"', '"Renew a passport"'), changed: { from: 2, to: 2 } })
  assert.deepEqual(replaceOnce(draft, '  "start": "home"\n', '  "start": "home",\n  "screens": {}\n'), { text: '{\n  "title": "Hello",\n  "start": "home",\n  "screens": {}\n}\n', changed: { from: 3, to: 4 } })
  assert.deepEqual(replaceOnce(draft, '  "title": "Hello",\n', ''), { text: '{\n  "start": "home"\n}\n', changed: { from: 2, to: 2 } })
})

test('puts in exactly the text it\'s given, never treating any of it as a pattern', () => {
  for (const replacement of ['$&', '$1', '$$', '$`', '${title}', '\\n']) {
    assert.equal(replaceOnce(draft, 'Hello', replacement).text, `{\n  "title": "${replacement}",\n  "start": "home"\n}\n`, replacement)
  }
  assert.equal(replaceOnce('a.c abc', 'a.c', 'x').text, 'x abc')
})

test('replaces only text that\'s there exactly once', () => {
  assert.deepEqual(replaceOnce(draft, '"hello"', 'x'), { errors: ['old isn\'t in the draft. View the draft again, and copy the text exactly, with its spaces and line breaks'] })
  assert.deepEqual(replaceOnce(draft, '"', 'x'), { errors: ['old is in the draft 8 times. Make it longer, with more of the text around it, so it\'s there once'] })
  assert.deepEqual(replaceOnce('aaa', 'aa', 'b'), { errors: ['old is in the draft 2 times. Make it longer, with more of the text around it, so it\'s there once'] })
})

test('reads a replacement, refusing anything else', () => {
  assert.deepEqual(readReplace({ old: 'a', new: '' }), { old: 'a', new: '' })
  assert.match(readReplace([]).errors[0], /^Send a JSON object, such as \{ "old": /)
  assert.match(readReplace(null).errors[0], /^Send a JSON object/)
  assert.deepEqual(readReplace({ old: 'a', new: 'b', at: 1 }), { errors: ['Send old and new, not "at"'] })
  assert.deepEqual(readReplace({ old: '', new: 1 }), { errors: ['old must be the text to replace, exactly as it is in the draft', 'new must be the text to put in its place, or "" to take it out'] })
  assert.deepEqual(readReplace({}), { errors: ['old must be the text to replace, exactly as it is in the draft', 'new must be the text to put in its place, or "" to take it out'] })
})

test('inserts lines after a line, or at the top, saying which lines they are', () => {
  assert.deepEqual(insertAfter(draft, 1, '  "id": "hello",'), { text: '{\n  "id": "hello",\n  "title": "Hello",\n  "start": "home"\n}\n', changed: { from: 2, to: 2 } })
  assert.deepEqual(insertAfter(draft, 0, 'a\nb\n'), { text: `a\nb\n${draft}`, changed: { from: 1, to: 2 } })
  assert.deepEqual(insertAfter(draft, 4, 'end'), { text: `${draft}end\n`, changed: { from: 5, to: 5 } })
  assert.deepEqual(insertAfter('{}', 1, 'x'), { text: '{}\nx', changed: { from: 2, to: 2 } })
  assert.deepEqual(insertAfter('', 0, 'x'), { text: 'x\n', changed: { from: 1, to: 1 } })
})

test('inserts only after a line the draft has', () => {
  assert.deepEqual(insertAfter(draft, 5, 'x'), { errors: ['after must be a line of the draft, from 0, for the top, to 4, its last'] })
})

test('reads an insertion, refusing anything else', () => {
  assert.deepEqual(readInsert({ after: 0, text: 'x' }), { after: 0, text: 'x' })
  assert.match(readInsert('x').errors[0], /^Send a JSON object, such as \{ "after": 12/)
  assert.deepEqual(readInsert({ after: 1, text: 'x', old: 'y' }), { errors: ['Send after and text, not "old"'] })
  for (const after of [-1, 1.5, '1', null, undefined]) {
    assert.deepEqual(readInsert({ after, text: 'x' }), { errors: ['after must be the number of the line to insert after, or 0 for the top'] }, String(after))
  }
  assert.deepEqual(readInsert({ after: 1, text: '' }), { errors: ['text must be the lines to insert'] })
})

test('a draft may be as big as a prototype, counted in bytes', () => {
  assert.equal(fits('a'.repeat(MAX_BYTES)), true)
  assert.equal(fits('a'.repeat(MAX_BYTES + 1)), false)
  assert.equal(fits('é'.repeat(MAX_BYTES / 2 + 1)), false)
})

test('a draft may be edited so many times a minute', () => {
  const now = '2026-12-10T12:01:00.000Z'
  const times = count => Array.from({ length: count }, () => '2026-12-10T12:00:30.000Z')
  assert.equal(tooManyEdits(times(EDITS_A_MINUTE - 1), now), false)
  assert.equal(tooManyEdits(times(EDITS_A_MINUTE), now), true)
  assert.equal(tooManyEdits(Array.from({ length: EDITS_A_MINUTE }, () => '2026-12-10T12:00:00.000Z'), now), false)
})
