# Moving between screens

The guide's [Moving between screens](https://alphagov.github.io/govuk-mobile-prototype-schema/guide/moving/) page is the full story. This is what to reach for.

## What pressing does

Anything that can be pressed, such as a button, a row or a navigation bar's item, takes an `action`. One with no `action` does nothing, which is right for somewhere the prototype hasn't got.

| Action | What it does |
| --- | --- |
| `{ "go": "postcode" }` | Goes to that screen, without checking anything |
| `"submit"` | Checks the screen's fields and, if they're valid, follows the screen's `next` |
| `"back"` | Goes back a screen. From a sheet's first screen, it closes the sheet |
| `"dismiss"` | Closes the sheet the screen is in, however far into it, as Done at the end of a task does |
| `{ "tab": "chat" }` | Shows the tab that starts on that screen, where it was left |
| `{ "set": { "removed-address": true } }` | Keeps values, and stays on the screen ([values.md](values.md)) |
| `"exit"` | Leaves the prototype |

Every screen named must be one the prototype has: the checker says where each is that isn't.

## Going back

A screen pushed on top of another has a back button: `"back": true` on its navigation bar. A tab's first screen and a sheet's first screen have none.

```json fragment
{ "type": "nav-bar", "attributes": { "title": "Your vehicles", "back": true } }
```

## What going back does afterwards

`go` takes a `history`:

- `push`, the default: the person can go back.
- `present`: shows the screen in a sheet over the one it came from, for a task to finish or cancel. Screens it goes on to are in the sheet too.
- `replace`: swaps the current screen out, so they can't go back to it.
- `reset`: leaves nothing to go back to, in any tab, and closes any sheet, as signing out does. Use it to end a journey back where it started.

## A sheet

A task the person finishes or cancels before going back, such as signing out or finding their council, is presented in a sheet. The row or button that opens it says so:

```json fragment
{ "type": "grouped-list-row", "attributes": { "type": "detail", "destructive": true }, "text": "Sign out", "action": { "go": "sign-out", "history": "present" } }
```

The sheet's first screen is white, with no back button, and a way to close it:

```json fragment
"sign-out": {
  "attributes": { "background": "modal" },
  "components": [
    { "type": "nav-bar", "children": [{ "type": "nav-bar-item", "attributes": { "icon": "close" }, "text": "Close", "action": "back" }] },
    { "type": "heading", "attributes": { "level": "1", "size": "title-1" }, "text": "Are you sure you want to sign out?" },
    { "type": "text", "text": "If you’re using Face ID or Touch ID to unlock the app, this will be turned off." },
    {
      "type": "button-stack",
      "slot": "footer",
      "children": [
        { "type": "button", "attributes": { "variant": "destructive" }, "text": "Sign out", "action": { "go": "signed-out", "history": "reset" } },
        { "type": "button", "attributes": { "variant": "grouped-secondary" }, "text": "Cancel", "action": "back" }
      ]
    }
  ]
}
```

- Later screens in the sheet are reached with a plain `go`, have `"back": true`, and keep the close item, with `"dismiss"`, which closes the sheet from anywhere in it.
- The task's last screen ends with Done, `"dismiss"`, back to the screen the sheet was opened from.
- Don't write a `sheet` component yourself: `present` draws it.

## Tabs

A tab bar's items each show a tab, named by the screen it starts on. Each tab keeps its own place: going to Chat and back to Home finds Home where it was left. [screens.md](screens.md) has the tab bar itself.

## Where submitting leads

A screen's `next` says where `"submit"` leads, once its fields are valid. Each is tried in order, and the first whose `when` holds, or that has none, is followed. So put the particular cases first, and end with one that has no `when`, or some way through leads nowhere.

```json fragment
"next": [
  { "when": { "is": { "kind": "Hedge" } }, "go": "hedge-length" },
  { "go": "height" }
]
```

One can stay on the screen and show an `error` against a field instead, such as for a postcode that finds nothing. One that goes on can `set` values first, each copied from another by its name:

```json fragment
"next": [
  { "when": { "missing": "match" }, "error": { "field": "postcode", "message": "We could not find a council for this postcode. Check the postcode and try again." } },
  { "when": { "present": "match.council" }, "set": { "council": "match.council" }, "go": "confirmation" },
  { "when": { "present": "match.addresses" }, "go": "choose-council" }
]
```

A button that only ever goes to one screen, with nothing to check, doesn't need `next`: give it `{ "go": … }`. A screen with a `"submit"` button and no `next` goes nowhere.

The conditions a `when` can test are in [values.md](values.md).
