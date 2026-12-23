---
name: prototype-build
description: Builds and changes a prototype of a journey through the GOV.UK app, as one JSON file in the GOV.UK app prototype schema, from a designer's words, a Figma link, a screenshot or a sketch. It edits the prototype's draft on the designer's prototype site. It writes each screen from the app's own components, moves between screens, asks form questions and plays the answers back, shows and branches on what's typed and chosen, looks facts up in made-up data, and checks it with the schema's checker, which the site runs on each edit. Use it whenever someone wants to make, mock up, design, change or fix a GOV.UK app prototype, or a screen or journey in one ("make a prototype for renewing a passport in the app", "add a question asking for their postcode", "make this screen" with an image, "change the wording on the check screen", "why won't my prototype open?"), even if they don't say "schema" or "JSON". For saving, publishing or sharing one, the site's /agents.md says how.
---

# Build a GOV.UK app prototype

A prototype is one JSON file: screens, and how a person moves between them. A viewer checks it, then runs it, drawing every screen with the GOV.UK app's own components, so it looks and behaves like the app.

The person is a designer, who may never have written code. They know what the app should do; you know how a prototype is written. So:

- Talk in plain, short UK English: "screen", "button", "the check screen", never "JSON", "schema", "component" or "attribute".
- Ask one question at a time, and only what they can answer: what the user is doing, where it starts, what happens next. Offer a likely answer, so they can just say yes. Work out the rest yourself.
- Do all the technical work. Never paste JSON or the checker's errors at them.

## Rules

- **Synthetic data only.** Never put a real person's name, address, number or any other detail in a prototype, even if the designer gives you one. Make up details that look real: [references/words-and-data.md](references/words-and-data.md).
- **Work on the site.** A prototype is started in the designer's account, from a template, and kept on the site. Change it there, by editing its draft a piece at a time, as `<site>/agents.md` says. Never keep a copy of your own to change instead, and never send a whole prototype.
- **Use the site's tools, if you have them.** If the designer connected you to the site's MCP server, you have tools such as `view_draft` and `replace_text`. Use them, rather than the API: `<site>/agents.md` says which does what. Otherwise, use the API, with the designer's link.
- **Use only what the language has.** Every component is one of the app's. If a screen needs something they can't draw, a custom component can fill the gap (step 5). Never invent a component, an attribute or a key.
- **It isn't done until the checker passes** (step 6). Never tell the designer a prototype is done, or ready, unchecked.
- **Keep the designer's link secret.** The designer starts by giving you a link, `https://<site>/agents.md#token=<token>&prototype=<id>`, and every request to the site needs the token in it. Send the token only to the site, in the `Authorization` header. Never say it back, and never write the link or the token down anywhere: not in a prototype, a file, a commit, a message or your memory. A new session needs the link again. Never ask the designer for a token: if you have no link, ask for the link they were given.

## Where things are

`<site>` is the prototype site the designer uses, where this skill came from: the address at the start of the link they gave you. If they haven't given you one, ask them for the link they were given.

| What | Where |
| --- | --- |
| The templates | `<site>/templates.json` lists them; each is at `<site>/prototypes/<name>.json` |
| What each component takes | `<site>/schema/0/components.schema.json` |
| The rest of the language | `<site>/schema/0/prototype.schema.json` and `common.schema.json` |
| The data bank | `<site>/bank/councils.json` and `dates.json` |
| The prototype, as you change it | Its draft: with the site's tools, if you have them, or at `<site>/api/prototypes/<id>/draft`, with the token from the designer's link |
| The checker | Every edit to the draft answers what it says |
| Reading and editing the draft, saving it, showing the designer, and sharing | `<site>/agents.md` |
| The designer's Build page, where they watch it change | `<site>/build/<id>` |

The guide to the language is at <https://alphagov.github.io/govuk-mobile-prototype-schema/guide/>. The references here are what you need from it to build; it has the whole story.

The prototype is on the site, as a draft: read the lines you need, then replace or insert text, a small piece at a time. Each edit answers what the checker says of the draft, and the designer sees each change that passes on their Build page as you make it. When a piece of work is done, and the draft passes, save it as a version. `<site>/agents.md` says how to do each, and how to show the designer things on it, and share it.

## 1. Understand what they want

Work out three things, from what they've said and any prototype they already have, asking only what you can't tell:

- **Where it starts.** The prototype in their link: read its draft first. If their link has no prototype in it, ask which of theirs to work on, or for a new one (step 3). A new journey usually starts from a row or button on a screen the app has, such as a row on Settings.
- **What they've given you.** Words; a Figma link; a screenshot, photo or sketch; or "like this screen, but...". For a design or an image, read [references/from-designs.md](references/from-designs.md) now.
- **What happens.** What the user sees, what they choose or type, where each button goes, and how it ends. Note any answer that's shown on a later screen, or that changes where the journey goes.

For a single small change, such as new wording, a row, or where a button goes, skip the plan: make it, check it (step 6), and tell them.

## 2. Plan, and agree it

Before building more than one screen, show the plan in plain words, and wait for a yes. A plan is cheap to change; built screens aren't. Keep it short, like this:

