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
  const started = performance.now()
  for (const hostile of [`**${'a '.repeat(10_000)}`, '`` a '.repeat(5000), `**${'a '.repeat(5000)}**`, `\`\`\`${'x'.repeat(3000)}\n${'y\n'.repeat(5000)}`]) {
    for (const piece of pieces(hostile, 2000)) assert.ok(piece.length <= 2000)
  }
  assert.ok(performance.now() - started < 5000, `it took ${performance.now() - started}ms`)
})
