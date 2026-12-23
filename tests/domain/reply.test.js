// A long reply from the built-in agent, split into messages: each no longer
// than a message may be, with nothing lost, and its Markdown whole.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pieces } from '../../src/domain/reply.js'
import { blocksOf } from '../../viewer/message.js'

test('a reply is split at the end of a line, or a word, and never too long', () => {
  assert.deepEqual(pieces('  Short  ', 10), ['Short'])
  assert.deepEqual(pieces('', 10), [])
  assert.deepEqual(pieces(' \n ', 10), [])
  assert.deepEqual(pieces('exactly 10', 10), ['exactly 10'])
  assert.deepEqual(pieces('one two three', 10), ['one two', 'three'])
  assert.deepEqual(pieces('one two\nx y z', 10), ['one two', 'x y z'])
  // Nowhere good to split it.
  assert.deepEqual(pieces('a bcdefghijklmn', 10), ['a bcdefghi', 'jklmn'])
  assert.deepEqual(pieces('👋'.repeat(8), 5), ['👋👋', '👋👋', '👋👋', '👋👋'])
})

test('it\'s split between paragraphs if it can be, even with a line ending later', () => {
  assert.deepEqual(pieces('one two three\n\nfour\nfive six', 20), ['one two three', 'four\nfive six'])
})

test('a code block that\'s split is closed, and opened again', () => {
  const split = pieces(`Here:\n\`\`\`json\n${'{ "a": 1 }\n'.repeat(12)}\`\`\`\nDone`, 80)
  assert.ok(split.length > 2)
  for (const piece of split) assert.ok(piece.length <= 80, piece)
  const code = split.flatMap(blocksOf).filter(block => block.code !== undefined).map(block => block.code)
  assert.equal(code.join('\n'), '{ "a": 1 }\n'.repeat(12).trim())
  assert.deepEqual(blocksOf(split.at(-1)).at(-1), { paragraph: [{ text: 'Done' }] })
})

test('it\'s never split in the middle of bold, code, or a link', () => {
  for (const marked of ['**three four five**', '*three four five*', '`three four five`', '[three four five](https://example.com/)']) {
    assert.deepEqual(pieces(`one two ${marked} six`, marked.length + 6).map(piece => piece.trim())[0], 'one two', marked)
  }
  // Nor an address, or a character that's two.
  assert.deepEqual(pieces('See https://www.gov.uk/example', 28), ['See', 'https://www.gov.uk/example'])
  assert.deepEqual(pieces(`\`\`\`\n${'x'.repeat(40)}\n\`\`\``, 30).flatMap(blocksOf).map(({ code }) => code).join(''), 'x'.repeat(40))
})

test('a list that\'s split goes on from its number, with the lists in it as they were', () => {
  const split = pieces('1. One\n2. Two\n3. Three\n4. Four', 16)
  assert.deepEqual(split, ['1. One\n2. Two', '3. Three\n4. Four'])
  assert.deepEqual(blocksOf(split[1])[0].start, 3)
  // The rest of a list in a list moves out together, so none is in another.
  assert.deepEqual(pieces('- a\n  - bbbbbbbb\n  - cccccccc\n  - dddddddd\n- e', 25), ['- a\n  - bbbbbbbb', '- cccccccc\n- dddddddd\n- e'])
})

test('nothing is lost, whatever the reply holds, and it\'s not slow', () => {
  const plain = value => Array.isArray(value) ? value.map(plain).join('') : typeof value === 'object' ? Object.entries(value).filter(([key]) => key !== 'start' && key !== 'link').map(([, inner]) => plain(inner)).join('') : typeof value === 'string' ? value : ''
  const squashed = text => plain(blocksOf(text)).replace(/\s/g, '')
  const part = n => `## Part ${n}\n\nI changed **the heading** on *Home*, in \`"text"\`, as [the guide](https://example.com/${n}) says.\n\n1. First **thing**\n   - inside it\n2. Second\n\n\`\`\`json\n{ "part": ${n} }\n\n{ "more": true }\n\`\`\``
  const reply = Array.from({ length: 60 }, (_, n) => part(n)).join('\n\n')
  for (const most of [150, 333, 2000]) {
    const split = pieces(reply, most)
    for (const piece of split) assert.ok(piece.length <= most)
    assert.equal(split.map(squashed).join(''), squashed(reply), `split at ${most}`)
  }
  const started = process.cpuUsage()
  for (const hostile of [`**${'a '.repeat(10_000)}`, '`` a '.repeat(5000), `**${'a '.repeat(5000)}**`, `\`\`\`${'x'.repeat(3000)}\n${'y\n'.repeat(5000)}`]) {
    for (const piece of pieces(hostile, 2000)) assert.ok(piece.length <= 2000)
  }
  const { user } = process.cpuUsage(started)
  assert.ok(user < 5_000_000, `it took ${user / 1000}ms`)
})

test('an indented list is split between its items, and stays the list it was', () => {
  // As far in as each other, so none is in another, before it's split or after.
  assert.deepEqual(pieces('  - a\n  - b', 100), ['- a\n- b'])
  const split = pieces('  - item\n'.repeat(100), 100)
  assert.deepEqual(split, Array.from({ length: split.length }, (_, n) => Array(n < split.length - 1 ? 14 : 100 - 14 * (split.length - 1)).fill('- item').join('\n')))
  // The same, in a list that isn't.
  const inside = pieces(`- top\n${'  - item\n'.repeat(100)}- end`, 100).flatMap(blocksOf)
  assert.equal(JSON.stringify(inside).match(/"item"/g).length, 100)
  assert.ok(inside.every(({ list }) => list), 'something in the list was drawn as text')
})

test('a long reply is split as quickly, whatever it holds', () => {
  const long = 'a '.repeat(1500)
  const shapes = {
    'an indented list': '  - a\n',
    'nested numbered lists': '1. One\n   1. Two\n      1. Three\n',
    'indented numbered lists': '   1. One\n      - Two\n',
    'lists with code blocks in': '- a\n  ```json\n  { "a": 1 }\n  ```\n',
    'indented code blocks': '  ```\n  code here\n  ```\n',
    'one indented code block': `  \`\`\`\n${'  { "a": 1 }\n'.repeat(5000)}`,
    'lists four deep, and more': '- a\n  - b\n    - c\n      - d\n        - e\n',
    'bold longer than a message': `**${long}**\n`,
    'a link longer than a message': `[${long}](https://example.com/)\n`,
    'code longer than a message': `\`${long}\`\n`,
    'backticks': '\\```',
    'stars and underscores': '(_a*',
    // Drawn as it is only if it's cut near its start, each time.
    'headings in headings': '# # ',
    'lists in lists on a line': '- 1. ',
  }
  for (const [what, shape] of Object.entries(shapes)) {
    const reply = shape.repeat(Math.ceil(48_000 / shape.length)).slice(0, 48_000)
    // The processor's time, not the clock's, as other tests run beside this.
    const started = process.cpuUsage()
    const split = pieces(reply, 2000)
    const { user } = process.cpuUsage(started)
    // Up to 13 seconds, before it was bounded. At most a fifth of one, now.
    assert.ok(user < 3_000_000, `${what} took ${user / 1000}ms`)
    for (const piece of split) assert.ok(piece.length <= 2000, what)
    assert.ok(split.length < 100, `${what} came in ${split.length} pieces`)
  }
})
