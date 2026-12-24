/**
 * The agent built in to the Build page: how much it may do, and may cost,
 * what it's told, what it may read, what its work comes to in tokens, and
 * what the designer is told when it stops without a reply of its own.
 *
 * Pure: no I/O, so it's tested directly.
 */
import { hasPrice } from './cost.js'
import { dollars } from './people.js'

/**
 * What it says first on a Build page where nothing's been said, in Markdown,
 * as its messages are: who it is, what it can do, and what to ask for, on a
 * prototype just started from either template. The same words each time, so
 * the model isn't asked for them.
 */
export const INTRODUCTION = `Hello, I’m the AI agent built in to this page. I can change this prototype for you, and you’ll see each change on the phone as I make it.

Tell me what you want, in the box below. For example:

- “Add a screen to apply for a fishing licence, opened from Home”
- “Take out the Chat tab”
- “Suggest a plan for a new journey, before you build it”`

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
 * The most the images in one conversation may be, in bytes. Every request has
 * all of them in it, a third bigger, written in base 64, and Bedrock takes
 * 20MB at most. Past this, the model starts a new conversation, from what was
 * said, without the ones before.
 */
export const MAX_CONVERSATION_BYTES = 5_000_000

/** The most the images in every conversation that's waiting for its designer may be together, in bytes, as they're held in the server's memory. */
export const MAX_HELD_BYTES = 40_000_000

/** How many bytes some images are, each `{ size }`. */
export function bytesIn(images) {
  return images.reduce((total, { size }) => total + size, 0)
}

/** How much of the month's limit has been used when those who see costs are first warned. */
const WARN_AT = 0.8

/**
 * The most requests to the model that may be under way for one designer, so
 * that's as many as can go past a limit. One the designer has stopped is
 * still under way until it's answered, as it's still paid for.
 */
export const MAX_AT_ONCE = 3

/**
 * What stops the model being asked, by what it costs: `{ why, limit }`, a
 * name in WHY and the limit it's about, if it is one, or undefined if nothing
 * does. `today` is what the designer's prototypes have cost today, and
 * `month` what everyone's have this month, both by UTC, each as `costOf`
 * gives it. `budget` is the designer's for a day, and `monthLimit` everyone's
 * for a month, in US dollars, each undefined if it can't be read, which stops
 * it. Tokens with no price, or a `model` without one, stop it too: they'd
 * count as nothing, and the limits would never be reached. `coming` is what
 * the images it's about to be sent will cost, in US dollars, which is known
 * before it's asked, so they're never sent if that would reach a limit.
 *
 * What's been used is counted in the store, so neither starts again when the
 * server restarts, or a chat is cleared. It's asked before each request to
 * the model, so those under way go past a limit, by what each costs: usually a
 * few cents, and at the very most about $3, if a conversation filled all the
 * model can read.
 */
export function limitReached(model, { today, budget, month, monthLimit, coming = 0 }) {
  if (!hasPrice(model) || month.unpriced > 0) return { why: 'noPrice' }
  if (budget === undefined || monthLimit === undefined) return { why: 'noLimit' }
  // First, as coming back tomorrow wouldn't help. Each is asked this way
  // round so that a cost that isn't a number stops it.
  if (!(month.dollars + coming < monthLimit)) return { why: 'month', limit: monthLimit }
  if (!(today.dollars + coming < budget)) return { why: 'today', limit: budget }
  return undefined
}

/** What those who see costs are warned of, from what everyone's prototypes have cost this month, as `costOf` gives it, and the month's limit, or undefined. */
export function monthWarning({ dollars: used, unpriced }, limit) {
  if (unpriced > 0) return 'Bedrock has used a model with no price on this site, so its cost is not known. It has stopped for everyone.'
  if (limit === undefined) return 'This site cannot read the monthly limit, so Bedrock has stopped for everyone.'
  if (limit === 0) return 'The monthly limit is $0, so Bedrock is off for everyone.'
  if (used >= limit) return `Bedrock has reached this month’s limit of ${dollars(limit)}. It has stopped for everyone until the 1st of next month.`
  if (used >= limit * WARN_AT) return `Bedrock has used at least ${WARN_AT * 100}% of this month’s limit of ${dollars(limit)}. When it reaches it, it stops for everyone.`
  return undefined
}

