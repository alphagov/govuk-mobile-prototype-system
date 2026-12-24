# Working on this repository

How the code is built, and the rules for working on it. [PLAN.md](PLAN.md)
says what we're building and why.

## What it is

The front door for designers prototyping the GOV.UK app: a site with
templates and instructions, an API that agents save prototypes to, invitation
links to share them, the viewer that runs them, signing in, with a link
by email, and the Build page, where a designer watches their prototype
change as their agent works on it. Prototypes are written in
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
  made to run an attacker's code by malformed JSON (CVE-2026-143945), and
  the server parses whatever agents send. Move it with each security
  release: nothing moves it for us.
- **The server runs under `--permission`**: `npm run serve` lets it read
  only `src/`, the built site, `templates/`, `viewer/`, the two libraries'
  packages and `data/`, write only `data/`, and use the network, which is
  why it needs Node 26. `npm run token` and `npm run backup` may read only
  `src/`, `tools/` and `data/`, and write only `data/`. Widening any of them
  is a decision for the owner. A test checks the flags. David widened it to
  read `viewer/` on 10 December 2026, when the viewer app moved here: it
  replaces reading the same files from the schema's package. Shaun widened
  it to read and write `data/` on 18 December 2026, to move to Node
  26.15.1, which fixes a critical security flaw: see below. It's for David
  to review.
- **`node:sqlite` obeys the permission model**, since Node 26.15.1, so the
  server, the token tool and the backup may read and write `data/`, where
  the store is, and nowhere else. Before, it could open or create a file
  anywhere. The store still holds itself to its one file there, and the
  copies made of it: each path is only ever a plain name, `ATTACH` is refused, defensive mode is on, and SQL
  never contains what a request sent, only parameters. Tests check each of
  these.

## Layout

