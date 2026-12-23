/**
 * A reply from the agent built in to the Build page, split into messages, as
 * it can be longer than one may be, without breaking the Markdown in it.
 *
 * What's broken is found with the page's own reading of Markdown,
 * viewer/message.js, so there's one of it: a split is whole if what's drawn
 * of its two halves is what's drawn of the two together. If bold, code or a
 * link were cut in two, the marks left over would be drawn as well.
 *
 * Pure: no I/O, so it's tested directly.
 */
import { blocksOf, openFence } from '../../viewer/message.js'

/**
 * A reply, in pieces no longer than a message may be, `most` characters. Each
 * ends at the end of a paragraph, a line or a word, if it can, and not in the
 * middle of bold, code or a link, unless that's longer than a message itself.
 */
export function pieces(text, most) {
  const all = []
  let rest = movedOut(text.replace(/^\s*\n/, '')).trim()
  while (rest.length > most) {
    // Never two short ones in a row, so it's never in hundreds.
    const [piece, after] = split(rest, most, all.length === 0 || all.at(-1).length > most / 4)
    all.push(piece)
    rest = after
  }
  if (rest !== '') all.push(rest)
  return all
}

/** The most places of each kind tried, so a reply is split in the same time whatever it holds: the server does nothing else meanwhile. */
const TRIES = 10

/**
 * `rest`, split in two at the best place in its first `most` characters,
 * looking only as far ahead as another `most`: nearer the start than half
 * way only if it may be `short`, and nowhere further on will do. What's left is always shorter
 * than `rest`, so `pieces` ends.
 */
function split(rest, most, short) {
  const ahead = rest.slice(0, most * 2)
  const places = pattern => [...rest.slice(0, most + 1).matchAll(pattern)].map(({ index }) => index).filter(index => index > 0).reverse()
  const [paragraphs, lines, words] = [/\n(?= *\n)/g, /\n/g, / /g].map(places)
  const far = index => index > most / 2
  const near = index => short && !far(index)
  // In a word, only if there's nowhere better past half way: at the end, or
  // with room to close a code block. Never in a character that's two, such
  // as an emoji.
  const inWord = [most, most - 8].map(index => /[\uD800-\uDBFF]/.test(rest[index - 1]) ? index - 1 : index).filter(index => index > 0)
  const tried = [paragraphs.filter(far), lines.filter(far), words.filter(far), inWord, lines.filter(near), words.filter(near)].flatMap(some)
  const whole = tried.find(at => isWhole(ahead, at, most))
  if (whole !== undefined) return cut(rest, whole)
  // Nowhere's whole, as it's in something longer than a message.
  const at = words.find(far) ?? inWord[0]
  return [rest.slice(0, at).trim(), rest.slice(at).trim()]
}

/** TRIES of `places`, the first, and others evenly between it and the last. */
function some(places) {
  if (places.length <= TRIES) return places
  return Array.from({ length: TRIES }, (_, n) => places[Math.round(n * (places.length - 1) / (TRIES - 1))])
}

/** `text` cut in two at `at`: a code block it's in the middle of is closed, and opened again. */
function cut(text, at) {
  const before = text.slice(0, at).trim()
  // Without the blank lines or spaces it's cut at, but as far in as it was.
  const after = text.slice(at).replace(/^(?:\s*\n| +)/, '')
  const fence = openFence(before)
  if (fence === undefined) return [before, movedOut(after).trim()]
  return [`${before}\n${/^ *`+/.exec(fence)[0]}`, movedOut(`${fence}\n${after}`).trim()]
}

/** `text`, with the lines as far in as its first moved out to the edge with it, so they're still beside each other. */
function movedOut(text) {
  const by = /^ */.exec(text)[0]
  const lines = text.split('\n')
  const end = lines.findIndex(line => line.trim() !== '' && !line.startsWith(by))
  return lines.map((line, index) => end === -1 || index < end ? line.slice(by.length) : line).join('\n')
}

/** Whether `text` cut at `at` is drawn as it is whole, in halves that aren't too long, or no shorter than it. */
function isWhole(text, at, most) {
  const [before, after] = cut(text, at)
  if (before.length > most || after.length >= text.length) return false
  const drawn = words => said(blocksOf(words)).replace(/\s/g, '')
  return drawn(before) + drawn(after) === drawn(text)
}

/** Everything `blocks` say, as text. */
function said(blocks) {
  return blocks.map(({ paragraph, heading, code, list }) => code ?? (list ? list.map(said).join('') : wordsOf(paragraph ?? heading))).join('')
}

/** What pieces say, with where each link starts and ends, so an address cut in two is told from a whole one. */
const wordsOf = pieces => pieces.map(({ text, code, link, words }) => text ?? code ?? `<${link}>${wordsOf(words ?? [])}`).join('')
