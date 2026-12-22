/**
 * When the server makes its nightly copy of the store: once a night, at
 * 01:17 in London.
 *
 * Pure: the times are given, never read.
 */

/** When each night's copy is due, by London's clocks, in minutes after midnight: 01:17. */
const DUE = 77

/** How long after one that failed it's tried again, in minutes. */
const RETRY = 60

const MINUTE = 60 * 1000

const LONDON = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
})

/**
 * The date of the latest night whose copy was due by the time `at`, such as
 * 2026-12-22: today's from 01:17 in London, and yesterday's until then.
 *
 * It goes by what London's clocks say. When they go forward, there's no
 * 01:17, and it's due as they pass it, at 02:00. When they go back, 01:17
 * comes twice, but it's one date, so it's one night.
 */
function nightOf(at) {
  const { year, month, day, hour, minute } = Object.fromEntries(LONDON.formatToParts(new Date(at)).map(({ type, value }) => [type, Number(value)]))
  return new Date(Date.UTC(year, month - 1, day, hour, minute - DUE)).toISOString().slice(0, 10)
}

/**
 * Whether to make a copy at `now`: a night's has come due since the last good
 * one was made, at `last`, or there's never been one. So a server that was
 * down at 01:17 makes it when it starts. Not within an hour of the last time
 * one was tried, at `tried`, if it was.
 */
export function copyIsDue({ last, tried, now }) {
  if (tried && Date.parse(now) - Date.parse(tried) < RETRY * MINUTE) return false
  return !last || nightOf(last) < nightOf(now)
}