/** The references it may read, by name: each a file in src/guidance/references/. */
export const REFERENCES = ['patterns', 'equality-questions', 'screens', 'moving', 'questions', 'values', 'data', 'words-and-data', 'custom-components', 'checking']

/** The tool it reads one with, as the Messages API takes a tool. */
export const READ_REFERENCE = {
  name: 'read_reference',
  description: 'Reads one of the references your guidance names, such as screens. Read each one you need once.',
  input_schema: {
    type: 'object',
    properties: { name: { type: 'string', enum: REFERENCES, description: 'Which one' } },
    required: ['name'],
    additionalProperties: false,
  },
}

/**
 * What it's told, before the conversation: where it is, its `guidance`,
 * src/guidance/building.md, and how it's introduced itself. It must be the
 * same on every request of a conversation.
 */
export function systemPrompt(guidance) {
  return `You are the AI agent built in to the Build page of a site where designers prototype journeys through the GOV.UK app. The designer has the page open: their prototype, running on a phone, and this conversation beside it.

<guidance>
${guidance.trim()}
</guidance>

Before the designer says anything, the page has introduced you, with these words, so don't introduce yourself, and know what they mean if they mention one of its examples:

<introduction>
${INTRODUCTION}
</introduction>`
}

/** What comes before something the designer sent while it was working, so it knows whose words they are. */
export const WHILE_WORKING = 'The designer sent the following message while you were working:'

/** What it's told in place of an image that's gone, or that it had before its conversation was started again. */
export const IMAGE_GONE = 'The designer added an image here, but it isn\'t kept any more, so you can\'t see it. Go on without it. If you need it, ask them to add it again.'

/** What it's told in place of an image there's no room for until its next turn. */
export const NO_ROOM = 'The designer added an image here, but there\'s no room for it until you\'ve finished what you\'re doing. Ask them to add it again.'

/** What it's told in place of an image that couldn't be read. */
export const NOT_READ = 'The designer added an image here, but the site couldn\'t read it, so you can\'t see it. Ask them to add it again.'

/** What it's told in place of an image while an admin has images turned off, so there's no use asking for it again. */
export const IMAGE_WITHHELD = 'The designer added an image here, but images have since been turned off on this site, so you can\'t see it, and they can\'t add it again. Go on without it. If you need it, ask them to describe it.'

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
 * What was said, `messages`, each `{ from, text, images }`, oldest first, as
 * turns of the Messages API, which starts with one of the user's: the latest,
 * whole, of up to MAX_RETOLD characters, from one of the designer's on. Several
 * from one side together are one turn. Images aren't given again, as each costs
 * as much as thousands of words: it's told where they were, with `gone`.
 */
export function retold(messages, gone = IMAGE_GONE) {
  let room = MAX_RETOLD
  const tooOld = messages.findLastIndex(({ text }) => (room -= text.length) < 0)
  const recent = messages.slice(tooOld + 1)
  const first = recent.findIndex(({ from }) => from === 'designer')
  const turns = []
  for (const { from, text, images = [] } of first < 0 ? [] : recent.slice(first)) {
    const role = from === 'designer' ? 'user' : 'assistant'
    if (turns.at(-1)?.role !== role) turns.push({ role, content: [] })
    turns.at(-1).content.push(...images.map(() => ({ type: 'text', text: gone })), { type: 'text', text })
  }
  return turns
}

