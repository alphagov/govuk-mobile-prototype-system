# Checking your work

A prototype is checked before it's run: against the schema, that every screen it names is one it has, that every custom component it uses is one it has, and that the data bank has the tables it uses. One that fails doesn't open at all: the viewer lists what's wrong instead. So a prototype isn't done until the checker lists nothing.

There are three parts: run the checker, fix what it says, then walk the journey for what it can't see.

## 1. Run the checker

<!-- How the checker is run, and how a prototype is seen, are the only parts of
     this skill that depend on where the agent is working. They're kept to
     this section and "Seeing it", below, so they can change without the
     rest. -->

There's one checker, the schema's own, and the site runs it for you. Send it the whole prototype:

```http
POST <site>/api/check
Authorization: Bearer <token>
Content-Type: application/json

<prototype>
```

It checks the prototype exactly as the viewer will, keeps nothing, and answers:

| Status | What it means |
| --- | --- |
| `200`, with `{ "errors": [] }` | It passes |
| `422`, with `{ "errors": [...] }` | It doesn't. Each error says where, and what's wrong: fix them all (below), and send it again |
| `401` | No token, or one this site didn't make, or no longer takes. Ask the designer for the link they were given, as it may have changed |
| `413` | Too big. A prototype may be at most 5MB, mostly its custom components' images |
| `415` | Send JSON, with `Content-Type: application/json` |

**The token is in the designer's link.** A designer starts a session by giving their agent a link, `https://<site>/agents.md#token=<token>`. The token is everything after `#token=`. If you haven't got a link, ask them for it, in about these words: "To check the prototype works, I need the link you were given for the prototype site. Could you paste it in?" Never ask for a token as such: the designer handles only the link.

Keep both secret. Send the token only in the `Authorization` header, and only to the site. Never say it back, even part of it, and never write the link or the token down anywhere: not in the prototype, a file, a commit, a message, a command's output you show, or your memory between sessions. A new session needs the link again. What the link is, and how a designer gets one, are the sharing skill's: the site's `/agents.md` says.


If you can't check it, because there's no link, or the site can't be reached, say so to the designer, plainly: the prototype is written but not checked, and may not open. Never say it's done.

Don't check by eye instead. The schema is made from the app's component library, and only the checker knows all of it.

## 2. Fix what it says

Each error is a line: where, then what. Where is a path into the prototype, from its top: `/screens/kind/components/3/children/0/attributes/type` is the `type` attribute of the first child of the fourth component on the screen `kind`. Positions count from 0.

It lists up to 100 errors at once, and stops at the first kind of problem that finds any: against the schema first, then screens that aren't there, then custom components, then the bank's tables. So fix them all, and run it again, until it lists none.

| The error | What's usually wrong |
| --- | --- |
| `unexpected property "variant"` | Something that belongs in `attributes` is written beside it. Or a key the language hasn't got |
| `unexpected property "text"`, or `"children"`, `"action"`, `"name"` | That component doesn't take one. Read what it does take, in the components schema |
| `/…/attributes/variant: must be one of …` | A value the component doesn't have. Use one listed |
| `/…/type: must be one of …` | A component that doesn't exist, or one in the wrong place: a `grouped-list-row` outside a grouped list, or a `text` straight inside one |
| `missing required property "attributes"`, or `"label"` | The component needs an attribute it hasn't got, such as a field's `label` |
| `expected boolean, got string` | `"true"` where `true` goes |
| `does not match the pattern ^[a-z][a-z0-9-]*$` | A name with a capital, a space or an underscore. Lower case, with hyphens |
| `/…/text: matches none of the 2 options` | Text with something other than a name in `{{ }}`, or a `{{` left open |
| `/…/validation/0: missing required property "message"` | Every rule but `required` needs a `message` |
| `the prototype has no screen called "…"` | A `go`, a `tab` or `start` names a screen that isn't there: a misspelling, or a screen you meant to write |
| `the prototype has no custom component called "…"` | The same, for a custom component |
| `There's no table called "…" in the bank` | `uses` names a table the bank hasn't got. It has `councils` |

Fix what's wrong, not the error: if a component doesn't take what the screen needs, choose the component that does, rather than leaving it out. Never take something out only to make the checker pass.

## 3. Walk the journey

The checker knows the language, not the journey. Read the prototype through as the person would use it, from `start`, taking every way through, and check:

- **Every screen can be reached,** and none is left over from the template that the journey doesn't use.
- **Every screen has a way on or back:** a back button on each screen pushed on top of another, a close on each sheet, and no dead end but the last screen.
- **Every `"submit"` has somewhere to go.** Its screen has a `next`, and some `next` holds whatever was given: the last has no `when`, or the ones before it cover everything.
- **Every name is spelled the same** where it's kept and where it's used: a field's `name`, and the `{{ }}`, `when`, `next` and `derived` that use it. The checker can't tell a value that's missing from one that's misspelled, and a misspelled one shows as nothing.
- **Every value shown has been given** by the time its screen is reached, whichever way the person came, or is shown only `when` it's present.
- **Each pair of `when`s covers both cases,** and never both at once.
- **A choice's `required` has no `message`,** and its screen says what to choose.
- **A table that's looked up is named in `uses`.**
- **The tab bar** is on each tab's first screen and no other, with that tab's item selected, and never beside a button stack.
- **At most two buttons in a button stack,** the main action first.
- **The words** are as GOV.UK writes, and **every detail is made up** ([words-and-data.md](words-and-data.md)).
- **It matches the plan,** and the design if there is one: the same screens, in the same order, with the same words.
- **A custom component** names no address, is given nothing it doesn't need, and has a note saying it's the prototype's own.

Fix what's wrong, and run the checker again: a fix can break something else.

## Seeing it

You can't see a prototype drawn: you've checked what it says, not how it looks. The designer sees it in the viewer, which draws it as the app would.

- **On the site,** once it's saved, with a link the site makes for it. The site's `/agents.md` says how to save it and make the link.

When they've seen it, ask what to change. Whatever they tell you about how it looks is something only they can see, so take their word for it over your reading of the file.
