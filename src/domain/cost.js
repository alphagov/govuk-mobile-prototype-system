/**
 * What the agent built in to the Build page has cost, from the tokens it's
 * used. Only tokens are kept, never money, so correcting a price here
 * corrects what everything before it cost, too.
 *
 * Pure: no I/O, so it's tested directly.
 */

/**
 * Each model's price, by its name on Amazon Bedrock, in US dollars for a
 * million tokens of each kind. `cacheWrite` is for a cache kept five
 * minutes, the only kind asked for (src/adapters/bedrock.js).
 *
 * These are Anthropic's own prices, as of 23 December 2026:
 * https://platform.claude.com/docs/en/about-claude/pricing
 * AWS sends the bill, and its price for London wasn't found on its own
 * pages, so what's worked out from these is an estimate. The same page says
 * that Bedrock charges 10% more to keep requests in a Region, so the bill
 * may be higher.
 */
export const PRICES = {
  'anthropic.claude-sonnet-5-5': { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
}

/**
 * What tokens cost. `used` is a list, each what one model used, `{ model,
 * input, cacheWrite, cacheRead, output }`. Returns `{ dollars, priced,
 * unpriced }`: what those with a price cost, how many they were, and how
 * many are of a model with no price here, so they're never taken as free.
 */
export function costOf(used) {
  const cost = { dollars: 0, priced: 0, unpriced: 0 }
  for (const { model, input, cacheWrite, cacheRead, output } of used) {
    const tokens = input + cacheWrite + cacheRead + output
    if (!Object.hasOwn(PRICES, model)) {
      cost.unpriced += tokens
      continue
    }
    const price = PRICES[model]
    cost.priced += tokens
    cost.dollars += (input * price.input + cacheWrite * price.cacheWrite + cacheRead * price.cacheRead + output * price.output) / 1_000_000
  }
  return cost
}

const DOLLARS = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const NUMBER = new Intl.NumberFormat('en-GB')

/**
 * A cost, in words to go after "Claude has cost", such as "about $1.40", or
 * undefined if no tokens were used. Under a cent is "about $0.01 or less",
 * as "$0.00" would say it was free. Tokens with no price are given as how
 * many there were.
 */
export function costWords({ dollars, priced, unpriced }) {
  const parts = []
  if (priced > 0) parts.push(dollars < 0.01 ? 'about $0.01 or less' : `about ${DOLLARS.format(dollars)}`)
  if (unpriced > 0) parts.push(`${NUMBER.format(unpriced)} ${unpriced === 1 ? 'token' : 'tokens'} with no price`)
  return parts.length > 0 ? parts.join(' plus ') : undefined
}
