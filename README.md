# GOV.UK app prototyping system

Where designers prototype journeys through the GOV.UK app. Start from a
template, build with an AI agent, save it, and share it with an invitation
link. It opens in a browser and looks and behaves like the app.

Prototypes are written in the
[GOV.UK app prototype schema](https://github.com/alphagov/govuk-mobile-prototype-schema),
run by its engine in this repo's viewer, and drawn with the
[GOV.UK app prototype components](https://github.com/alphagov/govuk-mobile-prototype-components).

So far it's a site with templates and instructions for agents, an API that
agents save prototypes to, an MCP server that gives them the same as tools,
invitation links to share them, the viewer, and signing in with a link by
email. [PLAN.md](PLAN.md) says
what we're building and in what order. [AGENTS.md](AGENTS.md) says how it's
built, and the rules for working on it.

## Running it

You need Node 26, as `.nvmrc` says: `nvm use`.

```sh
npm install
npm start    # builds the site, then serves it, at http://127.0.0.1:8002/
npm test
```

To sign in, go to http://127.0.0.1:8002/sign-in/ and give an address at
dsit.gov.uk. Without GOV.UK Notify set up, the link is printed where
`npm start` is running, rather than sent.

To save a prototype, make a link for your agent, in your account, at http://127.0.0.1:8002/account/, or with `npm run token`, and send the token in it, after `#token=`, with the prototype:

```sh
npm run token -- you@example.gov.uk
curl -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  --data @prototype.json http://127.0.0.1:8002/api/prototypes
```

To share it, make an invitation, and send its `url`:

```sh
curl -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  --data '{"label": "Research", "endsAt": "2026-12-03T17:00:00Z"}' \
  http://127.0.0.1:8002/api/prototypes/<id>/invitations
```

## Licence

[MIT](LICENSE)
