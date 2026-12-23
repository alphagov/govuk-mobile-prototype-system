/**
 * How many tokens the agent built in to the Build page has used today, on
 * everyone's prototypes together, so a day's can be capped
 * (src/domain/built-in-agent.js). Held in this server's memory, and never
 * kept: a restart, as on each deploy, starts the count again.
 */

/** A new count, of none. A day is by UTC, as `at`, an ISO 8601 time, is. */
export function tokensToday() {
  let day
  let used = 0
  const on = at => {
    if (at.slice(0, 10) === day) return
    day = at.slice(0, 10)
    used = 0
  }
  return {
    /** How many have been used on the day it is `at`. */
    used(at) {
      on(at)
      return used
    },
    /** Counts `tokens` more, used `at`. */
    add(at, tokens) {
      on(at)
      used += tokens
    },
  }
}
