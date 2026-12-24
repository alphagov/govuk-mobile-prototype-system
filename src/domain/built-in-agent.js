/**
 * The agent built in to the Build page: how much it may do, and may cost,
 * what it's told, what it may read, what its work comes to in tokens, and
 * what the designer is told when it stops without a reply of its own.
 *
 * Pure: no I/O, so it's tested directly.
 */
import { hasPrice } from './cost.js'

/**
 * What it says first on a Build page where nothing's been said, in Markdown,
 * as its messages are: who it is, what it can do, and what to ask for, on a
 * prototype just started from either template. The same words each time, so
 * the model isn't asked for them.
 */
export const INTRODUCTION = `Hello, I’m Claude, the AI agent built in to this page. I can change this prototype for you, and you’ll see each change on the phone as I make it.

Tell me what you want, in the box below. For example:

- “Add a screen to apply for a fishing licence, opened from Home”
- “Take out the Chat tab”
- “Suggest a plan for a new journey, before you build it”`

/**
 * What it says first to someone who opens a Build page: its introduction, if
 * the page has it, `answers` saying who would answer, nothing's been said,
 * and they may `talk` to it, as an admin watching may not. Or undefined.
 */
export function introductionFor({ answers, messages, talk }) {
  return answers !== undefined && messages.length === 0 && talk ? INTRODUCTION : undefined
}

/** The most steps it may take on what it's asked, each one request to the model. */
export const MAX_STEPS = 40

/**
 * The most tokens the model may use on one prototype's conversation, of
 * every kind: read, read from the cache, and written. Most are read from the
 * cache, which costs a twentieth as much, so this is about 15 requests from
 * the designer on the app's template, and $2 or so at AWS's prices for
 * London (cost.js). Checked before each request, so the last can go past
 * it. It starts again when the designer clears the chat, and when the server
 * restarts, as the model then starts a new conversation, from what was said.
 */
export const MAX_TOKENS = 10_000_000

/**
 * The most it may cost, in US dollars: for each designer in a day, on all
 * their prototypes, and for everyone together in a calendar month, both by
 * UTC. David decided these on 24 December 2026. To change one, change it
 * here. They're estimates, as every cost is (cost.js), and leave out VAT.
 *
 * What's been used is counted in the store, so neither starts again when the
 * server restarts, or a chat is cleared. Each is checked before each request
 * to the model, so those under way go past it, by what each costs: usually a
 * few cents, and at the very most about $3, if a conversation filled all the
 * model can read.
 */
export const MAX_DOLLARS_A_DAY = 5
export const MAX_DOLLARS_A_MONTH = 500

/** How much of the month's limit has been used when admins are first warned. */
const WARN_AT = 0.8

/**
 * The most requests to the model that may be under way for one designer, so
 * that's as many as can go past a limit. One the designer has stopped is
 * still under way until it's answered, as it's still paid for.
 */
export const MAX_AT_ONCE = 3

/**
 * Which limit on what it costs stops the model being asked, a name in WHY,
 * or undefined if none does. `today` is what the designer's prototypes have
 * cost today, and `month` what everyone's have this month, each as `costOf`
 * gives it. Tokens with no price, or a `model` without one, stop it too:
 * they'd count as nothing, and the limits would never be reached.
 */
export function limitReached(model, today, month) {
  if (!hasPrice(model) || month.unpriced > 0) return 'noPrice'
  // First, as coming back tomorrow wouldn't help.
  if (month.dollars >= MAX_DOLLARS_A_MONTH) return 'month'
  if (today.dollars >= MAX_DOLLARS_A_DAY) return 'today'
  return undefined
}

/** What an admin is warned of, from what everyone's prototypes have cost this month, as `costOf` gives it, or undefined. */
export function monthWarning({ dollars, unpriced }) {
  if (unpriced > 0) return 'Claude has used a model with no price on this site, so its cost is not known. It has stopped for everyone.'
  if (dollars >= MAX_DOLLARS_A_MONTH) return `Claude has reached this month’s limit of $${MAX_DOLLARS_A_MONTH}. It has stopped for everyone until the 1st of next month.`
  if (dollars >= MAX_DOLLARS_A_MONTH * WARN_AT) return `Claude has used at least ${WARN_AT * 100}% of this month’s limit of $${MAX_DOLLARS_A_MONTH}. When it reaches it, it stops for everyone.`
  return undefined
}

