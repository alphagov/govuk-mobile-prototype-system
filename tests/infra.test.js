// The AWS hosting, in infra/, against what the server needs of whatever runs
// it: see AGENTS.md, Hosting. Each of these must agree with the Dockerfile or
// the server, and nothing else would notice if one stopped agreeing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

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

test('only the server\'s own task opens the store: nothing in infra/ starts another', () => {
  // SQLite's WAL needs every process using the store to be on one machine,
  // and the store's volume can be mounted on any. The server makes its
  // nightly copy itself, and AWS Backup keeps it.
  const files = readdirSync(new URL('../infra/', import.meta.url)).filter(file => file.endsWith('.tf'))
  assert.ok(files.includes('ecs.tf'))
  const all = files.map(file => read(`infra/${file}`)).join('\n')
  assert.doesNotMatch(all, /aws_scheduler_schedule|aws_cloudwatch_event|ecs:RunTask/)
  assert.equal(all.match(/resource "aws_ecs_task_definition"/g).length, 1)
  assert.equal(all.match(/resource "aws_ecs_service"/g).length, 1)
  assert.match(ecs, /desired_count\s*= 1$/m)
  assert.match(ecs, /deployment_maximum_percent\s*= 100$/m)
  assert.match(read('infra/efs.tf'), /resource "aws_efs_backup_policy" "data" {[^}]*backup_policy {\s*status = "ENABLED"/)
})

test('never logs addresses, as invitation keys are in them', () => {
  assert.doesNotMatch(alb, /access_logs/)
})

const variables = read('infra/variables.tf')
const bootstrap = read('infra/bootstrap/github.tf')
const main = read('src/main.js')
const defaultOf = (name, file = variables) => new RegExp(`variable "${name}" {[^}]*default\\s*=\\s*"([^"]*)"`).exec(file)?.[1]

test('sets the domains people may sign in at, by default those the server allows if it isn\'t told', () => {
  assert.match(ecs, /{ name = "ALLOWED_EMAIL_DOMAINS", value = var\.allowed_email_domains }/)
  assert.equal(defaultOf('allowed_email_domains'), /ALLOWED_EMAIL_DOMAINS \|\| '([^']+)'/.exec(main)[1])
})