| Path | What it is |
|---|---|
| `src/main.js` | The composition root: the one place the server is put together, and the only place that reads its settings |
| `src/domain/` | What a prototype must be to be kept, what its id is, who may open it, and who's an admin; what a designer may start one with, and how a template takes their title; what a draft is shown as, how it's edited, and how often; what a designer may ask for in the form to invite people; when an invitation is live, and what one may say; who may sign in, and when a sign-in link and a session are live; when the nightly copy of the store is due; what a token's id and label may be, and when its use is recorded; what an agent may show a designer on the Build page; what a message to or from one may be, and how many may be sent; which looks a prototype may have; what the built-in agent's tokens cost, and how that's said, in `cost.js`, the one place with prices. Pure |
| `src/use-cases/` | Saving, reading and listing a designer's prototypes, with what the built-in agent has cost on each, for those who may see it, whether they may open one, starting one from a template, with a link for their agent, finding one to share it, and deleting one; viewing, editing and saving a prototype's draft, and starting it again; listing every designer's, and restoring one deleted, for an admin; making, listing and withdrawing tokens, and finding whose a token is; inviting people, and what someone invited can see; signing in with a link, and the sessions it starts; watching a prototype on the Build page, showing the designer something on it, and talking with them there; making the nightly copy of the store, one at a time, and logging how it went |
| `src/adapters/http.js` | The HTTP server. Sets the security headers on every response, and refuses any address not written the one plain way, before any handler runs. Names the one exception to its referrer policy, for the account pages |
| `src/adapters/account.js` | The pages for signing in, and a designer's account, under `/sign-in/`, `/sign-out` and `/account/`, and the page where they make and withdraw their agents' links, `/account/agents`. Refuses a form from anywhere but the site, and finds who's signed in, for these and `prototype-pages.js`. Answers an admin's addresses to anyone else as pages that don't exist |
| `src/adapters/prototype-pages.js` | The pages of a designer's prototypes, under `/account/prototypes/`: the list of them, starting one, sharing it, by inviting people and withdrawing invitations, and deleting it. And an admin's, under `/account/all-prototypes/`: every designer's prototypes, and restoring one deleted |
| `src/adapters/pages.js` | What those pages are made of: the site's shell, the answers they give, never cached, and GOV.UK Frontend's components, with every value escaped by `html` |
| `src/adapters/notify.js` | Sends sign-in links by email, through GOV.UK Notify's API, with a token made with `node:crypto` |
| `src/adapters/api.js` | The API agents change prototypes through, by editing their drafts, under `/api/` |
| `src/use-cases/tools.js` | The tools an agent changes a prototype with, each calling its use case: one list, for the MCP server and the built-in agent |
| `src/use-cases/built-in-agent.js` | The built-in agent's loop: asks the model, uses the tools it asks for, says its reply, and counts the tokens each answer used. It says so if a restart stopped it. `src/domain/built-in-agent.js` is its limits, what it's told, and what it's told again of the chat after a restart, how it introduces itself, and what the designer is told when it stops. `src/domain/reply.js` splits a long reply into messages, without breaking its Markdown, which it reads with `viewer/message.js` |
| `src/use-cases/spending.js` | Keeps the count of what the built-in agent uses, and says whether the model may be asked, by the limits on what it costs |
| `src/adapters/mcp.js` | The MCP server agents change prototypes through, as tools, at `/mcp`: the API's work, through the same use cases. MCP's Streamable HTTP transport, written here, stateless |
| `src/adapters/guests.js` | A designer's prototype, for the viewer: to people invited, by an invitation's key, without an account, and to the designer, by its id, signed in. Says which names are a designer's prototype's, never a template's |
| `src/adapters/build.js` | The Build page's addresses, under `/build/`: the one that goes to the viewer, its stream of events, the draft it runs, where the designer's messages are sent, where they clear the chat, where how rough it looks is chosen, and where its Share button gets the prototype's link, making an invitation if it has none, for the prototype's designer alone |
| `src/adapters/bedrock.js` | Asks Claude, on Amazon Bedrock, in London, for the agent built in to the Build page: its address, the model's name, caching and errors. See "The built-in agent", below |
| `src/adapters/task-credentials.js` | The server's own credentials for AWS, its ECS task's role's, from the address ECS gives them at, held in memory and renewed before they end |
| `src/adapters/aws-signature.js` | Signs a request to AWS, with Signature Version 4, made with `node:crypto`. Checked against AWS's own published examples |
| `src/adapters/edits.js` | When each prototype's draft was edited in the last minute, to cap how often it may be, in this server's memory |
| `src/adapters/watching.js` | Who's watching each prototype on the Build page, in this server's memory |
| `src/adapters/conversations.js` | What a designer and their agent have said on each prototype's Build page, which it keeps in the store; and which agents are waiting to hear, what each is doing, and the model's side of each conversation, in this server's memory |
| `src/adapters/cookies.js` | Reads cookies, and the session's, which the account pages, the viewer's gate, a designer's own prototype and the Build page find who's signed in by |
| `src/adapters/sqlite.js` | The store: designers, token hashes, prototypes, marked if deleted, with how rough each looks, every version, each one's draft, invitations, with their keys, the hashes of sign-in links and sessions, the tokens the built-in agent has used, and what's been said on each Build page, in one SQLite file. Overwrites what's deleted. Its tables are made a migration at a time: only ever add one. Copies itself to another file, and checks a copy is whole |
| `src/adapters/nightly-files.js` | The nightly copy's files, in `data/`: made as `part-nightly.db`, checked, and only then renamed over `nightly.db` |
| `src/adapters/secrets.js` | Tokens, sign-in links' and sessions' secrets, their hashes, and prototypes', invitations' and tokens' ids, from `node:crypto` |
| `src/adapters/static.js` | Serves the files in one directory, and nothing outside it |
| `src/adapters/viewer.js` | Serves the viewer: the app, from `viewer/`, at /viewer/, and the engine, from the schema's package, with the directories it lists, the sandbox's runtime at /viewer/sandbox/, and the three of the library's `src/` it loads. Its page is sent the policy it states itself, with framing refused, and opens, to someone going to it, three ways, written in one place: for a live invitation's key; for any template, under `/preview/`; and for a designer's own prototype, by its id, to them, signed in, when it can be the Build page. No other page it serves can be gone to. Puts the look a prototype's designer chose on its page |
| `viewer/` | The viewer app, in the browser: the page around the phone, its notes, looks, home screen and service worker, and the Build page's panel (`build.js`), with how its messages are read, an agent's from a little Markdown (`message.js`), and its Share button (`share.js`). ES modules, loaded as they are. `main.js` is its composition root, and the only file of its that imports the engine. See "The viewer", below |
| `tools/token.js` | Makes the link a designer gives their agent, `/agents.md#token=<token>`, and withdraws tokens, for whoever runs the site. Designers make and withdraw their own, in their account |
| `tools/backup.js` | Copies the store by hand, as it is at one moment, to a file of its own in `data/`, with SQLite's own backup, safe while the server runs. Never to `nightly.db`, which is the server's. Run only on the server's own machine: see "Hosting" |
| `Dockerfile` | The server as an image: Node, at the release `.nvmrc` names, the site built in a first stage, no package's install script run, the store a volume at `/app/data`, run as the `node` user |
| `infra/` | Terraform for hosting it on AWS: ECS Fargate behind a load balancer, the store on EFS, AWS Backup's daily copy of it, and `deploy.sh`, which the Deploy workflow runs |
| `infra/bootstrap/` | What an admin makes once, before `infra/` can run: the bucket Terraform's state is kept in, and the role GitHub Actions deploys with |
| `tools/icons.js` | Draws the home screen icons as PNGs, with `node:zlib` alone, from the viewer's icon's shapes, which a test holds to `viewer/icon.svg`: `site/apple-touch-icon.png`, which an iPhone asks for by name, and `site/icons/`, which each prototype's manifest lists. A test fails if they're not what it draws |
| `site/` | The site, built by Eleventy with the GOV.UK plugin into `_site/`, which the server serves and git ignores. `/templates.json` is drawn from `templates/`. Its navigation is Get started, Prototypes and Your account; the instructions for agents and the page on adding a prototype to a phone's home screen are linked from the footer, as David decided on 16 December 2026. On 17 December he replaced Templates with Prototypes, a designer's own: the templates page went, and `/templates/` goes to `/account/prototypes/`, with a `303`. The navigation marks the one item with the longest address a page's starts with, a filter in `site/eleventy.config.js` that replaces the GOV.UK plugin's, which would mark Your account on a prototype's pages too. `tests/site.test.js` holds all of it |
| `templates/` | The templates, served publicly at `/prototypes/<name>.json`, listed at `/templates.json`, and opened to try at `/preview/viewer/?prototype=<name>`, which the page to start a prototype links to. There are two: the GOV.UK app, `app.json`, which began as a copy of the schema's example, and an empty screen, `empty-screen.json`. They're this site's to change. David decided on 16 December 2026 that these are the only two: a test holds the list to them, the GOV.UK app first. A test checks each passes the schema's checks, with the bank's tables it uses, and is named for its `id`. They're the prototypes the viewer comes with, which it keeps for working offline. The schema's own examples aren't served |
| `skills/` | The skills designers' agents use, in the Agent Skills format, served as written at `/skills/`. `prototype-build` builds a prototype; it began in the schema repo, and moved here, as it uses this site's API. It teaches the schema's language, pointing at the schema's guide rather than restating it. `tests/skills.test.js` checks every example in it with the pinned checker, so moving the pin to a release that changes the language fails until the skill follows. `tests/skill-journeys.test.js` runs its form, and its date, through the schema's engine, as the checks can't tell where Back goes. Its `patterns` and `equality-questions` references are the GOV.UK Design System's patterns, in our words, for the app: see "The built-in agent" |
| `site/account/shell.njk`, `site/account/prototypes/shell.njk` | The shells the server puts the account pages in: the site's header, navigation and footer, from the GOV.UK plugin's layout, with markers for each page's title and content. Built to `_site/account/shell.html`, whose navigation marks Your account, and `_site/account/prototypes/shell.html`, for the pages of a designer's prototypes, which marks Prototypes. A test holds them the same but for that. Never served themselves |
| `site/assets/copy-link.js` | The buttons that copy a link: a new one for an agent, on the page that shows it, and each live invitation's, on a prototype's page, where there may be several. A file, as no script may be inline |
| `site/assets/wait-for-agent.js`, `.css` | On the page with a new prototype's link, what says it's waiting for the agent to connect, with a spinner, and goes to the Build page when it does |
| `site/assets/viewer.scss` | GOV.UK Frontend for the viewer's page, built by Eleventy to `/assets/viewer.css`: only the components the viewer uses, no global styles, in a cascade layer under the viewer's own. See "The viewer", below |
| `site/assets/invitations.css` | On a prototype's page, what joins each live invitation's row to the row under it, with its link and the button to withdraw it |
| `site/assets/prototype-list.css` | On a designer's list of their prototypes, what fits the table to a phone, with the three links beside each prototype one under another, each easy to press, and puts them on one line on a wider page |
| `docs/restore.md` | How to restore the store, from `nightly.db` or from AWS Backup, first as a rehearsal, and what of it hasn't been tried |
| `docs/sign-in-email.md` | The sign-in email's subject and message, to make its template in GOV.UK Notify |
| `site/agents.md` | The instructions for agents, served as written at `/agents.md` and as a page at `/agents/`. `tests/agents.test.js` sends every request in its `http` blocks and checks the answer is the one shown |
| `tools/chrome.js`, `tools/firefox.js` | Drive the installed Chrome and Firefox, headless, with node's own `WebSocket`, for the viewer's tests in a browser. Began as copies of the schema repo's. Each stops its browser if it doesn't start |
| `data/` | The store's file. Git ignores everything in it |
| `tests/` | `node:test`, built into node. The acceptance tests run `npm start` and `npm run token` themselves, as they're really run, each file with a store of its own |

