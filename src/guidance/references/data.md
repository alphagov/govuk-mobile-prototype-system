# The data bank, and lists

## What the bank is

A prototype carries no data of its own. Facts that depend on what's typed, such as which council serves a postcode, come from the data bank: tables of made-up data, so a journey behaves like the real thing without anyone's details.

**The bank has two tables: `councils`, and `dates`,** which writes [a typed date in words](#a-typed-date-in-words). `councils` is keyed by postcode, in upper case with no spaces:

| Postcode | What it finds |
| --- | --- |
| `RV1 2AB` | One council, as `council`, with its `name`: Rivermouth City Council |
| `NM3 5QT` | A district council, Hollin District Council, as `council`, and its county council, Northmoor County Council, as `council.parent`, each with its `name` |
| `WE7 9LP` | Two councils sharing a postcode, Westfield Borough Council and Eastvale District Council, as `councils`, and the four `addresses` that decide between them, 1 to 4 Mill Lane, each with its `address` and its `council` |

Any other postcode finds nothing.

You can't add a table, or change one: the bank is the schema's, not the prototype's. For anything it doesn't have, write the screens out as they'd look, with made-up details in their words ([words-and-data.md](words-and-data.md)), and let what's typed choose between them with `when` and `next`. Tell the designer that's what you've done, and if a journey really needs a table, say so: it's something to ask the schema's owners for.

## Using a table

Name the table the prototype uses, with the version of its shape, at the top of the prototype. One named at a version the bank hasn't got fails the checks. One that's looked up but not named passes them, and finds nothing: the checker can't see that, so look for it yourself.

```json fragment
"uses": { "councils": "0" }
```

Then look up what was typed, as a `derived` value. It's worked out again whenever what it depends on changes, and is missing if nothing's found:

```json fragment
"derived": {
  "match": { "lookup": { "table": "councils", "key": "postcode", "normalise": ["uppercase", "remove-spaces"] } }
}
```

`key` is the name of the value to look up, here what was typed into the field named `postcode`. `normalise` changes it to how the table's keys are written, so "rv1 2ab" finds `RV12AB`. What's found is used like any value: `{{ match.council.name }}`.

Tell the person when nothing's found, in the question's `next`, and go one way or another on what is:

```json fragment
"next": [
  { "when": { "missing": "match" }, "error": { "field": "postcode", "message": "We could not find a council for this postcode. Check the postcode and try again." } },
  { "when": { "present": "match.council" }, "set": { "council": "match.council" }, "go": "confirmation" },
  { "when": { "present": "match.councils" }, "go": "choose-council" }
]
```

Give the field a `note` saying which postcodes to try, as nobody can guess them:

```json fragment
{
  "type": "text-field",
  "attributes": { "label": "Postcode", "hint": "For example SW1A 2AA", "type": "postcode" },
  "name": "postcode",
  "note": "Try RV1 2AB for one council, NM3 5QT for a district and a county council, or WE7 9LP for a postcode two councils share. Any other postcode finds no council.",
  "validation": [
    { "rule": "required" },
    { "rule": "pattern", "value": "^[A-Za-z]{1,2}[0-9][A-Za-z0-9]? *[0-9][A-Za-z]{2}$", "message": "Enter a postcode in the correct format" }
  ]
}
```

## A typed date, in words

Show a date someone typed as GOV.UK writes it, 31 March 1980, never as the numbers they typed. Look up its day and its month, typed as [patterns.md](patterns.md) asks for them, and name the table in `uses`:

```json fragment
"uses": { "dates": "0" },
"derived": {
  "typed-day": { "lookup": { "table": "dates", "key": "birth-day", "normalise": ["uppercase", "remove-spaces"] } },
  "typed-month": { "lookup": { "table": "dates", "key": "birth-month", "normalise": ["uppercase", "remove-spaces"] } }
}
```

```json fragment
{ "type": "grouped-list-row", "attributes": { "type": "information", "detail": "{{ typed-day.day }} {{ typed-month.month }} {{ birth-year }}" }, "text": "Date of birth" }
```

Refuse a day or a month that isn't one, against its field, before anything in `next` that goes on:

```json fragment
"next": [
  { "when": { "missing": "typed-day.day" }, "error": { "field": "birth-day", "message": "Date of birth must be a real date" } },
  { "when": { "missing": "typed-month.month" }, "error": { "field": "birth-month", "message": "Date of birth must be a real date" } },
  { "go": "check" }
]
```

- The day and the month are looked up apart, so 31 February isn't refused. Never tell the designer it is.
- Each date needs two derived values, with names of their own, never a field's.
- To show an example date until it's changed, keep the new one as it's submitted, `"set": { "new-day": "typed-day.day", "new-month": "typed-month.month", "new-year": "birth-year" }`, and show each with a `when`.

## Showing a list

A `group` with `each` shows its children once for each item of a list. Inside it, `item` is the item and `index` its position, from 0. A group can go wherever its children could, such as among a grouped list's rows.

```json fragment
{
  "type": "grouped-list",
  "children": [
    {
      "type": "group",
      "each": "match.councils",
      "children": [
        { "type": "grouped-list-row", "attributes": { "type": "selectable", "value": "{{ index }}" }, "text": "{{ item.name }}", "name": "chosen-council", "chosen": { "icon": "check" }, "validation": [{ "rule": "required" }] }
      ]
    }
  ]
}
```

Each row is a choice, with its position as its value. A derived `pick` turns the position chosen back into the item:

```json fragment
"picked-council": { "pick": { "from": "match.councils", "at": "chosen-council" } }
```

`item` and `index` are only there inside the group. A derived value doesn't see them.

A list comes only from the bank. A list the prototype would write itself, such as three bins, is three rows, written out.

## Keeping some of a list

A derived `filter` keeps the items a condition holds for, in order. Inside `where`, `item` is the item:

```json fragment
"westfield": { "filter": { "from": "match.addresses", "where": { "is": { "item.council.name": "Westfield Borough Council" } } } }
```

Say when there are none: an empty list is missing.

```json fragment
{ "type": "text", "text": "No addresses found", "when": { "missing": "westfield" } }
```

The app template's "Your local services" journey, from `postcode` to `confirmation`, uses all of this. If the draft has it, read it before writing your own.
