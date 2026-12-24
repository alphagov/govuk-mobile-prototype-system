// Has the fake Claude (tests/helpers/model.js) work on a prototype a step at
// a time, as a test says, through the server as it's really run. So a Build
// page open on it hears what it would of the real one.
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../../src/adapters/sqlite.js'
import { says, using } from './model.js'

// Its turns, by what the designer said to start each, never said twice.
let turns = 0

/**
 * Has the designer signed in with `cookie` ask Claude for something on the
 * prototype `id`, on the server at `base`, whose store is `store`, and Claude
 * start on it. Returns what a test has Claude do next:
 *
 * - `use(name, input)`: uses a tool, and returns what it's told, `{ text,
 *   isError }`
 * - `reply(text)`: answers the designer, and waits for its turn to end
 *
 * Each step counts few enough tokens that no limit on them is reached. More
 * than one prototype can be worked on at once.
 */
export async function askClaude(model, { store, base, cookie }, id) {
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
    reply(text) {
      steps.add(says(text, small))
      return finished(store, id)
    },
  }
}

/**
 * Waits, for up to 10 seconds, for Claude's turn on the prototype `id` to be
 * over, and all of it written to the store `store`. A test that has Claude
 * work ends with this, unless it's heard it finish. Otherwise the server is
 * still writing as the next test starts, and SQLite refuses one of them.
 */
export async function finished(store, id) {
  const file = new DatabaseSync(storePath(store), { readOnly: true })
  try {
    const working = file.prepare('SELECT working FROM conversations WHERE prototype = ?')
    for (let tries = 0; working.get(id)?.working !== 0; tries++) {
      if (tries === 1000) throw new Error('Claude didn\'t finish in 10 seconds')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  } finally {
    file.close()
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
