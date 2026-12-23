/**
 * What a message on the Build page says, in pieces to draw.
 *
 * The designer's messages are plain text, `paragraphsOf`: paragraphs, split
 * at blank lines, and in each, its text and its links. A paragraph keeps its
 * own line breaks, in its text. A link is an address that starts with
 * http:// or https://, written out. Punctuation after it, such as the full
 * stop ending a sentence, or a bracket closing around it, isn't part of it.
 *
 * An agent's messages can have a little Markdown, `blocksOf`, as agents
 * write it whatever they're told: paragraphs, headings, bulleted and numbered
 * lists, code blocks, bold, italics, code and links. That's all there is.
 * Anything else, such as a table, a quote, a rule, an image or HTML, is the
 * text it's written as. It follows CommonMark, but for these, which suit a
 * conversation: a line break is kept, as in the designer's messages, a line
 * that isn't in a list ends it, and a number over three digits, such as a
 * year, doesn't start one.
 *
 * Nothing here is HTML: the Build page draws each piece as text, or as a
 * link to that address, so whatever a message says is never run. It's read
 * with patterns that don't backtrack far, lists stop at four deep, and bold
 * and italics are marks on each piece, not one in another, so no message is
 * slow to draw.
 *
 * The server uses it too, to split a long reply without breaking what's in
 * it (src/domain/reply.js).
 */

