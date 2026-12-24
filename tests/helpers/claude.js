// Has the fake Claude (tests/helpers/model.js) work on a prototype a step at
// a time, as a test says, through the server as it's really run. So a Build
// page open on it hears what it would of the real one.
import { says, using } from './model.js'

// Its turns, by what the designer said to start each, never said twice.
let turns = 0

/**
 * Has the designer signed in with `cookie` ask Claude for something on the
 * prototype `id`, on the server at `base`, and Claude start on it. Returns
 * what a test has Claude do next:
 *
 * - `use(name, input)`: uses a tool, and returns what it's told, `{ text,
 *   isError }`
 * - `reply(text)`: answers the designer, which ends its turn
 *
 * Each step counts few enough tokens that no limit on them is reached. More
 * than one prototype can be worked on at once.
 */
export async function askClaude(model, base, id, cookie) {
  const asked = `Please do piece of work number ${++turns}.`
  // Each time the model is asked, it hears how the last step went, and
  // answers with the next when a test gives it.
  const requests = queue()
  const steps = queue()
  const others = model.answer
  model.answer = (body, before) => {
    if (!JSON.stringify(body.messages).includes(asked)) return others(body, before)
    requests.add(body.messages.at(-1).content.find(({ type }) => type === 'tool_result'))
    return steps.next()
  }
  const sent = await fetch(`${base}/build/${id}/messages`, {
    method: 'POST',
    headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: asked }),
  })
  if (sent.status !== 201) throw new Error(`Claude couldn't be asked: ${sent.status}`)
  await requests.next()
  const small = { usage: { input_tokens: 1, output_tokens: 1 } }
  return {
    async use(name, input = {}) {
      steps.add({ ...using([name, input]), ...small })
      const { content, is_error } = await requests.next()
      return { text: content, isError: is_error }
    },
    reply: text => steps.add(says(text, small)),
  }
}

/** Things added one at a time, each waited for, for up to 10 seconds, with `next()`. */
function queue() {
  const added = []
  const waiting = []
  return {
    add(thing) {
      const next = waiting.shift()
      if (next) next(thing)
      else added.push(thing)
    },
    next() {
      if (added.length > 0) return Promise.resolve(added.shift())
      return new Promise((resolve, reject) => {
        const late = setTimeout(() => reject(new Error('Claude wasn\'t asked, or told what to do, in 10 seconds')), 10_000)
        waiting.push(thing => { clearTimeout(late); resolve(thing) })
      })
    },
  }
}
