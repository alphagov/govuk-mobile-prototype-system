# Working on this repository

How the code is built, and the rules for working on it. [PLAN.md](PLAN.md)
says what we're building and why.

## What it is

The front door for designers prototyping the GOV.UK app: a site with
templates and instructions, an API that agents save prototypes to, invitation
links to share them, and the viewer that runs them. Prototypes are written in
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

At runtime:

- `govuk-mobile-prototype-schema`, pinned to a tag: the viewer and the
  validator.
- `govuk-mobile-prototype-components`, pinned to a tag: what the viewer draws
  with.

For development:

- Eleventy and the GOV.UK Eleventy plugin build the site, as in the other two
  repos. Nothing the server runs uses them.

A test fails if a library isn't pinned to a tag, or if anything else is a
dependency.

Node was chosen over Python so the schema's one checker runs on the server
as well as in the browser: see PLAN.md. Its risk is npm's ecosystem, so:

- **No npm package at runtime.** Node's own modules, and the two libraries.
- **Install with `npm ci --ignore-scripts`**, always, here and in CI. No
  package's install script runs.
- **The server runs under `--permission`**, allowed to read its own files and
  write only its database. Widening that is a decision for the owner.

## Security

- **Everything a designer or an agent sends is untrusted.** Cap its size,
  then check its shape. Never assume valid JSON is the right shape.
- **Every response carries a strict Content Security Policy**, set in one
  place no handler can bypass. No `unsafe-inline`, no inline script or style.
- **A secret is stored only as a hash**, compared in constant time. That
  includes invitation tokens, sign-in links and API tokens.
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
