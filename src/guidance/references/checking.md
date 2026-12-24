# Checking your work

A prototype is checked before it's run: against the schema, that every screen it names is one it has, that every custom component it uses is one it has, and that the data bank has the tables it uses. One that fails doesn't open at all: the viewer lists what's wrong instead. So a prototype isn't done until the checker lists nothing.

There are three parts: read what the checker says, fix it, then walk the journey for what it can't see.

## 1. Read what the checker says

There's one checker, and it runs on the draft every time you edit it. Each edit answers with `errors`, what's wrong with the draft now, checked exactly as the viewer will check it:

```
{ "lines": 6071, "changed": { "from": 5, "to": 5 }, "errors": [] }
```

`errors` is empty when it passes. Otherwise each error says where, and what's wrong: fix them all (below), with more edits. The edit is made either way, so while there are errors you're part-way through a change, and the designer's page keeps showing the last change that passed. `save_draft` checks it again, and saves nothing that doesn't pass.

An answer that's a sentence, not `lines`, means the edit wasn't made: what you sent can't be, such as `old` that isn't in the draft, or is in it more than once. It says what to do.

Don't check by eye instead. The checker is made from the app's component library, and only it knows all of it.

## 2. Fix what it says

Each error is a line: where, then what. Where is a path into the prototype, from its top: `/screens/kind/components/3/children/0/attributes/type` is the `type` attribute of the first child of the fourth component on the screen `kind`. Positions count from 0.

It lists up to 100 errors at once, and stops at the first kind of problem that finds any: against the schema first, then screens that aren't there, then custom components, then the bank's tables. So fix them all, and read the errors again, until it lists none.

| The error | What's usually wrong |
| --- | --- |
| `unexpected property "variant"` | Something that belongs in `attributes` is written beside it. Or a key the language hasn't got |
| `unexpected property "text"`, or `"children"`, `"action"`, `"name"` | That component doesn't take one. See how the draft, or an example here, writes that component |
| `/…/attributes/variant: must be one of …` | A value the component doesn't have. Use one listed |
| `/…/type: must be one of …` | A component that doesn't exist, or one in the wrong place: a `grouped-list-row` outside a grouped list, or a `text` straight inside one |
| `missing required property "attributes"`, or `"label"` | The component needs an attribute it hasn't got, such as a field's `label` |
| `expected boolean, got string` | `"true"` where `true` goes |
| `does not match the pattern ^[a-z][a-z0-9-]*$` | A name with a capital, a space or an underscore. Lower case, with hyphens |
| `is longer than 100 characters` | A name, a path with its dots, or an image's file name with its extension, is too long. The error may show only the start of it, ending in `…`. Give it a shorter one, everywhere it's used |
| `/…/action: matches none of the … options` | A key or a value in the action that it can't have, or a name in it that's too long |
| `/: has more than 100 errors: these are the first 100` | There are more than it lists. Fix these, and read the errors again for the rest |
| `/…/text: matches none of the 2 options` | Text with something other than a name in `{{ }}`, or a `{{` left open |
| `/…/validation/0: missing required property "message"` | Every rule but `required` needs a `message` |
| `the prototype has no screen called "…"` | A `go`, a `tab` or `start` names a screen that isn't there: a misspelling, or a screen you meant to write |
| `the prototype has no custom component called "…"` | The same, for a custom component |
| `There's no table called "…" in the bank` | `uses` names a table the bank hasn't got. It has `councils` and `dates` |

Fix what's wrong, not the error: if a component doesn't take what the screen needs, choose the component that does, rather than leaving it out. Never take something out only to make the checker pass.

## 3. Walk the journey

The checker knows the language, not the journey. Read the prototype through as the person would use it, from `start`, taking every way through, and check:

- **Every screen can be reached,** and none is left over from the template that the journey doesn't use.
- **Every screen has a way on or back:** a back button on each screen pushed on top of another, a close on each sheet, and no dead end but the last screen.
- **Back goes to the parent screen.** Follow each route, and check where Back goes from each screen a task ends on: never into the task, or to the same screen again ([moving.md](moving.md)).
- **Every `"submit"` has somewhere to go.** Its screen has a `next`, and some `next` holds whatever was given: the last has no `when`, or the ones before it cover everything.
- **Every name is spelled the same** where it's kept and where it's used: a field's `name`, and the `{{ }}`, `when`, `next` and `derived` that use it. The checker can't tell a value that's missing from one that's misspelled, and a misspelled one shows as nothing.
- **Every value shown has been given** by the time its screen is reached, whichever way the person came, or is shown only `when` it's present.
- **Each pair of `when`s covers both cases,** and never both at once.
- **A choice's `required` has no `message`,** and its screen says what to choose.
- **A table that's looked up is named in `uses`,** `dates` too, or it finds nothing.
- **The tab bar** is on each tab's first screen and no other, with that tab's item selected, and never beside a button stack.
- **At most two buttons in a button stack,** the main action first.
- **The words** are as GOV.UK writes, and **every detail is made up** ([words-and-data.md](words-and-data.md)).
- **It matches the plan:** the same screens, in the same order, with the same words.
- **A custom component** names no address, is given nothing it doesn't need, and has a note saying it's the prototype's own.

Fix what's wrong, and read the errors each edit answers: a fix can break something else.

## Seeing it

You can't see a prototype drawn: you've checked what it says, not how it looks. The designer sees it on the phone, drawn as the app would, each change as you make it. When they've seen it, ask what to change. Whatever they tell you about how it looks is something only they can see, so take their word for it over your reading of the draft.
