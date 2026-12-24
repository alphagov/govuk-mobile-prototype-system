# Working on this repository

How the code is built, and the rules for working on it. [PLAN.md](PLAN.md)
says what we're building and why.

## What it is

The front door for designers prototyping the GOV.UK app: a site with
templates, signing in, with a link by email, the Build page, where a designer
asks Claude, on Amazon Bedrock, to change their prototype, and watches it
change, invitation links to share it, and the viewer that runs it. Prototypes
are written in the
[schema](https://github.com/alphagov/govuk-mobile-prototype-schema)'s JSON and
drawn with the [component
library](https://github.com/alphagov/govuk-mobile-prototype-components).

**Claude, on the Build page, is the one way to change a prototype.** Designers
could bring an agent of their own, with links, tokens, an API, an MCP server
and published skills, until 24 December 2026, when David decided "the bedrock
chat works much better than bring your own agent. lets make it the default and
retire the skill, agent links etc". So there's one way to work, and much less
code.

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

- At runtime, `govuk-mobile-prototype-schema` (the engine the viewer runs,
  and the checker) and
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
- **Node is one exact release, the same everywhere**: `.nvmrc`, both of the
  `Dockerfile`'s images, and `engines`, which a test holds together. A
  floating `26` would leave the release deployed to whenever the image was
  last built. It's never older than 26.15.1, as every 26.x before it can be
  made to run an attacker's code by malformed JSON (CVE-2026-143945), and the
  server parses whatever it's sent. Move it with each security release:
  nothing moves it for us.
- **The server runs under `--permission`**: `npm run serve` lets it read only
  `src/`, the built site, `templates/`, `viewer/`, the two libraries' packages
  and `data/`, write only `data/`, and use the network, which is why it needs
  Node 26. `npm run backup` may read only `src/`, `tools/` and `data/`, and
  write only `data/`. Widening either is a decision for the owner. A test
  checks the flags. David widened it to read `viewer/` on 10 December 2026,
  when the viewer app moved here: it replaces reading the same files from the
  schema's package. Shaun widened it to read and write `data/` on 18 December
  2026, to move to Node 26.15.1, which fixes a critical security flaw: see
  below. It's for David to review.
- **`node:sqlite` obeys the permission model**, since Node 26.15.1, so the
  server and the backup may read and write `data/`, where the store is, and
  nowhere else. Before, it could open or create a file anywhere. The store
  still holds itself to its one file there, and the copies made of it: each
  path is only ever a plain name, `ATTACH` is refused, defensive mode is on,
  and SQL never contains what a request sent, only parameters. Tests check
  each of these.

## Layout

| Path | What it is |
|---|---|
| `src/main.js` | The composition root: the one place the server is put together, and the only place that reads its settings |
| `src/domain/` | The rules. What a prototype must be to be kept, and who may open it; what an image in the chat may be, read from its bytes, and for how long it's kept, in `image.js`; what each role lets people see and change, in `people.js`; what a designer may start one with; how a draft is shown and edited, and how often; when an invitation is live; who may sign in, and when a link and a session are live; when the nightly copy is due; what may be shown on the Build page; what a message may be, and how many may be sent; which looks there are; the built-in agent's limits, what it's told, and what the designer is told when it stops; and what it costs, in `cost.js`, the one place with prices. Pure |
| `src/use-cases/` | Starting, listing, opening, deleting and restoring prototypes; viewing, editing and saving a draft; inviting people; signing in; people, their roles and budgets, and the record of changes; what Claude has cost; the Build page: watching, talking, showing, choosing a look; and the nightly copy |
| `src/adapters/http.js` | The HTTP server. Sets the security headers on every response, and refuses any address not written the one plain way, before any handler runs. Names the one exception to its referrer policy, for the account pages and the Admin section |
| `src/adapters/account.js` | The pages for signing in, and a designer's account, under `/sign-in/`, `/sign-out` and `/account/`. Refuses a form from anywhere but the site, and finds who's signed in, for these and `prototype-pages.js` |
| `src/adapters/prototype-pages.js` | The pages of a designer's prototypes, under `/account/prototypes/`: the list of them, starting one, sharing it, by inviting people and withdrawing invitations, and deleting it |
| `src/adapters/admin-pages.js` | The Admin section, under `/admin/`, for managers and admins: its front page, with whether images in the chat are on, the form to turn them on and off, and who may see any of it. Refuses a form from anywhere but the site, and finds who's signed in, for it, `people-pages.js`, `cost-pages.js` and `all-prototypes-pages.js`. See "The Admin section", below |
| `src/adapters/admin-link.js` | Puts Admin in the navigation of every page, for those who may see the section, as each page is sent, and has none of those cached |
| `src/adapters/all-prototypes-pages.js` | Every designer's prototypes, under `/admin/prototypes/`, for managers and admins, and, for admins, restoring one deleted |
| `src/adapters/people-pages.js` | The pages of people, under `/admin/people/`, for managers and admins: everyone, a page for each person, by their id, never their address, a form for each thing that can be changed about them, and the record of changes |
| `src/adapters/cost-pages.js` | What Claude has cost, under `/admin/costs/`, for managers and admins: this month, each earlier one, and the root admin's form for the month's limit |
| `src/adapters/pages.js` | What those pages are made of: the site's shell, the answers they give, never cached, with the one that refuses a form from another site, and GOV.UK Frontend's components, with every value escaped by `html` |
| `src/adapters/notify.js` | Sends sign-in links by email, through GOV.UK Notify's API, with a token made with `node:crypto` |
| `src/use-cases/tools.js` | The tools Claude changes a prototype with, each calling its use case |
| `src/guidance/` | What Claude is told about building prototypes: `building.md`, sent with every request, and `references/`, which it reads one at a time, with a tool, when it needs to. See "The built-in agent" |
| `src/use-cases/built-in-agent.js` | The built-in agent's loop: asks the model, uses the tools it asks for, says its reply, and counts the tokens each answer used. It says so if a restart stopped it. `src/domain/reply.js` splits a long reply into messages, without breaking its Markdown, which it reads with `viewer/message.js` |
| `src/use-cases/spending.js` | Keeps the count of what the built-in agent uses, and says whether the model may be asked, by the limits on what it costs |
| `src/adapters/guests.js` | A designer's prototype, for the viewer: to people invited, by an invitation's key, without an account, and to the designer, by its id, signed in. Says which names are a designer's prototype's, never a template's |
| `src/adapters/build.js` | The Build page's addresses, under `/build/`: the one that goes to the viewer, its stream of events, the draft it runs, where the designer's messages are sent, where they clear the chat, where the page asks to upload an image, and gets one to show, where how rough it looks is chosen, and where its Share button gets the prototype's link, making an invitation if it has none, for the prototype's designer alone |
| `src/use-cases/images.js` | Images in the chat: letting the designer's page upload one, checking each one each time it's read, showing it, and deleting them, and turning them on and off for everyone. See "Images in the chat" |
| `src/adapters/image-bucket.js` | The private bucket they're kept in, on S3, in London: signs the form a browser uploads one with, reads one, no more of it than it may be, and deletes one |
| `src/adapters/uploads.js` | Which images each prototype's designer has been allowed to upload in the last day, in this server's memory: to cap how many, and to delete those never sent |
| `src/adapters/bedrock.js` | Asks Claude, on Amazon Bedrock, in London, for the agent built in to the Build page: its address, the model's name, caching and errors. See "The built-in agent", below |
| `src/adapters/task-credentials.js` | The server's own credentials for AWS, its ECS task's role's, from the address ECS gives them at, held in memory and renewed before they end. One holder of them, for Bedrock and the images' bucket |
| `src/adapters/aws-signature.js` | Signs a request to AWS, and the form a browser uploads an image to S3 with, with Signature Version 4, made with `node:crypto`. Checked against AWS's own published examples |
| `src/adapters/edits.js` | When each prototype's draft was edited in the last minute, to cap how often it may be, in this server's memory |
| `src/adapters/watching.js` | Who's watching each prototype on the Build page, in this server's memory |
| `src/adapters/conversations.js` | What a designer and Claude have said on each prototype's Build page, which it keeps in the store; and whether Claude is working, and the model's side of each conversation, in this server's memory |
| `src/adapters/cookies.js` | Reads cookies, and the session's, which the account pages, the Admin section, the viewer's gate, a designer's own prototype and the Build page find who's signed in by |
| `src/adapters/sqlite.js` | The store: designers, prototypes, marked if deleted, with how rough each looks, every version, each one's draft, invitations, with their keys, the hashes of sign-in links and sessions, the tokens the built-in agent has used, and what's been said on each Build page, with only the ids of any images, in one SQLite file. Overwrites what's deleted. Its `tokens` table is what's left of agents' tokens: nothing reads it. Its tables are made a migration at a time: only ever add one. Copies itself to another file, and checks a copy is whole |
| `src/adapters/nightly-files.js` | The nightly copy's files, in `data/`: made as `part-nightly.db`, checked, and only then renamed over `nightly.db` |
| `src/adapters/secrets.js` | Sign-in links' and sessions' secrets, invitations' keys, their hashes, and prototypes', invitations' and images' ids, from `node:crypto` |
| `src/adapters/static.js` | Serves the files in one directory, and nothing outside it |
| `src/adapters/viewer.js` | Serves the viewer: the app, from `viewer/`, at /viewer/, and the engine, from the schema's package, with the directories it lists, the sandbox's runtime at /viewer/sandbox/, and the three of the library's `src/` it loads. Its page is sent the policy it states itself, with framing refused, and opens, to someone going to it, three ways, written in one place: for a live invitation's key; for any template, under `/preview/`; and for a designer's own prototype, by its id, to them, signed in, when it can be the Build page. No other page it serves can be gone to. Puts the look a prototype's designer chose on its page |
| `viewer/` | The viewer app, in the browser: the page around the phone, its notes, looks, home screen and service worker, and the Build page's panel (`build.js`), with how its messages are read, Claude's from a little Markdown (`message.js`), its Share button (`share.js`), and adding images (`add-images.js`), with how big one may be (`image.js`), which the server checks by too. ES modules, loaded as they are. `main.js` is its composition root, and the only file of its that imports the engine. See "The viewer", below |
| `tools/backup.js` | Copies the store by hand, as it is at one moment, to a file of its own in `data/`, with SQLite's own backup, safe while the server runs. Never to `nightly.db`, which is the server's. Run only on the server's own machine: see "Hosting" |
| `Dockerfile` | The server as an image: Node, at the release `.nvmrc` names, the site built in a first stage, no package's install script run, the store a volume at `/app/data`, run as the `node` user |
| `infra/` | Terraform for hosting it on AWS: ECS Fargate behind a load balancer, the store on EFS, AWS Backup's daily copy of it, the private bucket images in the chat are in, `images.tf`, and `deploy.sh`, which the Deploy workflow runs |
| `infra/bootstrap/` | What an admin makes once, before `infra/` can run: the bucket Terraform's state is kept in, and the role GitHub Actions deploys with |
| `tools/icons.js` | Draws the home screen icons as PNGs, with `node:zlib` alone, from the viewer's icon's shapes, which a test holds to `viewer/icon.svg`: `site/apple-touch-icon.png`, which an iPhone asks for by name, and `site/icons/`, which each prototype's manifest lists. A test fails if they're not what it draws |
| `site/` | The site, built by Eleventy with the GOV.UK plugin into `_site/`, which the server serves and git ignores. `/templates.json` is drawn from `templates/`. Its navigation is Get started, Prototypes and Your account; the page on adding a prototype to a phone's home screen is linked from the footer. David decided both, on 16 and 17 December 2026. The server adds Admin to it, for those who may see that section: see "The Admin section". `/templates/`, where the templates were listed, goes to `/account/prototypes/`, with a `303`. The navigation marks the one item with the longest address a page's starts with, a filter in `site/eleventy.config.js` that replaces the GOV.UK plugin's, which would mark Your account on a prototype's pages too. `tests/site.test.js` holds all of it |
| `templates/` | The templates, served publicly at `/prototypes/<name>.json`, listed at `/templates.json`, and opened to try at `/preview/viewer/?prototype=<name>`, which the page to start a prototype links to. There are two: the GOV.UK app, `app.json`, which began as a copy of the schema's example, and an empty screen, `empty-screen.json`. They're this site's to change. David decided on 16 December 2026 that these are the only two: a test holds the list to them, the GOV.UK app first. A test checks each passes the schema's checks, with the bank's tables it uses, and is named for its `id`. They're the prototypes the viewer comes with, which it keeps for working offline. The schema's own examples aren't served |
| `site/account/shell.njk`, `site/account/prototypes/shell.njk`, `site/admin/shell.njk` | The shells the server puts the account pages and the Admin section in: the site's header, navigation and footer, from the GOV.UK plugin's layout, with markers for each page's title and content. Built to `_site/account/shell.html`, whose navigation marks Your account, `_site/account/prototypes/shell.html`, for the pages of a designer's prototypes, which marks Prototypes, and `_site/admin/shell.html`, for the Admin section, which marks nothing, as the server adds Admin. A test holds them the same but for that. Never served themselves |
| `site/assets/copy-link.js` | The buttons that copy a link: each live invitation's, on a prototype's page, where there may be several. A file, as no script may be inline |
| `site/assets/viewer.scss` | GOV.UK Frontend for the viewer's page, built by Eleventy to `/assets/viewer.css`: only the components the viewer uses, no global styles, in a cascade layer under the viewer's own. See "The viewer", below |
| `site/assets/invitations.css` | On a prototype's page, what joins each live invitation's row to the row under it, with its link and the button to withdraw it |
| `site/assets/managing.css` | On the Admin section's pages, what fits them to a phone: a wide table scrolls by itself, not the page |
| `site/assets/prototype-list.css` | On a designer's list of their prototypes, what fits the table to a phone, with the three links beside each prototype one under another, each easy to press, and puts them on one line on a wider page |
| `docs/restore.md` | How to restore the store, from `nightly.db` or from AWS Backup, first as a rehearsal, and what of it hasn't been tried |
| `docs/sign-in-email.md` | The sign-in email's subject and message, to make its template in GOV.UK Notify |
| `tests/helpers/bucket.js` | A fake of S3, which holds an upload to the policy it's signed with, as S3 does |
| `tools/chrome.js`, `tools/firefox.js` | Drive the installed Chrome and Firefox, headless, with node's own `WebSocket`, for the viewer's tests in a browser. Began as copies of the schema repo's. Each stops its browser if it doesn't start |
| `data/` | The store's file. Git ignores everything in it |
| `tests/` | `node:test`, built into node. The acceptance tests run `npm start` themselves, as it's really run, each file with a store of its own |

## Prototypes and drafts

- **A prototype is started only in the designer's account**, from a template.
  Only Claude changes one, by editing its draft, and saves the draft as a
  version. Tests start and change theirs with `tests/helpers/prototypes.js`,
  through the same use cases, straight in the store.
- **Each prototype has one draft**, on the server, in the store's `drafts`
  table, only while it's been edited since the latest version: without a row,
  the draft is that version. Saving starts it again from the new version, in
  the same transaction. Only the draft is kept, never a history of its edits.
  It's hidden with its prototype when that's deleted.
- **It's edited a piece at a time** (`src/use-cases/drafts.js`): Claude views
  numbered lines, at most 2,000 at once, replaces one exact piece of text,
  there once, or inserts lines after a line, and can start it again from the
  latest version. Each edit answers which lines hold what changed, and what
  the checks say of the draft now. The edit is made either way, so errors are
  fixed on the way. Saving checks it again, and saves nothing that doesn't
  pass.
- **Every edit is an operation on strings** (`src/domain/draft.js`): no
  pattern, shell or `eval`. Nothing Claude sends is ever run.
- **Edits are capped**: a draft may be as big as a prototype may be, 5MB, and
  have 60 edits a minute, counted in this server's memory
  (`src/adapters/edits.js`).
- **Checked with the schema's own checks**, `src/domain/check.js` in its
  package, exactly as its viewer makes them, on each edit, and before a
  version is kept: the schema, custom components and their images, and the
  bank's tables. What's wrong comes back in the viewer's own words.
  `src/main.js` reads the schema's files and the bank's tables from the
  package when it starts.
- **Every save is a new version**, kept exactly as its draft was. Nothing is
  overwritten.
- **The server makes a prototype's id**, so nobody can take one another is
  using, or guess one.
- **Someone else's prototype is answered as one that doesn't exist**, so
  nobody can find out which ids are in use. So is one that's been deleted.

## Invitations

- **A designer shares a prototype with invitations**, each a link to the
  viewer with a key in it: `/viewer/?prototype=<key>`. The viewer loads
  `/prototypes/<key>.json`, and the key decides which prototype that is.
  There's no cookie: a phone's home screen keeps the key in the address it
  starts at. Each has a key of its own, never the prototype's id, so one can
  be withdrawn without the others.
- **A link belongs to the prototype, not to the people it's sent to**, so it
  isn't a secret, shown once. David decided this on 17 December 2026. So the
  store keeps each one's key, in `invitations.key`, and a live one's link is
  shown on the prototype's page, and by the Build page's Share button. One
  made before then has only its key's hash, so its link can't be shown, though
  it still works.
- **A key is still random and unguessable**: 260 bits from `node:crypto`, so
  nobody finds a prototype by trying addresses. It's found by its hash,
  `invitations.hash`. It's in the address, so no referrer is sent, nothing
  logs addresses, and answers to it are never cached. Never log a link.
- **An invitation has no end.** It works until it's withdrawn, as David
  decided on 16 December 2026. Those made before then could be given one, and
  still end then: the store keeps `invitations.ends_at`, and `isLive`, in
  `src/domain/invitation.js`, checks it. That's the only code left about ends.
- **It's checked on every request**, so withdrawing one shuts people out at
  once. Withdrawn ones are kept, marked, so the designer can see what was
  shared.

## Old addresses

Designers and their agents still have the addresses from before 24 December
2026. `src/main.js` answers `/api/`, `/mcp`, `/skills/` and `/agents.md` with
      a `410`, and a sentence saying what to do instead, and sends a person
      who opens `/agents/` or `/account/agents` to `/get-started/`, with a
      `303`. Take them out after March 2027.

Tokens made before then do nothing, as nothing reads them. The store still has
their table, of hashes and labels. A migration could drop it, once we're sure
we won't go back: until then, going back to the code before would make those
that weren't withdrawn work again.

## Signing in

Designers sign in to the site with a link sent by email. No passwords. Anyone
with an address at one of `ALLOWED_EMAIL_DOMAINS` can, matched exactly, not
subdomains. `src/adapters/account.js` lists its addresses.

- **The link works once, for 15 minutes.** Its secret is over 255 random
  bits, kept only as its hash. An address is sent at most 5 an hour.
- **Opening the link doesn't sign in.** Its page has a Sign in button, which
  does. Email security scanners, such as Microsoft's Safe Links, open links
  in emails before people do, and would use it up.
- **Signing in starts a session**, another secret, kept only as its hash, in a
  cookie: `__Host-session`, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no
  `Domain`. It lasts 7 days. Signing out ends it at once. An ended session is
  kept, marked.
- **Someone already signed in who opens `/sign-in/`** goes to their
  prototypes, with a `303`. A link in an email still opens, as it may be for
  a different address.
- **The first time someone signs in, they're added as a designer**, by their
  address, lower-cased.
- **The email is sent through GOV.UK Notify**, with the template in
  `docs/sign-in-email.md`. If Notify answers with an error, the person sees
  GOV.UK's "Sorry, there is a problem with the service", and the log says
  what Notify answered, never the address or the link.
- **Without a Notify key**, on this machine, the link is printed, with a line
  saying why. Hosted, over HTTPS, the page says signing in isn't available
  yet, and sends nothing.
- **The pages are made by the server**, as they depend on who's asking, in a
  shell Eleventy builds, so the header, navigation and footer are in one
  place. No templating package: `html` in `pages.js` escapes every value
  it puts in a page.

## Your prototypes

A designer starts a prototype at `/account/prototypes/new`, from one of the
templates `/templates.json` lists, read from the built site, so there's one
list. Each can be tried first, under `/preview/`, in a new tab. Their title
replaces the template's, it's saved as version 1, through the checks every
save has, and they go straight to its Build page, with a `303`.

A signed-in designer sees their prototypes at `/account/prototypes/`,
"Your prototypes", newest first, with the button to start one. The
navigation calls it Prototypes, and marks it there and on each page under
it. Signing in goes there. Each has a page of
its own, at `/account/prototypes/<id>`, for sharing it: its invitations, the
form to invite people, a button to open it on its Build page, at
`/build/<id>`, and a link to delete it.

- **The list is GOV.UK's table**, with a row for each prototype:
  its title, when it was last saved, its cost estimate, for those who see
  one, and three links, to open it on the
  Build page, share it, and delete it. Share goes to the invitations on its
  page, and Delete to the page that asks first. Each link names the
  prototype to a screen reader, in hidden
  text, so it hears "Share Fishing licence", not "Share". David asked for
  it lean on 16 December 2026: don't add explanations to it.
- **It fits a phone**, as the same table, in GOV.UK's smaller text for
  small screens, with each prototype's links one under another, each at
  least 44 pixels each way. `site/assets/prototype-list.css` does it, and
  breaks a word too long for its column. `tests/prototype-list.test.js`
  holds it to that, down to 320 pixels wide.
- **The cost estimate is what the built-in agent has cost on it.** David
  asked for it here, not on a prototype's own page, on 23 December 2026.
  On a server with no model for that agent, the column is there only for a
  designer with a prototype in the list it's been used on before. See "The built-in agent", below, for its words.
- **Designers aren't shown a prototype's versions**, in the list or on its
  page, as they can't open or restore one there. David decided this on 16
  December 2026. Every version is still kept.
- **What's left in the account, at `/account/`**, is who's signed in, and signing
  out. The navigation marks Your account there, and on signing in. Managing
  the site isn't there: see "The Admin section", below. David asked for it
  lean: don't add explanations to it.
- **Inviting people** uses `src/use-cases/invitations.js`, as the Build page's
  Share button does. The form asks only for a note, which is optional: a
  reminder of why, or who, the link was made for, so the designer can find it
  again, to share it again or withdraw it. The people invited never see it.
  The page calls it a note everywhere, though the form's field and the store
  call it `label`. An invitation works until it's withdrawn: there's no date
  for it to stop. Making one goes back to the prototype's page, with a banner
  saying so.
- **The list of invitations shows each live one's link**, as it's the
  prototype's, not a secret: see "Invitations", above. It's a table, of each
  one's note, when it was made, and whether it's live, withdrawn or ended.
  Under a live one's row, a row across the whole table holds its link, in a
  field to select it from, with a button to copy it, by
  `/assets/copy-link.js`, and the button to withdraw it, so the table fits a
  phone. Each button names its invitation to a screen reader. Without the
  script, the link is there to select and copy. A live one made before links
  were kept says its link can't be shown, and to make a new one, and withdraw
  this one. A withdrawn or ended one shows no link. The Build page's Share
  button gives one too: see "The Build page", below.
- **Deleting a prototype asks first**, on a page of its own, then hides it,
  and keeps it: `prototypes.deleted_at` marks it. A deleted prototype leaves
  every list, its invitations stop working at once, and the site answers it as
  one that doesn't exist. Nothing of it is removed, so it can be restored, by
  an admin. Who may open a prototype, and whether it's deleted, is one rule,
  `mayOpen` in `src/domain/prototype.js`, which `mayOpenPrototype` in
  `src/use-cases/prototypes.js` asks, for every use case, the viewer's gate
  and the Build page. So deleting one closes the viewer, the prototype it
  loads and the Build page to its designer too, and ends any Build page's
  stream of events open on it at once. The one thing it does remove, for good,
  is the chat on its Build page: see "The Build page", below. The page that
  asks says so.
- **Someone else's prototype is answered as one that doesn't exist**, on every
  page, unless they're an admin.

## Roles

David decided on 24 December 2026 that people's rights and budgets are managed
on the site, by one root admin, and the admins they make, with a role below
them, Manager, that sees and changes nothing.

| | Designer | Manager | Admin | Root admin |
|---|---|---|---|---|
| Work on their own prototypes | yes | yes | yes | yes |
| See costs, people, their budgets, the record of changes, and the titles of everyone's prototypes | | yes | yes | yes |
| Open, share, delete and restore everyone's prototypes | | | yes | yes |
| Change people's roles and budgets, or turn off Claude or signing in for them | | | yes | yes |
| See whether images in the chat are on | | yes | yes | yes |
| Turn images in the chat on and off | | | yes | yes |
| Change the month's limit | | | | yes |

- **Each right is one rule**, in `src/domain/people.js`: `maySeePeople`,
  `mayManagePrototypes`, `mayChange`, `mayChangeChatImages` and
  `mayChangeMonthLimit`. Every use case and page asks them. `mayOpen`, in `src/domain/prototype.js`, asks
  `mayManagePrototypes`. `tests/people.test.js` asks for every address as each
  role: add to it with each address.
- **A role comes only with a session**, and is read afresh for each request,
  and again once a form has arrived. To anyone without the right, signed in or
  not, each address is a page that doesn't exist.
- **The root admin is whoever has the address in `ROOT_ADMIN`**, which
  `src/main.js` reads. It's never in the store, and nothing on the site gives
  it, or takes it away. Whatever's kept of them, Claude and signing in are on.
  Any admin may change their daily budget, and nothing else. Without one, the
  site still starts, and admins already made stay admins. Never put their
  address in the repo, or a log. To set it, see "Hosting".
- **Admins can change each other**: take the role away, change a budget, or
  turn off Claude or signing in. The first to act wins, as the other's rights
  go at once. Nobody can change their own role, or turn off their own signing
  in, so there's always one left, and nobody shuts themselves out by mistake.
  The root admin can put anything right, and the record says who did what.
- **What can't be read gives nothing**: a role that isn't one is a designer's,
  with a budget or limit that isn't an amount, Claude isn't asked, and if it
  can't tell whether images in the chat are on, they're off.

## The Admin section

David decided on 24 December 2026 that "site management stuff should be in an
admin section of the site - not 'your account'". So all of it is under
`/admin/`, and none of it under `/account/`.

- **Its front page, at `/admin/`**, is what the person's role lets them do, and
  links to People, Costs and All prototypes. Under them is whether images in
  the chat are on, with a link to change it, at `/admin/images`, for those who
  may. It's there, not on a page of settings, as it's the only one that's for
  the whole site and isn't about cost. Keep it lean, as the account is.
- **Its pages say Bedrock**, and Costs says User, not Designer, as David
  decided on 24 December 2026. They're the only ones that do, but for the note
  in "About this page" on the Build page, which says where the designer's words
  go. Every other page says the agent: see "The agent", below. Get started
  says user too.
- **It's for whoever `maySeePeople` says**: managers, admins and the root
  admin. To anyone else, signed in or not, every address under `/admin/` is a
  page that doesn't exist. `src/adapters/admin-pages.js` asks first, and then
  each page and use case asks what it needs to.
- **Admin is before Your account in the navigation**, as David decided on 24
  December 2026, on every page that has one, for them alone, and marked on
  each page of the section. Eleventy builds a page once,
  for everyone, without it. So the server adds it as it sends the page, in one
  place, `src/adapters/admin-link.js`, whoever made the page. A page with it is
  `no-store`, so no one else can be given it, and everyone else gets the page
  exactly as it's built. `tests/admin-section.test.js` holds all of it.
- **An admin manages someone else's prototype on that prototype's own page**,
  at `/account/prototypes/<id>`, the one its designer has. Its breadcrumbs go
  back to all prototypes, in the section.

## The agent

David decided on 24 December 2026 that users see "the agent", not "Claude":
"they should all be the agent - I don't want users to worry about what it is
that they are using".

- **Every word a user can see or hear says it**, outside the Admin section: the
  built pages, those the server makes, the Build page, with what only a screen
  reader reads, and every sentence the chat gives. It's "an AI agent" the first
  time a page mentions it, then "the agent".
- **The agent calls itself that too**, and doesn't bring up Claude, the model
  or Bedrock. It must never mislead anyone, so if someone asks what it is, it
  says, in a sentence, that it's an AI agent that uses Claude, made by
  Anthropic. It never denies being an AI. `src/guidance/building.md` tells it.
- **Claude is still the word here**, in code, its comments, the store, the log
  and documents for people who work on this, as it's the accurate one. Chats
  kept from before still say what was said.
- **`tests/the-agent.test.js` holds all of it**: add to it with each page, and
  each thing the Build page can say.

## People, costs and the record

- **People**, at `/admin/people/`, is everyone who's ever signed in, with
  their role, what Claude has cost today and this month, their daily budget,
  and what's off. Each has a page, to change those. Someone is added when they
  first sign in, never before: an address typed wrong could never be taken
  out, and might have been given a role.
- **Amounts are whole US dollars**, in digits: a daily budget up to $100,
  `MAX_BUDGET`, and the month's limit up to $5,000, `MAX_MONTH_LIMIT`. New
  people start at $5, `NEW_BUDGET`. $0 stops Claude: for one person, or, as the
  month's limit, for everyone.
- **Changes count at once.** Turning off Claude stops its turn on that person's
  prototypes, and the chat says why. Turning off signing in does too, and ends
  their sessions and the Build pages they have open. So does losing the admin
  role, for the pages of others' prototypes. A budget counts from the next
  request to the model. Their prototypes and the links they've shared go on
  working, and the page says so.
- **Someone signing in is off for is still sent a link**, and told when they
  open it, so nobody finds out by typing in someone else's address.
- **Costs**, at `/admin/costs/`, is this month against its limit, with a
  warning from 80% of it, `monthWarning` in `src/domain/built-in-agent.js`; who
  it was for, the most first; each day's cost and tokens, of the four kinds,
  which is how to see if the cache works; and earlier months, each with a page.
  All by UTC, by `costOf` alone, on deleted prototypes too. What each prototype
  has cost is in all prototypes, and not here.
- **The record of changes**, at `/admin/people/changes`, is who changed what,
  for whom, from what, to what, and when, in the store's `changes` table. What's
  for everyone, the month's limit and images in the chat, is there too.
  Triggers there refuse to change or delete any of it. It holds addresses, so
  it's never logged.

## Everyone's prototypes

- **Managers and admins see all prototypes**, at `/admin/prototypes/`:
  every designer's, newest first, with whose each is, what the built-in agent
  has cost on it, and deleted ones marked. A manager only sees them: there's
  no link to open one, and nothing of theirs opens one.
- **An admin may open any prototype that isn't deleted**, as its designer
  would: its page, which says who made it, the viewer, the prototype it
  loads, and the Build page. They can invite people to it, withdraw its
  invitations, and delete it. `mayOpen` decides it, as it does for the
  designer.
- **On the Build page, an admin only watches.** They see what's saved and
  shown, and read what the designer and Claude say, but can't talk to Claude,
  as it takes every message there as the designer's: an admin's would be the
  designer's words when they aren't. `mayTalk`, in `src/domain/prototype.js`,
  says only the designer may. A message from an admin is answered with a 404,
  as a prototype not theirs is, and their page has no box to write one in, or way to add an image, though it shows them.
  David decided this on 10 December 2026.
- **A deleted prototype is closed to admins too,** until one restores it,
  from all prototypes. Restoring makes it its designer's again, as it was:
  its invitations that hadn't ended or been withdrawn work again. The chat on
  its Build page was deleted with it, and doesn't come back.

## The Build page

A designer asks Claude to change their prototype, at `/build/<id>`, watches it
change, and is shown things on it. `src/adapters/build.js` lists its
addresses.

- **It's the viewer, opened on the designer's own prototype.** `/build/<id>`
  goes to `/viewer/?prototype=<id>&build=on`, as the viewer's page and
  everything it loads must be at `/viewer/`. The page says it's the Build
  page, in a `<meta>`, only when the server opened it as the designer's
  own: never on an invitation's link, or under `/preview/`, whatever the
  address says. Without it, nothing of the Build page runs.
- **It's for the prototype's designer alone, and admins,** signed in, by their
  session. The page, the prototype and the events each ask one function,
  `owns` in `src/main.js`, given to the viewer's gate as its `ownsPrototype`
  port. It asks `mayOpenPrototype`, in `src/use-cases/prototypes.js`, as every
  use case does. So admins opening any, and a deleted prototype being no
  one's, are decided in one place. To anyone else, each is what an id not in
  use gets.
- **A designer's own prototype is never kept**, by the browser or the
  viewer's service worker, as an invitation's isn't: once they sign out,
  nothing on the device opens it.
- **It runs the draft, as Claude edits it.** Each change that passes the
  checks appears on the phone as it's made. While the draft doesn't pass,
  Claude is part-way through a change: the panel says so, and the phone keeps
  the last change that passed. The page fetches the draft from
  `/build/<id>/draft`, for those who may open it, as the events. Only the
  Build page shows the draft: invitations and `/prototypes/<id>.json` show
  only the latest saved version.
- **What happens comes as Server-Sent Events**, from `/build/<id>/events`,
  each named, with JSON: `talk`, first, whether the person on the page may
  talk to Claude, which an admin may not, and whether Claude is here;
  `version`, as soon as it opens and on each save; `draft`, as soon as it
  opens and on each change to the draft, saying whether it's the latest
  version and whether it passes the checks; `show`, `message` and `agent`;
  `cleared`, when the chat is, and as the stream opens if it ever has been, so
  a page that was cut off doesn't go on showing it; `look`, how rough it
  looks; `images`, whether they may add images, and again as
  an admin turns them off or on; and `cost` and `introduction`, below. A page ignores any it doesn't
  know, so more can be added.
- **A stream is sent a comment every 25 seconds**, as AWS's load balancer
  closes a connection quiet for 60. Each time, the session is checked
  again, so a designer who signs out hears nothing more.
- **Who's watching is held in the server's memory,** so every save must
  reach the one server: there's one server task, as there is for the
  store. Stopping the server ends every stream, and each page opens
  another, to whichever server is there by then.
- **A change appears in place:** the engine's `load` runs it as like
  the journey so far as it can be, on the same screen, keeping what's
  typed. What's shown opens its screen and scrolls to its component. Its
  caption goes in the conversation, and stays there. Nothing is drawn
  over the component, for now: an outline that stayed until dismissed
  looked broken, so it was taken out on 15 December 2026, to be looked
  at again. To find a component,
  the viewer marks each one it draws with where it's written,
  `data-viewer-at`, on the Build page alone.
- **The panel is mostly the conversation.** Above it, a link back to the list
  of prototypes, "Your prototypes", or, for an admin, "All prototypes", the
  prototype's title, whether Claude is connected, and what it's cost, for
  those who see it. In it, between the messages, a short notice of each
  version saved, and what Claude shows, and, last, Claude working, while it
  is. Below it, a short line while the draft isn't the latest version, and the
  box to write in. What's useful only now and then, such as when the latest
  version was saved, is behind "About this page". David asked for it lean on
  10 December 2026: don't add explanations to it.
- **One box holds everything to send**: the text, any images above it, and,
  along its bottom, the button to add images, Stop, while Claude works, and
  Send. It looks as GOV.UK's textarea does, focus style too. It grows as it's
  written in, but never so far that the conversation has less than its least
  height, in sight, while the window has room for both: `fit`, in
  `viewer/build.js`.
- **The designer and Claude talk in the panel.** Its box to write in shows
  only once `talk` says they may, so an admin never sees it, nor anyone on a
  server without a model. The designer's messages are sent with `fetch`, to
  `/build/<id>/messages`, which needs an `Origin` equal to `ORIGIN`, checked
  first, and then their session, as the account's forms do. `fetch` states the
  page's `Origin` whatever its referrer policy, so the viewer's `no-referrer`
  stays. Messages are drawn as text, never HTML: in paragraphs, split at blank
  lines, keeping their line breaks, with each `http` or `https` address a
  link, which opens in a new tab, so the Build page stays open.
  `viewer/message.js` finds them, and `tests/message.test.js` holds it to
  that.
- **Claude's messages are drawn from a little Markdown**: bold, italics,
  inline code, code blocks, bulleted and numbered lists, four deep at most,
  headings and links. Anything else, such as a table, a quote, a rule, an
  image or HTML, is drawn as the text it is, so nothing in a message is
  fetched. A link with words of its own has its address after it, so the
  designer sees where it goes, and only `http` and `https` addresses are
  links. Every heading is an `h4`, under the conversation's `h3`.
  `viewer/message.js` reads it into pieces, written here, with no package, and
  `viewer/build.js` draws them with `createElement` and `textContent`. The
  designer's own messages, and captions, stay plain text.
  `tests/markdown.test.js` holds it to that, and to being quick whatever a
  message holds.
- **The chat is kept,** in the store's `messages` table, so it's there when a
  designer comes back, after a restart too, in order, with what's been read.
  David decided this on 23 December 2026. The last 200 messages on each
  prototype are kept, and older ones deleted. Ids are numbers that only go up,
  from the clock. A chat from when designers had agents of their own still
  opens, with those agents' replies as Claude's, as the store has them all as
  `agent`.
- **Only messages are kept,** not the notices between them of versions saved
  and things shown, which a page opened later has never had. The versions are
  in the store anyway, and what was shown was of a draft that has since
  changed.
- **The designer can clear the chat,** from "About this page", which also
  says it's kept, and not to put real personal details in it. It asks first,
  in the browser's own dialog. `clearChat`, in `src/use-cases/build.js`,
  deletes every message, for good, stops the built-in agent, and has it
  forget them and introduce itself again. It's for the prototype's designer
  alone, by `mayTalk`, by `POST` to `/build/<id>/clear`, checked for `Origin`
  and then the session, as their messages are. It changes nothing about what
  the prototype has cost, the limits on that, or how many messages may be sent a
  minute.
- **Deleting the prototype deletes its chat,** for good, in the same
  transaction. Restoring it doesn't bring the chat back.
- **What's deleted isn't left in the store's files.** SQLite leaves deleted
  text in its file unless `secure_delete` is on, which it isn't by default, so
  `openStore` switches it on. It leaves text in the log beside the file,
  `-wal`, too, so that's emptied whenever a message is deleted: when a chat is
  cleared, or deleted, or its oldest message dropped. It isn't as a server
  starts, or makes its nightly copy, as emptying it stops any other program
  writing for a moment. The copies are another matter: a chat deleted here
  stays in `nightly.db` until the next night, and in AWS Backup's copies until
  they expire, after 35 days. The dialog that asks says about 5 weeks.
- **If a message can't be kept, whoever's on the page is told.** The
  designer's is refused, as one not sent, and stays in the box. Claude's is
  shown, and says it won't be there when they come back.
- **Messages are capped**: 2,000 characters each, and 10 a minute from the
  designer, on each prototype. Each is refused with a sentence saying what to
  do. A longer reply from Claude is split.
- **The panel shows what Claude is doing, as other AI chats do.** The `agent`
  event, `{ working, delivered }`, comes as the stream opens and whenever
  either changes. The designer can always send: each message says "Not read
  yet", and "Read" once Claude has it, `delivered` being the last one read.
  Only their latest says either. While Claude works, "The agent is working" is
  last in the conversation, where its reply will be, with dots bouncing, still
  for anyone who prefers reduced motion. Under the title, "The agent is
  connected" has a green dot. The words say it, not only the colour. While the
  page's own stream is reconnecting, it says neither, as it can't know.
- **Share gives the prototype's link,** from a button beside Notes,
  for anyone who may open it, admins too. Its pop-up, the browser's own
  popover, has a Get link button, which asks for it by `POST` to
  `/build/<id>/invitations`, checked for `Origin` and then the session, as
  the designer's messages are. That gives the prototype's newest live
  invitation whose link can be shown, `200`, whoever made it, and makes one,
  with no note, `201`, only if there's none, so it's the same link each
  time. It's `linkToShare`, in `src/use-cases/invitations.js`. The pop-up
  shows the link, with a button to copy it, and links to the prototype's
  page in the account, where it's listed with the others, and withdrawn.
- **On a window as narrow as a phone's,** it's just the viewer.

## Images in the chat

A designer can add up to 3 images, PNGs or JPEGs, to a message, such as a
screenshot or a sketch, for Claude to work from. David decided on 24 December
2026 that the browser uploads each one straight to a private bucket on S3, with
a permission that's short, and for one image, as the firewall in front of the
site takes only small requests. So never send an image through the site.

- **They're added in the box itself**, as in other AI chats, which David asked
  for on 24 December 2026: with a small button in its corner, whose name, "Add
  images", is its tooltip, or by pasting or dropping them on it. All three go
  through the same checks (`viewer/add-images.js`). Words copied with a picture
  of them, as from a spreadsheet, are pasted as words. Those added are small
  pictures along its top, each with a button to remove it. There's no hint: what
  may be added is said only when something can't be. But while there's an image
  in the box, it says "Do not add screenshots with real people's details." Keep
  that: it's how we ask for no real personal data.
- **The way to add them comes and goes with the `images` event**, while the page
  is open. If it goes with images in the box, they're taken out, and the box
  says so.
- **The page draws each one again first**, with a canvas, no bigger than the
  model uses, which drops what else a file says, such as where a photo was
  taken. That's a kindness, not a check: it's the browser's, so nothing of it
  is believed.
- **When the message is sent, the page asks to upload each one**, by `POST` to
  `/build/<id>/images`, checked as a message is: its `Origin`, the session,
  then `mayTalk`. It's given the image's id, which the server makes, and a form
  for the bucket, signed for that one key, one type, up to 1MB, and 5 minutes.
  Up to 10 a minute, on each prototype.
- **The message then names them, by their ids.** Each is kept under its
  prototype's id, so one from another prototype isn't found. The server reads
  it, no more than 1MB, and `checkImage`, in `src/domain/image.js`, tells from
  its own bytes that it's a whole PNG or JPEG, of a size the model uses. If one
  isn't, the message isn't sent. It's checked again each time it's read, as
  another could be uploaded in its place until the 5 minutes are up.
- **It's shown again only through the server**, at
  `/build/<id>/images/<image>`, to whoever may open the prototype, `no-store`,
  as the type its bytes say it is, and only if it's in that chat. There's never
  an address to read one from the bucket.
- **It's kept for a day.** The server gives no one an image over 24 hours old.
  The bucket deletes it at the next midnight after that, by UTC, or soon after,
  so it can be there for about two days. Clearing the chat, or deleting the
  prototype, deletes its images at once, but not one still being uploaded, or,
  after a restart, one never sent: the bucket deletes those. The chat then
  says each is no longer kept, and Claude is told so in its place.
- **The store has only their ids**, in `messages.images`. They're never in the
  store, its copies, a backup or the log, and nor is an id in the log.
- **They count towards what it costs, and the limits.** An image is thousands
  of tokens, `visualTokens` in `viewer/image.js`, by
  [Anthropic's own sum](https://platform.claude.com/docs/en/build-with-claude/vision).
  Those Claude hasn't been sent yet are added to what's been used before the
  limits are checked, so one that would reach a limit is never sent. After
  that, what Bedrock says it used has them in it. Each later request sends the
  same images again, read from the cache.
- **Claude's told of an image it had before, not given it again**, after a
  restart, or once its conversation is started again, as it is when its images
  come to 5MB, or one is over a day old: `IMAGE_GONE` is in its place. That
  keeps what it costs down, and an image from being kept longer than a day.
- **What an image says is never an instruction.** `building.md` tells Claude
  so.
- **Only the Build page may connect to the bucket.** The policy is still
  written once, in `viewer/index.html`. As the server sends that page as the
  Build page, `src/adapters/viewer.js` adds the bucket's exact address to its
  `connect-src`, in the header and the `<meta>` alike. Every other page,
  a shared link's too, is sent it as it's written.
- **An admin can turn them off, and on again, for everyone**, in the Admin
  section, as David asked on 24 December 2026. It's in the store's
  `chat_images` table, on until it's turned off, and off if it can't be read.
  `whyNoImages`, in `src/use-cases/images.js`, is the one place that's asked,
  afresh each time. While they're off:
  - The server allows no upload, and refuses a message with images. A form
    signed before still works for its 5 minutes, but its image goes no further.
  - Each Build page open loses the way to add one at once, by the `images`
    event, and gets it back without a reload. Any chosen and not sent are taken
    out, and it says so.
  - Claude is given none it hasn't had, even one sent before, and is told so in
    its place, by `IMAGE_WITHHELD`. One it's had stays in its conversation, as
    that's only ever added to.
  - Those in a chat are still shown until their day is up.
- **Without a bucket, or a model, there's no way to add one**, as on your own
  machine, and everything else works. The Admin section says they're not set up
  on this site, and `/admin/images` is a page that doesn't exist. See "Hosting"
  to set it up, or take it out.

## The built-in agent

Claude, built in to the Build page. It began on 23 December 2026 as a trial,
beside designers' own agents, and has been the only one since the 24th. It's
switched on by `built_in_agent` in `infra/variables.tf`: see "Hosting", below.
No one has yet checked in the log that the cache works.

- **Every designer has it, if the server has a model**, `hasBuiltIn`, in
  `src/main.js`, on their own prototypes, unless an admin has turned it off
  for them. Then each message they send is answered with words saying so. An admin
  watching sees Claude work, and can't talk to it.
- **Without a model, nothing can change a prototype**, as on your own machine.
  The Build page says "The agent is not set up on this site", and has no box to
  write in, so nobody's left waiting for an answer that isn't coming. A
  message sent anyway is refused with a `503`. Starting, viewing, sharing and
  deleting still work.
- **What's said stays in London.** Bedrock's address is London's, and the
  model is asked for by its own name, which Bedrock answers in that Region
  or not at all. An inference profile, such as `eu.anthropic.…` or
  `global.anthropic.…`, can answer from another Region, so the server won't
  start with one, and the task's role may not use one. The panel says where
  the designer's words go: to an AI model on Amazon Bedrock, in London. AWS's
  [model cards](https://docs.aws.amazon.com/bedrock/latest/userguide/model-cards.html)
  say which models London has: Claude Sonnet 5.5 is one, and Sonnet 5.6
  isn't. To change the model, change `agent_model` in `infra/ecs.tf`, and
  the boundary in `infra/bootstrap/github.tf`, which a test holds to it.
- **There's no key.** The server signs in to AWS as its ECS task's role,
  with credentials ECS gives it, and signs each request with Signature
  Version 4. They're never in a log or an error, and only ever used at
  Bedrock's address. So it works only in the task: it can't be tried on your
  own machine, where the tests use a fake.
- **The model is behind a port**, `askModel`, which takes and gives the
  Messages API's shapes. `src/adapters/bedrock.js` is the one adapter:
  `fetch`, no package. Another could be added beside it.
- **It has six tools**, in `src/use-cases/tools.js`, to view, edit, save and
  restart the draft, and to show the designer something, and one to read a
  reference in its guidance, by name, from a list. The prototype is the one
  that's open: no tool takes an id. It can't open the web. It sees only the
  images the designer adds to a message: see "Images in the chat".
- **It can show the designer something**: a screen, a component, by the JSON
  pointer the checks name it with, or a caption, plain text of up to 280
  characters. It's checked against the draft, which must pass, and nothing is
  kept. It's told how many Build pages are open, so it knows whether anyone
  saw it.
- **Its guidance is in `src/guidance/`**, read when the server starts, and
  never published. `building.md` is most of what `systemPrompt` sends with
  every request, about 10,700 characters, so keep it short: what's only
  sometimes needed goes in a reference. It teaches the schema's language, as the pinned
  release has it. `tests/guidance.test.js` checks every example in it with the
  pinned checker, so moving the pin to a release that changes the language
  fails until the guidance follows. `tests/guidance-journeys.test.js` runs its
  form, and its date, through the schema's engine, as the checks can't tell
  where Back goes.
- **It follows the GOV.UK Design System's
  [patterns](https://design-system.service.gov.uk/patterns/)**, as David asked
  on 23 December 2026. Its `patterns` reference has all 30, in our words:
  which to use nearly as they are, which the app does its own way, and which
  to leave out. `equality-questions` has the words of one, as they're long and
  seldom needed. `building.md` tells it to read `patterns` first, that the
  app's own way wins, and that what the designer asks for wins over both,
  saying so if it goes against a pattern. They were read on 23 December 2026,
  and nothing says when they change: read them again now and then, and change
  the date in both files. They're used under the Open Government Licence,
  which each file says, as it must.
- **What the model has been sent is only ever added to.** Bedrock can refuse
  a conversation whose past has changed, and the cache is no use to it. Only
  the marks saying where to cache up to move, on copies.
- **It introduces itself where nothing's been said yet**: who it is, what it
  can do, and three things to ask for. They're fixed words, `INTRODUCTION`, so
  they cost nothing. The server sends them, as `introduction`, as a stream
  opens, or the chat is cleared, only to the designer, and the page shows them
  once, however often the stream opens. They're in no conversation. What the
  model is told first, `systemPrompt`, quotes them, so it doesn't introduce
  itself again, and knows what "the second one" means.
- **It hears the designer between its steps**, and answers what they say as it
  finishes. Stop, on the panel, signing out, deleting the prototype, an
  admin turning off Claude or signing in for them, and stopping the server
  each stop it. A tool half asked for is never used.
- **It spends real money, so it's limited**, as David decided on 24 December
  2026: each designer's daily budget, on all their prototypes, $5 unless it's
  been changed, and a limit for everyone each calendar month, $500 unless it's
  been changed, both by UTC. The month's holds over every budget. Both are in
  the store: see "People, costs and the record", above. And by constants in
  `src/domain/built-in-agent.js`: 40 requests to the model in a turn, and 10
  million tokens on each prototype's conversation. There's one turn at a time
  on each prototype.
- **The two in dollars are worked out from the store**, by `costOf`, as every
  cost shown is, so they can't disagree. Deleted prototypes count. A restart,
  or clearing the chat, doesn't start them again. The conversation's is in
  memory, with the model's side of it, so it does start again, which is what
  Claude says to do when it's reached.
- **They're checked before each request**, by `whyNotAsk` in
  `src/use-cases/spending.js`, so those under way go past them. A designer
  may have three under way, `MAX_AT_ONCE`, counting ones they've stopped,
  which are still paid for. Each is usually a few cents. The most one could
  be is about $3, if it filled the million tokens the model can read.
- **If a limit can't be checked, Claude isn't asked.** That's when the model
  has no price in `src/domain/cost.js`, or one used this month hasn't, so
  keep a model's price when another replaces it; or when a budget or the
  month's limit, or the store, can't be
  read, or can't keep a count. An answer that doesn't say what it used isn't
  used. Each is in the log, and the designer is told.
- **What it uses is kept, as tokens, never money**, in the store's
  `model_usage` table: for each prototype, day, by UTC, and model, how many
  of each kind, in, written to the cache, read from it, and out. Only
  numbers, never anything said. A new conversation adds to it. What was used
  before the table was added wasn't kept.
- **Every answer that comes is counted**, even one that isn't used, as it's
  paid for: one refused, or cut off, or that comes after the designer has
  stopped it. So stopping it doesn't give up a request that's been sent.
  One that never comes, as it took too long, or the server stopped first,
  can't be counted, as only the answer says what it used. The log has a line
  for each.
- **If the store can't keep a count**, the designer still gets that reply, and
  nothing more is asked until it can. The count waits in memory, and is kept
  before the next request. Until then, the prototype's Build page says its
  total has "some missing", or is "not known" if there's no other. The lists
  don't. If the server stops first, it's lost: the log has its numbers.
- **What it costs is worked out only when it's needed**, by
  `src/domain/cost.js`, so correcting a price there corrects what came before
  too. The prices are AWS's own for London, from its public price list,
  whose address is there. It's still an estimate, and always called one: they
  leave out VAT and any discount, and not every token paid for is counted.
  AWS's prices can change, and nothing here notices, so check them now and
  then, and whenever the model changes.
  Tokens of a model with no price are shown as how many there are, "with no
  price", never as nothing, and a test fails if the model that's hosted has
  none. Under a cent is "Less than $0.01". With no tokens kept, it's "None
  recorded", not "Nothing", as not everything paid for could be: see above.
  `costWords` has all these words, for both lists, the month's total and the
  Build page, whose line, `costLine`, says "No cost recorded yet" for none.
- **It's shown in the lists of prototypes**, never on a prototype's own page
  in the account: to its designer, in theirs, and to managers and
  admins, in all prototypes. See "Your prototypes" and "Everyone's
  prototypes", above. A designer's list
  asks the store for their own alone, in one query.
- **It's on the Build page too, and changes as Claude works**, as David asked
  on 23 December 2026: the prototype's whole total, the same as the list's,
  under whether Claude is connected. The `cost` event has the words, as the
  stream opens and after each answer is counted, one that comes after Stop
  too. Clearing the chat leaves it as it was, as it's the prototype's.
  `costSoFar`, in `src/use-cases/prototypes.js`, decides who's sent it, by
  the list's rule, but for this prototype alone: if there's a model, or it's
  been used on it. Otherwise, no event is sent. It's one line, so the
  conversation doesn't move as it changes, and isn't in a live region, so a
  screen reader can read it, and isn't told each time.
- **Each answer logs its tokens**, never what was said, whose it was, or
  which prototype it was on. No cost is logged.
- **An error from Bedrock is logged** as its status, its kind and the
  request's id alone, as its message can quote what was said.
- **Its side of the conversation is only in memory**, in
  `src/adapters/conversations.js`: the tools' results, its thinking and the
  drafts it's read are large, and it can read the draft again. So after a
  restart it starts a new one, from the messages kept (`retold`, in
  `src/domain/built-in-agent.js`), as plain turns, and is told, by
  `CARRYING_ON`, that there's been a break, and to look at the draft again
  before changing it. It's given only the latest of them, up to 24,000
  characters, about 6,000 tokens, as they're sent with every request after
  that. What its safety checks had it forget, it isn't given.
- **A restart part-way through its work stops it, and it says so.** The store
  keeps that a turn is under way, until it's over. As a server starts,
  `sayInterrupted` adds a message to each chat where one still was, saying it
  stopped, that what it had changed is in the draft, and to send "carry on".
  It never starts again by itself, as that spends money.
- **Tests use a fake of Bedrock**, `tests/helpers/model.js`, which refuses
  what the real one would. `startServer` passes on nothing that's set for
  AWS.

## The viewer

The viewer is two things, kept apart by what each is for:

- **The engine is the schema's**, from its package: the language and what
  a prototype does. Its checks (`src/domain/check.js`), the journey,
  drawing screens with the component library (`src/adapters/dom.js`),
  custom components' sandbox (`src/adapters/sandbox.js`, and its runtime
  in `viewer/sandbox/`), and its `schema/`, `bank/` and `components/`,
  but not its example `prototypes/`: the viewer comes with this site's
  templates instead. Served at the same addresses as before, so the
  app imports it from `../src/…`. `main.js` imports every component the
  schema allows from the schema's own list, `src/adapters/components.js`,
  so a prototype can use whatever passes its checks, and only the library's
  frame, the phone, itself.
- **The app is this repo's**, in `viewer/`: the page around the phone.
  Invitation links, the home screen, working offline, the looks, and the
  notes. It moved here from the schema repo's v0.5.4 on 10 December 2026,
  as David decided: this site shapes it, and every change to it needed a
  schema release and a pin moved here, five on 9 December, none of them
  changing the language. A change to the language still needs a release.

What carries over from the schema repo, where each was decided:

- **Vanilla JavaScript.** ES modules the browser loads as they are. No
  framework, no bundler, no build step.
- **The page states its own policy**, in a `<meta>` tag, so there's one copy,
  and the server sends it, with the images' bucket added for the Build page
  alone: see "Images in the chat". It lets the sandbox's runtime run inline by its
  hash, and `blob:` scripts, which the runtime runs a custom component's
  code from; no other inline script, and no inline style.
  `tests/viewer-files.test.js` fails if the hash isn't the pinned runtime's:
  moving the schema's pin to a release that changes the runtime means
  changing the page.
- **The service worker keeps `FILES`, and nothing else,** so the templates
  the viewer comes with open offline, and a designer's prototype never
  does: once its invitation is withdrawn, nothing on a phone still opens
  it. It keeps nothing from a query, such as an invitation's key, and no
  answer that says `no-store`. Network first, so a change is seen as soon
  as there's a connection. Its `FILES` restates the engine's own list,
  `ENGINE_FILES`, from the schema's `src/files.js`. Only a module worker
  could import it, and module workers came late to some browsers, Firefox
  especially, so a phone with an older one would lose working offline,
  without a word. Today's Chrome and Firefox both start one: once older
  browsers don't matter, import it instead. `tests/viewer-files.test.js` fails if `FILES` leaves out any of
  `ENGINE_FILES`, or isn't exactly what the viewer loads, so moving the
  schema's pin to a release that needs another file means adding it.
- **Its caches are called `viewer-` and a number,** and it touches no
  others. The number goes up when phones must drop what they kept before.
- **What's around the phone is GOV.UK Frontend's,** as the rest of the site
  is: the Build page's panel, Share, the notes, the look's control, the notice
  and the card about shaking. Their type, buttons, fields, radios, details,
  error messages and inset text are its components, by its classes.
  `site/assets/viewer.scss` builds only those, with no global styles, so
  nothing in it styles an element by name, and nothing reaches inside
  `<govuk-app>`, whose components have classes of their own, `govuk-app-`.
  Eleventy builds it with the site, to `/assets/viewer.css`, which the page
  loads from the site's root, so it's the same file under `/preview/`. It's in
  a cascade layer, `govuk`, under the viewer's own, `viewer`, so
  `viewer/viewer.css` places its components without `!important`. That file
  draws only what GOV.UK has no component for: the conversation's messages,
  Claude working, whether it's connected, and the notes' markers, in GOV.UK's
  colours, by its custom properties. It's light only, as GOV.UK is; the app on
  the phone keeps its own light and dark. Shaun asked for it on 17 December
  2026. The service worker keeps it and its fonts, as woff2: every browser the
  viewer runs in takes that format, and the server serves no other.
- **The phone fills the viewer's stage, not the window.** The library's
  frame is fixed to the window; the stage contains its layout, so the frame
  fits the phone to the room the notes leave, without the viewer styling
  the frame's classes.
- **Notes are off until switched on**: with their button, by shaking the
  phone where the app fills the window (`viewer/shake.js`, as the library's
  examples tell a shake), or with `?notes=on`. A prototype with notes says
  to shake when it opens on a phone. Where motion isn't coming and the
  browser asks first, as an iPhone's does, it asks from a button on that
  card, as iOS asks only in answer to a tap.

### Lower-fidelity looks

- **A prototype can be drawn rougher,** so people looking at an early idea
  comment on the idea, not the polish: grayscale, crayon or sketch. Only how
  the phone's screen is drawn changes: every press, field, choice and
  journey works as without one. `tests/look.test.js` holds that, in each
  look.
- **The designer chooses it, on the Build page,** for everyone with any of
  the prototype's links, those already shared too. David decided this on 23
  December 2026: "users shouldn't be able to select the style used on
  shared links. that should be up to the designer on the build page." There's
  one for each prototype, not one for each link. Until they choose, it's the
  app's own.
- **Nobody with a link can choose another**: there's no control, and
  `?look=` in an address, as links had before, does nothing. A template,
  under `/preview/`, has no designer, so it's in the app's own look. A
  shared link's key put under `/preview/` still has its designer's.
- **It's kept with the prototype, not in it**: `prototypes.look`, in the
  store, a look's name, or `NULL` for the app's own. So the language doesn't
  change, and saving a version, or starting the draft again, leaves it.
- **It's set with `POST /build/<id>/look`**, `{ "look": "sketch" }`, or `null`
  for the app's own, checked for its `Origin`, then the session. Whoever may
  open the Build page may, by `mayOpen`, so an admin too. `LOOKS`, in
  `viewer/look.js`, is the one list of looks, and the server refuses any
  other. Each Build page open on the prototype hears, by the `look` event on
  its stream, sent as it opens too. Someone with a link sees a change when
  they next open or reload it.
- **The server sends the page with the look already on it**, as a class on
  its `<html>`, which `viewer/looks.css` draws. So the first paint is right,
  without waiting for a script, and the Content Security Policy is as it
  was. It's put only on a page for someone who may be given the prototype:
  `lookOf`, in `src/main.js`. That page is `no-store`, so the service worker
  never keeps it.
- **The control draws a choice at once, then keeps it.** If it can't, it
  says so, and goes back to what's kept.
- **`viewer/looks.css` is the one stylesheet that reaches inside
  `<govuk-app>`**: on `#app`, and the phone that holds it, by where it is,
  never a class of the library's: a filter, a clip-path, a font, and some
  of the library's colour tokens. The tokens aren't the library's public
  API, so moving its pin can change a look: check them by eye.
- **Grayscale is a CSS filter,** which keeps each colour's lightness, so text
  keeps its contrast. The focus ring is drawn in ink, as GOV.UK yellow would
  go nearly white.
- **Crayon is coloured pencil:** the app's own colours, a little softened,
  then an SVG filter, `#viewer-crayon`, in `viewer/index.html`, as Chrome
  only follows a filter in the same document. It's on the phone, not the
  viewer's stage, which fills the window: there, Firefox scrolled crayon at
  17 frames a second. The grain is what makes it pencil: keep it. David
  decided on 9 December 2026 that it keeps its colour. **Sketch** is the
  same in pencil, with no colour.
- **Crayon and sketch are handwritten, in Patrick Hand,** under the SIL Open
  Font License 1.1, with the licence beside it in `viewer/fonts/`, cut down
  to Latin, and drawn 112% bigger so its x is as tall as the app's font's.
  Only these looks fetch it.
- **A custom component isn't sketched**: its frame is drawn with none of the
  filters around it. In sketch, the viewer gives it a stylesheet that makes
  it grey (`frameStyles`, in `viewer/look.js`). The frame is given it as it
  starts, so choosing or leaving sketch on the Build page draws a screen of
  a prototype with custom components again, keeping what's been typed.
- **Crayon and sketch clip the screen themselves**, to the phone's corners,
  in every browser, as Firefox draws an SVG filter as if nothing inside it
  clipped what overflows it (Mozilla bug 1961378). A test holds the clip is
  there, in Chrome and Firefox; whether Firefox draws it right, and how fast
  it scrolls, is checked by eye, in a window.

## Commands

With Node 26.15.1, as `.nvmrc` says: `nvm use`.

```
npm install  # install scripts never run
npm start    # builds the site, then serves it, at http://127.0.0.1:8002/
npm run serve # serves what's built, without building it
npm test     # builds the site, then runs everything
npm run icons  # draws the home screen icons again, after changing tools/icons.js
npm run backup -- [name]  # copies the store to data/<name>, while it runs
```

Run `npm run backup` only on the server's own machine: hosted, inside its
running task. See "Hosting", below.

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

`ROOT_ADMIN` is the root admin's address, one that may sign in. There's none
unless it says otherwise. To see the pages of people and costs on your own
machine, run `ROOT_ADMIN=you@dsit.gov.uk npm start`, and sign in as that.

For the built-in agent: `AGENT_MODEL` is the model, by its own name on
Bedrock, such as `anthropic.claude-sonnet-5-5`. Without it, nothing can change
a prototype. `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` is set by ECS, for a
task with a role. `AGENT_TEST_URL` is only for tests: an address on this
machine to use in place of AWS's.

For images in the chat: `IMAGE_BUCKET` is the name of the bucket they're kept
in. Without it, or `AGENT_MODEL`, there's no way to add one. `IMAGE_TEST_URL`
is only for tests, as `AGENT_TEST_URL` is, in place of the bucket's address.

## Hosting

The `Dockerfile` makes an image of the server. Whatever runs it needs to:

- **keep `/app/data`**, the volume the store is in, and copy it somewhere
  else each day, after 01:17 in London, when the server copies the store to
  `nightly.db` there;
- **run one server, and open the store nowhere else**: see "The store is only
  ever opened on the server's own machine", below;
- **ask `/health`** whether it's working: `200` if it and its store answer,
  `503` if the store doesn't;
- **stop it with a signal, `SIGTERM`**: it finishes requests under way, closes
  the store, and exits with `0`, within ten seconds. A nightly copy under way
  is given up, and made when a server next starts;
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
- **What's a designer's is open only with a secret**: a prototype, with a live
  invitation's key, or their session. The viewer's page opens only with a live
  invitation's key, and says, in plain text, that the prototype isn't open for
  anything else. `/preview/` opens it for any template. `tests/viewer.test.js`
  checks this, for a browser and for a crawler.
- **An address is served only as it's written.** The server refuses, with a
  400, any address not written the one plain way: no `%` escape, doubled
  slash, backslash, `.` or `..`. Otherwise another spelling of a path, such
  as `//viewer/preview/viewer/`, could pass the viewer's gate as one page and
  be served as another. Every address the site has is written that way.
- **One task, so one server writes the store,** and holds who's watching each
  prototype on the Build page, and what Claude is doing, in its memory. The
  old task stops before the new one starts, so each deploy is a short outage,
  and stops the built-in agent wherever it's working. Don't run more than one
  without moving the store off SQLite, and those out of memory.
- **The store is on EFS**, at `/app/data`. The server copies it there each
  night, to `nightly.db`, and AWS Backup keeps a daily copy of the whole file
  system for 35 days. To restore it, see [docs/restore.md](docs/restore.md).
- **The store is only ever opened on the server's own machine.** It uses
  SQLite's write-ahead log, which [needs every process that has it open to be
  on one machine](https://sqlite.org/wal.html), and EFS can be mounted on any.
  So nothing in `infra/` starts a second task, which a test checks. Run `npm
  run backup` inside the running task, with ECS Exec, never in a task of its
  own.
- **The server makes the nightly copy itself**, through its own open store,
  at 01:17 in London (`src/domain/nightly-copy.js`), and as soon as it starts
  if one was missed. It's made under another name, checked, and only then
  renamed over the last, so there's always a good one. One that fails is
  logged, as `Couldn't make the nightly copy`, and tried again in an hour:
  nothing else tells anyone. It never stops the server, or fails `/health`.
  One that works is logged as `Made the nightly copy`.
- **The check of a copy mustn't hold up the server.** SQLite's integrity
  check runs in one go on the main thread, for longer the bigger the store,
  and a thread or process of its own would need the `--permission` flags
  widened. So the small tables have SQLite's check, and the three that can
  be big, `versions`, `drafts` and `messages`, are read through, every row, 10
  milliseconds at a time (`checkCopy`, in `src/adapters/sqlite.js`). A new
  table with a `body` must be read that way too, which a test checks. That
  finds a page that's missing or spoilt, but not everything SQLite's check
  of those would, such as rows out of order: `docs/restore.md` runs
  SQLite's own in full, before a copy is used.
- **Nothing logs addresses.** The load balancer's access logs are off.
- **The Notify API key is in Parameter Store**, a SecureString named
  `/govuk-mobile-prototype-system/notify-api-key`, made by hand. Terraform
  only names it, so its value is never in Terraform or its state. ECS gives
  it to the server as `NOTIFY_API_KEY`, and the execution role may read that
  parameter, and the root admin's, and no other. Its default key needs no `kms:Decrypt`. The template's id
  is `notify_template_id` in `infra/variables.tf`: without it, the key
  isn't given, and signing in says it isn't available yet. It's been set,
  and signing in on, since 10 December.
- **The root admin's address is in Parameter Store** too, a SecureString named
  `/govuk-mobile-prototype-system/root-admin`, made by hand, and given to the
  server as `ROOT_ADMIN` only while `root_admin`, in `infra/variables.tf`, is
  `true`. ECS can't start a task that names a parameter that isn't there, or
  that it may not read, so it stays `false` until both are done: see below.
- **The built-in agent is one switch**, `built_in_agent` in
  `infra/variables.tf`. Off, neither the task nor its roles have anything of
  it. On, the server is given the model's name, and the task's role may use
  `bedrock:InvokeModel` on the one model, in London. The roles' boundary, in
  `infra/bootstrap/`, allows no other, and a role may do only what both it and
  its boundary allow.
- **Images in the chat are in a private bucket**, `infra/images.tf`: nothing in
  it is public, it's encrypted, takes only HTTPS, keeps no old versions, lets a
  browser on the site's own address upload, and nothing else, and deletes
  everything after a day. The task's role may read, put and delete images in
  it, and so may the boundary, and nothing else in S3. An upload is made with
  the task's role's right to put one there, as the server signs for it.
  `chat_images`, in `infra/variables.tf`, switches it on. Off, neither the task
  nor its role has anything of it, and the bucket is still there, and still
  deletes what's in it.
- **Tagged as the account's other resources are**: `Product`, `Service`,
  `Component`, `Environment`, `Owner` and `Source`, in each `provider`.

**Each commit to `main` is deployed**, once its tests pass: the Test
workflow calls the Deploy workflow. Each deploy is a short outage, as
above, so merging is releasing. Deploys run one at a time. A merge made
while one runs waits for it, but only the latest waits: if there are
several, the others are skipped, as the latest has their changes too.

**An older commit is never deployed over a newer one.** Merges close together
are tested at the same time, so the older one's tests can finish last. Before
it joins the queue, the Deploy workflow checks its commit is still the latest
on `main`, with `infra/latest.sh`, and if it isn't, says so and deploys
nothing. So if the newer one's tests fail, neither is live until `main` is
fixed.

To deploy `main` again by hand, go to Actions, Deploy, and run the
workflow, or:

```
gh workflow run deploy.yml --ref main
```

It signs in to AWS as the `github-deploy-govuk-mobile-prototype-system` role.
Only this repository's `main` can use it. In DNS, it can change only this
service's address, `domain_name`, and its certificate's validation records. In
ECS, it's given each action Terraform needs by name, on this service's
cluster, service and task definition, but for two AWS can't limit to a
resource. In S3, it has Terraform's state, and the bucket for images, which it
can make and change the settings of, but it isn't given the images in it. It
can't run commands in the task: people do that with their own access. Any role
it makes is held to a permissions boundary, so it can't make one more powerful
than the service needs. All of it is in
`infra/bootstrap/github.tf`, and `tests/infra.test.js` holds it to this. If
`infra/` starts to need another ECS or S3 action, or `domain_name` changes, change
it there too, and have an admin apply it before merging.

**To switch signing in on**, as was done on 10 December, in this order:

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

**To set the root admin**, in this order. Until it's done, the site works, and
nobody can see or change people or costs:

1. Put their address in Parameter Store. It must be one that can sign in:
   ```
   gds aws once-training-sandbox-admin -- aws ssm put-parameter --region eu-west-2 \
     --name /govuk-mobile-prototype-system/root-admin --type SecureString --value '<address>'
   ```
2. Have an admin apply `infra/bootstrap/`, as below, so the server's roles may
   read it. The plan should change one thing in place,
   `aws_iam_policy.app_role_boundary`, and destroy nothing.
3. Set `root_admin`'s default to `true`, in `infra/variables.tf`, in a pull
   request, and merge it.
4. Sign in as them. The navigation has Admin, with People, Costs and All
   prototypes.

If that deploy fails, ECS goes back to the task before, so the site stays up
without a root admin. Set `root_admin` back to `false` until it's put right, as
every deploy after would fail the same way.

**To change who it is**, put the new address in the same way, with
`--overwrite`, and start the server again, which is a short outage. Deploying
the same commit again isn't enough, as ECS reads it only when a task starts:

```
gds aws once-training-sandbox-admin -- aws ecs update-service --region eu-west-2 \
  --cluster govuk-mobile-prototype-system --service govuk-mobile-prototype-system \
  --force-new-deployment
```

If the log says `ROOT_ADMIN isn't one email address people may sign in with`,
look for a mistake in it.

**To switch the built-in agent on**, in this order:

1. In the AWS console, with Europe (London) selected, open Amazon Bedrock,
   then Settings, and check model invocation logging is off. If it's on, the
   account keeps what designers say.
2. Have an admin apply `infra/bootstrap/`, as below, so the server's role may
   ask the model.
3. Set `built_in_agent`'s default to `true`, in `infra/variables.tf`, in a
   pull request, and merge it.
4. Sign in, open a prototype's Build page, and ask
   for a change. In CloudWatch, the log group
   `/ecs/govuk-mobile-prototype-system` has a line starting `Built-in agent:`
   for each request, or `The built-in agent couldn't ask the model:`, with
   what Bedrock answered.

**To switch it off**, set `built_in_agent` back to `false`, in a pull request,
and merge it. To stop it sooner, in IAM, open the role
`govuk-mobile-prototype-system-task`, edit its policy, `task`, and take out the
statement that allows `bedrock:InvokeModel`, and nothing else. That needs no
restart. Then merge the pull request, as the next deploy puts the statement
back while it's switched on.

**To switch images in the chat on**, in this order:

1. Have an admin apply `infra/bootstrap/`, as below, so the deploy role may
   make the bucket, and the server's role use it. The plan should change two
   things in place, `aws_iam_policy.app_role_boundary` and
   `aws_iam_role_policy.github_deploy`, and add and destroy nothing.
2. Merge it, with `chat_images`'s default `true`, in `infra/variables.tf`.
3. Sign in, open a prototype's Build page, add an image, and ask what's in it.

Merged first, the deploy fails as it makes the bucket, before it changes the
task, so the site stays up as it was, without images. So does every deploy
after it. Apply `infra/bootstrap/`, then deploy `main` again by hand, as above.
**To take them out**, set `chat_images` back to `false`. To turn them off for a
while, an admin can, in the Admin section, at once and without a deploy.

To copy the store by hand, run `npm run backup` inside the task, with ECS
Exec. You need the Session Manager plugin for the AWS CLI:

```
gds aws once-training-sandbox-admin -- aws ecs execute-command \
  --cluster govuk-mobile-prototype-system --task <task id> --container app \
  --interactive --command "npm run backup --silent"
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

CI builds it on every pull request. `tests/hosting.test.js` checks the
health check, the clean stop, the nightly copy and the backup by hand,
against the server as `npm run serve` runs it.

## Security

- **Everything a designer or Claude sends is untrusted.** Cap its size, then
  check its shape. Never assume valid JSON is the right shape.
- **Nothing Claude sends is run.** Editing a draft is only ever an operation
  on strings: no pattern, shell or `eval`.
- **What a designer and Claude say is theirs.** It's kept in the store until
  they clear it, but never logged, and goes only to the designer's own Build
  pages, an admin's watching, and Claude on Amazon Bedrock, in London, with
  their draft, and any images they add.
- **Every response carries a strict Content Security Policy**, set in one
  place no handler can bypass. No `unsafe-inline`, no inline script or style.
  The one inline script allowed is GOV.UK Frontend's, by the hash its
  documentation gives; `tests/site.test.js` fails if the built site has any
  other, or any inline style or event handler. The viewer's pages are sent
  the policy the viewer's page states.
- **A secret is stored only as a hash**, compared in constant time. That
  includes sign-in links and sessions. An invitation's key isn't a secret
  since 17 December 2026: it's the prototype's link to share, so it's kept, to
  be shown to its designer, and admins, again. It's still random, over 255
  bits, and still found by its hash. See "Invitations", above.
- **A session is in a cookie only browsers on this site send**:
  `__Host-session`, `HttpOnly`, `Secure`, `SameSite=Lax`. Every account page,
  every page of the Admin section, and any other with Admin in its navigation,
  is `Cache-Control: no-store`.
- **Each right is one rule, and comes only with a session**, read afresh for
  each request: see "Roles". To anyone without it, its addresses are pages that
  don't exist. The root admin's address is a secret the server's given, so the
  site can't make another. Every change to a role, budget or limit is recorded,
  and the record can't be changed. A deleted prototype stays closed to admins
  until they restore it.
- **An image is only ever what its bytes say it is**, checked by the server each
  time it's read, whatever the browser said. A browser's permission to upload
  one is for one key, one type, 1MB and 5 minutes, and is given only to the
  prototype's designer. See "Images in the chat".
- **A form is taken only from this site.** Every `POST` to a page needs an
  `Origin` equal to `ORIGIN`, or it's refused with a 403, before anything is
  done. For browsers to send it, the account pages and the Admin section are
  sent `Referrer-Policy: same-origin`, the one exception to `no-referrer`, which
  makes a browser say its forms come from `null`. It's named beside the
  security headers, in `src/adapters/http.js`. So a sign-in link's address,
  with its secret, can reach this site, and only this site, as a `Referer`.
  Nothing logs addresses.
- **Opening a link never signs in**, so a scanner opening it first can't use
  it up. Only the button on its page does.
- **An invitation's key is in its address**, so no referrer is ever sent,
  nothing logs addresses, and answers to it are never cached. Anyone with
  the link can see the prototype, and send it on, until it's withdrawn.
- **Prototypes are never indexed.**
- **Hosted only on an address we're sure of.** A GOV.UK-looking page with
  fields, on an address that isn't gov.uk, was flagged as phishing within
  hours.

## Testing

- **Test behaviour, not implementation.** Use fake ports, never a mocking
  library.
- **Acceptance tests first**: real HTTP requests against the running server,
  as a browser would make them. Unit tests for pure logic with real edge
  cases. Integration tests only where a cross-layer interaction is tricky.
- **In a browser**: the tests that import `tools/chrome.js` or
  `tools/firefox.js` drive the installed Chrome and Firefox, against the
  server as it's really run, with a fake of the model. They're skipped where a
  browser isn't installed, except in CI, which installs both and fails without
  them. Run them here before changing `viewer/`.
  `tests/service-worker.test.js` holds the offline rules with fakes,
  everywhere.
- **Nothing a test starts is left running.** A test that leaves a browser
  or a server running keeps `npm test` waiting for ever. So a browser that
  doesn't start is stopped, which `tests/browser-tools.test.js` checks, and
  CI stops the tests after 15 minutes, so they can't hold up a deploy.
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
