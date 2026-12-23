# Questions, and checking the answers

The guide's [Values and conditions](https://alphagov.github.io/govuk-mobile-prototype-schema/guide/values/) and [Changing an answer](https://alphagov.github.io/govuk-mobile-prototype-schema/guide/moving/#changing-an-answer) are the full story. This is how to put a form together, with a whole one at the end. What to ask, and the words for it and its errors, are in [patterns.md](patterns.md).

Each question is a white screen, a navigation bar with only its back button, a level 1 heading asking the question, the field or the choices, and Continue in a button stack.

## A question the person types the answer to

A field with a `name` keeps what's typed under that name, for the rest of the journey. Its `validation` is checked, in order, when the screen is submitted. The first rule that fails shows its `message` against the field, and the person stays on the screen.

```json fragment
"height": {
  "attributes": { "background": "modal" },
  "next": [
    { "when": { "is": { "changing": "yes" } }, "go": "check", "history": "return" },
    { "go": "check" }
  ],
  "components": [
    { "type": "nav-bar", "attributes": { "back": true } },
    { "type": "heading", "attributes": { "level": "1", "size": "large-title" }, "text": "How tall will it grow?" },
    {
      "type": "text-field",
      "attributes": { "label": "Height in metres", "hint": "For example, 1.5" },
      "name": "height",
      "validation": [
        { "rule": "required", "message": "Enter how tall it will grow" },
        { "rule": "pattern", "value": "^[0-9]+(\\.[0-9]+)?$", "message": "Height must be a number" }
      ]
    },
    { "type": "button-stack", "slot": "footer", "children": [{ "type": "button", "attributes": { "type": "submit" }, "text": "Continue", "action": "submit" }] }
  ]
}
```

- **A field's `label` is only for screen readers: the app doesn't draw it.** With one field, the heading says what to type. With more than one, put each one's name in a `text` above it, as well as in its `label`.
- The rules are `required`, `pattern` (a regular expression), `min-length` and `max-length`. All but `required` must have a `message`.
- The button is `"action": "submit"`, and the screen has a `next` ([moving.md](moving.md)). A button with `{ "go": … }` would go on without checking anything.
- An error that depends on more than the field, such as a postcode that finds no council, is an `error` in the screen's `next`.
- Only add errors the journey is about, or the designer asks for. A prototype rarely needs every one.

## A question the person chooses the answer to

A choice is several components with the same `name`, each with a `value` of its own, such as a grouped list's `selectable` rows. Choosing one keeps its value under the name. `chosen` is what it has only while it's the one chosen, such as its tick.

```json fragment
{
  "type": "grouped-list",
  "attributes": { "background": "subtle" },
  "children": [
    { "type": "grouped-list-row", "attributes": { "type": "selectable", "value": "Hedge" }, "text": "Hedge", "name": "kind", "chosen": { "icon": "check" }, "validation": [{ "rule": "required" }] },
    { "type": "grouped-list-row", "attributes": { "type": "selectable", "value": "Topiary" }, "text": "Topiary", "name": "kind", "chosen": { "icon": "check" }, "validation": [{ "rule": "required" }] }
  ]
}
```

- Make each `value` the words to show on a later screen, such as `Hedge`, so "Check your answers" can show it as it is.
- **Write a choice's `required` without a `message`.** A choice has nowhere to show one, so it disables Continue until something is chosen, as the app does. The heading must then say what to choose.
- To start with one chosen, write its `chosen` attributes among its `attributes` too.
- For two or three views of the same thing, side by side, the choices are a `segmented-control`'s items instead, each `"chosen": { "selected": true }`.
- A setting that's on or off is a `toggle` row with a `name`, which keeps `true` or `false`.

## Check your answers

Show each answer on a row the person can press to change it. Each row is a button that gives a value: pressing it sets `changing` to `yes`, then goes to its question.

```json fragment
{ "type": "grouped-list-row", "name": "changing", "attributes": { "type": "detail", "value": "yes", "detail": "{{ height }} metres" }, "text": "Height", "action": { "go": "height" } }
```

Each question's `next` tries that first, so changing an answer returns to the answers, and doesn't carry on through the questions after it. The last question needs it too, before its plain `go`:

```json fragment
"next": [
  { "when": { "is": { "changing": "yes" } }, "go": "check", "history": "return" },
  { "go": "height" }
]
```

With `return`, Back from "Check your answers" still goes to the last question, not to the one just changed ([moving.md](moving.md)).

An answer that others depend on asks for what's now missing before it comes back. Changing the kind of shrub to a hedge asks how long the hedge will be, if that hasn't been given:

```json fragment
"next": [
  { "when": { "all": [{ "is": { "changing": "yes" } }, { "is": { "kind": "Hedge" } }, { "missing": "length" }] }, "go": "hedge-length" },
  { "when": { "is": { "changing": "yes" } }, "go": "check", "history": "return" },
  { "when": { "is": { "kind": "Hedge" } }, "go": "hedge-length" },
  { "go": "height" }
]
```

The button that starts the journey sets `changing` to `no`, so someone who starts again is asked every question in turn:

```json fragment
{ "type": "button", "name": "changing", "attributes": { "value": "no" }, "text": "Continue", "action": { "go": "kind" } }
```

An answer that's only asked some of the time is shown only then, with a `when` on its row.

## A whole form

Two questions, a third that's only asked about a hedge, the answers to check and change, and an end.

