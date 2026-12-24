// An older commit is never deployed over a newer one: infra/latest.sh, run
// against a repository made here, and how the Deploy workflow uses it.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('../infra/latest.sh', import.meta.url))
const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8')

const remote = mkdtempSync(join(tmpdir(), 'deploy-order-'))
after(() => rmSync(remote, { recursive: true, force: true }))

const git = (...args) => execFileSync('git', ['-C', remote, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
const commit = message => {
  git('commit', '--quiet', '--allow-empty', '--message', message)
  return git('rev-parse', 'HEAD')
}
const latest = (from, sha) => spawnSync(SCRIPT, [from, sha], { encoding: 'utf8' })

git('init', '--quiet', '--initial-branch=main')

test('a commit is the latest until main has a newer one, whatever other branches have', () => {
  const older = commit('Older')
  assert.equal(latest(remote, older).stdout, 'latest=true\n')

  git('checkout', '--quiet', '-b', 'another')
  commit('On another branch')
  assert.equal(latest(remote, older).stdout, 'latest=true\n')

  git('checkout', '--quiet', 'main')
  const newer = commit('Newer')
  assert.equal(latest(remote, older).stdout, 'latest=false\n')
  assert.equal(latest(remote, newer).stdout, 'latest=true\n')
})

test('if it can\'t find out, it fails, and says neither', () => {
  const { status, stdout } = latest(join(remote, 'not-there'), 'a'.repeat(40))
  assert.notEqual(status, 0)
  assert.equal(stdout, '')
})

test('the workflow checks before a deploy joins the queue, as joining it pushes out any already waiting', () => {
  const [top, jobs] = workflow.split(/^jobs:\n/m)
  const [check, deploy] = jobs.split(/^  deploy:\n/m)
  assert.match(check, /^  latest:\n/m)
  assert.match(check, /infra\/latest\.sh origin "\$GITHUB_SHA" >> "\$GITHUB_OUTPUT"/)
  assert.doesNotMatch(top + check, /^\s*concurrency:/m, 'nothing before the check joins the queue')
  assert.match(deploy, /^    needs: latest$/m)
  assert.match(deploy, /^    if: .*&& needs\.latest\.outputs\.latest == 'true'$/m)
  assert.match(deploy, /^    concurrency:\n      group: deploy\n      cancel-in-progress: false$/m)
})