const ADDRESS = /https?:\/\/[^\s<>"]+/g
// Punctuation that ends a sentence or a phrase, rather than an address.
const TRAILING = /[.,;:!?'"*_`\]}>]$/

/** The address that starts `found`, without what comes after it. */
function trimmed(found) {
  let address = found
  for (;;) {
    if (TRAILING.test(address)) address = address.slice(0, -1)
    // A closing bracket is the address's only if it opened one.
    else if (address.endsWith(')') && address.split('(').length < address.split(')').length) address = address.slice(0, -1)
    else return address
  }
}

/** The pieces of a paragraph: `{ text }` and `{ link }`, in order. */
function piecesOf(paragraph) {
  const pieces = []
  let from = 0
  for (const match of paragraph.matchAll(ADDRESS)) {
    const address = trimmed(match[0])
    if (!URL.canParse(address)) continue
    if (match.index > from) pieces.push({ text: paragraph.slice(from, match.index) })
    pieces.push({ link: address })
    from = match.index + address.length
  }
  if (from < paragraph.length) pieces.push({ text: paragraph.slice(from) })
  return pieces
}

/** The paragraphs of `text`, each a list of pieces: `{ text }` and `{ link }`. */
export function paragraphsOf(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map(paragraph => paragraph.replace(/^\n+|\n+$/g, ''))
    .filter(paragraph => paragraph.trim() !== '')
    .map(piecesOf)
}

/** How many lists may be in one another. Any deeper is text. */
const MOST_LISTS = 4

const BLANK = /^\s*$/
const HEADING = /^ {0,3}#{1,6} +(\S.*)$/
const FENCE = /^( *)(`{3,})[^`]*$/
const ITEM = /^( *)(?:[-*+]|(\d{1,3})[.)]) +(?=\S)/
/** A rule, such as * * *, which isn't a list of lists. */
const RULE = /^ *([-*])(?: *\1){2,} *$/

const indentOf = line => line.length - line.trimStart().length

/** The item a line starts in a list: how far in it is, how far in what it says is, that, and its number, if it has one. Or undefined. */
function itemOf(line) {
  const found = line === undefined || RULE.test(line) ? null : ITEM.exec(line)
  return found ? { indent: found[1].length, offset: found[0].length, number: found[2], says: line.slice(found[0].length) } : undefined
}

/** Whether `line` closes the code block that `fence`, its backticks, opened. */
const closes = (line, fence) => /^ *`+ *$/.test(line) && line.trim().length >= fence.length

/** The first line from `at` that isn't blank: its number, or how many there are. */
function skipBlank(lines, at) {
  while (at < lines.length && BLANK.test(lines[at])) at++
  return at
}

/** The lines of a message, each starting with spaces, not tabs. */
const linesOf = text => text.replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/^[ \t]+/, space => space.replaceAll('\t', '    ')))

/**
 * The blocks of an agent's message, `text`, in order, each one of:
 *
 * - `{ paragraph }` or `{ heading }`, a list of pieces. Its level isn't kept
 * - `{ code }`, a code block's text
 * - `{ list, start }`, a list of items, each a list of blocks, and the number
 *   it starts at, only if it's numbered
 *
 * A piece is `{ text }`, `{ code }` or `{ link }`, an address, which has
 * `words`, more pieces, if it has any that aren't its address. Each may be
 * `bold`, `italic`, or both.
 */
export function blocksOf(text) {
  return blocksIn(linesOf(text), 0)
}

function blocksIn(lines, lists) {
  const blocks = []
  let paragraph = []
  const endParagraph = () => {
    if (paragraph.length > 0) blocks.push({ paragraph: inline(paragraph.join('\n')) })
    paragraph = []
  }
  for (let at = 0; at < lines.length;) {
    const line = lines[at]
    const heading = HEADING.exec(line)
    const fence = FENCE.exec(line)
    const item = lists < MOST_LISTS ? itemOf(line) : undefined
    if (BLANK.test(line)) {
      endParagraph()
      at++
    } else if (heading) {
      endParagraph()
      blocks.push({ heading: inline(heading[1].trimEnd().replace(/ #+$/, '')) })
      at++
    } else if (fence) {
      let end = at + 1
      while (end < lines.length && !closes(lines[end], fence[2])) end++
      // As far in as the line that opened it is, it's not part of the code.
      const code = lines.slice(at + 1, end).map(inside => inside.slice(Math.min(indentOf(inside), fence[1].length)))
      endParagraph()
      // One with nothing in it is text, so a message is never drawn as nothing.
      if (code.every(inside => BLANK.test(inside))) blocks.push({ paragraph: [{ text: lines.slice(at, end + 1).join('\n').trimEnd() }] })
      else blocks.push({ code: code.join('\n').trimEnd() })
      at = end + 1
    } else if (item && (paragraph.length === 0 || item.number === undefined || Number(item.number) === 1)) {
      endParagraph()
      const list = listFrom(lines, at, item, lists)
      blocks.push(list.block)
      at = list.end
    } else {
      paragraph.push(line)
      at++
    }
  }
  endParagraph()
  return blocks
}

/** The list whose first item, `first`, is the line `at`: `{ block, end }`, `end` being the line after it. */
function listFrom(lines, at, first, lists) {
  const items = []
  for (let item = first; item && (item.number === undefined) === (first.number === undefined);) {
    const own = [item.says]
    at++
    // Its other lines are further in than it is, with any blank ones between.
    for (;;) {
      const next = skipBlank(lines, at)
      if (next === lines.length || indentOf(lines[next]) < item.indent + 2) break
      for (; at <= next; at++) own.push(lines[at].slice(Math.min(indentOf(lines[at]), item.offset)))
    }
    items.push(blocksIn(own, lists + 1))
    const next = skipBlank(lines, at)
    item = itemOf(lines[next])
    if (item) at = next
  }
  return { block: { list: items, ...(first.number === undefined ? {} : { start: Number(first.number) }) }, end: at }
}

/** The line that opened a code block `text` ends in the middle of, or undefined. */
export function openFence(text) {
  let open
  for (const line of linesOf(text)) {
    const fence = FENCE.exec(line)
    if (open === undefined) open = fence ? { line, fence: fence[2] } : undefined
    else if (closes(line, open.fence)) open = undefined
  }
  return open?.line
}

// What inline Markdown is made of. Each is looked for at one place, `y`.
const PLAIN = /[^\\`*_[\]!<h]+/y
const TICKS = /`+/y
const MARKS = /\*+|_+/y
const ESCAPED = /\\([!-/:-@[-`{-~])/y
const POINTED = /<(https?:\/\/[^\s<>]+)>/y
/** As ADDRESS is, but ending where Markdown around it goes on. */
const BARE = /https?:\/\/[^\s<>"`[\]\\]+/y
/** After a link's words: its address, with a pair of brackets in it at most, and any title. */
const TARGET = /\((?:<([^\s<>]+)>|([^\s()<>]+(?:\([^\s()<>]*\)[^\s()<>]*)*))(?: +"[^"\n]*")?\)/y

const match = (pattern, text, index) => {
  pattern.lastIndex = index
  return pattern.exec(text)
}

/** The pieces of a paragraph or a heading in Markdown. */
function inline(text) {
  // Pieces, and the stars and underscores between them, `{ mark }`.
  const parts = []
  // How many backticks have been looked for, and aren't there again.
  const unclosed = new Set()
  // The square brackets open: where each is in `parts`, and whether it's an image's.
  let open = []
  const add = words => {
    const last = parts.at(-1)
    if (last?.text !== undefined && !last.bracket) last.text += words
    else parts.push({ text: words })
  }
  for (let index = 0; index < text.length;) {
    const character = text[index]
    let found
    if ((found = match(PLAIN, text, index))) add(found[0])
    else if ((found = match(ESCAPED, text, index))) add(found[1])
    else if ((found = match(TICKS, text, index))) {
      const count = found[0].length
      const end = unclosed.has(count) ? undefined : closingTicks(text, index + count, count)
      if (end === undefined) {
        unclosed.add(count)
        add(found[0])
      } else {
        const code = text.slice(index + found[0].length, end).replaceAll('\n', ' ')
        // A space at each end is only there to keep backticks in it apart.
        parts.push({ code: /^ .*\S.* $/.test(code) ? code.slice(1, -1) : code })
        index = end
      }
    } else if ((found = match(MARKS, text, index))) {
      parts.push({ mark: found[0][0], ...flanks(found[0][0], text[index - 1], text[index + found[0].length]), size: found[0].length, left: found[0].length })
    } else if ((found = match(POINTED, text, index)) && httpAddress(found[1])) parts.push({ link: found[1] })
    else if ((found = match(BARE, text, index)) && URL.canParse(trimmed(found[0]))) {
      found = [trimmed(found[0])]
      parts.push({ link: found[0] })
    } else if (character === '[' || text.startsWith('![', index)) {
      found = [character === '[' ? '[' : '![']
      open.push({ from: parts.length, image: character === '!' })
      parts.push({ text: found[0], bracket: true })
    } else {
      found = [character]
      const opened = character === ']' ? open.pop() : undefined
      const target = opened && !opened.image ? match(TARGET, text, index + 1) : null
      const address = target ? httpAddress(target[1] ?? target[2]) : undefined
      if (address) {
        const words = styled(parts.splice(opened.from).slice(1).map(part => part.link === undefined ? part : { text: part.link }))
        const written = target[1] ?? target[2]
        // An address given itself as words is just the address.
        const own = words.map(piece => piece.text ?? piece.code).join('')
        parts.push(own.trim() === '' || own === written ? { link: written } : { link: address, words })
        // There's never a link in a link.
        open = []
        found = [character + target[0]]
      } else add(character)
    }
    index += found[0].length
  }
  return styled(parts)
}

/** Where the `count` backticks that close code are in `text`, after `from`, or undefined. */
function closingTicks(text, from, count) {
  for (let index = text.indexOf('`', from); index !== -1;) {
    const { length } = match(TICKS, text, index)[0]
    if (length === count) return index
    index = text.indexOf('`', index + length)
  }
  return undefined
}

/**
 * `written`, as a browser takes it, if it's an http or https address that
 * can be a link with words of its own, or undefined. One with a name before
 * its site, as in https://www.gov.uk@example.com, only hides where it goes.
 */
function httpAddress(written) {
  const url = /^https?:\/\//i.test(written) && URL.canParse(written) ? new URL(written) : undefined
  return url && url.username === '' && url.password === '' ? url.href : undefined
}

/**
 * Whether stars or underscores can start bold or italics, or end them, by
 * what's either side, as CommonMark has it: so 2 * 3 and first_name are text.
 */
function flanks(mark, before = ' ', after = ' ') {
  const space = /\s/
  const punctuation = /[\p{P}\p{S}]/u
  const starts = !space.test(after) && (!punctuation.test(after) || space.test(before) || punctuation.test(before))
  const ends = !space.test(before) && (!punctuation.test(before) || space.test(after) || punctuation.test(after))
  if (mark === '*') return { starts, ends }
  return { starts: starts && (!ends || punctuation.test(before)), ends: ends && (!starts || punctuation.test(after)) }
}

/** `parts`, with each pair of marks made the bold or italics of what's between them, and any left over text. */
function styled(parts) {
  // How many more bold and italics start at each part, or, less than none, end.
  const changes = parts.map(() => ({ bold: 0, italic: 0 }))
  const open = []
  // How many of those open have been looked through, for each kind of mark
  // that can end them, and don't match it: so none is looked at again.
  const passed = new Map()
  for (const [index, part] of parts.entries()) {
    if (part.mark === undefined) continue
    const kind = `${part.mark}${part.starts}${part.size % 3}`
    while (part.ends && part.left > 0) {
      const matches = ({ part: other }) => other.mark === part.mark && !((other.ends || part.starts) && (other.size + part.size) % 3 === 0 && part.size % 3 !== 0)
      const least = Math.min(passed.get(kind) ?? 0, open.length)
      let from = open.length - 1
      while (from >= least && !matches(open[from])) from--
      if (from < least) {
        passed.set(kind, open.length)
        break
      }
      open.length = from + 1
      // Those opened after it go, so others may take their places.
      for (const [other, count] of passed) passed.set(other, Math.min(count, from))
      const start = open[from]
      const style = part.left > 1 && start.part.left > 1 ? 'bold' : 'italic'
      const used = style === 'bold' ? 2 : 1
      changes[start.index][style]++
      changes[index][style]--
      part.left -= used
      start.part.left -= used
      if (start.part.left === 0) open.pop()
    }
    if (part.starts && part.left > 0) open.push({ part, index })
  }

  const pieces = []
  const now = { bold: 0, italic: 0 }
  const change = (index, wanted) => {
    for (const style of ['bold', 'italic']) if (Math.sign(changes[index][style]) === wanted) now[style] += changes[index][style]
  }
  for (const [index, { mark, left, bracket, ...part }] of parts.entries()) {
    change(index, -1)
    const piece = mark === undefined ? part : { text: mark.repeat(left) }
    if (now.bold > 0) piece.bold = true
    if (now.italic > 0) piece.italic = true
    const last = pieces.at(-1)
    if (piece.text !== undefined && last?.text !== undefined && last.bold === piece.bold && last.italic === piece.italic) last.text += piece.text
    else if (piece.text !== '') pieces.push(piece)
    change(index, 1)
  }
  return pieces
}
