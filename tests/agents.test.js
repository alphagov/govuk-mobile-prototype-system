// The instructions for agents, followed as an agent would follow them: every
// request in an `http` block of site/agents.md is sent to the server, in
// order, and the answer must be the one the block after it shows. So the
// instructions can't say anything the API doesn't do.
//
// A request block starts with its method and path; the answer after it with
// `HTTP/1.1` and its status. In both, headers come next, then a blank line,
// then the body. These stand for what an agent would have by then:
//
//   <token>        the designer's token
//   <id>           the prototype's id, from the link: the designer started
//                  it in their account, from the app template, as
//                  "Renew a passport"
//   <invitation>   the invitation's id, from the answer that first shows it
//   <ends>         a time within the year
//
// An answer once these are filled in must be exactly that: the same JSON, or
// the same text. One with "…" in it, leaving things out, is checked for its
// status and headers only.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { titled } from '../src/domain/prototype.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, runToken, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
let token
let id

before(async () => {
  token = (await runToken({ STORE: store }, 'ada@example.gov.uk')).token
  id = startPrototype(store, 'ada@example.gov.uk', titled(readFileSync(`${ROOT}templates/app.json`, 'utf8'), 'Renew a passport'))
  running = await startServer({ STORE: store })
})

after(() => {
  running.stop()
  removeStore(store)
})

const instructions = readFileSync(`${ROOT}site/agents.md`, 'utf8')

/** Each `http` block: its first line, its headers, and its body. */
function blocks() {
  return [...instructions.matchAll(/```http\n([\s\S]*?)\n```/g)].map(([, text]) => {
    const [head, ...rest] = text.split('\n\n')
    const [first, ...headers] = head.split('\n')
    return {
      first,
      headers: Object.fromEntries(headers.map(line => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()])),
      body: rest.join('\n\n'),
    }
  })
}

test('the instructions show requests and their answers, in pairs', () => {
  const all = blocks()
  assert.ok(all.length >= 18, `found only ${all.length} blocks`)
  all.forEach((block, index) => {
    if (index % 2 === 0) assert.match(block.first, /^(GET|POST|PUT|DELETE) \/\S*$/, `block ${index + 1}`)
    else assert.match(block.first, /^HTTP\/1\.1 \d{3} /, `block ${index + 1}`)
  })
})

test('every request in the instructions gets the answer they show', async () => {
  const known = { '<token>': token, '<id>': id, '<ends>': new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString() }
  const fill = text => Object.entries(known).reduce((filled, [name, value]) => filled.replaceAll(name, value), text)
  const all = blocks()

  for (let index = 0; index < all.length; index += 2) {
    const asked = all[index]
    const shown = all[index + 1]
    const [method, path] = fill(asked.first).split(' ')
    const headers = Object.fromEntries(Object.entries(asked.headers).map(([name, value]) => [name, fill(value)]))
    const body = asked.body === '' ? undefined : fill(asked.body)
    const response = await fetch(`${running.base}${path}`, { method, headers, body })
    const text = await response.text()

    const status = Number(shown.first.split(' ')[1])
    assert.equal(response.status, status, `${asked.first}: ${text}`)
    for (const [name, value] of Object.entries(shown.headers)) {
      assert.equal(response.headers.get(name)?.split(';')[0], value, `${asked.first}: ${name}`)
    }

    if (shown.headers['content-type'] === 'text/plain') {
      if (!shown.body.includes('…')) assert.equal(text, `${fill(shown.body)}\n`, asked.first)
      continue
    }
    const answer = JSON.parse(text)
    if (shown.body.includes('<invitation>') && !known['<invitation>']) known['<invitation>'] = answer.invitation?.id ?? answer.id

    if (!shown.body.includes('…')) assert.deepEqual(answer, JSON.parse(fill(shown.body)), asked.first)
  }
  assert.ok(known['<invitation>'])
})

test('what the instructions say a template is, it is', async () => {
  const shown = /\[\{ "name": "(\w+)", "title": "([^"]+)", "json": "([^"]+)"/.exec(instructions)
  const listed = (await (await fetch(`${running.base}/templates.json`)).json()).find(({ name }) => name === shown[1])
  assert.deepEqual([listed.name, listed.title, listed.json], shown.slice(1))
})
