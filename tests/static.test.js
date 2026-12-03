// The server and its static files, against a small site in tests/fixtures/site,
// with files that must never be served beside ones that must.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { fileURLToPath } from 'node:url'
import { server, SECURITY_HEADERS } from '../src/adapters/http.js'
import { staticFiles } from '../src/adapters/static.js'

let listening
let base
let site
const logged = []

before(async () => {
  site = await staticFiles(fileURLToPath(new URL('fixtures/site', import.meta.url)))
  const handle = async req => {
    if (req.url === '/throws') throw new Error('a handler failed')
    return site(req)
  }
  listening = server(handle, { log: error => logged.push(error) })
  await new Promise(resolve => listening.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${listening.address().port}`
})

after(() => listening.close())

/**
 * Sends a request exactly as written: `fetch` would tidy the path, taking out
 * `..` before it's sent, and the server must refuse it itself.
 */
function send(path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request(`${base}/`, { method, path }, response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { body += chunk })
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('serves a directory\'s index page', async () => {
  const response = await send('/')
  assert.equal(response.status, 200)
  assert.equal(response.headers['content-type'], 'text/html; charset=utf-8')
  assert.match(response.body, /<title>Home<\/title>/)
})

test('serves a file with the type its extension says', async () => {
  const response = await send('/style.css')
  assert.equal(response.status, 200)
  assert.equal(response.headers['content-type'], 'text/css; charset=utf-8')
  assert.equal(response.body, 'body {}\n')
})

test('ignores the query', async () => {
  assert.equal((await send('/style.css?v=1')).status, 200)
})

test('sends a directory without its slash to the address with one, so its links work', async () => {
  const response = await send('/docs')
  assert.equal(response.status, 301)
  assert.equal(response.headers.location, '/docs/')
  assert.match((await send('/docs/')).body, /<title>Docs<\/title>/)
})

test('answers HEAD with the headers and no body', async () => {
  const response = await send('/style.css', 'HEAD')
  assert.equal(response.status, 200)
  assert.equal(response.headers['content-type'], 'text/css; charset=utf-8')
  assert.equal(response.body, '')
})

test('refuses methods other than GET and HEAD', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const response = await send('/', method)
    assert.equal(response.status, 405, method)
    assert.equal(response.headers.allow, 'GET, HEAD', method)
  }
})

test('serves nothing outside its directory, and nothing hidden', async () => {
  const refused = [
    '/missing.html',
    '/../outside.txt',
    '/docs/../../outside.txt',
    '/%2e%2e/outside.txt',
    '/..%2foutside.txt',
    '/..%5coutside.txt',
    '/link.txt',
    '/.hidden/secret.txt',
    '/.env.txt',
    '/%2ehidden/secret.txt',
    '/docs%2Findex.html',
    '/script.sh',
    '/style.css%00.html',
    '/%E0%A4%A',
  ]
  for (const path of refused) {
    // Through the server, which refuses most of these before the handler
    // sees them, as they aren't plain; and to the handler itself, which
    // refuses them all on its own, in case one ever gets through.
    const response = await send(path)
    assert.ok([400, 404].includes(response.status), `${path}: ${response.status}`)
    assert.doesNotMatch(response.body, /outside|hidden|not served/, path)
    const handled = await site({ method: 'GET', url: path })
    assert.equal(handled.status, 404, `${path}, to the handler`)
    assert.doesNotMatch(String(handled.body), /outside|hidden|not served/, path)
  }
})

test('answers a handler that throws with a 500, logging the error and sending none of it', async () => {
  const response = await send('/throws')
  assert.equal(response.status, 500)
  assert.equal(response.body, '')
  assert.equal(logged.at(-1).message, 'a handler failed')
})

test('every response carries the security headers, whatever its status', async () => {
  const responses = {
    200: await send('/'),
    301: await send('/docs'),
    404: await send('/missing.html'),
    405: await send('/', 'POST'),
    500: await send('/throws'),
  }
  for (const [status, response] of Object.entries(responses)) {
    assert.equal(String(response.status), status)
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      assert.equal(response.headers[name.toLowerCase()], value, `${name} on a ${status}`)
    }
  }
})

test('the Content Security Policy allows nothing inline, and nothing from elsewhere', () => {
  const policy = SECURITY_HEADERS['Content-Security-Policy']
  assert.doesNotMatch(policy, /unsafe|\*|https?:|data:|blob:/)
  assert.match(policy, /default-src 'none'/)
  assert.match(policy, /frame-ancestors 'none'/)
})
