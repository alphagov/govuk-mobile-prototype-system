/**
 * The tools Claude changes a prototype with, on its Build page: what each is
 * called, what it says it does, and the use case it calls, which holds every
 * rule and limit. Each works on the prototype that's open: which isn't
 * Claude's to choose.
 */
import { show } from './build.js'
import { insertInDraft, replaceInDraft, resetDraft, saveDraft, viewDraft } from './drafts.js'

/**
 * The tools. Each has the inputs it takes, and `run(designer, id, asked,
 * ports)`, which calls its use case and returns what it found, by `found`, or
 * what went wrong.
 */
export const TOOLS = [
  {
    name: 'view_draft',
    description: 'Shows the prototype\'s draft, as numbered lines: each line\'s number, a tab, then the line. All of it, or the lines from and to, at most 2,000 at once. Never copy the numbers or tabs into an edit. The draft starts as the latest version.',
    properties: {
      from: { type: 'integer', minimum: 1, description: 'The first line to show. 1 if left out' },
      to: { type: 'integer', minimum: 1, description: 'The last line to show. The end, or 2,000 lines on, if left out' },
    },
    run: (...asked) => found(viewDraft(...asked), 'shown'),
  },
  {
    name: 'replace_text',
    description: 'Replaces one piece of the draft\'s text, exactly as it is, with its spaces and line breaks, with another. It must be in the draft once, so include enough of the text around it. Keep each edit small. Answers how many lines the draft has, which lines hold what changed, and what the checks say of the draft now: the edit is made even if there are errors, so fix them next.',
    properties: {
      old: { type: 'string', description: 'The text to replace, exactly as it is in the draft' },
      new: { type: 'string', description: 'What to put in its place, or "" to take it out' },
    },
    required: ['old', 'new'],
    run: (...asked) => found(replaceInDraft(...asked), 'edited'),
  },
  {
    name: 'insert_lines',
    description: 'Inserts lines in the draft, after a line, or 0 for the top. Keep each edit small. Answers as replace_text does.',
    properties: {
      after: { type: 'integer', minimum: 0, description: 'The number of the line to insert after, or 0 for the top' },
      text: { type: 'string', description: 'The lines to insert' },
    },
    required: ['after', 'text'],
    run: (...asked) => found(insertInDraft(...asked), 'edited'),
  },
  {
    name: 'save_draft',
    description: 'Saves the draft as a new version, if it passes the checks. Do it when a piece of work is done. Versions are what the designer\'s invitations show. Never tell the designer a change is done until it\'s saved.',
    properties: {},
    run: (designer, id, asked, ports) => found(saveDraft(designer, id, ports), 'saved'),
  },
  {
    name: 'restart_draft',
    description: 'Starts the draft again from the latest version, forgetting every edit since. For when you can\'t find your way back.',
    properties: {},
    run: (designer, id, asked, ports) => found(resetDraft(designer, id, ports), 'reset'),
  },
  {
    name: 'show',
    description: 'Shows the designer something on the prototype\'s Build page: a screen, a component, scrolled to, or a caption, at least one. The draft must pass the checks. Answers how many Build pages are open on it: if none, nobody saw it, so tell the designer in words.',
    properties: {
      screen: { type: 'string', description: 'A screen\'s name, to open it' },
      component: { type: 'string', description: 'Where a component is written, as a JSON pointer, as the checks name one, such as /screens/home/components/0. It opens its screen too' },
      caption: { type: 'string', description: 'A sentence saying what to look at, in plain text, of up to 280 characters' },
    },
    run: (...asked) => found(show(...asked), 'watching', watching => ({ watching })),
  },
]

/** A use case's `result`, with what it found, which it calls `name`, as `found`; or as it is, if something went wrong. */
function found(result, name, as = value => value) {
  return result[name] === undefined ? result : { found: as(result[name]) }
}

/**
 * What Claude is told of a tool's `result`, `{ text, isError }`: what it
 * found, as JSON unless it's text already, or what went wrong.
 */
export function said(result) {
  if (result.notFound) return { text: 'The prototype has been deleted', isError: true }
  if (result.errors) return { text: result.errors.join('\n'), isError: true }
  if (result.tooMany) return { text: result.tooMany, isError: true }
  return { text: typeof result.found === 'string' ? result.found : JSON.stringify(result.found), isError: false }
}
