// What an agent's message on the Build page says, in Markdown, in blocks to
// draw: the few kinds of Markdown it takes, everything else as the text it
// is, and nothing slow, whatever a message holds.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { MAX_MESSAGE } from '../src/domain/conversation.js'
import { blocksOf } from '../viewer/message.js'

const paragraph = (...pieces) => ({ paragraph: pieces })
/** Checks each of these messages is drawn as itself, as one paragraph of text. */
const staysText = messages => {
  for (const text of messages) assert.deepEqual(blocksOf(text), [paragraph({ text })], text)
}

test('text without Markdown is as it is: paragraphs, line breaks and addresses', () => {
  assert.deepEqual(blocksOf('Done.\nHave a look\r\n\r\nIt\'s at https://www.gov.uk/a_b_c.'), [
    paragraph({ text: 'Done.\nHave a look' }),
    paragraph({ text: 'It\'s at ' }, { link: 'https://www.gov.uk/a_b_c' }, { text: '.' }),
  ])
  assert.deepEqual(blocksOf(' \n \n'), [])
})

test('bold, italic, both, and inline code', () => {
  assert.deepEqual(blocksOf('I made **Home** *much* shorter, ***really***, in `"text"`'), [paragraph(
    { text: 'I made ' }, { text: 'Home', bold: true }, { text: ' ' }, { text: 'much', italic: true }, { text: ' shorter, ' },
    { text: 'really', bold: true, italic: true }, { text: ', in ' }, { code: '"text"' },
  )])
  assert.deepEqual(blocksOf('__Home__ and _much_'), [paragraph({ text: 'Home', bold: true }, { text: ' and ' }, { text: 'much', italic: true })])
  // One in another, and code in bold.
  assert.deepEqual(blocksOf('**a *b* `c`**'), [paragraph({ text: 'a ', bold: true }, { text: 'b', bold: true, italic: true }, { text: ' ', bold: true }, { code: 'c', bold: true })])
  assert.deepEqual(blocksOf('**one\ntwo**'), [paragraph({ text: 'one\ntwo', bold: true })])
  assert.deepEqual(blocksOf('**a*b**'), [paragraph({ text: 'a*b', bold: true })])
  assert.deepEqual(blocksOf('``a ` b``'), [paragraph({ code: 'a ` b' })])
})

test('stars, underscores and backticks that aren\'t Markdown are text', () => {
  staysText(['2 * 3 * 4', 'choose_a_date and first_name_', '*.js', 'a ** b', '**not closed', 'one ` backtick', '#1 and #hashtag', '`a`` b'])
  assert.deepEqual(blocksOf('\\*not italic\\* and `\\*`'), [paragraph({ text: '*not italic* and ' }, { code: '\\*' })])
})

test('headings, whatever their level', () => {
  assert.deepEqual(blocksOf('# One\nText\n### **Two** ###\n####### Seven'), [
    { heading: [{ text: 'One' }] }, paragraph({ text: 'Text' }), { heading: [{ text: 'Two', bold: true }] }, paragraph({ text: '####### Seven' }),
  ])
})

test('bulleted lists, straight after a paragraph, with or without blank lines between', () => {
  const items = [[paragraph({ text: 'the heading' })], [paragraph({ text: 'the ' }, { text: 'button', bold: true })]]
  for (const marker of ['-', '*', '+']) {
    for (const between of ['\n', '\n\n']) {
      assert.deepEqual(blocksOf(`I changed:\n${marker} the heading${between}${marker} the **button**\n\nHave a look`), [
        paragraph({ text: 'I changed:' }), { list: items }, paragraph({ text: 'Have a look' }),
      ])
    }
  }
  // A line that isn't in the list ends it.
  assert.deepEqual(blocksOf('- one\nHave a look'), [{ list: [[paragraph({ text: 'one' })]] }, paragraph({ text: 'Have a look' })])
})

test('numbered lists, from the number they start at, and never a year', () => {
  assert.deepEqual(blocksOf('1. One\n2. Two'), [{ list: [[paragraph({ text: 'One' })], [paragraph({ text: 'Two' })]], start: 1 }])
  assert.deepEqual(blocksOf('3) Three'), [{ list: [[paragraph({ text: 'Three' })]], start: 3 }])
  staysText(['2026. That was the year', 'It was in\n12. Or later'])
})

test('a list in a list, and more than a line in an item', () => {
  assert.deepEqual(blocksOf('1. **Home**\n  - a row\n   - another\n\n   More of it\n\n2. Next'), [{ start: 1, list: [
    [paragraph({ text: 'Home', bold: true }), { list: [[paragraph({ text: 'a row' })], [paragraph({ text: 'another' })]] }, paragraph({ text: 'More of it' })],
    [paragraph({ text: 'Next' })],
  ] }])
  assert.deepEqual(blocksOf('- See:\n  ```json\n  {\n    "a": 1\n  }\n  ```\n- Next'), [{ list: [
    [paragraph({ text: 'See:' }), { code: '{\n  "a": 1\n}' }],
    [paragraph({ text: 'Next' })],
  ] }])
})

