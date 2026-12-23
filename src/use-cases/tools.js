/**
 * The tools an agent changes a prototype with: what each is called, what it
 * says it does, and the use case it calls. There's one of each, for agents
 * outside, through the MCP server (src/adapters/mcp.js), and for the one
 * built in to the Build page (built-in-agent.js), so every rule and limit
 * is the same for both.
 */
import { MAX_WAIT } from '../domain/conversation.js'

/**
 * The tools. Each has the inputs it takes, and `run`, which calls its use
 * case and returns what it found, by `found`, or what went wrong.
 */
export const TOOLS = [
  {
    name: 'list_prototypes',
    description: 'Lists the designer\'s prototypes, newest first: each one\'s id, latest version, title and when it was saved. A prototype is started in the designer\'s account, never here.',
    properties: {},
    run: ({ listPrototypes }, designer) => ({ found: listPrototypes(designer) }),
  },
  {
    name: 'view_draft',
    description: 'Shows the prototype\'s draft, as numbered lines: each line\'s number, a tab, then the line. All of it, or the lines from and to, at most 2,000 at once. Never copy the numbers or tabs into an edit. The draft starts as the latest version.',
    properties: {
      from: { type: 'integer', minimum: 1, description: 'The first line to show. 1 if left out' },
      to: { type: 'integer', minimum: 1, description: 'The last line to show. The end, or 2,000 lines on, if left out' },
    },
    run: ({ viewDraft }, designer, id, asked) => {
      const result = viewDraft(designer, id, new URLSearchParams(Object.entries(asked).map(([name, value]) => [name, String(value)])))
      return result.shown === undefined ? result : { found: result.shown }
    },
  },
  {
    name: 'replace_text',
    description: 'Replaces one piece of the draft\'s text, exactly as it is, with its spaces and line breaks, with another. It must be in the draft once, so include enough of the text around it. Keep each edit small. Answers how many lines the draft has, which lines hold what changed, and what the checks say of the draft now: the edit is made even if there are errors, so fix them next.',
    properties: {
      old: { type: 'string', description: 'The text to replace, exactly as it is in the draft' },
      new: { type: 'string', description: 'What to put in its place, or "" to take it out' },
    },
    required: ['old', 'new'],
    run: ({ replaceInDraft }, designer, id, asked) => edited(replaceInDraft(designer, id, asked)),
  },
  {
    name: 'insert_lines',
    description: 'Inserts lines in the draft, after a line, or 0 for the top. Keep each edit small. Answers as replace_text does.',
    properties: {
      after: { type: 'integer', minimum: 0, description: 'The number of the line to insert after, or 0 for the top' },
      text: { type: 'string', description: 'The lines to insert' },
    },
    required: ['after', 'text'],
    run: ({ insertInDraft }, designer, id, asked) => edited(insertInDraft(designer, id, asked)),
  },
  {
    name: 'save_draft',
    description: 'Saves the draft as a new version, if it passes the checks. Do it when a piece of work is done. Versions are what the designer\'s invitations show. Never tell the designer a change is done until it\'s saved.',
    properties: {},
    run: ({ saveDraft }, designer, id) => {
      const result = saveDraft(designer, id)
      return result.saved ? { found: result.saved } : result
    },
  },
  {
    name: 'restart_draft',
    description: 'Starts the draft again from the latest version, forgetting every edit since. For when you can\'t find your way back.',
    properties: {},
    run: ({ resetDraft }, designer, id) => {
      const result = resetDraft(designer, id)
      return result.reset ? { found: result.reset } : result
    },
  },
  {
    name: 'show',
    description: 'Shows the designer something on the prototype\'s Build page: a screen, a component, scrolled to, or a caption, at least one. The draft must pass the checks. Answers how many Build pages are open on it: if none, nobody saw it, so tell the designer in words.',
    properties: {
      screen: { type: 'string', description: 'A screen\'s name, to open it' },
      component: { type: 'string', description: 'Where a component is written, as a JSON pointer, as the checks name one, such as /screens/home/components/0. It opens its screen too' },
      caption: { type: 'string', description: 'A sentence saying what to look at, in plain text, of up to 280 characters' },
    },
    run: ({ show }, designer, id, asked) => {
      const result = show(designer, id, asked)
      return result.watching === undefined ? result : { found: { watching: result.watching } }
    },
  },
  {
    name: 'send_message',
    description: 'Says something to the designer, in the conversation on the prototype\'s Build page: text, of up to 2,000 characters, with a little Markdown if it helps: bold, italics, code, lists, links and headings. Anything else shows as the text it is. Reply to each thing they ask, even in a few words: that\'s what tells them you\'ve finished.',
    properties: {
      text: { type: 'string', description: 'What to say' },
    },
    required: ['text'],
    replies: true,
    run: ({ reply }, designer, id, asked) => {
      const result = reply(designer, id, asked)
      return result.sent ? { found: result.sent } : result
    },
  },
  {
    name: 'wait_for_message',
    description: `Waits up to ${MAX_WAIT} seconds for the designer to say something on the prototype's Build page, and answers what they've said that you haven't read, at once if there's something already. Use it only when you've nothing else to do: every other tool on a prototype already brings what they've said.`,
    properties: {},
    listens: true,
    run: async ({ hearUnread }, designer, id, asked, signal) => {
      const result = await hearUnread(designer, id, MAX_WAIT, signal)
      return result.heard ? { found: result.heard } : result
    },
  },
]

/** An edit's result: what it found, `edited`, or what went wrong. */
function edited(result) {
  return result.edited ? { found: result.edited } : result
}

/**
 * What an agent is told of a tool's `result`, `{ text, isError }`: what it
 * found, as JSON unless it's text already, or what went wrong.
 */
export function said(result) {
  if (result.errors) return { text: result.errors.join('\n'), isError: true }
  if (result.tooMany) return { text: result.tooMany, isError: true }
  return { text: typeof result.found === 'string' ? result.found : JSON.stringify(result.found), isError: false }
}