## The API

Agents change prototypes through it, with a token in an `Authorization:
Bearer` header, never a cookie. `src/adapters/api.js` lists its addresses.

- **A prototype is started only in the designer's account**, from a
  template, never through the API, and an agent never sends a whole
  prototype. It changes one by editing its draft, and saves the draft as a
  version. David decided this on 10 December 2026, for now. The API's
  addresses to create a prototype, save one whole and check one whole are
  gone: each answers `410`, saying what to do instead. Tests start their
  prototypes with `tests/helpers/prototypes.js`, through the same use case,
  straight into the store.
- **Each prototype has one draft**, on the server, in the store's `drafts`
  table, only while it's been edited since the latest version: without a
  row, the draft is that version. Saving a version, however it's saved,
  starts it again from that version, in the same transaction. Only the
  draft is kept, never a history of its edits. It's the designer's, follows
  the prototype, and is hidden with it when it's deleted.
- **An agent edits the draft a piece at a time** (`src/use-cases/drafts.js`):
  it views numbered lines, at most 2,000 at once, replaces one exact piece
  of text, there once, or inserts lines after a line, and can start it
  again from the latest version. Each edit answers the draft's lines, which
  hold what changed, and what the checks say of the draft now. The edit is
  made either way, so the agent fixes errors as it goes. Saving checks it
  again, and saves nothing that doesn't pass.
- **Every edit is an operation on strings** (`src/domain/draft.js`): no
  pattern, shell or `eval`. Nothing an agent sends is ever run.
- **Edits are capped**: 64 KB a request, though a firewall in front of the
  site lets through 8 KB, so agents are told to keep each well under that;
  a draft as big as a prototype may be, 5MB; and 60 edits a minute on each
  prototype, counted in this server's memory (`src/adapters/edits.js`).
- **The server makes a prototype's id**, so nobody can take one another is
  using, or guess one.
- **Every save is a new version.** Nothing is overwritten.
- **Someone else's prototype is answered as one that doesn't exist**, so
  nobody can find out which ids are in use. So is one its designer has
  deleted, in their account.
- **What's wrong comes back as `{ errors: [...] }`**, sentences an agent can
  act on.
- **A version is kept exactly as its draft was**, after being checked.
- **A designer shares a prototype with invitations**, each a link to the
  viewer with a key in it, the invitation's:
  `/viewer/?prototype=<key>`. The viewer loads `/prototypes/<key>.json`, and
  the key decides which prototype that is. There's no cookie: a phone's home
  screen keeps the key in the address it starts at. Each invitation has a
  key of its own, never the prototype's id, so one can be withdrawn without
  the others.
- **A link belongs to the prototype, not to the people it's sent to**, so
  it isn't a secret, shown once. David decided this on 17 December 2026:
  "We want links to belong to prototypes - not the user who they are sent
  to so they're not secret any more." So the store keeps each invitation's
  key, in `invitations.key`, and a live one's link, `url`, is given
  whenever it's asked for: in the API's list of invitations, on the
  prototype's page, and by the Build page's Share button. A designer can
  share it again at any time, rather than make another. Until then, only
  a key's hash was kept, and the link was shown once. An invitation made
  before then still has only its hash, so its `url` is `null`, and its
  row on the prototype's page says so: it still works, until it's
  withdrawn. A withdrawn or ended invitation's `url` is `null` too.
- **A key is still random and unguessable**: 260 bits from `node:crypto`,
  so nobody finds a prototype by trying addresses. It's still found by its
  hash, `invitations.hash`, as before, so a lookup is no slower, and the
  same for old and new. It's still in the address, so no referrer is sent,
  nothing logs addresses, and answers to it are never cached. Never log a
  link.
- **An invitation has no end.** It works until it's withdrawn. It's asked
  for with a `label`, optional: the designer's note to themselves, which
  the people invited never see. One asked for with `endsAt` is refused,
  saying to withdraw it instead, so an agent that learned the old way finds
  out. David decided on 16 December 2026 that choosing an end isn't needed.
- **Invitations made before then could be given an end, and still end
  then.** The store keeps `invitations.ends_at`, and `isLive`, in
  `src/domain/invitation.js`, still checks it: that's the only code left
  about ends. Nothing new is given one, and nothing shows one, but an
  invitation that has ended says "Ended", and stays shut.
- **An invitation is checked on every request**, so withdrawing one shuts
  people out at once. Withdrawn invitations are kept, marked, so the
  designer can see what was shared.
- **Checked with the schema's own checks**, `src/domain/check.js` in its
  package, exactly as its viewer makes them, on each edit to a draft, and
  before a version is kept: the schema, custom components and their images,
  and the bank's tables. What's wrong comes back in the viewer's own words.
  `src/main.js` reads the schema's files and the bank's tables from the
  package when it starts.
