# A custom component

The guide's [Custom components](https://alphagov.github.io/govuk-mobile-prototype-schema/guide/custom/) page is the full story, and the arcade template is a whole one to read: a game that's given the player's name and sends back their score.

Write one only for what the app's components can't draw, however they're arranged: a new kind of picture, a control that behaves in a new way, a game. It's the one place a prototype has code, so it comes with rules the rest doesn't.

## What custom code can still send out

Say this plainly to the designer before you write one, as it decides who the prototype can be shown to.

A custom component's code runs in a sandbox: a frame of its own, which can't reach the viewer, its storage or any other prototype, and can't fetch or load anything. **The sandbox doesn't cut it off from the network completely.** A browser will still look up, and connect to, an address the code names, and that address's name can carry a little of what the component knows: the attributes it was given, and what's typed into it. This has been shown in Chrome, and nothing in the viewer can fully stop it.

So a custom component is code to trust as much as whoever wrote it:

- **Give it only what it needs.** Never pass a value, as an attribute, that you wouldn't give its author.
- **Nothing real is typed into one,** such as a password or someone's own details. That's so for any prototype: they're for trying, with made-up details.
- **Write nothing that names an address:** no `fetch`, no link, picture, font, script or style from anywhere else, no `preconnect` or `dns-prefetch`. Everything it needs is in the prototype.
- **Read the code** of a custom component you didn't write, before changing the prototype it's in, and tell the designer if it names an address anywhere. Tell them to do the same before sharing a prototype someone else wrote.

## Writing one

A prototype keeps its custom components in `custom-components`, by name. Each has its `html`, and may have its `css` and its `js`, each as one string.

```json
{
  "version": "0",
  "id": "counter",
  "title": "A counter",
  "start": "count",
  "screens": {
    "count": {
      "components": [
        { "type": "nav-bar", "attributes": { "title": "Count your steps", "large-title": true } },
        { "type": "custom", "component": "counter", "attributes": { "label": "Steps" }, "name": "steps", "note": "This prototype’s own component, not one of the app’s. Each tap adds a step." },
        { "type": "button-stack", "slot": "footer", "children": [{ "type": "button", "text": "Done", "action": { "go": "result" } }] }
      ]
    },
    "result": {
      "components": [
        { "type": "nav-bar", "attributes": { "back": true } },
        { "type": "heading", "attributes": { "level": "1", "size": "large-title" }, "text": "You counted {{ steps }} steps" }
      ]
    }
  },
  "custom-components": {
    "counter": {
      "html": "<button class=\"counter\" type=\"button\"></button>",
      "css": ".counter { display: block; margin: 0 var(--app-space-medium); padding: var(--app-space-medium); border: 0; border-radius: 10px; background: var(--app-surface-list); color: var(--app-text-link); font: inherit; }",
      "js": "const button = document.querySelector('.counter')\nlet steps = 0\nconst show = () => button.textContent = `${component.attributes.label}: ${steps}`\nbutton.addEventListener('click', () => { steps += 1; show(); component.send(String(steps)) })\nshow()"
    }
  }
}
```

The steps are shown on the next screen, not beside the counter: a screen that shows a value is drawn again when the value changes, which would start the counter again.

Its CSS is added, then its HTML is drawn, then its JavaScript is run, as a module. Its code talks to the prototype through one object, `component`:

| | What it does |
| --- | --- |
| `component.attributes` | What the prototype gives it, with `{{ }}` filled in |
| `component.onAttributes(fn)` | Calls `fn` with them again whenever they change |
| `component.send(value)` | Keeps a value, text or a number, under its `name`, as a field's is |
| `component.send(value, key)` | Keeps another, under what its `values` says that key is kept as |
| `component.press()` | Does its `action`, as pressing a button does |
| `component.images` | Its pictures, by file name, as data URLs |

## Using one

```json fragment
{ "type": "custom", "component": "sky-hopper", "attributes": { "player": "{{ player }}", "best": "{{ high-score }}" }, "name": "score", "values": { "best": "high-score" }, "action": { "go": "result" } }
```

- `component` is its name in `custom-components`. The checker fails one that isn't there.
- `attributes` are all text, and can show values.
- `name` is what the value it sends is kept as, for other screens to show or test.
- `values` lets it send more than one: each key it sends with, and what that's kept as. It can set no others.
- `action` is what `component.press()` does: always the one written here, never one the code chooses.
- `when` and `note` work as on any component. Give it a `note` saying it's the prototype's own, and what it does.

## Making it look like the app

It's drawn among the app's own components, with their tokens, so it can look like it belongs, in light and dark:

- **Tokens only,** for colour, type and spacing: `var(--app-surface-list)`, `var(--app-text-primary)`, `-secondary`, `-link`, `var(--app-space-small)` (8), `-medium` (16), `-large` (24). Never a colour of your own, such as `#1d70b8` or `white`: it won't change in dark mode. The full list is the library's `foundation/tokens.css`, at `<site>/node_modules/govuk-mobile-prototype-components/src/foundation/tokens.css`.
- With no design, make it a white card on the page's pale blue, with corners and spacing like a grouped list's, body text, and the link colour for anything pressable.
- Anything that can be pressed is a real `<button>`, so it works with the keyboard and a screen reader.

## What it can't do

- **Run scripts or styles in its HTML:** no `<script>`, `onclick=""`, `<style>` or `style=""`. Its JavaScript goes in `js`, and its CSS in `css`. A script can still set `element.style`.
- **Load anything.** A picture goes in its `images`, by file name, as a data URL you write from the picture's file: a PNG, JPEG, GIF, WebP or SVG, of up to about 1MB, whose name says which. Its HTML and CSS refer to it by name, as `<img src="plane.svg" alt="">` or `url(plane.svg)`, and its JavaScript as `component.images['plane.svg']`.

```json fragment
"images": {
  "plane.svg": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4="
}
```

- **Draw outside its box.** It's as wide as the screen and as tall as what it draws.
- **Keep anything itself.** It starts again whenever its screen is drawn again, as it is when something else on the screen changes. A value that should last, such as a high score, is the prototype's: give it to the component as an attribute, and have the component send it back when it changes.
- **Do anything to the prototype** except send a value and press its action.

## Should it be one of the app's?

A custom component fills a gap for one prototype. If the designer thinks the app should have it, say that the component library's owners can take it from here, and that it's theirs to propose.
