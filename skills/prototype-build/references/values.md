# Values, `set` and `when`

The guide's [Values and conditions](https://alphagov.github.io/govuk-mobile-prototype-schema/guide/values/) page is the full story. This is what to reach for.

## Where values come from

A prototype remembers values by name, until it's opened again. A value is:

- what's typed into a field, or chosen from several choices, with that `name` ([questions.md](questions.md))
- `true` or `false`, from a toggle with that `name`
- what a button with a `name` and a `value` gives when it's pressed
- what `set` keeps
- a `derived` value, worked out from others (below, and [data.md](data.md))

A name with a dot steps inside a value: `council.parent.name`. That's all a name can do. There are no sums, no joining and no defaults, so a prototype can't add up a total or count a list: write the number it would show.

## Showing a value

In any text, or an attribute that's text, by its name in double braces: `"Your postcode {{ postcode }}"`. A value that isn't there shows as nothing, so show it only when it's there, with `when`.

## `when`: showing something only sometimes

Any component takes a `when`, and is shown only while it holds:

```json fragment
{ "type": "text", "attributes": { "size": "subheadline", "colour": "secondary" }, "text": "High score: {{ high-score }}", "when": { "present": "high-score" } }
```

A condition is exactly one of:

| Condition | Holds when |
| --- | --- |
| `{ "present": "council" }` | There's a value of that name |
| `{ "missing": "council" }` | There isn't. An empty list is missing too |
| `{ "is": { "kind": "Hedge" } }` | The value is exactly that: text, or `true` or `false` |
| `{ "contains": { "text": "asked", "words": ["caring", "carer"] } }` | The text has any of the words in it |
| `{ "all": [ … ] }`, `{ "any": [ … ] }`, `{ "one": [ … ] }` | All, any, or exactly one of the conditions listed hold |
| `{ "not": { … } }` | The condition doesn't hold |

`is` tests one name at a time: for two, use `all`. Whatever's typed is text, so `{ "is": { "age": "18" } }`, never a number. There's no "more than" or "less than": offer choices, such as "Under 18" and "18 or over", where the journey depends on a number.

To show one thing or another, write both, each with its `when`, and make sure exactly one holds whatever's been given:

```json fragment
{ "type": "heading", "attributes": { "level": "2" }, "text": "{{ player }} scored {{ score }}", "when": { "present": "player" } },
{ "type": "heading", "attributes": { "level": "2" }, "text": "You scored {{ score }}", "when": { "missing": "player" } }
```

To show or hide several components together, put them in a `group`, which has no appearance of its own, with one `when`:

```json fragment
{
  "type": "group",
  "when": { "present": "council.parent" },
  "children": [
    { "type": "heading", "attributes": { "level": "1", "size": "large-title" }, "text": "Services in your area are provided by 2 local councils" },
    { "type": "text", "text": "Different local councils are responsible for different services." }
  ]
}
```

A `next` takes a `when` too, to decide where submitting leads ([moving.md](moving.md)).

## `set`: keeping a value

As an action, `set` keeps the values written, text or `true` or `false`, and stays on the screen. A row that removes something, and what's shown once it has:

```json fragment
{ "type": "grouped-list-row", "attributes": { "type": "detail", "destructive": true }, "text": "Remove address", "action": { "set": { "removed-address": true } } },
{ "type": "text", "text": "You’ve removed your address.", "when": { "is": { "removed-address": true } } }
```

In a `next`, `set` copies a value from another, by its name, before going on. Use it to keep what was sent, as a field's own value changes as the person types the next thing:

```json fragment
"next": [{ "set": { "asked": "question" }, "go": "answer" }]
```

To give a value and go somewhere in one press, the button has a `name` and a `value` of its own, which it gives before its `action`:

```json fragment
{ "type": "button", "name": "changing", "attributes": { "value": "no" }, "text": "Start now", "action": { "go": "kind" } }
```

## Naming a condition

A condition used in more than one place is written once, among the prototype's `derived` values, and is `true` or `false` by name:

```json fragment
"derived": {
  "about-passport": { "condition": { "contains": { "text": "asked", "words": ["passport"] } } },
  "about-caring": { "condition": { "contains": { "text": "asked", "words": ["caring", "carer"] } } },
  "understood": { "condition": { "one": [{ "is": { "about-passport": true } }, { "is": { "about-caring": true } }] } }
}
```

```json fragment
{ "type": "text", "text": "Sorry, I can’t answer that in this prototype.", "when": { "is": { "understood": false } } }
```

`contains` finds words at the start of a word in what was typed, whatever its case, so `passport` is found in "Passports?". It matches words; it doesn't understand them. So a prototype that answers what's typed answers a few things, and says what it can answer for anything else. Tell the designer which, in a note.

## A list that grows

A prototype doesn't keep a list of what the person adds. One or two remembered values is enough to show the idea: a row for the example already there, and one shown only once there's an answer.

```json fragment
{
  "type": "grouped-list",
  "children": [
    { "type": "grouped-list-row", "attributes": { "type": "information", "detail": "AB12 CDE" }, "text": "Ford Fiesta" },
    { "type": "grouped-list-row", "attributes": { "type": "information", "detail": "{{ registration }}" }, "text": "Your new vehicle", "when": { "present": "registration" } }
  ]
}
```
