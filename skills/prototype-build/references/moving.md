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
- `cover`: shows the screen in a full-screen cover, as the app does for a journey that takes it over until it's finished or closed, such as adding a driver and vehicles account. It works as `present` does: screens it goes on to are in the cover too, `"back"` from its first screen closes it, and `"dismiss"` closes it from any of them. Use a sheet for anything else.
- `replace`: swaps the current screen out, so they can't go back to it.
- `reset`: leaves nothing to go back to, in any tab, and closes any sheet or cover, as signing out does.
- `return`: goes back to a screen the person has already been on, as finishing a task does.

## Ending a task

Back means the parent screen, not the last thing the person did. So when a task ends on a screen they've already been on, because it's saved, submitted or cancelled, or an answer is changed, go there with `return`:

```json fragment
"next": [{ "go": "vehicle", "history": "return" }]
```

Someone goes from Home to a vehicle, then to a screen to change it. Saving shows the vehicle, and Back then goes to Home. With `push` or `replace` there would be two of the vehicle, and Back would come to it again.

- Leave `return` out when going on to a screen, even one they may have seen.
- It leaves behind every screen after the one it goes to, and closes any sheet or cover over it. It looks only in the tab on show.
- Cancel does the same. On a task's first screen, `"back"` is enough.

## A sheet

The app presents a short task of its own in a sheet, such as signing out or finding their council. Don't use one only so that Back works: `return` does that. The row or button that opens it says so:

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
- Never write a `screen`, `sheet` or `full-screen-cover` component: the checker rejects all three. `present` draws a sheet, and `cover` a full-screen cover, around the screen it goes to.

## A full-screen cover

A journey that takes over the app until it's finished or closed, such as adding a driver and vehicles account, is shown in a full-screen cover. The button that starts it says so:

```json fragment
{ "type": "button", "text": "Add account", "action": { "go": "add-account", "history": "cover" } }
```

The cover's first screen, in the app's green, with its way out:

```json fragment
"add-account": {
  "attributes": { "background": "green" },
  "components": [
    { "type": "nav-bar", "children": [{ "type": "nav-bar-item", "slot": "leading", "attributes": { "icon": "close" }, "text": "Close", "action": "dismiss" }] },
    { "type": "heading", "attributes": { "level": "1", "size": "title-1" }, "text": "Add your driver and vehicles account" },
    {
      "type": "button-stack",
      "slot": "footer",
      "children": [
        { "type": "button", "attributes": { "variant": "black" }, "text": "Continue", "action": { "go": "account-email" } }
      ]
    }
  ]
}
```

- A cover can't be pulled down to close, so its first screen needs a way out: a close item on the left of its navigation bar, `"slot": "leading"`, with `"dismiss"`.
- For the app's green screens, give the screen `"background": "green"`, its heading `"size": "title-1"`, and its button `"variant": "black"`.
- Later screens in the cover are reached with a plain `go`, as in a sheet.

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
