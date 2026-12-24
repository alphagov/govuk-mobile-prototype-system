# GOV.UK app prototyping system

Where designers prototype journeys through the GOV.UK app. Start from a
template, ask Claude, an AI agent built in to the site, to change it, and
share it with an invitation link. It opens in a browser and looks and behaves
like the app.

Prototypes are written in the
[GOV.UK app prototype schema](https://github.com/alphagov/govuk-mobile-prototype-schema),
run by its engine in this repo's viewer, and drawn with the
[GOV.UK app prototype components](https://github.com/alphagov/govuk-mobile-prototype-components).

It's a site with templates, signing in with a link by email, a page to build a
prototype on with Claude, on Amazon Bedrock, invitation links to share it, and
the viewer that runs it. [PLAN.md](PLAN.md) says what we're building and in
what order. [AGENTS.md](AGENTS.md) says how it's built, and the rules for
working on it.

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

Start a prototype in your account, and its Build page opens. Claude isn't
there on your own machine, as it runs on Amazon Bedrock with the hosted
server's own access, so nothing can change a prototype here: you can start,
open, share and delete one. The tests use a fake of it.

## Licence

[MIT](LICENSE)
