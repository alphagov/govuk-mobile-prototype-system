# Screens and components

The guide's [Screens](https://alphagov.github.io/govuk-mobile-prototype-schema/guide/screens/) page is the full story. This is what to reach for.

## A prototype

The smallest there can be: its `version`, always `"0"`; an `id` and a `title`; the screen it starts on; and its screens, by name.

```json
{
  "version": "0",
  "id": "bin-days",
  "title": "Find your bin collection day",
  "start": "bins",
  "screens": {
    "bins": {
      "components": [
        { "type": "nav-bar", "attributes": { "title": "Bin collections", "large-title": true } },
        { "type": "text", "text": "Find out which day your bins are collected." },
        {
          "type": "button-stack",
          "slot": "footer",
          "children": [
            { "type": "button", "text": "Continue", "action": { "go": "done" } }
          ]
        }
      ]
    },
    "done": {
      "components": [
        { "type": "nav-bar", "attributes": { "back": true } },
        { "type": "heading", "attributes": { "level": "1", "size": "large-title" }, "text": "Your bins are collected on Tuesdays" }
      ]
    }
  }
}
```

It can also have `uses` and `derived` ([data.md](data.md), [values.md](values.md)) and `custom-components` ([custom-components.md](custom-components.md)). Nothing else.

## A screen

A screen has its `components`, top to bottom, and may have:

