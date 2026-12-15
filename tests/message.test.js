// What a message on the Build page says, in pieces to draw: paragraphs,
// line breaks and links.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { paragraphsOf } from '../viewer/message.js'

test('plain text is one paragraph of text', () => {
  assert.deepEqual(paragraphsOf('Done. Have a look'), [[{ text: 'Done. Have a look' }]])
})

test('a blank line starts a new paragraph, and a single line break stays in its text', () => {
  assert.deepEqual(paragraphsOf('I changed two things:\n- the heading\n- the button\n\nHave a look'), [
    [{ text: 'I changed two things:\n- the heading\n- the button' }],
    [{ text: 'Have a look' }],
  ])
})

test('several blank lines, spaces on them, and Windows line endings are one break between paragraphs', () => {
  assert.deepEqual(paragraphsOf('\n\nOne\r\n  \r\n\n\nTwo\n\n'), [[{ text: 'One' }], [{ text: 'Two' }]])
})

test('an address is a link, between the text around it', () => {
  assert.deepEqual(paragraphsOf('See https://www.gov.uk/browse/driving for more'), [[
    { text: 'See ' },
    { link: 'https://www.gov.uk/browse/driving' },
    { text: ' for more' },
  ]])
})

test('punctuation after an address is not part of it', () => {
  assert.deepEqual(paragraphsOf('It is at http://127.0.0.1:8002/build/p1.'), [[
    { text: 'It is at ' },
    { link: 'http://127.0.0.1:8002/build/p1' },
    { text: '.' },
  ]])
  assert.deepEqual(paragraphsOf('(see https://example.com/a?b=c), then "https://example.com/d"!'), [[
    { text: '(see ' },
    { link: 'https://example.com/a?b=c' },
    { text: '), then "' },
    { link: 'https://example.com/d' },
    { text: '"!' },
  ]])
})

test('a bracket the address opened is part of it', () => {
  assert.deepEqual(paragraphsOf('https://en.wikipedia.org/wiki/Bus_(computing)'), [[
    { link: 'https://en.wikipedia.org/wiki/Bus_(computing)' },
  ]])
})

test('only http and https addresses are links', () => {
  for (const text of ['javascript:alert(1)', 'data:text/html,hi', 'file:///etc/passwd', 'www.gov.uk', 'ftp://example.com']) {
    assert.deepEqual(paragraphsOf(text), [[{ text }]], text)
  }
})

test('HTML stays text', () => {
  assert.deepEqual(paragraphsOf('<a href="https://example.com">here</a>'), [[
    { text: '<a href="' },
    { link: 'https://example.com' },
    { text: '">here</a>' },
  ]])
})

test('nothing but spaces is nothing', () => {
  assert.deepEqual(paragraphsOf(' \n \n'), [])
})
