# Working on this repository

How the code is built, and the rules for working on it. [PLAN.md](PLAN.md)
says what we're building and why.

## What it is

The front door for designers prototyping the GOV.UK app: a site with
templates and instructions, an API that agents save prototypes to, invitation
links to share them, the viewer that runs them, and signing in, with a link
by email. Prototypes are written in
the [schema](https://github.com/alphagov/govuk-mobile-prototype-schema)'s
JSON and drawn with the
[component library](https://github.com/alphagov/govuk-mobile-prototype-components).

These rules carry over from `app-prototyping-system/AGENTS.md`, where each
was learned.

## Guardrails

These are the conditions for this work to exist. Breaking any one of them is
a reason to stop and raise it.

- **The engineer who owns this must be able to understand every line.**
  That's GDS policy. It rules out code that can't be read and audited,
  including dependencies.
- **Prototypes carry synthetic data only.** Never real personal data,
  including in tests and fixtures.
- **Minimal dependencies, small attack surface.** Every package is a decision
  for the owner, with its reason written below.
- **This is a real service.** It's hosted and shared, so "it's only a
  prototype" is never a reason to skip a rule.

## Principles

- **Boring technology.** Node's own modules (`node:http`, `node:sqlite`,
  `node:crypto`, `node:test`) before any package. No framework, no bundler,
  no build step for anything the browser runs. ES modules loaded as they are.
- **Hexagonal.** A pure domain at the centre, use cases around it, adapters
  at the edges, everything wired together in one place. The domain knows
  nothing about HTTP, SQLite or the clock.
- **One implementation of any rule.** A prototype is checked with the schema
  repo's own validator, never a copy of it. If two things must agree, a test
  compares them, or there's only one of them.
- **Don't add abstractions speculatively.** Used once, inline it. Functions
  over classes, flat over nested, explicit over clever.

## Dependencies

The only ones allowed, which `tests/dependencies.test.js` holds to:

- At runtime, `govuk-mobile-prototype-schema` (the viewer and the checker) and
  `govuk-mobile-prototype-components` (what the viewer draws with), each from
  its repository, pinned to a release's tag. The library's pin must be the
  one the schema's release pins, which a test checks: move them together.
- For development, Eleventy and the GOV.UK Eleventy plugin, to build the
  site, as in the other two repos. Nothing the server runs uses them.

Node was chosen over Python so the schema's one checker runs on the server
as well as in the browser: see PLAN.md. Its risk is npm's ecosystem, so:

- **No npm package at runtime.** Node's own modules, and the two libraries.
- **No package's install script runs.** `.npmrc` sets `ignore-scripts`, so
  `npm install` and `npm ci` skip them, here and in CI.
- **The server runs under `--permission`**: `npm run serve` lets it read
  only `src/`, the built site, `templates/` and the two libraries' packages, write nothing, and use
  the network, which is why it
  needs Node 26. Widening it is a decision for the owner. A test checks the
  flags.
- **`node:sqlite` doesn't obey the permission model.** It can open or create
  a file anywhere, so the store holds itself to its one file in `data/`: its
  path is only ever a plain name there, `ATTACH` is refused, defensive mode is
  on, and SQL never contains what a request sent, only parameters. Tests
  check each of these.

## Layout

| Path | What it is |
|---|---|
| `src/main.js` | The composition root: the one place the server is put together, and the only place that reads its settings |
| `src/domain/` | What a prototype must be to be kept, and what its id is; when an invitation is live, and what one may say; who may sign in, and when a sign-in link and a session are live. Pure |
| `src/use-cases/` | Checking a prototype without saving it; saving, reading and listing a designer's prototypes; making tokens and finding whose a token is; inviting people, and what someone invited can see; signing in with a link, and the sessions it starts |
| `src/adapters/http.js` | The HTTP server. Sets the security headers on every response, and refuses any address not written the one plain way, before any handler runs. Names the one exception to its referrer policy, for the account pages |
| `src/adapters/account.js` | The pages for signing in, and a designer's account, under `/sign-in/`, `/sign-out` and `/account/`. Made by the server, in the site's shell, with every value escaped. Refuses a form from anywhere but the site |
| `src/adapters/notify.js` | Sends sign-in links by email, through GOV.UK Notify's API, with a token made with `node:crypto` |
| `src/adapters/api.js` | The API agents save prototypes through, under `/api/` |
| `src/adapters/guests.js` | What people invited reach without an account: the prototype an invitation's key opens, for the viewer |
| `src/adapters/sqlite.js` | The store: designers, token hashes, prototypes, every version, invitations, and the hashes of sign-in links and sessions, in one SQLite file. Its tables are made a migration at a time: only ever add one |
| `src/adapters/secrets.js` | Tokens, sign-in links' and sessions' secrets, their hashes, and prototypes' and invitations' ids, from `node:crypto` |
| `src/adapters/static.js` | Serves the files in one directory, and nothing outside it |
| `src/adapters/viewer.js` | Serves the schema's viewer as it is, at /viewer/, with the directories its package lists and the three of the library's `src/` it loads. Its page is sent the policy it states itself, with framing refused, and opens, to someone going to it, only for a live invitation's key. Under `/preview/` it opens for any template. No other page it serves can be gone to |
| `tools/token.js` | Makes the link a designer gives their agent, `/agents.md#token=<token>`, and withdraws tokens, until designers can sign in and do it themselves |
| `tools/backup.js` | Copies the store, as it is at one moment, to a file of its own in `data/`, with SQLite's own backup, safe while the server runs |
| `Dockerfile` | The server as an image: Node 26, the site built in a first stage, no package's install script run, the store a volume at `/app/data`, run as the `node` user |
| `infra/` | Terraform for hosting it on AWS: ECS Fargate behind a load balancer, the store on EFS, the nightly backup, and `deploy.sh`, which the Deploy workflow runs |
| `infra/bootstrap/` | What an admin makes once, before `infra/` can run: the bucket Terraform's state is kept in, and the role GitHub Actions deploys with |
| `tools/icons.js` | Draws the home screen icons as PNGs, with `node:zlib` alone, from the viewer's icon's shapes: `site/apple-touch-icon.png`, which an iPhone asks for by name, and `site/icons/`, which each prototype's manifest lists. A test fails if they're not what it draws |
| `site/` | The site, built by Eleventy with the GOV.UK plugin into `_site/`, which the server serves and git ignores. Its templates page and `/templates.json` are drawn from the schema package's examples |
| `templates/` | The templates, served publicly at `/prototypes/<name>.json` and listed at `/templates/` and `/templates.json`. `app.json` and `arcade.json` began as copies of the schema's examples, and are this site's to change. A test checks each passes the schema's checks, with the bank's tables it uses, and is named for its `id`. The schema's examples are served after them, unlisted, for the viewer's offline cache |
| `skills/` | The skills designers' agents use, in the Agent Skills format, served as written at `/skills/`. `prototype-build` builds a prototype; it began in the schema repo, and moved here, as it uses this site's API. It teaches the schema's language, pointing at the schema's guide rather than restating it. `tests/skills.test.js` checks every example in it with the pinned checker, so moving the pin to a release that changes the language fails until the skill follows |
| `site/account/shell.njk` | The shell the server puts the account pages in: the site's header, navigation and footer, from the GOV.UK plugin's layout, with markers for each page's title and content. Built to `_site/account/shell.html`, and never served itself |
| `docs/sign-in-email.md` | The sign-in email's subject and message, to make its template in GOV.UK Notify |
| `site/agents.md` | The instructions for agents, served as written at `/agents.md` and as a page at `/agents/`. `tests/agents.test.js` sends every request in its `http` blocks and checks the answer is the one shown |
| `data/` | The store's file. Git ignores everything in it |
| `tests/` | `node:test`, built into node. The acceptance tests run `npm start` and `npm run token` themselves, as they're really run, each file with a store of its own |

## The API

Agents save prototypes through it, with a token in an `Authorization: Bearer`
header, never a cookie. `src/adapters/api.js` lists its addresses.

- **The server makes a prototype's id**, so nobody can take one another is
  using, or guess one.
- **Every save is a new version.** Nothing is overwritten.
- **Someone else's prototype is answered as one that doesn't exist**, so
  nobody can find out which ids are in use.
- **What's wrong comes back as `{ errors: [...] }`**, sentences an agent can
  act on.
- **A prototype is kept exactly as it was sent**, after being checked.
- **A designer shares a prototype with invitations**, each a link to the
  viewer with a secret in it, the invitation's key:
  `/viewer/?prototype=<key>`. The viewer loads `/prototypes/<key>.json`, and
  the key decides which prototype that is. It's shown once, as only its hash
  is kept. There's no cookie: a phone's home screen keeps the key in the
  address it starts at. Each invitation has a key of its own, never the
  prototype's id, so one can be withdrawn without the others.
- **An invitation is checked on every request**, so withdrawing one, or its
  ending, shuts people out at once. Withdrawn invitations are kept, marked,
  so the designer can see what was shared.
- **Checked with the schema's own checks**, `src/domain/check.js` in its
  package, exactly as its viewer makes them, before anything is kept: the
  schema, custom components and their images, and the bank's tables. What's
  wrong comes back in the viewer's own words. `src/main.js` reads the
  schema's files and the bank's tables from the package when it starts.
- **An agent can check a prototype without saving it**, at `/api/check`, as
  often as it likes while it builds one: the same checks, answered the same
  way, with nothing kept. It needs the designer's token, as saving does, so
  only people trusted to save can give the server that work.

## Signing in

Designers sign in to the site with a link sent by email. No passwords. Anyone
with an address at one of `ALLOWED_EMAIL_DOMAINS` can, matched exactly, not
subdomains. `src/adapters/account.js` lists its addresses.

- **The link works once, for 15 minutes.** Its secret is over 255 random
  bits, kept only as its hash. An address is sent at most 5 an hour.
- **Opening the link doesn't sign in.** Its page has a Sign in button, which
  does. Email security scanners, such as Microsoft's Safe Links, open links
  in emails before people do, and would use it up.
- **Signing in starts a session**, another secret, kept only as its hash, in
  a cookie: `__Host-session`, `HttpOnly`, `Secure`, `SameSite=Lax`,
  `Path=/`, no `Domain`. It lasts 7 days. Signing out ends it at once. An
  ended session is kept, marked, as a withdrawn token is.
- **The first time someone signs in, they're added as a designer**, by their
  address, lower-cased. If `npm run token` made one for that address, it's
  them.
- **The API never reads the cookie.** It takes only tokens, so another site
  can't make a request to it with someone's session.
- **The email is sent through GOV.UK Notify**, with the template in
  `docs/sign-in-email.md`. If Notify answers with an error, the person sees
  GOV.UK's "Sorry, there is a problem with the service", and the log says
  what Notify answered, never the address or the link.
- **Without a Notify key**, on this machine, the link is printed, with a line
  saying why. Hosted, over HTTPS, the page says signing in isn't available
  yet, and sends nothing.
- **The pages are made by the server**, as they depend on who's asking, in a
  shell Eleventy builds, so the header, navigation and footer are in one
  place. No templating package: `html` in `account.js` escapes every value
  it puts in a page.

Later, a signed-in designer will make and withdraw their own tokens, and see
their prototypes and invitations, in their account.

## Commands

With Node 26, as `.nvmrc` says: `nvm use`.

```
npm install  # install scripts never run
npm start    # builds the site, then serves it, at http://127.0.0.1:8002/
npm run serve # serves what's built, without building it
npm test     # builds the site, then runs everything
npm run token -- <email> [label]   # a link for a designer's agent, with a token in it
npm run token -- --withdraw <link or token>   # stops one token working
npm run token -- --withdraw-all <email>       # stops all of a designer's
npm run icons  # draws the home screen icons again, after changing tools/icons.js
npm run backup -- [name]  # copies the store to data/<name>, while it runs
```

`PORT` and `HOST` change where it listens. It listens only on this machine
unless `HOST` says otherwise. `STORE` names the store's file in `data/`,
`system.db` unless it says otherwise. `ORIGIN` is the address people reach
the site at, which invitation and sign-in links start with, and which a
form's `Origin` must be: the address it listens on unless it says otherwise.

For signing in: `NOTIFY_API_KEY` is GOV.UK Notify's API key, a secret.
`NOTIFY_TEMPLATE_ID` is the sign-in email's template, and must be set if the
key is. `NOTIFY_URL` is Notify's API, `https://api.notifications.service.gov.uk`
unless it says otherwise. `ALLOWED_EMAIL_DOMAINS` are the domains people may
sign in at, comma separated, `dsit.gov.uk` unless it says otherwise. With
none of them set, `npm start` prints each sign-in link, to sign in locally.

## Hosting

The `Dockerfile` makes an image of the server. Whatever runs it needs to:

- **keep `/app/data`**, the volume the store is in, and copy `npm run backup`'s
  copies somewhere else, on a schedule;
- **ask `/health`** whether it's working: `200` if it and its store answer,
  `503` if the store doesn't;
- **stop it with a signal, `SIGTERM`**: it finishes requests under way, closes
  the store, and exits with `0`, within ten seconds;
- **set `ORIGIN`** to the address people reach it at, over HTTPS, as
  invitation and sign-in links start with it, and forms must come from it;
- **give it `NOTIFY_API_KEY` as a secret**, and `NOTIFY_TEMPLATE_ID`, to
  send sign-in links;
- **never log addresses.** An invitation's key is in its link's address and
  in `/prototypes/<key>.json`, so a proxy or load balancer logging paths or
  queries would log the keys.

**It's hosted on AWS**, at
<https://app-prototypes.sandbox.training.once.service.gov.uk>, in the
`once-training-sandbox` account, in London (`eu-west-2`). `infra/` is the
Terraform for it, and `tests/infra.test.js` checks it agrees with the
`Dockerfile` and the server.

- **It's on a gov.uk address**, so nothing is behind a login. The load
  balancer serves the site only at that address. Anything sent to its own AWS
  address gets a plain 404, as a page that looks like GOV.UK, on an address
  that isn't gov.uk, gets flagged as phishing.
- **What's a designer's is open only with a secret**: a prototype, with a
  live invitation's key, and `/api/`, with a token. The viewer's page opens
  only with a live invitation's key, and says, in plain text, that the
  prototype isn't open for anything else. `/preview/` opens it for any
  template. `tests/viewer.test.js` checks this, for a browser and for a
  crawler.
- **An address is served only as it's written.** The server refuses, with a
  400, any address not written the one plain way: no `%` escape, doubled
  slash, backslash, `.` or `..`. Otherwise another spelling of a path, such
  as `//viewer/preview/viewer/`, could pass the viewer's gate as one page and
  be served as another. Every address the site has is written that way.
- **One task, so one server writes the store.** The old task stops before the
  new one starts, so each deploy is a short outage. Don't run more than one
  without moving the store off SQLite.
- **The store is on EFS**, at `/app/data`. Every night a task of its own runs
  `npm run backup -- nightly.db`, and AWS Backup keeps a daily copy of the
  whole file system for 35 days.
- **Nothing logs addresses.** The load balancer's access logs are off.
- **The Notify API key is in Parameter Store**, a SecureString named
  `/govuk-mobile-prototype-system/notify-api-key`, made by hand. Terraform
  only names it, so its value is never in Terraform or its state. ECS gives
  it to the server as `NOTIFY_API_KEY`, and the execution role may read that
  one parameter. Its default key needs no `kms:Decrypt`. The template's id
  is `notify_template_id` in `infra/variables.tf`: until it's set, the key
  isn't given, and signing in says it isn't available yet.
- **Tagged as the account's other resources are**: `Product`, `Service`,
  `Component`, `Environment`, `Owner` and `Source`, in each `provider`.

**Each commit to `main` is deployed**, once its tests pass: the Test
workflow calls the Deploy workflow. Each deploy is a short outage, as
above, so merging is releasing. Deploys run one at a time. A merge made
while one runs waits for it, but only the latest waits: if there are
several, the others are skipped, as the latest has their changes too.

To deploy `main` again by hand, go to Actions, Deploy, and run the
workflow, or:

```
gh workflow run deploy.yml --ref main
```

It signs in to AWS as the `github-deploy-govuk-mobile-prototype-system` role.
Only this repository's `main` can use it. The role can change only what this
service uses, and any role it makes is held to a permissions boundary, so it
can't make one more powerful than the service needs. Both are in
`infra/bootstrap/github.tf`.

**To switch signing in on**, in this order:

1. Make a GOV.UK Notify service, and in it an email template, from
   `docs/sign-in-email.md`.
2. Make a live API key for it. Notify sends only to its team's addresses
   until the service is live, so ask Notify to make it live, or add the
   people who'll sign in to its team, or its guest list.
3. Put the key in Parameter Store:
   ```
   gds aws once-training-sandbox-admin -- aws ssm put-parameter --region eu-west-2 \
     --name /govuk-mobile-prototype-system/notify-api-key --type SecureString --value '<key>'
   ```
4. Have an admin apply `infra/bootstrap/`, as below, so the server's roles
   may read it.
5. Set `notify_template_id`'s default, in `infra/variables.tf`, to the
   template's id, in a pull request, and merge it.

To make a token, run `npm run token` inside the task, with ECS Exec. You need
the Session Manager plugin for the AWS CLI:

```
gds aws once-training-sandbox-admin -- aws ecs execute-command \
  --cluster govuk-mobile-prototype-system --task <task id> --container app \
  --interactive --command "npm run token --silent -- <email> [label]"
```

Terraform's state is shared, in the bucket
`govuk-mobile-prototype-system-tfstate-046867677977`, and locked while anyone
applies. To see what a change would do before deploying it:

```
cd infra
gds aws once-training-sandbox-admin -- terraform init
gds aws once-training-sandbox-admin -- terraform plan -var image_tag=<the tag deployed>
```

`infra/bootstrap/` is applied by an admin, by hand, with
`gds aws once-training-sandbox-admin -- terraform apply`. The deploy role
can't change it.

CI builds it on every pull request. `tests/hosting.test.js` checks the health check, the clean stop and
the backup, against the server as `npm run serve` runs it.

## Security

- **Everything a designer or an agent sends is untrusted.** Cap its size,
  then check its shape. Never assume valid JSON is the right shape.
- **Every response carries a strict Content Security Policy**, set in one
  place no handler can bypass. No `unsafe-inline`, no inline script or style.
  The one inline script allowed is GOV.UK Frontend's, by the hash its
  documentation gives; `tests/site.test.js` fails if the built site has any
  other, or any inline style or event handler. The viewer's pages are sent
  the policy the viewer's page states.
- **A secret is stored only as a hash**, compared in constant time. That
  includes invitations' keys, sign-in links, sessions and API tokens.
- **A session is in a cookie only browsers on this site send**:
  `__Host-session`, `HttpOnly`, `Secure`, `SameSite=Lax`. The API never
  reads it. Every account page is `Cache-Control: no-store`.
- **A form is taken only from this site.** Every `POST` to a page needs an
  `Origin` equal to `ORIGIN`, or it's refused with a 403, before anything is
  done. For browsers to send it, the account pages are sent
  `Referrer-Policy: same-origin`, the one exception to `no-referrer`, which
  makes a browser say its forms come from `null`. It's named beside the
  security headers, in `src/adapters/http.js`. So a sign-in link's address,
  with its secret, can reach this site, and only this site, as a `Referer`.
  Nothing logs addresses.
- **Opening a link never signs in**, so a scanner opening it first can't use
  it up. Only the button on its page does.
- **A designer's token is given in a link**, the instructions for agents
  with the token after `#token=`, so a designer never handles a token on its
  own. Nothing after a `#` is sent to a site, so it isn't logged on the way.
  A token can be withdrawn, and is kept, marked, as an invitation is.
- **An invitation's key is in its address**, so no referrer is ever sent,
  nothing logs addresses, and answers to it are never cached.
- **Prototypes are never indexed.**
- **Hosted only on an address we're sure of.** A GOV.UK-looking page with
  fields, on an address that isn't gov.uk, was flagged as phishing within
  hours.

## Testing

- **Test behaviour, not implementation.** Use fake ports, never a mocking
  library.
- **Acceptance tests first**: real HTTP requests against the running server,
  as an agent or a viewer would make them. Unit tests for pure logic with
  real edge cases. Integration tests only where a cross-layer interaction is
  tricky.
- **See a test fail before trusting it.** Break what it covers, and watch it
  go red.
- **An instruction is not a guard.** Prefer a test that will start failing
  when someone forgets something.
- **Run the full local gate before saying anything is done**, and say plainly
  what failed.

## Working

- **One pull request at a time, onto `main`, then stop** for review.
- **Write as GOV.UK does**: plain English, short sentences, in docs, commit
  messages and the site.
