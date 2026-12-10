/**
 * Calls `then()` when the phone is shaken: a few firm jolts in quick
 * succession, so a single bump, or putting the phone down, isn't one. As
 * the component library's examples tell a shake (examples/example.js).
 *
 * Browsers only send motion to secure pages, so not over http on the local
 * network. iOS sends it only once the person has allowed it, and asks them
 * only in answer to a tap: the page asks at a moment of its own choosing,
 * with `allow()`, called from a tap, rather than on whatever they tap first.
 *
 * Returns `{ asks, allow, working }`: whether this browser asks before
 * sending motion, `allow()`, which asks, resolving to whether it's allowed,
 * and `working()`, whether any motion has come yet, as it does many times a
 * second once it's allowed, even with the phone still.
 */
export function onShake(window, then) {
  if (!('DeviceMotionEvent' in window)) return { asks: false, allow: async () => false, working: () => false }

  // Each change of direction is a jolt. `acceleration` leaves out gravity,
  // so turning the phone over isn't one. 10 m/s², about 1g: at 15, it took
  // a hard flick.
  const joltThreshold = 10
  const joltsInAShake = 3
  const shakeWindow = 1500
  let jolts = []
  let moved = false

  window.addEventListener('devicemotion', event => {
    const a = event.acceleration
    if (a?.x == null) return
    moved = true
    if (Math.hypot(a.x, a.y, a.z) < joltThreshold) return
    // One jolt lasts several readings: count it once.
    const now = event.timeStamp
    if (jolts.length && now - jolts.at(-1) < 100) return
    jolts = [...jolts.filter(time => now - time < shakeWindow), now]
    if (jolts.length >= joltsInAShake) {
      jolts = []
      then()
    }
  })

  const { DeviceMotionEvent } = window
  const asks = typeof DeviceMotionEvent.requestPermission === 'function'
  return {
    asks,
    // Once allowed, asking again is silent.
    allow: async () => !asks || await DeviceMotionEvent.requestPermission().then(answer => answer === 'granted', () => false),
    working: () => moved,
  }
}