test('gives the server the Notify API key as a secret, from Parameter Store, by name: its value is never in Terraform or its state', () => {
  const files = readdirSync(new URL('../infra/', import.meta.url), { recursive: true }).filter(file => file.endsWith('.tf'))
  assert.ok(files.includes('ecs.tf') && files.includes('bootstrap/github.tf'))
  for (const file of files) assert.doesNotMatch(read(`infra/${file}`), /"aws_ssm_parameter"|NOTIFY_API_KEY", value =/, file)
  assert.match(ecs, /secrets = concat\(\s*local\.notify \? \[{ name = "NOTIFY_API_KEY", valueFrom = local\.notify_api_key_arn }\] : \[\],/)
  assert.match(ecs, /notify_api_key_arn = "arn:aws:ssm:\$\{var\.region\}:\$\{data\.aws_caller_identity\.current\.account_id\}:parameter\$\{var\.notify_api_key_parameter\}"/)
})

test('gives the template\'s id, and the key, only once there\'s a template, so it could deploy before Notify was set up', () => {
  assert.match(ecs, /notify\s+= var\.notify_template_id != null/)
  assert.match(ecs, /local\.notify \? \[{ name = "NOTIFY_TEMPLATE_ID", value = var\.notify_template_id }\] : \[\]/)
})

test('signing in is switched on: the template\'s id is a Notify template\'s', () => {
  assert.match(defaultOf('notify_template_id'), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
})

test('lets ECS read that one parameter, and the boundary allows it, by the same name', () => {
  const name = defaultOf('notify_api_key_parameter')
  assert.equal(name, '/govuk-mobile-prototype-system/notify-api-key')
  assert.match(ecs, /data "aws_iam_policy_document" "execution" {\s*statement {\s*actions\s*= \["ssm:GetParameters"\]\s*resources = \[local\.notify_api_key_arn\]\s*}\s/)
  assert.match(ecs, /resource "aws_iam_role_policy" "execution" {[^}]*role\s*= aws_iam_role\.execution\.id/)
  const allowed = /sid\s*= "ReadNotifyApiKey"\s*actions\s*= \["ssm:GetParameters"\]\s*resources = \["arn:aws:ssm:\$\{var\.region\}:\$\{local\.account_id\}:parameter\/\$\{var\.project_name\}\/notify-api-key"\]/.exec(bootstrap)
  assert.ok(allowed, 'bootstrap/github.tf\'s boundary allows ssm:GetParameters on the parameter')
  assert.equal(name, `/${defaultOf('project_name')}/notify-api-key`)
})

test('the image has every directory of this repo\'s the server reads', () => {
  // What `npm run serve` lets it read, but what npm installs or the first
  // stage builds, or the store's volume: each must be copied in, or the
  // server can't start.
  const pkg = JSON.parse(read('package.json'))
  const reads = [...pkg.scripts.serve.matchAll(/--allow-fs-read=\.\/(\S+)/g)].map(([, path]) => path)
    .filter(path => !path.startsWith('node_modules/') && path !== '_site' && path !== 'data')
  assert.ok(reads.includes('viewer'), 'the server reads the viewer app')
  for (const path of reads) assert.match(dockerfile, new RegExp(`^COPY ${path} ${path}$`, 'm'), path)
})

test('names the admins, as a list, none unless someone is added, and gives them to the server as ADMINS', () => {
  assert.match(variables, /variable "admins" {[^}]*type\s*=\s*list\(string\)[^}]*default\s*=\s*\[\]\s*}/)
  assert.match(ecs, /{ name = "ADMINS", value = join\(",", var\.admins\) }/)
  assert.match(main, /process\.env\.ADMINS/)
})

// Each statement of a policy in bootstrap/github.tf, by its name there, with
// its comments taken out.
const statementsOf = name => new RegExp(`^data "aws_iam_policy_document" "${name}" {\\n([\\s\\S]*?)^}$`, 'm').exec(bootstrap)[1].replace(/^\s*#.*$/gm, '').split(/^ {2}statement {$/m).slice(1).map(text => ({
  text,
  actions: [.../^ {4}actions\s*= \[([^\]]*)\]/m.exec(text)[1].matchAll(/"([^"]+)"/g)].map(([, action]) => action),
  resources: /^ {4}resources\s*= \[([^\]]*)\]/m.exec(text)[1].split(',').map(resource => resource.trim()).filter(Boolean),
  conditions: [...text.matchAll(/^ {4}condition {\n([\s\S]*?)^ {4}}$/gm)].map(([, condition]) => condition.trim().replace(/\s+/g, ' ')),
}))
// What the role GitHub Actions deploys with may do, and the most the roles it
// makes may, the server's.
const statements = statementsOf('github_deploy')
const boundary = statementsOf('app_role_boundary')
// Whether a statement allows an action, by its name or a wildcard, as IAM does.
const allows = (statement, action) => statement.actions.some(pattern =>
  new RegExp(`^${pattern.replaceAll('*', '.*').replaceAll('?', '.')}$`, 'i').test(action))