- **An agent can show the designer something** on the Build page, at
  `/api/prototypes/<id>/show`: a screen, a component, by the JSON pointer
  the checks name it with, and a caption, plain text of up to 280
  characters. It's checked against the draft, as the Build page runs it,
  which must pass the checks, and nothing is kept. It answers how many Build pages are open, so the agent knows
  whether anyone saw it.
- **An agent talks with the designer** on the Build page, at
  `/api/prototypes/<id>/messages`: it sends text, with a little Markdown, with `POST`, and
  hears what the designer says with `GET`, which waits up to 50 seconds
  for something new, so an agent asks once a minute at most while nobody
  speaks. The `prototype-live` skill teaches an agent to.

## MCP

Agents can change prototypes through tools, from an MCP server, at `/mcp`,
rather than the API, so they never write a piece of a prototype into JSON,
in a request, in a command. `src/adapters/mcp.js` lists what it takes.

- **Each tool calls the same use case as the API**, so every rule and limit
  is the API's: 64 KB a request, 60 edits a minute, the message limits, and
  someone else's or a deleted prototype answered as one that doesn't exist.
  The API stays as it is.
- **The tools**: `list_prototypes`, `view_draft`, `replace_text`,
  `insert_lines`, `save_draft`, `restart_draft`, `show`, `send_message`
  and `wait_for_message`. Each but the first takes the prototype's id.
  There's none to invite people: the designer does that in their account.
- **It's MCP's Streamable HTTP transport, written by hand**, on `node:http`,
  with no package: JSON-RPC 2.0, one message to a `POST`, answered with
  JSON. No stream, so anything but `POST` is a `405`. It starts no
  session, so it's stateless.
- **It speaks 2026-07-28, and the versions before it, 2025-11-25 and
  2025-06-18**, as MCP lets a server, at the same address. In 2026-07-28
  there's no handshake: every request says its version, what the client
  can do and who it is, in its `_meta`, and its version, method and tool's
  name in headers too. A request whose headers or `_meta` are missing, or
  don't agree, is refused with a `400` and MCP's own error. A client may
  start with `server/discover`, which gives the versions, that it has
  tools, and the instructions. The older versions start with `initialize`,
  and are answered exactly as before. A request is the older kind unless
  its header or `_meta` says 2026-07-28. A version it doesn't speak is
  refused, naming those it does. Claude Code uses 2026-07-28. It's held to
  what 2026-07-28 requires of a server with only tools: nothing optional,
  such as subscriptions, tasks or asking the designer for input mid-call.
- **The same token as the API**, in an `Authorization: Bearer` header,
  never a cookie. Its first use is the agent connecting, as with the API, so
  the page waiting for it opens the Build page. A request from a page on
  another site, with its `Origin`, is refused.
- **An agent hears the designer as it works.** Every tool on a prototype
  brings back what the designer has said on the Build page that no agent
  has read, and reads it, as asking the API without waiting does. Which
  is unread is the conversation's `delivered`, so an agent needn't keep
  track. `wait_for_message` is for when it has nothing to do. Each tool on
  a prototype is the agent working, as the API's addresses are, but for
  sending a message, which is replying, and waiting for one.
- **It tells the agent which prototype**, as it connects, in its
  instructions, from `initialize` or `server/discover`, if its token was
  made for one, as when a designer starts one in their account. So the
  page that gives the link gives the command to connect Claude Code too,
  behind "If your agent is Claude Code", with the same token: `claude mcp
  add --transport http govuk-prototypes <ORIGIN>/mcp --header
  "Authorization: Bearer <token>"`. Its scope is Claude Code's default,
  kept for that folder alone, outside it, so the token isn't put in a file
  in the designer's project.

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
- **Someone already signed in who opens `/sign-in/`** goes to their
  prototypes, with a `303`. A link in an email still opens, as it may be for
  a different address.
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

## Your prototypes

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
  December 2026. Every version is still kept, and agents still save them:
  the API, MCP and the Build page are as they were.
- **It had a page of its own until 16 December 2026, then was in the
  account, at `/account/`, for a day.** On 17 December David gave it its
  own page again, at its old address, which had gone to `/account/` with a
  `303` meanwhile, so the address could be used again. Its breadcrumbs, the
  Build page's link back, and the pages after deleting one go there.
- **What's left in the account, at `/account/`**, is who's signed in, the
  link to their agents' links, an admin's link to all prototypes, and
  signing out. The navigation marks Your account there, on their agents'
  links, on signing in, and on an admin's pages. David asked for it lean:
  don't add explanations to it.
- **Inviting people** uses the same use cases as the API, in
  `src/use-cases/invitations.js`. The form asks only for a note, which is
  optional: a reminder of why, or who, the link was made for, so the
  designer can find it again, to share it again or withdraw it. The people
  invited never see it. The page calls it a note everywhere, though the
  form's field, the API and the store call it `label`. An invitation works
  until it's withdrawn: there's no date for it to stop. Making one goes
  back to the prototype's page, with a banner saying so.
- **The list of invitations shows each live one's link**, as it's the
  prototype's, not a secret: see "The API", above. It's a table, of each
  one's note, when it was made, and whether it's live, withdrawn or ended.
  Under a live one's row, a row across the whole table holds its link, in
  a field to select it from, with a button to copy it, by
  `/assets/copy-link.js`, and the button to withdraw it, so the table fits
  a phone. Each button names its invitation to a screen reader. Without
  the script, the link is there to select and copy. A live one made before
  links were kept says its link can't be shown, and to make a new one, and
  withdraw this one. A withdrawn or ended one shows no link. The Build
  page's Share button gives one too: see "The Build page", below.
