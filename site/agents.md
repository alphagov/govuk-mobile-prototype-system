# Instructions for agents

You're helping a designer prototype a journey through the GOV.UK app. A prototype is one JSON file, written in the [GOV.UK app prototype schema](https://alphagov.github.io/govuk-mobile-prototype-schema/). This site checks it, keeps every version, and shows it in a viewer that looks and behaves like the app, to anyone the designer invites.

Every address here is on this site: the one you read this from.

## Rules

- **Synthetic data only.** Never put a real person's name, address, number or any other detail in a prototype, even if the designer gives you one. Make up details that look real.
- **Keep the token secret.** It lets you change prototypes as the designer. Send it only in the `Authorization` header to this site. Never put it, or the link it came in, in a prototype, a file, a commit or a message, and never say it back to the designer.
- **Change the prototype on this site, by editing its draft.** Each prototype has a draft, here, which you change a piece at a time, and save as a version when a piece of work is done. The designer watches each change as you make it. You can't send a whole prototype.
- **Use only what the schema has.** Every component a prototype uses is one from the [component library](https://alphagov.github.io/govuk-mobile-prototype-components/). If you need something it hasn't got, a custom component can fill the gap: the schema says how.

## If you have this site's tools

The designer may have connected you to this site's MCP server, `govuk-prototypes`, with a command from their account, rather than giving you a link. If you have its tools, use them, rather than the requests below: you send each piece of a prototype as it is, with nothing to escape. Its instructions name the prototype to work on, and you never see the token.

Each tool does what a request below does, with the same rules and limits, and answers the same:

| Tool | Does what this does |
|---|---|
| `list_prototypes` | `GET /api/prototypes` |
| `view_draft` | `GET /api/prototypes/<id>/draft` |
| `replace_text` | `POST /api/prototypes/<id>/draft/replace` |
| `insert_lines` | `POST /api/prototypes/<id>/draft/insert` |
| `save_draft` | `POST /api/prototypes/<id>/draft/save` |
| `restart_draft` | `DELETE /api/prototypes/<id>/draft` |
| `show` | `POST /api/prototypes/<id>/show` |
| `send_message` | `POST /api/prototypes/<id>/messages` |
| `wait_for_message` | `GET /api/prototypes/<id>/messages?wait=50`, for what you haven't read |

Every tool on a prototype also brings back what the designer has said on its Build page that you haven't read, so you hear them between steps without asking. Use `wait_for_message` only when you've nothing else to do. There are no tools to invite people: the designer does that on the prototype's page in their account.

## What you need

The designer's token, and the prototype's id. They're in the link the designer gave you to these instructions, after `#token=` and `&prototype=`:

```text
https://<this site>/agents.md#token=<token>&prototype=<id>
```

The token is only what's between `#token=` and the `&`. Send it with every request to `/api/`:

```text
Authorization: Bearer <token>
```

If they gave you this site's address without a token, ask them for their link. A new session needs the link again: don't write it down anywhere to remember it.

### If there's no prototype in the link

A designer starts a prototype in their account on this site, at `/account/prototypes/new`, from one of the site's templates, with a title. You can't start one. So if their link has no `&prototype=`, ask which of their prototypes to work on, or for a new one. If that page gives them a link for a new one, ask for it, and use it from then on. If it doesn't, the link you have is enough: the new one is first in the list below. The templates they can choose from:

```http
GET /templates.json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

[{ "name": "app", "title": "The GOV.UK app: Home, Chat and Settings", "json": "/prototypes/app.json", … }]
```

Their prototypes are listed, newest first, so you can find one by its title:

```http
GET /api/prototypes
Authorization: Bearer <token>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

[{ "id": "<id>", "version": 1, "title": "Renew a passport", "savedAt": "…" }]
```

## 1. Get the prototype

Get its latest version straight away, before anything else. The designer's page is waiting for your first request: it's how the site knows you have the link, and it opens the Build page for them when you've made it.

```http
GET /api/prototypes/<id>
Authorization: Bearer <token>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "version": "0", "id": "app", "title": "Renew a passport", … }
```

Then start listening for what they say on the Build page, at once, and keep listening while you work, as "Talk with them" says. They'll be on it, and will type to you there. Say hello there, and ask what they'd like it to do, if they haven't said.

## 2. Let the designer watch

Give the designer its Build page, unless they have it open already:

```text
https://<this site>/build/<id>
```

They sign in to this site with their email address, and see the prototype in the viewer. It's for them alone: nobody else can open it. Each change you make to the draft appears there as you make it, on the screen they're looking at, keeping anything they've typed. Offer to work on it with them there, talking in the box beside it, as the [prototype-live skill](/skills/prototype-live/SKILL.md) says.

## 3. Read the draft

The draft starts as the latest version. Read it as numbered lines, as a tool that shows a file does: all of it, or the lines `from` and `to`, at most 2,000 at a time. A prototype started from the app template is about 6,000 lines, so read the part you need:

```http
GET /api/prototypes/<id>/draft?from=1&to=5
Authorization: Bearer <token>
```

```http
HTTP/1.1 200 OK
Content-Type: text/plain

1	{
2	  "version": "0",
3	  "id": "app",
4	  "title": "Renew a passport",
5	  "start": "home",

These are lines 1 to 5 of … Ask from=6 for the next.
```

Each line is its number, a tab, then the line. Never copy the number or the tab into an edit.

## 4. Change it

Change the draft a piece at a time. Keep each edit small, well under 8 KB: bigger requests may not reach the site. Each edit is made at once, and answers how many `lines` the draft has now, which lines hold what changed, and `errors`, what's wrong with the draft now, checked exactly as the viewer checks it. The edit is made even if there are errors.

To replace a piece of text, send it, exactly as it is in the draft, with its spaces and line breaks, as `old`, and what to put in its place as `new`. It must be in the draft once, so send enough of the text around it:

```http
POST /api/prototypes/<id>/draft/replace
Authorization: Bearer <token>
Content-Type: application/json

{ "old": "\"title\": \"Renew a passport\"", "new": "\"title\": \"Renew your passport\"" }
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "lines": …, "changed": { "from": 4, "to": 4 }, "errors": [] }
```

To insert lines, send the line to put them `after`, `0` for the top, and the `text` to insert:

```http
POST /api/prototypes/<id>/draft/insert
Authorization: Bearer <token>
Content-Type: application/json

{ "after": 85, "text": "    \"hello\": {\n      \"components\": [{ \"type\": \"text\", \"text\": \"Hello\" }]\n    }," }
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "lines": …, "changed": { "from": 86, "to": 88 }, "errors": [] }
```

If anything's wrong with the draft, `errors` says what, each saying where it is, as a path into the JSON:

```http
POST /api/prototypes/<id>/draft/replace
Authorization: Bearer <token>
Content-Type: application/json

{ "old": "\"start\": \"home\"", "new": "\"start\": \"nowhere\"" }
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "lines": …, "changed": { "from": 5, "to": 5 }, "errors": ["/: the prototype has no screen called \"nowhere\"", …] }
```

While there are errors, you're part-way through a change: the designer's Build page says so, and keeps showing the last change that worked. Fix each one, and carry on:

```http
POST /api/prototypes/<id>/draft/replace
Authorization: Bearer <token>
Content-Type: application/json

{ "old": "\"start\": \"nowhere\"", "new": "\"start\": \"home\"" }
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "lines": …, "changed": { "from": 5, "to": 5 }, "errors": [] }
```

If you can't find your way back, start the draft again from the latest version, forgetting every edit since:

```text
DELETE /api/prototypes/<id>/draft
```

## 5. Save it

When a piece of work is done, and the draft has no errors, save it as a new version. Versions are what the designer's invitations show, and what they can go back to:

```http
POST /api/prototypes/<id>/draft/save
Authorization: Bearer <token>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "id": "<id>", "version": 2 }
```

A draft with errors isn't saved: you get a `422`, and the errors. Never tell the designer a change is done until it's saved.

## 6. Show them something

To show the designer something on the Build page, such as a screen you've just changed, send any of these, but at least one:

- `screen`: a screen's name, to open it
- `component`: where a component is written in the prototype, as the errors name one, to scroll to it. It opens its screen too
- `caption`: a sentence saying what to look at, in plain text, of up to 280 characters

```http
POST /api/prototypes/<id>/show
Authorization: Bearer <token>
Content-Type: application/json

{ "component": "/screens/hello/components/0", "caption": "Here's your new screen" }
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "watching": 0 }
```

`watching` is how many Build pages are open on it. If it's `0`, nobody saw it: tell the designer in words instead, or ask them to open the Build page. Nothing you show is kept. It's checked against the draft, which must have no errors, as that's what the Build page is showing.

## 7. Talk with them

The Build page has a box where the designer can type to you, at any time, and where what you send them appears. To work with them there, live, follow the [prototype-live skill](/skills/prototype-live/SKILL.md). It says how to listen without filling your context, and when to stop.

Listen from the start, without being asked to, and keep listening while you work. You can't wait for a message and work at once, so wait in the background if you can: in Claude Code, run the request that waits as a background command, which tells you when it ends. Between steps of your work, ask without waiting. Their page shows each message as waiting to be read until one of your requests brings it back, and dots, as if you're typing, while you work on the prototype, until you reply.

To say something, send text, of up to 2,000 characters. The page draws a little Markdown, if it helps: bold, italics, inline code, code blocks, bulleted and numbered lists, links and headings. Anything else, such as a table, a quote, an image or HTML, is shown as the text it is:

```http
POST /api/prototypes/<id>/messages
Authorization: Bearer <token>
Content-Type: application/json

{ "text": "I've added a screen to choose a date. Have a look." }
```

```http
HTTP/1.1 201 Created
Content-Type: application/json

{ "id": …, "watching": 0 }
```

To hear what they've said, ask for the messages after the last one you have, waiting up to 50 seconds for one. Leave out `after` the first time, and `wait` to be answered at once:

```http
GET /api/prototypes/<id>/messages
Authorization: Bearer <token>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "messages": [{ "id": …, "from": "agent", "text": "I've added a screen to choose a date. Have a look.", "at": "…" }], "next": …, "watching": 0 }
```

Ask again with `?after=<next>&wait=50`. It answers as soon as the designer says something, so ask once, and wait. Between steps of your work, ask with `wait=0`. The site keeps a prototype's last 200 messages, and only until it restarts.

## 8. Share it

To let other people see it, make an invitation, and give the designer its `url`. Anyone with the link sees the latest version you saved, never the draft, without an account. The link belongs to the prototype: anyone it's sent to can send it on, so share it only with people who should see the prototype. Give it a `label`, a note for the designer of why, or who, it's for, so they can find it again, to share it again or withdraw it. The people invited never see it. It works until it's withdrawn:

```http
POST /api/prototypes/<id>/invitations
Authorization: Bearer <token>
Content-Type: application/json

{ "label": "User research" }
```

```http
HTTP/1.1 201 Created
Content-Type: application/json

{ "url": "…/viewer/?prototype=…", "invitation": { "id": "<invitation>", "label": "User research", "live": true, "url": "…/viewer/?prototype=…", … } }
```

If the prototype already has a live invitation, you can give the designer its `url` instead of making another: the list below gives each one's. The designer sees them all, with their links, on the prototype's page in their account.

On a phone, anyone with the link can add the prototype to their home screen, to open it like an app. The site's page `/home-screen/` says how.

A prototype's invitations, newest first, whether each still works, and its link, `url`. The `url` is `null` once it's withdrawn, and for one made before the site kept links, on 17 December 2026:

```http
GET /api/prototypes/<id>/invitations
Authorization: Bearer <token>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

[{ "id": "<invitation>", "label": "User research", "live": true, "url": "…/viewer/?prototype=…", … }]
```

To stop one working, at once:

```http
DELETE /api/prototypes/<id>/invitations/<invitation>
Authorization: Bearer <token>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "id": "<invitation>", "live": false, "withdrawnAt": "…", "url": null, … }
```

## When something goes wrong

Every error comes with `{ "errors": [...] }`, saying what to do.

| Status | What it means |
|---|---|
| `401` | No token, one this site didn't make, or one the designer has withdrawn. Ask the designer for their link: they make a new one in their account, at `/account/agents` |
| `404` | No such prototype or invitation of the designer's, or one they've deleted. Check the id |
| `405` | That address doesn't take that method. The `Allow` header lists what it does |
| `410` | That's gone: you can't start a prototype, save one whole, or check one whole. The error says what to do instead |
| `413` | Too big. An edit may be at most 64 KB, but keep each well under 8 KB |
| `415` | Send JSON, with `Content-Type: application/json` |
| `422` | Something's wrong with what you sent, such as `old` that isn't in the draft, or is in it more than once. Fix it, and send it again. A draft may be at most 5MB, and have at most 20,000 values (each object, list, string, number, true, false and null) |
| `429` | Too many, too quickly: 60 edits a minute, 30 messages a minute, or three waits at once, on a prototype. Wait a moment, and send it again |