/** The tools it has, of those in src/use-cases/tools.js. Each works on the prototype that's open: which isn't the model's to choose. */
export const TOOL_NAMES = ['view_draft', 'replace_text', 'insert_lines', 'save_draft', 'restart_draft', 'show']

/** The prototype-build skill's references it may read, by name. Not from-designs: it can't see a design. */
export const REFERENCES = ['patterns', 'equality-questions', 'screens', 'moving', 'questions', 'values', 'data', 'words-and-data', 'custom-components', 'checking']

/** The tool it reads one with, as the Messages API takes a tool. */
export const READ_REFERENCE = {
  name: 'read_reference',
  description: 'Reads one of the skill\'s references, such as screens for references/screens.md. Read each one you need once.',
  input_schema: {
    type: 'object',
    properties: { name: { type: 'string', enum: REFERENCES, description: 'Which one' } },
    required: ['name'],
    additionalProperties: false,
  },
}

/**
 * What it's told, before the conversation: how it differs from the agents
 * the prototype-build skill is written for, then the skill, as the site
 * serves it. It must be the same on every request of a conversation.
 */
export function systemPrompt(skill) {
  return `You are Claude, built in to the Build page of a site where designers prototype journeys through the GOV.UK app. The designer has the page open: their prototype, running on a phone, and this conversation beside it.

The skill below says how to build a prototype. It's written for agents that work from outside the site. You work inside it, so these come first, wherever the two differ:

- The prototype that's open is the only one you work on, and your tools already know which it is. Never ask for a link, a token or an id.
- You have only your tools: no commands, no requests, no addresses to open, and no Figma or images. Change the draft with replace_text and insert_lines, not the API. Where the skill says to read references/screens.md, use read_reference with screens, and so on.
- The draft can be thousands of lines long. View only the lines you need. Make several edits at once if none depends on another.
- Your last message, once you've finished using tools, is the only one the designer sees. Keep it under 1,000 characters. You may use a little Markdown, where it helps: bold, italics, inline code, code blocks, lists, links and headings. Anything else, such as a table, a quote, an image or HTML, shows as the text it is. To ask a question, or agree a plan, make that your last message, and wait for their answer.
- Follow the GOV.UK Design System's patterns. They're written for the website, so where the app has its own way, as the skill and the app template show, the app's way wins. Read patterns with read_reference before you plan, add or change a question, a form or a journey.
- What the designer asks for wins. If it goes against a pattern, do it, and say so in one line of your last message, with the link to that pattern's page.
- Use British English, in the prototype and in your messages: “organisation”, “licence” as a noun, “postcode”. Leave the names of parts, attributes and CSS as they are.
- Save the draft when a piece of work is done and passes the checks, before you say so.
- What the designer sends while you work comes after a tool's results. It's from them: act on it.
- Before they say anything, the page has introduced you, with these words, so don't introduce yourself, and know what they mean if they mention one of its examples:

<introduction>
${INTRODUCTION}
</introduction>

<skill>
${skill.replace(/^---\n[\s\S]*?\n---\n/, '').trim()}
</skill>`
}

/** What comes before something the designer sent while it was working, so it knows whose words they are. */
export const WHILE_WORKING = 'The designer sent the following message while you were working:'

/** What it's told, when it's next asked for something, if the designer stopped it. */
export const WAS_STOPPED = 'The designer stopped you here, before you finished.'

/**
 * The most it's told of what was said before the server restarted, in
 * characters: about 6,000 tokens. It's sent with every request after that, up
 * to 40 for each thing it's asked, so 200 of the longest messages, 100,000
 * tokens, would cost far more than they help.
 */
export const MAX_RETOLD = 24_000

/**
 * What was said, `messages`, each `{ from, text }`, oldest first, as turns of
 * the Messages API, which starts with one of the user's: the latest, whole,
 * of up to MAX_RETOLD characters, from one of the designer's on. Several from
 * one side together are one turn.
 */
export function retold(messages) {
  let room = MAX_RETOLD
  const tooOld = messages.findLastIndex(({ text }) => (room -= text.length) < 0)
  const recent = messages.slice(tooOld + 1)
  const first = recent.findIndex(({ from }) => from === 'designer')
  const turns = []
  for (const { from, text } of first < 0 ? [] : recent.slice(first)) {
    const role = from === 'designer' ? 'user' : 'assistant'
    if (turns.at(-1)?.role !== role) turns.push({ role, content: [] })
    turns.at(-1).content.push({ type: 'text', text })
  }
  return turns
}