- **Deleting a prototype asks first**, on a page of its own, then hides it,
  and keeps it: `prototypes.deleted_at` marks it. A deleted prototype leaves
  every list, its invitations stop working at once, and the API and the
  site answer it as one that doesn't exist. Nothing of it is removed, so it
  can be restored, by an admin. Who may open a prototype, and whether it's
  deleted, is one rule, `mayOpen` in `src/domain/prototype.js`, which
  `mayOpenPrototype` in `src/use-cases/prototypes.js` asks, for every use
  case, the viewer's gate and the Build page. So deleting one closes the
  viewer, the prototype it loads and the Build page to its designer too,
  and ends any Build page's stream of events open on it at once. The one
  thing it does remove, for good, is the chat on its Build page: see "The
  Build page", below. The page that asks says so.
- **Someone else's prototype is answered as one that doesn't exist**, on
  every page, as in the API, unless they're an admin.

## Admins

Admins see and change every designer's prototypes, signed in. They're the
addresses in `ADMINS`, which `src/main.js` reads, set by the Terraform
variable `admins`, in `infra/variables.tf`. It's empty: there are no
admins yet. `src/adapters/account.js` and `src/adapters/prototype-pages.js`
list their addresses.

To add an admin, add their address to the default of `admins`, in
`infra/variables.tf`, in a pull request, and merge it. Merging deploys it,
and the server reads `ADMINS` when it starts. Remove an address the same
way. Never put an address anywhere else in the repo.

- **An admin sees all prototypes**, at `/account/all-prototypes/`, linked
  from their account: every designer's, newest first, with whose each is,
  and its cost estimate, what the built-in agent has cost on it, deleted
  ones marked. Above them is the same for this month, by UTC, for everyone,
  out of the month's limit, with a warning from 80% of it, `monthWarning` in
  `src/domain/built-in-agent.js`. Nobody else sees that.
- **An admin may open any prototype that isn't deleted**, as its designer
  would: its page, which says who made it, the viewer, the prototype it
  loads, and the Build page. They can invite people to it, withdraw its
  invitations, and delete it. `mayOpen` decides it, as it does for the
  designer.
- **On the Build page, an admin only watches.** They see what's saved and
  shown, and read what the designer and their agent say, but can't talk to
  the agent, as it takes every message there as the designer's: an admin's
  would be the designer's words when they aren't. `mayTalk`, in
  `src/domain/prototype.js`, says only the designer may. A message from an
  admin is answered with a 404, as a prototype not theirs is, and their
  page has no box to write one in. David decided this on 10 December 2026.
- **A deleted prototype is closed to admins too,** until one restores it,
  from all prototypes. Restoring makes it its designer's again, as it was:
  its invitations that hadn't ended or been withdrawn work again. The chat on
  its Build page was deleted with it, and doesn't come back.
- **Only a session makes an admin, never a token.** `designerForSession`
  says whether someone is one; a token's designer never is. So the API
  stays each designer's own: an admin's agent reaches only the admin's own
  prototypes.
- **To anyone else, signed in or not, every admin address is a page that
  doesn't exist**, as an address not in use is.

## Agents' links

A signed-in designer makes and withdraws the links they give their agents,
in their account, on a page of their own, at `/account/agents`, which their
account links to. Each is the instructions for agents with a
token after `#token=`, made by the same use case and `linkFor` as
`npm run token`, which stays, for whoever runs the site.

- **A link is shown once**, on the page the form that makes it answers with,
  never cached, as only its token's hash is kept. A button copies it, made
  by `/assets/copy-link.js`, as no script may be inline. Without the script,
  the link is there to select and copy.
- **A token has an id**, `t` and 20 hexadecimal digits, which isn't secret
  and isn't its hash, by which its designer names it in a form, to withdraw
  it. Someone else's is answered as one that doesn't exist. Tokens made
  before ids were given one each, at random, by the migration that added
  them.
- **Withdrawing one stops it at once.** It's kept, marked, and listed after
  the live ones.
- **The API records when each token was last used**, at most once a minute,
  so it doesn't write on every request. Their page shows it, so a designer
  can see a link used when it shouldn't be, or one they've forgotten.
- **A designer can start a prototype in their account**, at
  `/account/prototypes/new`, from one of the site's templates, the ones
  `/templates.json` lists, read from the built site, so there's one list.
  Each can be tried first, from a link beside it that opens it under
  `/preview/`, in a new tab, as it's in `/templates.json`.
  Their title replaces the template's, and it's saved as version 1, through
  the same checks as the API's. The page that answers gives, once, a link
  for their agent, unless there's a built-in agent, below: a new token,
  labelled with the title, and the prototype's id,
  `/agents.md#token=<token>&prototype=<id>`. The agent works on that
  prototype, as `site/agents.md` and the skills say.
- **That page waits for the agent to connect,** and goes to the Build page
  by itself when it does. Connecting is the agent's first request to the
  API with the link's token: reading `/agents.md` can't be, as the token is
  after the `#`. So the instructions tell an agent to get the prototype
  straight away. Each token's first use is kept, once, as its last use is
  only kept once a minute, and a token made this way names its prototype.
  `/assets/wait-for-agent.js` asks `/account/prototypes/<id>/agent` every
  two seconds, which answers `{ "connected": … }`, never cached, to whoever
  may open the prototype's page, by `mayOpen`. It says what's happening in a live region,
  so a screen reader hears it, and stops after 10 minutes, saying what to
  do. Without the script, the page's button goes to the Build page.
- **With the built-in agent, a designer goes straight to the Build page,**
  with a `303`, and no token is made: one nobody uses is a needless risk.
  The form says so. They can still use an agent of their own, with a link from
  `/account/agents`: it names no prototype, so their agent finds it by its
  title, in the list the API and MCP give. "About this page", on the Build
  page, says so.
