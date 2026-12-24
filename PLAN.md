# Plan

Draft, 26 November 2026. Change it through pull requests.

## Goal

The front door for designers prototyping the GOV.UK app. A designer starts
from a template, builds a prototype by asking Claude, an AI agent, to change
it, and shares it with whoever they choose, without setting anything up or
needing a GitHub account.

This is output 2 of the Prototyping Capability Brief, hosting and
distribution, and the umbrella that ties the other parts together:

| Repo | What it is |
|---|---|
| [govuk-mobile-prototype-components](https://github.com/alphagov/govuk-mobile-prototype-components) | The components every screen is drawn with |
| [govuk-mobile-prototype-schema](https://github.com/alphagov/govuk-mobile-prototype-schema) | The language a prototype is written in, as JSON, and the engine that runs it |
| **govuk-mobile-prototype-system** | Where designers start, change and share prototypes, and the viewer they're viewed in |

A prototype is schema JSON. That replaces the HTML starter in the kit's
original plan (`app-prototyping-system/docs/plan.md`): a prototype is data, so
a template is a file to copy.

## Who it's for

- **Designers**, working with Claude. They think in screens and journeys, not
  code. They own their prototypes and decide who sees them.
- **Viewers**: colleagues, stakeholders and research participants, on a
  laptop or a phone, who have been sent an invitation link and nothing else.
- **Maintainers**, who run the service and move its pinned libraries.

## The MVP

1. **A site** with getting started, and the templates. Built with Eleventy and
   the GOV.UK Eleventy plugin, as the other two repos' sites are, so all three
   look alike.
2. **Templates**: starting prototypes in schema JSON, such as the app with
   its Home, Settings and Chat tabs, which `prototypes/app.json` in the schema
   repo already recreates. Never a blank file.
3. **Claude, on the Build page**: beside their prototype, a designer says what
   they want, and Claude, on Amazon Bedrock, changes it while they watch. Its
   guidance, how to build a prototype as the GOV.UK app does things, is in
   `src/guidance/`.
4. **Saving**: a designer starts a prototype in their account, from a
   template. Claude edits its draft on the server, a piece at a time, and
   saves the draft as a version. The server checks the draft on each edit, and
   before saving it. A prototype is private to its designer until they invite
   someone.
5. **Sharing by invitation**: a designer makes an invitation link for a
   prototype, such as one for their team and one for a research session. Each
   works until it's withdrawn, which can be done at any time. Anyone with a
   live link can view the prototype, with no account.
6. **The viewer**: a PWA, this repo's, running the schema's engine, showing
   prototypes only to their designer and to people holding a live invitation.

### A designer's journey

1. The designer starts a prototype in their account, from a template, and its
   Build page opens.
2. They tell Claude what they want. It changes the prototype's draft, a piece
   at a time. Each edit answers with what's wrong, in the schema's own words,
   so it can fix it, and the designer watches each change on the phone.
3. When a piece of work is done, Claude saves the draft as a version.
4. They go round again: each save is a new version, and an invitation's
   link shows the latest.
5. When it's ready, the designer shares its link.

## How it's built

The principles are those of `app-prototyping-system/AGENTS.md`: boring
technology, minimal dependencies, hexagonal architecture. This repo's
`AGENTS.md` states them for here.

**One Node process.** It serves the site and the viewer, and runs Claude's
tools. It uses Node's own `node:http`, `node:sqlite`, `node:crypto` and
`node:test`, and no framework.

**Why the server checks prototypes.** The viewer checks every prototype it
opens, so a broken one is never run. But Claude, changing a prototype, needs
to know at once, in words it can act on, what's wrong with it. Only the server
can tell it, so the server checks too: each edit to a draft, and each draft
saved.

**Why there's one way to work.** Until 24 December 2026, designers could bring
an agent of their own, which read our instructions and skills, and changed a
prototype through an API or an MCP server, with a token in a link. The day
after Claude was built in to the Build page, David decided it "works much
better than bring your own agent". A designer has nothing to set up, there are
no tokens to look after, and the engineer who owns this has far less to
understand. The cost is that everything depends on Amazon Bedrock, and that we
pay for it.

**Why Claude edits a draft on the server.** Each prototype has one draft,
which Claude edits a piece at a time: it views numbered lines, replaces one
exact piece of text, or inserts lines, and saves the draft as a version when a
piece of work is done. So the designer watches each change as it's made, not
only each version, and an edit costs little, however big the prototype. Only
the draft is kept, never a history of its edits. Every edit is an operation on
strings: nothing Claude sends is run.

**Why Node.** The schema's checker is a pure domain module, in JavaScript,
which runs in node as well as the browser. Running it on the server keeps one
implementation of the rule, and one language across the components, the
schema, the viewer and the server. We considered:

- **Python, with a port of the checker**: two implementations to keep in
  step, even with shared tests.
- **Python, without checking**: Claude would save blind, and designers would
  find out from an error page.
- **Compiling Python to JavaScript** (Transcrypt, Brython, Pyodide): a
  toolchain or runtime nobody can read, and some need `eval` or WebAssembly,
  which the Content Security Policy forbids.
- **Deno**: no npm at all, and a fuller permission model, but a third runtime
  beside the other repos' Node, less common to host.

Node's poor reputation is its package ecosystem, not the runtime, so we keep
the ecosystem out:

- **No npm packages at runtime**, only Node's own modules and our two pinned
  libraries. A test fails if anything else is a dependency.
- **No package's install script ever runs**: `.npmrc` sets
  `ignore-scripts` for every install.
- **Run under Node's permission model** (`--permission`), allowed to read
  only its own files and write only its database.

**What's kept with each version.** The version of the schema it was checked
against, so we know which prototypes a new pin could break, and can check
them all again before moving it.

**Why SQLite.** Prototypes, versions, designers and invitations are a few
small tables, and one file on one disk is the most boring storage there is.
It's behind a port, so it can change if hosting requires it.

**Hexagonal.**

| Layer | What it holds |
|---|---|
| `src/domain/` | Prototypes, versions, invitations, and who may see what. Pure |
| `src/use-cases/` | Start a prototype, talk with Claude, edit its draft, save a version, invite, withdraw an invitation, open a prototype, sign in |
| `src/adapters/` | HTTP, SQLite, email, Amazon Bedrock, the clock and randomness, and serving the viewer and site |
| `src/main.js` | The composition root, where the adapters are made and handed to the use cases |

**The viewer app is this repo's; its engine is the schema's.** The schema repo
is installed at a pinned tag, as it pins the components. Its engine, the
checks, the journey and drawing screens, is served from its package, and never
copied. The app around it, in `viewer/`, the page, notes, looks, home screen
and offline support, moved here from the schema repo on 10 December 2026, as
David decided. This site shapes the app: invitation links, the home screen,
the looks, and the Build page. Every change to it had needed a schema release
and a pin moved here, five on 9 December alone, none of them changing the
language. The viewer loads `../prototypes/<id>.json`, so the server answers
that path, after checking access.

## Security

Prototypes are untrusted input, written by an AI model.

- **Check before keeping.** Cap the size, then validate against the schema.
  A prototype that doesn't validate isn't saved.
- **Custom components stay sandboxed**, as the viewer already runs them.
- **A strict Content Security Policy on every response**, set where no
  handler can miss it. As a server, we can send it as a header, which GitHub
  Pages couldn't.
- **Invitations are unguessable links.** Each is the viewer's address with a
  key in it, 260 random bits from `node:crypto`, of its own for each
  invitation. Since 17 December 2026, a link belongs to the prototype, not
  to the people it's sent to, so it isn't a secret: the key is kept, and
  its designer can see it, and share it again, until they withdraw it. It's
  found by its hash, as before. No cookie: the key is in the address, so a
  phone's home screen keeps it.
- **Not indexed**: `noindex` on every prototype, and a `robots.txt`.
- **Synthetic data only.** Claude is told this. Nothing can check it
  automatically, so the site says it to designers too.
- **Phishing.** A page that looks like GOV.UK, with fields to fill in, on an
  address that isn't gov.uk, was flagged as deceptive within hours. Where
  it's hosted is an open question below, and this is why it matters.

## Dependencies

- **At runtime**: the schema repo and the component library, both pinned to
  tags. Nothing else.
- **For development**: Eleventy and the GOV.UK Eleventy plugin, to build the
  site, as in the other two repos.
- **From the schema repo**: tagged releases, as the components repo makes.
  And one function, importable in node, that checks a prototype as the
  viewer does on opening it: the schema, and also that each custom component
  it uses exists and that its images are what their names say. Today those
  last checks are in the viewer's `open-prototype.js`, mixed with loading.

## Build order

Each step is one pull request, reviewed before the next.

1. The server skeleton: serving static files with the security headers,
   tests, CI.
2. The viewer served from the pinned schema package, showing a template.
   Done, with the schema's v0.1.0 pinned. Its app moved here from v0.5.4,
   leaving the engine in the package.
3. Saving: the API, versions, SQLite, and checking with the schema's own
   checks. Done. The API has gone since.
4. Designers signing in, and private prototypes. Done: designers sign in with
   a link by email, see their prototypes, invite people to them, and delete
   them. Admins see everyone's, and can restore one deleted.
5. Invitations: making, opening and withdrawing them. Done, in a designer's
   account, and with the Build page's Share button.
6. The site: getting started, building, templates. Done, with templates of
   its own in `templates/`; getting started stays thin until
   it's agreed how this sits with the component library's HTML starter.
7. The instructions and skills for designers' own agents, with Shaun. Built,
   and since taken out. What the skills taught is Claude's guidance now.
8. Hosting it somewhere real. Ready to host: an image, a health check, a
   clean stop and backups. Where, and at what address, is still open.
9. The Build page: a designer's prototype, in the viewer, changing as it's
   worked on, with a conversation beside it, which is kept: see below.
10. A draft on the server, edited a piece at a time, which the Build page runs
    as each change is made. A prototype is started only in the designer's
    account.
11. An agent built in to the Build page: Claude, on Amazon Bedrock, in
    London. Built, and every designer's since David decided so on 24 December
    2026, with limits on what it may cost: $5 a day for each designer, and
    $500 a month for everyone, unless they're changed. What it costs is
    estimated in a designer's list of their prototypes, on the Build page as
    it works, and for managers and admins.
12. Designers' own agents taken out: their links, the API, the MCP server and
    the skills.
13. People, costs and roles, managed in an Admin section of the site: a root
    admin, admins and managers, each person's daily budget, turning off Claude
    or signing in for someone, and a record of every change.

## Open questions

- [x] **How do designers sign in?** With a link by email, through GOV.UK
      Notify, which works once, for 15 minutes. Anyone with an address at
      dsit.gov.uk can, and no one else. No passwords. Decided 10 December
      2026.
- [x] **Is the conversation on the Build page kept?** Yes, in the store, so
      it's there when a designer comes back, until they clear it or delete
      the prototype. Decided by David, 23 December 2026, in place of his
      decision of 10 December that it's forgotten.
- [x] **Can designers use an agent of their own?** No. Everyone works with
      Claude, on the Build page. Decided by David, 24 December 2026.
- [x] **Can Claude be sent an image?** Yes. A designer can add up to 3 to a
      message, such as a screenshot or a sketch. Each is kept for a day.
      Decided by David, 24 December 2026. An admin can turn this off, and on
      again, for everyone.
- [ ] **Can Claude be sent a Figma design?** Not yet. A designer adds a
      screenshot of it, or describes it.
- [ ] **Where is it hosted, and at what address?** It now needs a server, so
      GitHub Pages won't do. Because of the phishing flag, it should be on a
      gov.uk address. Who can give us one, and a place to run it?
- [ ] **How long are prototypes kept?** Can a designer delete one, and does
      anything expire on its own?
- [ ] **Does an invitation show the latest version, or the one it was made
      for?** The MVP shows the latest. Research sessions may want one that
      doesn't change.
- [ ] **Does the PWA install per prototype?** A research participant may
      want it on their home screen, which needs a manifest for each
      prototype.
- [ ] Can a prototype on this site load GDS Transport? (Open in the kit's
      plan too.)
