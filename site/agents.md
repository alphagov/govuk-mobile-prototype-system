# Instructions for agents

You're helping a designer prototype a journey through the GOV.UK app. A prototype is one JSON file, written in the [GOV.UK app prototype schema](https://alphagov.github.io/govuk-mobile-prototype-schema/). This site checks it, keeps every version, and shows it in a viewer that looks and behaves like the app, to anyone the designer invites.

Every address here is on this site: the one you read this from.

## Rules

- **Synthetic data only.** Never put a real person's name, address, number or any other detail in a prototype, even if the designer gives you one. Make up details that look real.
- **Keep the token secret.** It lets you save prototypes as the designer. Send it only in the `Authorization` header to this site. Never put it, or the link it came in, in a prototype, a file, a commit or a message, and never say it back to the designer.
- **Start from a template**, never a blank prototype, and change it.
- **Save the same prototype again when you change it.** Keep its id, and send each change as a new version, so the designer's links keep working.
- **Use only what the schema has.** Every component a prototype uses is one from the [component library](https://alphagov.github.io/govuk-mobile-prototype-components/). If you need something it hasn't got, a custom component can fill the gap: the schema says how.

## What you need

The designer's token. It's in the link the designer gave you to these instructions, after `#token=`:

```text
https://<this site>/agents.md#token=<token>
```

If they gave you this site's address without one, ask them for their link. They make one in their account on this site, at `/account/`. A new session needs the link again: don't write it down anywhere to remember it.

Send the token with every request to `/api/`:

```text
Authorization: Bearer <token>
```

### A link for one prototype

If the designer started a prototype in their account, the link they were given has its id after the token, joined by `&`:

```text
https://<this site>/agents.md#token=<token>&prototype=<id>
```

The token is only what's between `#token=` and the `&`. Work on that prototype, not a new one. It's saved already, as version 1: the template they chose, with the title they gave it. So don't start from a template, or save a new one:

1. Get its latest version straight away, before anything else, as step 5 says, and keep it as your copy. The designer's page is waiting for that request: it's how the site knows you have the link, and it opens the Build page for them when you've made it.
2. Start listening for what they say on the Build page, at once, and keep listening while you work, as "Talk with them" says. They'll be on it, and will type to you there.
3. Say hello there, and ask what they'd like it to do, if they haven't said.
4. Change it, check it, and save each change to its id, with `PUT`, as step 5 says.

Work with them there as the [prototype-live skill](/skills/prototype-live/SKILL.md) says.

## 1. Start from a template

The templates are listed at `/templates.json`, each with its `name`, `title`, and where its JSON is.

```http
GET /templates.json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

[{ "name": "app", "title": "The GOV.UK app: Home, Chat and Settings", "json": "/prototypes/app.json", … }]
```

Get the one to start from:

```http
GET /prototypes/app.json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "version": "0", "id": "app", "title": "The GOV.UK app: Home, Chat and Settings", … }
```

Change it as the designer asks: its `title` first, then its screens.

## 2. Check it

Check it as you build it, as often as you like. The site checks it exactly as the viewer will, and keeps nothing:

```http
POST /api/check
Authorization: Bearer <token>
Content-Type: application/json

<prototype>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "errors": [] }
```

If anything's wrong, you get a `422` and every error, each saying where it is, as a path into the JSON, and what's wrong:

```http
POST /api/check
Authorization: Bearer <token>
Content-Type: application/json

{ "version": "0", "id": "hello", "title": "Hello" }
```

```http
HTTP/1.1 422 Unprocessable Entity
Content-Type: application/json

{ "errors": ["/: missing required property \"start\"", "/: missing required property \"screens\""] }
```

Fix each one, and check again. Never tell the designer a prototype is done until it passes.

## 3. Save it

Send the whole prototype. The first time, `POST` it:

```http
POST /api/prototypes
Authorization: Bearer <token>
Content-Type: application/json

<prototype>
```

```http
HTTP/1.1 201 Created
Content-Type: application/json

{ "id": "<id>", "version": 1 }
```

Keep the `id`. It's how you save it again, and how the designer's links find it.

Saving checks it too, and keeps nothing that doesn't pass, with the same `422` and errors as checking.

## 4. Let the designer watch

As soon as it's saved, give the designer its Build page:

```text
https://<this site>/build/<id>
```

They sign in to this site with their email address, and see the prototype in the viewer. It's for them alone: nobody else can open it. Each version you save appears there as soon as you save it, on the screen they're looking at, keeping anything they've typed. So save each change as you make it.

To show them something, such as a screen you've just changed, send any of these, but at least one:

- `screen`: a screen's name, to open it
- `component`: where a component is written in the prototype, as the checker's errors name one, to outline it. It opens its screen too
- `caption`: a sentence saying what to look at, of up to 280 characters

```http
POST /api/prototypes/<id>/show
Authorization: Bearer <token>
Content-Type: application/json

{ "component": "/screens/home/components/2", "caption": "Your local services are shown here" }
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "watching": 0 }
```

`watching` is how many Build pages are open on it. If it's `0`, nobody saw it: tell the designer in words instead, or ask them to open the Build page. Nothing you show is kept. It's checked against the latest version you saved, so save a change before you show it.

### Talk with them

The Build page has a box where the designer can type to you, at any time, and where what you send them appears. To work with them there, live, follow the [prototype-live skill](/skills/prototype-live/SKILL.md). It says how to listen without filling your context, and when to stop.

Listen from the start, without being asked to, and keep listening while you work. You can't wait for a message and work at once, so wait in the background if you can: in Claude Code, run the request that waits as a background command, which tells you when it ends. Between steps of your work, ask without waiting. Their page shows each message as waiting to be read until one of your requests brings it back, and dots, as if you're typing, while you work on the prototype, until you reply.

To say something, send plain text, of up to 2,000 characters:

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

## 5. Save each change

`PUT` the whole prototype, changed, to its id. Each save is a new version, and the latest is what people see:

```http
PUT /api/prototypes/<id>
Authorization: Bearer <token>
Content-Type: application/json

<prototype>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "id": "<id>", "version": 2 }
```

The designer's prototypes, newest first:

```http
GET /api/prototypes
Authorization: Bearer <token>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

[{ "id": "<id>", "version": 2, "title": "…", "savedAt": "…" }]
```

The latest version of one, exactly as it was saved:

```http
GET /api/prototypes/<id>
Authorization: Bearer <token>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "version": "0", "id": "app", "title": "…", … }
```

## 6. Share it

To let other people see it, make an invitation, and give the designer its `url`. Anyone with the link sees the latest version, without an account. The link is the invitation: treat it as a secret, like the token. Give it a `label`, so the designer can tell their invitations apart, and an `endsAt` if it should stop working, within a year:

```http
POST /api/prototypes/<id>/invitations
Authorization: Bearer <token>
Content-Type: application/json

{ "label": "User research", "endsAt": "<ends>" }
```

```http
HTTP/1.1 201 Created
Content-Type: application/json

{ "url": "…/viewer/?prototype=…", "invitation": { "id": "<invitation>", "label": "User research", "live": true, … } }
```

The `url` is shown only now: the site keeps no copy it can show again. Give it to the designer straight away. If it's lost, make another.

On a phone, anyone with the link can add the prototype to their home screen, to open it like an app. The site's page `/home-screen/` says how.

A prototype's invitations, and whether each still works:

```http
GET /api/prototypes/<id>/invitations
Authorization: Bearer <token>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

[{ "id": "<invitation>", "label": "User research", "live": true, … }]
```

To stop one working, at once:

```http
DELETE /api/prototypes/<id>/invitations/<invitation>
Authorization: Bearer <token>
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "id": "<invitation>", "live": false, "withdrawnAt": "…", … }
```

## When something goes wrong

Every error comes with `{ "errors": [...] }`, saying what to do.

| Status | What it means |
|---|---|
| `401` | No token, one this site didn't make, or one the designer has withdrawn. Ask the designer for their link: they make a new one in their account, at `/account/` |
| `404` | No such prototype or invitation of the designer's, or one they've deleted. Check the id |
| `405` | That address doesn't take that method. The `Allow` header lists what it does |
| `413` | Too big. A prototype may be at most 5MB, mostly its custom components' images |
| `415` | Send JSON, with `Content-Type: application/json` |
| `422` | Something's wrong with what you sent. Fix each error, and send it again. A prototype may have at most 20,000 values (each object, list, string, number, true, false and null); the biggest template has about 4,200 |
| `429` | Too many, too quickly: 30 messages a minute, or three waits at once, on a prototype. Wait a moment, and send it again |