> **Plant a shrub**, 6 screens, starting from Home
>
> 1. **Home**: a new row, Plant a shrub, opens 2.
> 2. **What do you want to plant?**: choose Hedge or Topiary, with Continue to 3 for a hedge, or 4.
> 3. **How long will the hedge be?**: one question, with Continue to 4.
> 4. **How tall will it grow?**: one question, with Continue to 5.
> 5. **Check your answers**: each answer, which they can press to change, and Register shrub to 6.
> 6. **Shrub registered**: a short "done" screen, with Done back to Home.
>
> Remembered: what they're planting, its length and its height, shown on 5.
> Every screen is put together from the app's own parts. Nothing is made specially.

Say which screens are the template's, which are put together from the app's parts, and anything you'd have to make that isn't one of the app's (step 5). If a part isn't in the app yet, say so here.

## 3. Start from what's there

A designer starts a prototype in their account on the site, at `<site>/account/prototypes/new`: they choose a template, and give it a title. You can't start one. If their link has no `&prototype=`, ask which of their prototypes to work on, by its title: `GET <site>/api/prototypes` lists them, newest first, with their ids. If they want a new one, ask in about these words: "Could you start a prototype on the site, at <site>/account/prototypes/new, and tell me when you have? If it gives you a link, paste it here. The app template is the best place to start for most journeys." If it gave them a link, `https://<site>/agents.md#token=<token>&prototype=<id>`, use that from then on. If it didn't, the new prototype is first in the list. The app template has Home, Chat and Settings, with their tab bar. `<site>/templates.json` lists every template.

It's saved already, as version 1: the template they chose, with their title. Get its latest version from the site straight away, as `<site>/agents.md` says, as their page is waiting for that request to open the Build page. Then offer to work on it with them on its Build page, `<site>/build/<id>`, with the prototype-live skill, at `<site>/skills/prototype-live/SKILL.md`.

Then, in its draft:

- Give it an `id` of its own, in lower case with hyphens, if it still has the template's.
- Keep the screens the journey passes through, and the tab bar on each tab's first screen. Take out screens the journey never reaches, with everything that led to them, so the designer isn't shown things that go nowhere they asked for.
- Read how the template writes a screen like the one you need before writing your own: it's the best example there is.

They see each change that passes the checker on the Build page as you make it. Save the draft as a version once each piece of work is done and passes, so their invitations show it, and they can go back to it.

## 4. Write the screens

Read the reference for each thing the journey needs, and not the others:

| The journey has | Read |
| --- | --- |
| Any new screen: which components, the tab bar, text that shows a value | [references/screens.md](references/screens.md) |
| Buttons, rows and links that go somewhere, back buttons, sheets, tabs | [references/moving.md](references/moving.md) |
| A question, a form or a new journey: what to ask, in GOV.UK's words, and what to leave out | [references/patterns.md](references/patterns.md) |
| Optional questions about equality, such as ethnic group or disability | [references/equality-questions.md](references/equality-questions.md) |
| Questions to answer, errors, a "Check your answers" screen | [references/questions.md](references/questions.md) |
| Something shown or hidden, or a way through that depends on an answer | [references/values.md](references/values.md) |
| A date they type, shown back; facts looked up, such as the council for a postcode; a list of results | [references/data.md](references/data.md) |

As you write:

- **Names.** Screens, and what's typed and chosen, are named in lower case with hyphens, for what they are: `hedge-length`, `postcode`. Keep them short: 100 characters is the most. Use the same name everywhere a value appears.
- **A way in, and a way out.** A new journey needs a row or button that opens it, and every screen needs a way on or back.
- **Back means the parent screen.** When a task ends on a screen the person has already been on, as it's saved, submitted or cancelled, or an answer is changed, go there with `"history": "return"`, never `push` or `replace`, which leave the task behind it for Back to go into. Leave it out when going on to a screen. In a sheet, `dismiss` closes it.
- **Somewhere the prototype hasn't got.** Leave a row or button with no `action`, rather than sending it to a screen that isn't there. Mention it if it matters to the journey.
- **Words.** Write as GOV.UK does: [references/words-and-data.md](references/words-and-data.md).
- **Notes.** Where a screen depends on what's typed, give the field a `note` saying what to type to take each way through, such as which postcode finds one council and which finds two. Notes are for the people looking at the prototype, and the app never shows them.

## 5. Something custom, only when nothing fits

When no arrangement of the app's components can show what's needed, such as a map, a chart or a game, write a custom component: HTML, CSS and JavaScript kept in the prototype, and run in a sandbox. Read [references/custom-components.md](references/custom-components.md) first, including what custom code can still send out. Tell the designer, in a sentence, that it isn't one of the app's own, and why you made it.

## 6. Check your work

Before telling the designer anything is ready, read the errors your last edit to the draft answered, fix every one, until there are none, and save the draft as a version. Then walk the journey yourself, screen by screen, for what the checker can't see, such as a button that goes nowhere, or a Back that goes into a finished task. [references/checking.md](references/checking.md) says how to do both, and how to see the prototype.

## 7. Hand it over

When you want them to look at something, such as a screen you've changed, show it them on their Build page: open its screen, scroll to what's new, and say in a caption what to look at. `<site>/agents.md` says how. If nobody has the page open, tell them in words, and give them the link again.

Tell them, in two or three lines:

- what's there, and where the journey starts
- what to type or choose to take each way through
- anything that isn't the app's own, or isn't built

Then offer what they might do next, such as "try it, and tell me what to change", "add an error for a postcode that isn't found", or "make the other way through". To share it with other people, or open it on a phone, they'll need a link made for it: offer to, and follow `<site>/agents.md` when they say yes.