test('code blocks keep what\'s in them as it is, closed or not', () => {
  const code = '{ "text": "**Home**" }\n\n# not a heading\n- <b>'
  assert.deepEqual(blocksOf(`Here:\n\`\`\`json\n${code}\n\`\`\`\nDone`), [paragraph({ text: 'Here:' }), { code }, paragraph({ text: 'Done' })])
  assert.deepEqual(blocksOf(`\`\`\`\n${code}`), [{ code }])
  assert.deepEqual(blocksOf('````\n```\n````'), [{ code: '```' }])
  // Never drawn as nothing.
  assert.deepEqual(blocksOf('```'), [paragraph({ text: '```' })])
})

test('a link with words of its own says where it goes', () => {
  assert.deepEqual(blocksOf('See [the **guide**](https://www.gov.uk/guide "Guide"), or [it](<https://www.gov.uk/a_(b)>).'), [paragraph(
    { text: 'See ' }, { link: 'https://www.gov.uk/guide', words: [{ text: 'the ' }, { text: 'guide', bold: true }] },
    { text: ', or ' }, { link: 'https://www.gov.uk/a_(b)', words: [{ text: 'it' }] }, { text: '.' },
  )])
  // Words that are another address are only words.
  assert.deepEqual(blocksOf('[https://www.gov.uk](https://example.com/x)'), [paragraph({ link: 'https://example.com/x', words: [{ text: 'https://www.gov.uk' }] })])
  // An address that looks like another is given as the browser will take it.
  assert.deepEqual(blocksOf('[here](https://www.gοv.uk/)'), [paragraph({ link: 'https://www.xn--gv-jbc.uk/', words: [{ text: 'here' }] })])
  // With no words but its address, it's the address alone.
  for (const text of ['[https://example.com/x](https://example.com/x)', '<https://example.com/x>', '[](https://example.com/x)']) {
    assert.deepEqual(blocksOf(text), [paragraph({ link: 'https://example.com/x' })], text)
  }
  assert.deepEqual(blocksOf('**[a](https://example.com/)**, **https://example.com/b**'), [paragraph(
    { link: 'https://example.com/', words: [{ text: 'a' }], bold: true }, { text: ', ' }, { link: 'https://example.com/b', bold: true },
  )])
})

test('only http and https addresses are links, and never one with a name before its site', () => {
  staysText(['[a](javascript:alert(1))', '[a](JavaScript:alert)', '[a](data:text/html,hi)', '[a](/account/)', '[a](//example.com)', '[a](www.gov.uk)', '[a](https://)', '[a](mailto:a@example.com)', '<javascript:alert(1)>', '[a] (b)', '[a]'])
  const named = blocksOf('[a](https://www.gov.uk@example.com/)')
  assert.ok(named[0].paragraph.every(({ words }) => words === undefined), 'its words hide where it goes')
})

test('an image is text, with its address a link, so nothing\'s loaded', () => {
  assert.deepEqual(blocksOf('![A **cat**](https://example.com/cat.png)'), [paragraph(
    { text: '![A ' }, { text: 'cat', bold: true }, { text: '](' }, { link: 'https://example.com/cat.png' }, { text: ')' },
  )])
  assert.deepEqual(blocksOf('[![a](b.png)](https://example.com/)'), [paragraph({ link: 'https://example.com/', words: [{ text: '![a](b.png)' }] })])
})

test('HTML, tables, quotes, rules and tasks are the text they are', () => {
  staysText(['<b>bold</b> <img src=x onerror=alert(1)> <!-- hidden --> &amp;', '| a | b |\n|---|---|\n| 1 | 2 |', '> quoted', '---', '* * *', '~~gone~~', 'Heading\n===', '    indented'])
  assert.deepEqual(blocksOf('- [x] done'), [{ list: [[paragraph({ text: '[x] done' })]] }])
})

test('lists in lists stop after four, and the rest is text', () => {
  const depth = blocks => Math.max(0, ...blocks.map(({ list }) => list ? 1 + Math.max(...list.map(depth)) : 0))
  const deep = blocksOf(`${'- '.repeat(900)}end`)
  assert.equal(depth(deep), 4)
  assert.ok(JSON.stringify(deep).includes('- - end'))
  assert.equal(depth(blocksOf(Array.from({ length: 40 }, (_, level) => `${'  '.repeat(level)}- a`).join('\n'))), 4)
})

test('nothing in a message is slow to draw, whatever it holds', () => {
  const pairs = ['*', '_', '**', '***', '`', '[', ']', '![', '](', '[](', '<', '(', ')', '\\', '# ', ' #', '- ', '1. ', '\n', ' ', '\t', 'a', '```', '\n```\n', 'https://', 'https://a.b/(', '[a](https://a.b', '"', ')*', '*a ', ' a*', '_a*', '👋']
  let slowest = { took: 0 }
  for (const one of pairs) {
    for (const other of pairs) {
      for (const start of ['', '[a](https://a.b/', '# ', '- ']) {
        const text = start + (one + other).repeat(MAX_MESSAGE).slice(0, MAX_MESSAGE - start.length)
        // The processor's time, not the clock's, as other tests run beside this.
        const started = process.cpuUsage()
        blocksOf(text)
        const took = process.cpuUsage(started).user / 1000
        if (took > slowest.took) slowest = { took, text: text.slice(0, 40) }
      }
    }
  }
  assert.ok(slowest.took < 500, `${JSON.stringify(slowest.text)} took ${slowest.took}ms`)
})
