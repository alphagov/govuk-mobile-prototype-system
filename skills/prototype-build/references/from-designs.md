# Working from a design, a screenshot or a sketch

A design says what the screen should look like; the app's components say how the app draws it. Build it from those components, matching the design's content and order, rather than copying its pixels. A prototype can't set a colour, a size or a space of its own: the components bring the app's. Where the design differs from what the app does, such as a button in the wrong place, follow the design if the components can, and mention the difference once.

## A Figma link

If the Figma tools are there (look for them with ToolSearch, such as `figma get_design_context`), use them:

- From the link, take the file key (after `/design/`) and the node id (`node-id=12-34` is `12:34`).
- `get_screenshot` to see the frame. Look at it before anything else.
- `get_design_context` for its structure, text and names. It comes back as code for another kind of project: read it for the words, the order and the names of the design's components (a Figma component named "Grouped list" or "Primary button" maps straight to the app's), not to copy.
- Several frames in a flow: take each one, and how they link, to make the plan.

If there are no Figma tools, ask for screenshots of the frames instead: "I can't open Figma from here. Could you paste in a screenshot of each screen?"

## A screenshot, photo or sketch

Read the image, then describe it back in a sentence or two before planning, so a misreading is caught early: "It's a screen titled Bin collections, with your address at the top, then a card for each bin: its colour, what goes in it, and the next collection day."

Then, from top to bottom, name what each part is:

- The bar at the top: a `nav-bar`, with a large or inline title, and back, close or other actions.
- White cards of rows: a `grouped-list`, and each row's type from what's on its right: a chevron (`navigation`), an arrow out (`link`), grey text (`information`), text in the link colour (`detail`), a switch (`toggle`), a tick (`selectable`).
- Big bold text: a `heading`, or the navigation bar's large title.
- A blue button at the bottom: a `button-stack`. A pale blue button on a card: a `compact` button.
- A yellow plate, a green dot, a ring: a `number-plate`, a `status`.
- Coloured banners, a search field, tabs at the bottom: `banner`, `search-field`, `tab-bar`.

A sketch is rougher: build what it means, not how it's drawn. A box with a line through it is a picture; a wavy line is text.

Anything you can't name after reading what the candidates take ([screens.md](screens.md)) is a candidate for a custom component: see [custom-components.md](custom-components.md), and say in the plan that it isn't one of the app's own.

## A real person's details in a design

A screenshot of the real app, or a design, can show someone's real name, address or number. Never copy them into the prototype: make up details in their place, as [words-and-data.md](words-and-data.md) says, and tell the designer you have.

## Checking against it

When you walk the journey to check it, put each screen beside the design: the same title, the same parts in the same order, the same words, the same buttons. The app's spacing and type come from its components, so they'll differ from a rough design; that's right. List anything that's different on purpose when you hand it over.
