/**
 * What a message on the Build page says, in pieces to draw: its paragraphs,
 * split at blank lines, and in each, its text and its links. A paragraph
 * keeps its own line breaks, in its text.
 *
 * A link is an address that starts with http:// or https://, written out.
 * Punctuation after it, such as the full stop ending a sentence, or a
 * bracket closing around it, isn't part of it.
 *
 * Nothing here is HTML: the Build page draws each piece as text, or as a
 * link to that address, so whatever a message says is never run.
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