- **The token is a designer's token like any other.** It can change every
  prototype of theirs, not only the one its link names. Whether to make it
  reach only that one is David's decision: see PLAN.md. `npm run token --
  --withdraw` takes the link with the prototype in it.

## The Build page

A designer watches their prototype change as their agent works on it, at
`/build/<id>`, and their agent shows them things on it. `src/adapters/build.js`
lists its addresses.

- **It's the viewer, opened on the designer's own prototype.** `/build/<id>`
  goes to `/viewer/?prototype=<id>&build=on`, as the viewer's page and
  everything it loads must be at `/viewer/`. The page says it's the Build
  page, in a `<meta>`, only when the server opened it as the designer's
  own: never on an invitation's link, or under `/preview/`, whatever the
  address says. Without it, nothing of the Build page runs.
- **It's for the prototype's designer alone, and admins,** signed in, by
  their session. The page, the prototype and the events each ask one
  function, `owns` in `src/main.js`, given to the viewer's gate as its
  `ownsPrototype` port. It asks `mayOpenPrototype`, in
  `src/use-cases/prototypes.js`, which the API asks too. So admins opening
  any, and a deleted prototype being no one's, are decided in one place. To anyone else, each is what an
  id not in use gets.
- **A designer's own prototype is never kept**, by the browser or the
  viewer's service worker, as an invitation's isn't: once they sign out,
  nothing on the device opens it.
- **It runs the draft, as the agent edits it.** Each change that passes
  the checks appears on the phone as it's made. While the draft doesn't
  pass, the agent is part-way through a change: the panel says so, and the
  phone keeps the last change that passed. The page fetches the draft from
  `/build/<id>/draft`, for those who may open it, as the events. Only the
  Build page shows the draft: invitations and `/prototypes/<id>.json` show
  only the latest saved version.
- **What happens comes as Server-Sent Events**, from `/build/<id>/events`,
  each named, with JSON: `talk`, first, whether the person on the page may
  talk to the agent, which an admin may not; `version`, as soon as it
  opens and on each save; `draft`, as soon as it opens and on each change
  to the draft, saying whether it's the latest version and whether it
  passes the checks; `show`, `message` and `agent`; `cleared`, when the chat
  is, and as the stream opens if it ever has been, so a page that was cut off
  doesn't go on showing it; `look`, how rough it looks; and `cost` and
  `introduction`, for the built-in agent alone, below. A page ignores any it
  doesn't know, so more can be added.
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
- **The panel is mostly the conversation.** Above it, a link back to the
  list of prototypes, "Your prototypes", or, for an admin, "All
  prototypes", the prototype's title, whether the agent is connected, and,
  under that, what the built-in agent has cost on it, for those who see it.
  In it, between the messages, a short notice of each version saved, and
  what the agent shows, and, last, the agent working, while it is. Below
  it, a short line while the draft isn't the latest version, and the box
  to write in. What's useful only now and then, such as when
  the latest version was saved, is behind "About this page". David asked
  for it lean on 10 December 2026: don't add explanations to it.
- **The designer and their agent talk in the panel.** Its box to write in
  shows only once `talk` says they may, so an admin never sees it. The
  designer's messages are sent with `fetch`, to `/build/<id>/messages`,
  which needs an `Origin` equal to `ORIGIN`, checked first, and then their
  session, as the account's forms do. `fetch` states the page's `Origin` whatever its
  referrer policy, so the viewer's `no-referrer` stays. Messages are drawn
  as text, never HTML: in paragraphs, split at blank lines, keeping their
  line breaks, with each `http` or `https` address a link, which opens in
  a new tab, so the Build page stays open. `viewer/message.js` finds them,
  and `tests/message.test.js` holds it to that.
- **An agent's messages are drawn from a little Markdown,** whichever agent
  it is: bold, italics, inline code, code blocks, bulleted and numbered
  lists, four deep at most, headings and links. Anything else, such as a
  table, a quote, a rule, an image or HTML, is drawn as the text it is, so
  nothing in a message is fetched. A link with words of its own has its
  address after it, so the designer sees where it goes, and only `http` and
  `https` addresses are links. Every heading is an `h4`, under the
  conversation's `h3`. `viewer/message.js` reads it into pieces, written
  here, with no package, and `viewer/build.js` draws them with
  `createElement` and `textContent`. The designer's own messages, and
  captions, stay plain text. `tests/markdown.test.js` holds it to that, and
  to being quick whatever a message holds.
- **The chat is kept,** in the store's `messages` table, so it's there when
  a designer comes back, after a restart too, in order, with what's been
  read. David decided this on 23 December 2026: "I think we need to retain
  the chat so far so that if I reconnect to a build page it doesn't get
  lost". It replaces his decision of 10 December that conversations are
  forgotten. The last 200 messages on each prototype are kept, and older ones
  deleted. Ids are numbers that only go up, from the clock, so an agent's
  `after` still works across a restart, or a clear.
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
  transaction, and answers an agent waiting for a message with a `404`, as
  for any prototype not theirs. Restoring it doesn't bring the chat back.
- **What's deleted isn't left in the store's files.** SQLite leaves deleted
  text in its file unless `secure_delete` is on, which it isn't by default,
  so `openStore` switches it on. It leaves text in the log beside the file,
  `-wal`, too, so that's emptied whenever a message is deleted: when a chat is
  cleared, or deleted, or its oldest message dropped. It isn't as a server
  starts, or makes its nightly copy, as emptying it stops any other program,
  such as `npm run token`, writing for a moment. The copies are another matter: a chat deleted here stays in
  `nightly.db` until the next night, and in AWS Backup's copies until they
  expire, after 35 days. The dialog that asks says about 5 weeks.
- **If a message can't be kept, whoever's on the page is told.** The
  designer's is refused, as one not sent, and stays in the box. An agent's is
  shown, and says it won't be there when they come back.
- **Messages are capped**: 2,000 characters each, 10 a minute from the
  designer and 30 from the agent, on each prototype, and three agents
  waiting at once. Each is refused with a sentence saying what to do.
- **The panel shows what the agent is doing, as other AI chats do.** The
  `agent` event, `{ listening, working, delivered }`, comes as the stream
  opens and whenever any of it changes:
  - **The designer can always send.** Each message of theirs says
    "Not read yet" until an agent's request for messages brings it back:
    then it's delivered, and says "Read". Only their latest says either,
    as in other chats. `delivered` is the id of the last one read.
  - **"Your agent is working"**, last in the conversation, where its
    reply will be, with dots bouncing beside it, as if it's typing, still
    for anyone who prefers reduced motion. It goes when the agent stops,
    so its reply takes its place. It's working when it reads the designer's messages, asks for messages
    without waiting, or sends anything else about the prototype to the API,
    such as a save or a show. Not when it waits for a message. It stops on
    its reply, or after 60 seconds of nothing, `WORKING_SECONDS` in
    `src/domain/conversation.js`. A check without a prototype's id, such as
    `/api/check`, can't count. Telling it better would need the agent to
    say so itself, which costs it a request each step.
  - **"Your agent is connected"**, under the title, with a green dot,
    while it's listening or working, and "not connected", with a red one,
    when it's neither. The words say it, not only the colour. It's
    listening while it waits for a message, and for 10 seconds after
    each, so the moment between one wait and the next doesn't count.
    While the page's own stream is reconnecting, it says neither, as it
    can't know.
  Stopping the server answers every agent waiting, with nothing.
- **An agent listens from the start, and while it works.** It can't wait
  and work at once, so the prototype-live skill and `site/agents.md` say
  to wait in the background, as Claude Code's background commands can,
  which wake it when the wait ends, and to ask without waiting between
  steps. They were tested by following them, against a local server.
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
  Shaun decided on 15 December 2026 that the invitation system was to be
  more about sharing a link to a prototype. Until David's decision of 17
  December, each press made another.
- **On a window as narrow as a phone's,** it's just the viewer.

## The built-in agent

Claude, built in to the Build page, so a designer needs no agent of their
own. It began on 23 December 2026 as a trial, for the few designers on a list.
The next day David made it every designer's: "the bedrock chat works much
better than bring your own agent. lets make it the default". It's switched on
by `built_in_agent` in `infra/variables.tf`: see "Hosting", below. No one has
yet checked in the log that the cache works.

- **Every designer has it, if the server has a model**, on their own
  prototypes. That's the one rule: `hasBuiltIn`, in `src/main.js`. An admin
  watching sees Claude work, and can't talk to it.
- **Without a model, as on your own machine, the Build page says so**, first
  in the conversation, with how to connect an agent of their own, until one
  is. So nobody's left waiting for an answer that isn't coming.
- **What's said stays in London.** Bedrock's address is London's, and the
  model is asked for by its own name, which Bedrock answers in that Region
  or not at all. An inference profile, such as `eu.anthropic.…` or
  `global.anthropic.…`, can answer from another Region, so the server won't
  start with one, and the task's role may not use one. The panel says where
  the designer's words go. AWS's [model
  cards](https://docs.aws.amazon.com/bedrock/latest/userguide/model-cards.html)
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
- **It has the MCP server's own tools**, from `src/use-cases/tools.js`, but
  for the three about lists and messages, so every rule and limit is any
  agent's. The prototype is the one that's open: no tool takes an id. It has
  one more, to read the prototype-build skill's references, by name, from a
  list. The rest of that skill is in what it's told first.
- **It follows the GOV.UK Design System's
  [patterns](https://design-system.service.gov.uk/patterns/)**, as David asked
  on 23 December 2026. It can't open the web, so the skill's `patterns`
  reference has all 30, in our words: which to use nearly as they are, which
  the app does its own way, and which to leave out. `equality-questions` has
  the words of one, as they're long and seldom needed. `systemPrompt` tells it
  to read `patterns` first, that the app's own way wins, and that what the
  designer asks for wins over both, saying so if it goes against a pattern.
  They were read on 23 December 2026, and nothing says when they change: read
  them again now and then, and change the date in both files. They're used
  under the Open Government Licence, which each file says, as it must.
- **What the model has been sent is only ever added to.** Bedrock can refuse
  a conversation whose past has changed, and the cache is no use to it. Only
  the marks saying where to cache up to move, on copies.
- **It introduces itself where nothing's been said yet**: who it is, what it
  can do, and three things to ask for. They're fixed words, `INTRODUCTION`,
  so they cost nothing. The server sends them, as `introduction`, as a stream
  opens, or the chat is cleared, only to the designer, and the page shows them only while Claude is
  who answers, and once, however often the stream opens. They're in no
  conversation, so an agent of the designer's never hears them. What the
  model is told first, `systemPrompt`, quotes them, so it doesn't introduce
  itself again, and knows what "the second one" means.
- **It hears the designer between its steps**, and answers what they say as it
  finishes. Stop, on the panel, signing out, deleting the prototype and
  stopping the server each stop it. A tool half asked for is never used.
- **If an agent of the designer's is connected, that one answers**, and Claude
  doesn't. Connected is what the panel calls it: listening, or working in the
  last minute. The panel says who answers, by name.
- **It spends real money, so it's limited**, by the constants together in
  `src/domain/built-in-agent.js`: $5 a day for each designer, on all their
  prototypes, and $500 a calendar month for everyone, both by UTC, as David
  decided on 24 December 2026; 40 requests to the model in a turn; and 10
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
  keep a model's price when another replaces it; or when the store can't be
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
  in the account: to its designer, in theirs, and to an admin, in all
  prototypes. See "Your prototypes" and "Admins", above. A designer's list asks the store for their
  own alone, in one query. The API and MCP don't give it.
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
  and the server sends it. It lets the sandbox's runtime run inline by its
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
- **What's around the phone is GOV.UK Frontend's,** as the rest of the
  site is: the Build page's panel, Share, the notes, the look's control,
  the notice and the card about shaking. Their type, buttons, fields,
  radios, details, error messages and inset text are its components, by
  its classes. `site/assets/viewer.scss` builds only those, with no global
  styles, so nothing in it styles an element by name, and nothing reaches
  inside `<govuk-app>`, whose components have classes of their own,
  `govuk-app-`. Eleventy builds it with the site, to `/assets/viewer.css`,
  which the page loads from the site's root, so it's the same file under
  `/preview/`. It's in a cascade layer, `govuk`, under the viewer's own,
  `viewer`, so `viewer/viewer.css` places its components without
  `!important`. That file draws only what GOV.UK has no component for: the
  conversation's messages, the agent working, whether it's connected, and
  the notes' markers, in GOV.UK's colours, by its custom properties. It's
  light only, as GOV.UK is; the app on the phone keeps its own light and
  dark. Shaun asked for it on 17 December 2026. The service worker keeps
  it and its fonts, as woff2: every browser the viewer runs in takes that
  format, and the server serves no other.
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
npm run token -- <email> [label]   # a link for a designer's agent, with a token in it
npm run token -- --withdraw <link or token>   # stops one token working
npm run token -- --withdraw-all <email>       # stops all of a designer's
npm run icons  # draws the home screen icons again, after changing tools/icons.js
npm run backup -- [name]  # copies the store to data/<name>, while it runs
```

