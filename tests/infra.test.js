// The AWS hosting, in infra/, against what the server needs of whatever runs
// it: see AGENTS.md, Hosting. Each of these must agree with the Dockerfile or
// the server, and nothing else would notice if one stopped agreeing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const dockerfile = read('Dockerfile')
const ecs = read('infra/ecs.tf')
const alb = read('infra/alb.tf')

test('sends requests to the port the image listens on', () => {
  const listens = dockerfile.match(/^ENV .*\bPORT=(\d+)/m)?.[1]
  const exposed = dockerfile.match(/^EXPOSE (\d+)$/m)?.[1]
  const sent = ecs.match(/^\s*container_port\s*=\s*(\d+)$/m)?.[1]
  assert.ok(listens, 'the Dockerfile sets PORT')
  assert.equal(exposed, listens, 'the Dockerfile exposes the port it listens on')
  assert.equal(sent, listens, 'infra/ecs.tf sends requests to it')
})

test('asks /health whether the server is working', () => {
  assert.match(alb, /health_check\s*{[^}]*path\s*=\s*"\/health"/)
})

test('sets ORIGIN to the address people reach it at, over HTTPS', () => {
  assert.match(ecs, /name = "ORIGIN", value = "https:\/\/\$\{var\.domain_name\}"/)
})

test('keeps the store\'s volume at /app/data', () => {
  assert.match(dockerfile, /^VOLUME \/app\/data$/m)
  assert.match(ecs, /data_dir\s*=\s*"\/app\/data"/)
})

test('never logs addresses, as invitation keys are in them', () => {
  assert.doesNotMatch(alb, /access_logs/)
})