/** What it's told after those turns, before what the designer now says. */
export const CARRYING_ON = `You're carrying on after a break: the conversation was started again after the messages above, as it is when the site restarts. You have only what was said, not what your tools showed you, or what you did with them. Older messages may be missing, and some replies may be the site's own words, or another agent's.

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

/** What the designer is told, by why it stopped. For a limit, a function of what the limit is, in US dollars. */
export const WHY = {
  // The designer, or a limit, stopped it.
  asked: 'The agent has stopped. What it had changed is still in the draft.',
  signedOut: 'The agent stopped, as you signed out.',
  signInOff: 'The agent stopped, as signing in was turned off for you. What it had changed is still in the draft.',
  claudeOff: 'The agent has been turned off for you, so it can’t answer or change this prototype. Your prototypes stay as they are, and their links go on working. To have it turned on again, ask whoever runs the site.',
  restarted: 'The agent stopped before it finished, as this site restarted. What it had changed is still in the draft. Send “carry on” if it should go on.',
  steps: `The agent has taken ${MAX_STEPS} steps on this, the most it may at once, so it has stopped. Send “carry on” if it should go on.`,
  tokens: 'The agent has used all the tokens it may on this conversation. To go on, clear the chat, in “About this page”. The agent forgets what was said, and your prototype stays as it is.',
  today: budget => budget === 0
    ? 'The agent can’t answer, as your daily budget is $0. What it had changed is still in the draft. To have it changed, ask whoever runs the site.'
    : `The agent has reached your daily budget, an estimated ${dollars(budget)} for today on all your prototypes. What it had changed is still in the draft. Ask again tomorrow.`,
  month: limit => limit === 0
    ? 'The agent is off for everyone on this site at the moment. What it had changed is still in the draft. Ask whoever runs the site when it’ll be back.'
    : `The agent has reached this month’s limit on what it may cost for everyone on this site, an estimated ${dollars(limit)}. What it had changed is still in the draft. Ask again on the 1st of next month.`,
  atOnce: `The agent is still finishing ${MAX_AT_ONCE} earlier requests of yours, the most it may at once. Ones you stopped count too. Wait a minute, then send “carry on”.`,
  noPrice: 'The agent can’t answer, as this site doesn’t know what it would cost. What it had changed is still in the draft. Tell whoever runs the site.',
  noLimit: 'The agent can’t answer, as this site can’t tell how much it may cost. What it had changed is still in the draft. Tell whoever runs the site.',
  uncounted: 'The agent has stopped, as this site can’t keep count of what it costs at the moment. What it had changed is still in the draft. Wait a minute, then send “carry on”.',
  // The model stopped by itself.
  refusal: 'The agent’s safety checks stopped this, so it has forgotten this conversation. Try asking in a different way.',
  tooLong: 'That was too much for the agent to do in one go. Ask for it in smaller pieces.',
  silent: 'The agent finished, but said nothing.',
  unknown: 'The agent stopped before it finished. Send “carry on” to try again.',
  // It couldn't be asked.
  setUp: 'The agent can’t answer, as this site isn’t set up to use it. Tell whoever runs the site.',
  busy: 'The agent is busy, or this site has reached a limit on using it. Wait a minute, then send “carry on”.',
  unavailable: 'The agent isn’t working at the moment. Wait a minute, then send “carry on”.',
  timeout: 'The agent took too long to answer. Send “carry on”, or ask for something smaller.',
  network: 'This site can’t reach the agent at the moment. Wait a minute, then send “carry on”.',
  rejected: 'The agent didn’t accept the request, so it has forgotten this conversation. Ask again, and if it goes on, tell whoever runs the site.',
  // Something here went wrong.
  broken: 'Something went wrong on this site, so the agent stopped. Send “carry on” to try again.',
}

/**
 * The endings after which the conversation can't go on as it is, so the
 * model starts a new one: the API can refuse every later request that has
 * what it refused in it.
 */
export const FORGETS = ['refusal', 'rejected']