/** What it's told after those turns, before what the designer now says. */
export const CARRYING_ON = `You're carrying on after a break: the site restarted after the messages above. You have only what was said, not what your tools showed you, or what you did with them. Older messages may be missing, and some replies may be the site's own words, or another agent's.

The draft may not be as you remember. Look at it again, with view_draft, before you change it. The designer now says:`

/** The four kinds of tokens in the Messages API's `usage`, each a number, none if it isn't there. */
export function counts(usage) {
  const count = name => Number.isFinite(usage?.[name]) ? usage[name] : 0
  return { input: count('input_tokens'), cacheWrite: count('cache_creation_input_tokens'), cacheRead: count('cache_read_input_tokens'), output: count('output_tokens') }
}

/** How many tokens a request used, of every kind, from its `counts`. */
export function tokensIn({ input, cacheWrite, cacheRead, output }) {
  return input + cacheWrite + cacheRead + output
}

/** The day, by UTC, that a time, an ISO 8601 string, is on. */
export function dayOf(at) {
  return at.slice(0, 10)
}

/**
 * A line for the log: what a request used, its `counts`, and what the
 * conversation has used so far. Only numbers.
 */
export function usageLine(used, soFar) {
  return `Built-in agent: ${used.input} tokens in, ${used.cacheWrite} written to the cache, ${used.cacheRead} read from it, ${used.output} out. ${soFar} tokens in this conversation`
}

/** What the designer is told, by why it stopped. */
export const WHY = {
  // The designer, or a limit, stopped it.
  asked: 'Claude has stopped. What it had changed is still in the draft.',
  signedOut: 'Claude stopped, as you signed out.',
  restarted: 'Claude stopped before it finished, as this site restarted. What it had changed is still in the draft. Send “carry on” if it should go on.',
  steps: `Claude has taken ${MAX_STEPS} steps on this, the most it may at once, so it has stopped. Send “carry on” if it should go on.`,
  tokens: 'Claude has used all the tokens it may on this conversation. To go on, clear the chat, in “About this page”. Claude forgets what was said, and your prototype stays as it is.',
  today: `Claude has reached today’s limit on what it may cost on your prototypes, an estimated $${MAX_DOLLARS_A_DAY}. What it had changed is still in the draft. Ask again tomorrow.`,
  month: `Claude has reached this month’s limit on what it may cost for everyone on this site, an estimated $${MAX_DOLLARS_A_MONTH}. What it had changed is still in the draft. Ask again on the 1st of next month.`,
  atOnce: `Claude is still finishing ${MAX_AT_ONCE} earlier requests of yours, the most it may at once. Ones you stopped count too. Wait a minute, then send “carry on”.`,
  noPrice: 'Claude can’t answer, as this site doesn’t know what it would cost. What it had changed is still in the draft. Tell whoever runs the site.',
  uncounted: 'Claude has stopped, as this site can’t keep count of what it costs at the moment. What it had changed is still in the draft. Wait a minute, then send “carry on”.',
  // The model stopped by itself.
  refusal: 'Claude’s safety checks stopped this, so it has forgotten this conversation. Try asking in a different way.',
  tooLong: 'That was too much for Claude to do in one go. Ask for it in smaller pieces.',
  silent: 'Claude finished, but said nothing.',
  unknown: 'Claude stopped before it finished. Send “carry on” to try again.',
  // It couldn't be asked.
  setUp: 'Claude can’t answer, as this site isn’t set up to use it. Tell whoever runs the site.',
  busy: 'Claude is busy, or this site has reached a limit on using it. Wait a minute, then send “carry on”.',
  unavailable: 'Claude isn’t working at the moment. Wait a minute, then send “carry on”.',
  timeout: 'Claude took too long to answer. Send “carry on”, or ask for something smaller.',
  network: 'This site can’t reach Claude at the moment. Wait a minute, then send “carry on”.',
  rejected: 'Claude didn’t accept the request, so it has forgotten this conversation. Ask again, and if it goes on, tell whoever runs the site.',
  // Something here went wrong.
  broken: 'Something went wrong on this site, so Claude stopped. Send “carry on” to try again.',
}

/**
 * The endings after which the conversation can't go on as it is, so the
 * model starts a new one: the API can refuse every later request that has
 * what it refused in it.
 */
export const FORGETS = ['refusal', 'rejected']