Run `npm run token` and `npm run backup` only on the server's own machine:
hosted, inside its running task. See "Hosting", below.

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

`ADMINS` are the addresses of the admins, comma separated, none unless it
says otherwise.

For the built-in agent: `AGENT_MODEL` is the model, by its own name on
Bedrock, such as `anthropic.claude-sonnet-5-5`. Without it, there's no such
agent. `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI`
is set by ECS, for a task with a role. `AGENT_TEST_URL` is only for tests: an
address on this machine to use in place of AWS's.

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
- **One task, so one server writes the store,** and holds who's watching each
  prototype on the Build page, and what its agent is doing, in its memory. The
  old task stops before the new one starts, so each deploy is a short outage,
  and stops the built-in agent wherever it's working. Don't run more than one
  without moving the store off SQLite, and those out of memory.
- **The store is on EFS**, at `/app/data`. The server copies it there each
  night, to `nightly.db`, and AWS Backup keeps a daily copy of the whole file
  system for 35 days. To restore it, see [docs/restore.md](docs/restore.md).
- **The store is only ever opened on the server's own machine.** It uses
  SQLite's write-ahead log, which [needs every process that has it open to be
  on one machine](https://sqlite.org/wal.html), and EFS can be mounted on
  any. So nothing in `infra/` starts a second task, which a test checks. Run
  `npm run token` and `npm run backup` inside the running task, with ECS Exec,
  never in a task of their own.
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
  one parameter. Its default key needs no `kms:Decrypt`. The template's id
  is `notify_template_id` in `infra/variables.tf`: without it, the key
  isn't given, and signing in says it isn't available yet. It's been set,
  and signing in on, since 10 December.
- **The admins are `admins` in `infra/variables.tf`**, a list of
  addresses, given to the server as `ADMINS`. It's empty. To add one, set
  its default in a pull request: see "Admins", above.
- **The built-in agent is one switch**, `built_in_agent` in
  `infra/variables.tf`. Off, neither the task nor its roles have anything of
  it. On, the server is given the model's name, and the task's role may use
  `bedrock:InvokeModel` on the one model, in London. The roles' boundary, in
  `infra/bootstrap/`, allows no other, and a role may do only what both it and
  its boundary allow.
- **The old list of who had the built-in agent is still in Parameter Store**,
  at `/govuk-mobile-prototype-system/agent-designers`. The server doesn't use
  it. ECS may still read it, in `infra/ecs.tf`, only so that a deploy which
  fails can be put back to the task before, which needs it. Take that out in
  the next change, once this one is live. The boundary allows it too, until
  `infra/bootstrap/` is next changed.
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
resource. It can't run commands in the task: people do that with their own
access. Any role it makes is held to a permissions boundary, so it can't make
one more powerful than the service needs. All of it is in
`infra/bootstrap/github.tf`, and `tests/infra.test.js` holds it to this. If
`infra/` starts to need another ECS action, or `domain_name` changes, change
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

Designers make their own agents' links, in their account. To make one for
someone, run `npm run token` inside the task, with ECS Exec. You need the
Session Manager plugin for the AWS CLI:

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

CI builds it on every pull request. `tests/hosting.test.js` checks the
health check, the clean stop, the nightly copy and the backup by hand,
against the server as `npm run serve` runs it.

## Security

- **Everything a designer or an agent sends is untrusted.** Cap its size,
  then check its shape. Never assume valid JSON is the right shape.
- **Nothing an agent sends is run.** Editing a draft is only ever an
  operation on strings: no pattern, shell or `eval`.
- **What a designer and their agent say is theirs.** It's kept in the store
  until they clear it, but never logged,
  and goes only to the designer's own Build pages, an admin's watching, and
  the agent with their token, or Claude on Amazon Bedrock, in London, with
  their draft.
- **Every response carries a strict Content Security Policy**, set in one
  place no handler can bypass. No `unsafe-inline`, no inline script or style.
  The one inline script allowed is GOV.UK Frontend's, by the hash its
  documentation gives; `tests/site.test.js` fails if the built site has any
  other, or any inline style or event handler. The viewer's pages are sent
  the policy the viewer's page states.
- **A secret is stored only as a hash**, compared in constant time. That
  includes sign-in links, sessions and API tokens. An invitation's key isn't
  a secret since 17 December 2026: it's the prototype's link to share, so
  it's kept, to be shown to its designer, and admins, again. It's still
  random, over 255 bits, and still found by its hash. See "The API", above.
- **A session is in a cookie only browsers on this site send**:
  `__Host-session`, `HttpOnly`, `Secure`, `SameSite=Lax`. The API never
  reads it. Every account page is `Cache-Control: no-store`.
- **Admins are named in one place**, the Terraform variable `admins`,
  which the server is given as `ADMINS`, and reads only in `src/main.js`.
  Their power comes only with a session, never a token, and is decided by
  one rule, `mayOpen`. Their addresses are pages that don't exist to anyone
  else. A deleted prototype stays closed to them until they restore it.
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
  as an agent or a viewer would make them. Unit tests for pure logic with
  real edge cases. Integration tests only where a cross-layer interaction is
  tricky.
- **In a browser**: `tests/look.test.js`, `tests/offline.test.js`,
  `tests/components.test.js`, `tests/build-page.test.js`,
  `tests/built-in-agent-page.test.js`, `tests/build-page-cost.test.js`,
  `tests/kept-chat-page.test.js`,
  `tests/look-page.test.js`,
  `tests/wait-for-agent.test.js`,
  `tests/invitation-links.test.js` and `tests/prototype-list.test.js` drive
  the installed Chrome, and Firefox
  for the looks, the Build page, its chat, the built-in agent, waiting for an agent,
  a prototype's invitations' links, and the list of prototypes, against the
  server as it's really run.
  They're skipped where a browser isn't installed, except in CI, which
  installs both and fails without them. Run them here before changing
  `viewer/`.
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