- `attributes`: `{ "background": "modal" }` for a white screen, as the app's questions and sheets are. `green` and `chat` are the others. Without it, the screen is the app's pale blue.
- `"status-bar": "light"`: a white status bar, for a screen that's dark at its top, such as Home.
- `next`, where submitting it leads ([moving.md](moving.md)); `after` and `scroll`, for a screen that goes on by itself, as Chat's replies arrive (the guide's [Timing](https://alphagov.github.io/govuk-mobile-prototype-schema/guide/timing/)).
- `note`: a note about the whole screen, for the people looking at the prototype.

A `nav-bar` goes first and sticks to the top. A `tab-bar` goes last and floats at the bottom. Anything with `"slot": "footer"`, such as a `button-stack`, is pinned below the content.

## A component

```json fragment
{ "type": "text-field", "attributes": { "label": "Postcode", "hint": "For example SW1A 2AA", "type": "postcode" }, "name": "postcode" }
```

- `type` is which of the app's components it is.
- `attributes` are that component's own, such as a field's `label`. One that's on or off is `true` or `false`, never `"true"`.
- `text` is its words, and `children` the components inside it, where it takes them.
- `slot` puts it in a slot of what it's inside, such as a screen's `footer`.

The rest make the prototype work, and are written beside `attributes`, never inside them:

- `action`: what pressing it does ([moving.md](moving.md)).
- `name`, `validation` and `chosen`: what it holds ([questions.md](questions.md)).
- `when`: shows it only while a condition holds ([values.md](values.md)).
- `note`: a note about it, for the people looking at the prototype.

### Finding what a component takes

The components schema is the only list of what's allowed, and it's made from the app's component library, so don't work from memory. It's a big file: fetch it to a file once, then read only the entries you need, by type, under `$defs`. Each has the component's `description`, its `attributes` with their allowed values, and whether it takes `text`, `children`, an `action` or a `name`. `$defs.component` lists every type that can go straight on a screen. A part, such as a `grouped-list-row`, goes only inside its component: `$defs.inside-grouped-list` lists what a grouped list may hold.

The library's own definition of a component says what the schema can't: what it's for, its rules, and when to use something else. It's at `<site>/node_modules/govuk-mobile-prototype-components/src/components/<type>/<type>.json`, under `purpose`, `rules` and `avoid`, and on a page at <https://alphagov.github.io/govuk-mobile-prototype-components/components/>. Read it for any component you haven't used before. Its examples are HTML: `<govuk-app-button variant="destructive">Sign out</govuk-app-button>` is written `{ "type": "button", "attributes": { "variant": "destructive" }, "text": "Sign out" }`.

Don't read every one. The few a journey needs, and how the template uses them, is enough.

## Which screen is it?

Most screens in a journey are one of these.

| The screen... | Is written |
| --- | --- |
| Is the first screen of a tab: Home, Chat, Settings | As the app template has it. Change it, don't rebuild it |
| Lists settings, or things to open | A `nav-bar` with a `title`, then a `grouped-list` for each group of rows. Pushed from another screen: `"back": true`, and no tab bar |
| Explains one thing, with at most one action | A `nav-bar`, `text` and perhaps a `bulleted-list`, and a `button-stack` in the footer if there's an action |
| Asks "are you sure?" before something that can't easily be undone | In a sheet ([moving.md](moving.md)): a white screen, a `heading`, `text`, and a `button-stack` with the action, `destructive` if it removes something, then Cancel |
| Asks one question | A white screen, a `nav-bar` with only its back button, a level 1 `heading` asking it, a field or a list of choices, and a `button-stack` with Continue. See [questions.md](questions.md) |
| Shows answers back to check | See [questions.md](questions.md) |
| Says something has finished | A level 1 `heading` saying what's done, `text` saying what happens next, and a `button-stack` with Done, which returns to where the task began ([moving.md](moving.md)). No back button |

A list screen, pushed from another:

```json fragment
"vehicles": {
  "components": [
    { "type": "nav-bar", "attributes": { "title": "Your vehicles", "back": true } },
    {
      "type": "grouped-list",
      "attributes": { "footer": "You can add up to 5 vehicles." },
      "children": [
        { "type": "grouped-list-row", "attributes": { "type": "information", "detail": "AB12 CDE" }, "text": "Ford Fiesta" },
        { "type": "grouped-list-row", "text": "Add a vehicle", "action": { "go": "registration" } }
      ]
    }
  ]
}
```

A grouped list's rows each have a `type`, which says what's on its right: `navigation` (the default, a chevron, to another screen), `link` (an arrow out, to a web page), `information` (a value in grey, that can't be pressed), `detail` (a value in the link colour, changed on another screen), `toggle` (a switch), `selectable` (one of several to choose) and a few more the schema lists.

## The tab bar

The tab bar moves between the app's sections, and is the app's own: Home, Chat and Settings, in that order, with the icons `home`, `chat_bubble` and `settings`. Put it last on the first screen of each tab, and nowhere else: a screen pushed on top of one has a back button and no tab bar, and so does a sheet. Never put a tab bar and a button stack on the same screen. On each tab's screen, the item for that tab is the one `selected`.

```json fragment
{
  "type": "tab-bar",
  "children": [
    { "type": "tab-bar-item", "attributes": { "icon": "home", "selected": true }, "text": "Home", "action": { "tab": "home" } },
    { "type": "tab-bar-item", "attributes": { "icon": "chat_bubble" }, "text": "Chat", "action": { "tab": "chat" } },
    { "type": "tab-bar-item", "attributes": { "icon": "settings" }, "text": "Settings", "action": { "tab": "settings" } }
  ]
}
```

Each `tab` names the screen its tab starts on, so the prototype needs a screen of each name. A journey about one section still keeps all three, so the app looks whole: start from the app template, or the empty screen template, which have them.

## Look-alikes

The pairs most often mixed up. The library's definitions say the same, at more length.

- **A button, or a row?** A row on a card opens another screen, a web page, or adds to a list. A `button` moves a journey on, and lives in a `button-stack` in the screen's footer, the main action first, and no more than two. A `compact` button is a lighter action inside the content.
- **The button stack, or the navigation bar?** Continue, Confirm, Sign out: the button stack. Close, Done, Edit, for the whole screen: a `nav-bar-item` in the navigation bar.
- **Titles.** A screen's title is the navigation bar's `title`, with `large-title` on a list or a tab's first screen. A question on a form is a level 1 `heading`, with no title in the bar. A title over a card of rows is the grouped list's own `title`. A part of a long screen is a `section`.
- **Typing an answer, or searching?** An answer: `text-field`. Searching GOV.UK, or filtering a list: `search-field`.
- **On or off.** A setting that takes effect straight away is a `toggle` row in a grouped list, not a toggle on its own.
- **A card on a white screen.** A grouped list is white, so on a white (`modal`) screen give it `"background": "subtle"`, pale blue, to stand apart.
- **A list to read, or rows to tap?** Points read together, not tapped: `bulleted-list`. Things to tap: `grouped-list`.
- **One destination that stands out**, such as the user's council: `link-card`, not a link row.
- **Something the user should know now**: a `banner` on the screen it's about, not a sheet.

## Text

Text shows a value by its name in double braces: `"Your postcode {{ postcode }} is shared by more than one local council."` Only a name goes inside the braces, never a sum or anything else worked out.

Where a component allows it, text can be a list, of text and the few words in bold or linked:

```json fragment
{ "type": "text", "attributes": { "size": "subheadline" }, "text": [{ "type": "strong", "text": "Expired" }, " 28 March 2026"] }
```

## Links

A row or card with an `href` is drawn as a link, but no link in a prototype goes anywhere: pressing one says where it would have gone. So give it the real GOV.UK address it would open, such as `https://www.gov.uk/check-mot-history`, and use an `action` for anywhere inside the prototype.

## Icons

Icons are Material Symbols, by name, such as `check`, `directions_car`, `calendar_month` or `notifications`. The app draws SF Symbols, which can only be used on Apple's platforms, so pick the Material Symbol closest to the one in the design. <https://fonts.google.com/icons> lists them.

## When nothing fits

First, look again for an arrangement of components that does the job: a `section` holding a grouped list, a `stack` of a number plate and a status, a grouped list with a `selectable` row for each choice. A screen the app hasn't got can almost always be made from the app's parts. Only something the parts can't draw, such as a map, a chart or a game, needs a [custom component](custom-components.md).