test('the deploy role\'s ECS actions are each named, on this service\'s own ARNs, in this region', () => {
  const ecsStatements = statements.filter(({ actions }) => actions.some(action => /^(ecs:|[^:]*[*?])/i.test(action)))
  assert.ok(ecsStatements.length > 0, 'it may use ECS')
  // The only ones AWS can't limit to a resource.
  const anywhere = ['ecs:DeregisterTaskDefinition', 'ecs:DescribeTaskDefinition']
  const arn = 'arn:aws:ecs:${var.region}:${local.account_id}'
  const own = [
    `"${arn}:cluster/\${var.project_name}"`,
    `"${arn}:service/\${var.project_name}/\${var.project_name}"`,
    `"${arn}:service-deployment/\${var.project_name}/\${var.project_name}/*"`,
    `"${arn}:task-definition/\${var.project_name}:*"`,
  ]
  for (const { actions, resources, conditions } of ecsStatements) {
    for (const action of actions) assert.match(action, /^ecs:[A-Za-z]+$/, `${action} is one ECS action, named`)
    if (resources.includes('"*"')) assert.deepEqual(actions.filter(action => !anywhere.includes(action)), [], 'on any resource')
    else assert.deepEqual(resources.filter(resource => !own.includes(resource)), [], 'only this service\'s')
    assert.ok(conditions.includes('test = local.region_scoped.test variable = local.region_scoped.variable values = local.region_scoped.values'), 'in this region')
  }
  // infra/ecs.tf gives the cluster, the service and the task definition the
  // name these ARNs have.
  assert.match(ecs, /resource "aws_ecs_cluster" "main" {\s*name = var\.project_name\n/)
  assert.match(ecs, /resource "aws_ecs_service" "app" {\s*name\s*= var\.project_name\n/)
  assert.match(ecs, /resource "aws_ecs_task_definition" "app" {\s*family\s*= var\.project_name\n/)
  assert.equal(defaultOf('project_name'), defaultOf('project_name', read('infra/bootstrap/main.tf')))
})

test('the deploy role can\'t run a command in a task, or start one: deploying needs neither', () => {
  for (const action of ['ecs:ExecuteCommand', 'ecs:RunTask', 'ecs:StartTask']) {
    assert.ok(!statements.some(statement => allows(statement, action)), action)
  }
})

test('the deploy role changes only this service\'s DNS records: its address, and its certificate\'s validation', () => {
  const changes = statements.filter(statement => allows(statement, 'route53:ChangeResourceRecordSets'))
  const names = 'route53:ChangeResourceRecordSetsNormalizedRecordNames'
  const types = 'route53:ChangeResourceRecordSetsRecordTypes'
  // ForAllValues is true of a request without the key, so each key must be
  // there too: Null, false.
  const only = (test, name, type) => [
    `test = "ForAllValues:${test}" variable = "${names}" values = [${name}]`,
    `test = "ForAllValues:StringEquals" variable = "${types}" values = ["${type}"]`,
    `test = "Null" variable = "${names}" values = ["false"]`,
    `test = "Null" variable = "${types}" values = ["false"]`,
  ].sort()
  assert.deepEqual(changes.map(({ actions }) => actions), [['route53:ChangeResourceRecordSets'], ['route53:ChangeResourceRecordSets']])
  assert.deepEqual(changes.map(({ resources }) => resources), [['data.aws_route53_zone.main.arn'], ['data.aws_route53_zone.main.arn']])
  assert.deepEqual(changes.map(({ conditions }) => conditions.toSorted()), [
    only('StringEquals', 'var.domain_name', 'A'),
    only('StringLike', '"_*.${var.domain_name}"', 'CNAME'),
  ])
})

test('the name the deploy role may change is the one infra/ serves the site at, written as Route 53 compares it', () => {
  const name = defaultOf('domain_name', bootstrap)
  assert.equal(name, defaultOf('domain_name'))
  assert.equal(defaultOf('hosted_zone_name', bootstrap), defaultOf('hosted_zone_name'))
  // Lower case, with no dot at the end, and nothing that would need escaping.
  assert.match(name, /^[a-z0-9-]+(\.[a-z0-9-]+)+$/)
})

// The agent built in to the Build page, on Amazon Bedrock.
const MODEL = /^\s*agent_model\s*= "([^"]+)"$/m.exec(ecs)[1]
// Everything in infra/ecs.tf that's only there with the agent switched on.
const switched = [...ecs.matchAll(/var\.built_in_agent \? (\[.*\]) : \[\]/g)].map(([, given]) => given)

test('the built-in agent is off unless it\'s switched on, and then all it needs is given, and nothing else', () => {
  assert.match(variables, /variable "built_in_agent" {[^}]*type\s*= bool\s*default\s*= (true|false)\s*}/)
  assert.deepEqual(switched, [
    '[local.agent_designers_arn]',
    '[local.agent_model_arn]',
    '[{ name = "AGENT_MODEL", value = local.agent_model }]',
    '[{ name = "AGENT_DESIGNERS", valueFrom = local.agent_designers_arn }]',
  ])
  // Nothing to do with it is anywhere else, but where it's named: so with it
  // off, neither the task nor its roles have anything of it.
  const rest = ecs.replace(/^\s*#.*$/gm, '').split('\n').filter(line => /agent|bedrock/i.test(line) && !line.includes('var.built_in_agent ? ')).map(line => line.trim())
  assert.deepEqual(rest.map(line => line.split(/\s+= /)[0]), ['agent_model', 'agent_model_arn', 'agent_designers_arn', 'actions'])
  // The settings are the server's.
  for (const setting of ['AGENT_MODEL', 'AGENT_DESIGNERS']) assert.ok(main.includes(`process.env.${setting}`), setting)
  assert.ok(!ecs.includes('AGENT_TEST_URL'))
})

test('the task\'s role may ask one model, by its own name, in the Region the server asks, and never an inference profile', () => {
  // As AWS writes it: a Region, and no account, as the model is AWS's own.
  // https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonbedrock.html
  assert.match(ecs, /agent_model_arn\s*= "arn:aws:bedrock:\$\{var\.region\}::foundation-model\/\$\{local\.agent_model\}"/)
  assert.match(MODEL, /^anthropic\.claude-[a-z0-9-]+$/)
  const task = /^data "aws_iam_policy_document" "task" {\n([\s\S]*?)^}$/m.exec(ecs)[1]
  assert.match(task, /dynamic "statement" {\s*for_each = var\.built_in_agent \? \[local\.agent_model_arn\] : \[\]\s*content {\s*actions\s*= \["bedrock:InvokeModel"\]\s*resources = \[statement\.value\]\s*}\s*}/)
  const region = /const REGION = '([^']+)'/.exec(read('src/adapters/bedrock.js'))[1]
  assert.equal(region, defaultOf('region'))
  assert.equal(region, defaultOf('region', read('infra/bootstrap/main.tf')))
  for (const file of ['infra/ecs.tf', 'infra/bootstrap/github.tf']) assert.doesNotMatch(read(file).replace(/^\s*#.*$/gm, ''), /inference-profile/, file)
})

test('the boundary allows the same model, and no more of Bedrock', () => {
  const asks = boundary.filter(statement => statement.actions.some(action => /^(bedrock|\*)/i.test(action)))
  assert.deepEqual(asks.map(({ actions, resources }) => ({ actions, resources })), [
    { actions: ['bedrock:InvokeModel'], resources: [`"arn:aws:bedrock:\${var.region}::foundation-model/${MODEL}"`] },
  ])
})

test('who has the built-in agent is a parameter made by hand, which ECS and the boundary may read, by the same name', () => {
  const name = defaultOf('agent_designers_parameter')
  assert.equal(name, `/${defaultOf('project_name')}/agent-designers`)
  assert.match(ecs, /agent_designers_arn = "arn:aws:ssm:\$\{var\.region\}:\$\{data\.aws_caller_identity\.current\.account_id\}:parameter\$\{var\.agent_designers_parameter\}"/)
  const execution = /^data "aws_iam_policy_document" "execution" {\n([\s\S]*?)^}$/m.exec(ecs)[1]
  assert.match(execution, /dynamic "statement" {\s*for_each = var\.built_in_agent \? \[local\.agent_designers_arn\] : \[\]\s*content {\s*actions\s*= \["ssm:GetParameters"\]\s*resources = \[statement\.value\]\s*}\s*}/)
  // Those two parameters are all the server's roles may ever read.
  const reads = boundary.filter(statement => statement.actions.some(action => /^(ssm:|\*)/i.test(action)))
  assert.deepEqual(reads.map(({ actions, resources }) => ({ actions, resources })), ['notify-api-key', 'agent-designers'].map(parameter => (
    { actions: ['ssm:GetParameters'], resources: [`"arn:aws:ssm:\${var.region}:\${local.account_id}:parameter/\${var.project_name}/${parameter}"`] })))
  // Its value, designers' addresses, is never here: this repository is public.
  const files = readdirSync(new URL('../infra/', import.meta.url), { recursive: true }).filter(file => file.endsWith('.tf'))
  for (const file of files) assert.doesNotMatch(read(`infra/${file}`), /AGENT_DESIGNERS", value =/, file)
})

test('a task starts only once its roles may read what it\'s given', () => {
  assert.match(ecs, /depends_on = \[[^\]]*aws_iam_role_policy\.execution,[^\]]*aws_iam_role_policy\.task,/)
})

test('nothing is left of the old backup\'s schedule: neither the server\'s roles nor the deploy role may start a task, or use the scheduler', () => {
  for (const [name, all] of Object.entries({ boundary, statements })) {
    for (const action of ['ecs:RunTask', 'scheduler:CreateSchedule', 'scheduler:DeleteSchedule']) {
      assert.ok(!all.some(statement => allows(statement, action)), `${name}: ${action}`)
    }
  }
  assert.ok(!boundary.some(statement => allows(statement, 'iam:PassRole')))
  const passes = statements.filter(statement => allows(statement, 'iam:PassRole'))
  assert.deepEqual(passes.map(({ conditions }) => conditions), [['test = "StringEquals" variable = "iam:PassedToService" values = ["ecs-tasks.amazonaws.com"]']])
})