```json
{
  "version": "0",
  "id": "plant-a-shrub",
  "title": "Plant a shrub",
  "start": "start",
  "screens": {
    "start": {
      "components": [
        { "type": "nav-bar", "attributes": { "title": "Plant a shrub", "large-title": true } },
        { "type": "text", "text": "Tell your council about a hedge or topiary you want to plant." },
        {
          "type": "button-stack",
          "slot": "footer",
          "children": [
            { "type": "button", "name": "changing", "attributes": { "value": "no" }, "text": "Continue", "action": { "go": "kind" } }
          ]
        }
      ]
    },
    "kind": {
      "attributes": { "background": "modal" },
      "next": [
        { "when": { "all": [{ "is": { "changing": "yes" } }, { "is": { "kind": "Hedge" } }, { "missing": "length" }] }, "go": "hedge-length" },
        { "when": { "is": { "changing": "yes" } }, "go": "check", "history": "return" },
        { "when": { "is": { "kind": "Hedge" } }, "go": "hedge-length" },
        { "go": "height" }
      ],
      "components": [
        { "type": "nav-bar", "attributes": { "back": true } },
        { "type": "heading", "attributes": { "level": "1", "size": "large-title" }, "text": "What do you want to plant?" },
        { "type": "text", "text": "Select one option." },
        {
          "type": "grouped-list",
          "attributes": { "background": "subtle" },
          "children": [
            { "type": "grouped-list-row", "attributes": { "type": "selectable", "value": "Hedge" }, "text": "Hedge", "name": "kind", "chosen": { "icon": "check" }, "validation": [{ "rule": "required" }] },
            { "type": "grouped-list-row", "attributes": { "type": "selectable", "value": "Topiary" }, "text": "Topiary", "name": "kind", "chosen": { "icon": "check" }, "validation": [{ "rule": "required" }] }
          ]
        },
        { "type": "button-stack", "slot": "footer", "children": [{ "type": "button", "attributes": { "type": "submit" }, "text": "Continue", "action": "submit" }] }
      ]
    },
    "hedge-length": {
      "attributes": { "background": "modal" },
      "note": "Only asked about a hedge.",
      "next": [
        { "when": { "is": { "changing": "yes" } }, "go": "check", "history": "return" },
        { "go": "height" }
      ],
      "components": [
        { "type": "nav-bar", "attributes": { "back": true } },
        { "type": "heading", "attributes": { "level": "1", "size": "large-title" }, "text": "How long will the hedge be?" },
        {
          "type": "text-field",
          "attributes": { "label": "Length in metres", "hint": "For example, 12" },
          "name": "length",
          "validation": [
            { "rule": "required", "message": "Enter how long the hedge will be" },
            { "rule": "pattern", "value": "^[0-9]+(\\.[0-9]+)?$", "message": "Length must be a number" }
          ]
        },
        { "type": "button-stack", "slot": "footer", "children": [{ "type": "button", "attributes": { "type": "submit" }, "text": "Continue", "action": "submit" }] }
      ]
    },
    "height": {
      "attributes": { "background": "modal" },
      "next": [
        { "when": { "is": { "changing": "yes" } }, "go": "check", "history": "return" },
        { "go": "check" }
      ],
      "components": [
        { "type": "nav-bar", "attributes": { "back": true } },
        { "type": "heading", "attributes": { "level": "1", "size": "large-title" }, "text": "How tall will it grow?" },
        {
          "type": "text-field",
          "attributes": { "label": "Height in metres", "hint": "For example, 1.5" },
          "name": "height",
          "note": "Leave it empty, or type a word, to see each error.",
          "validation": [
            { "rule": "required", "message": "Enter how tall it will grow" },
            { "rule": "pattern", "value": "^[0-9]+(\\.[0-9]+)?$", "message": "Height must be a number" }
          ]
        },
        { "type": "button-stack", "slot": "footer", "children": [{ "type": "button", "attributes": { "type": "submit" }, "text": "Continue", "action": "submit" }] }
      ]
    },
    "check": {
      "attributes": { "background": "modal" },
      "components": [
        { "type": "nav-bar", "attributes": { "back": true } },
        { "type": "heading", "attributes": { "level": "1", "size": "large-title" }, "text": "Check your answers" },
        {
          "type": "grouped-list",
          "attributes": { "background": "subtle" },
          "children": [
            { "type": "grouped-list-row", "name": "changing", "attributes": { "type": "detail", "value": "yes", "detail": "{{ kind }}" }, "text": "What you’re planting", "action": { "go": "kind" } },
            { "type": "grouped-list-row", "name": "changing", "attributes": { "type": "detail", "value": "yes", "detail": "{{ length }} metres" }, "text": "Length", "when": { "is": { "kind": "Hedge" } }, "action": { "go": "hedge-length" } },
            { "type": "grouped-list-row", "name": "changing", "attributes": { "type": "detail", "value": "yes", "detail": "{{ height }} metres" }, "text": "Height", "action": { "go": "height" } }
          ]
        },
        { "type": "button-stack", "slot": "footer", "children": [{ "type": "button", "text": "Register shrub", "action": { "go": "done" } }] }
      ]
    },
    "done": {
      "attributes": { "background": "modal" },
      "components": [
        { "type": "heading", "attributes": { "level": "1", "size": "large-title" }, "text": "Shrub registered" },
        { "type": "text", "text": "Your council will write to you within 10 working days." },
        { "type": "button-stack", "slot": "footer", "children": [{ "type": "button", "text": "Done", "action": { "go": "start", "history": "return" } }] }
      ]
    }
  }
}
```

The end has no back button, so the person can't go back into answers already sent. Done returns to where the task began, and Back from there goes where it did before.
