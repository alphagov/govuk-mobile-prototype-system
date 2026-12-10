# The conversation's requests

Every request goes to the prototype site, `<site>`, with the token from the designer's link in the `Authorization` header, as prototype-build's checker does. `<id>` is the prototype's id, which the site gave it when it was first saved.

## What they've said

```http
GET <site>/api/prototypes/<id>/messages?after=<next>&wait=50
Authorization: Bearer <token>
```

- `after` is the id of the last message you have. Leave it out the first time, to get the conversation so far.
- `wait` is how many seconds to wait, up to 50, if the designer hasn't said anything since. Leave it out to be answered at once.

It answers as soon as the designer says something, or when the wait is over:

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "messages": [{ "id": 1765375200000, "from": "designer", "text": "Make the heading shorter", "at": "2026-12-10T14:00:00.000Z" }], "next": 1765375200000, "watching": 1 }
```

- `messages` are everything said after `after`, the designer's and yours, oldest first. `from` is `designer` or `agent`.
- `next` is what to send as `after` next time.
- `watching` is how many Build pages are open on the prototype. `0` means the designer can't see what you send or save, until they open it again.

A message's id is a number, bigger than any before it. The site keeps a prototype's last 200 messages, and only until it restarts, as it does when it's updated: if `messages` comes back with nothing you've seen before, that's why. Carry on from what they say next.

## Say something

```http
POST <site>/api/prototypes/<id>/messages
Authorization: Bearer <token>
Content-Type: application/json

{ "text": "Done: the heading is shorter. Have a look." }
```

```http
HTTP/1.1 201 Created
Content-Type: application/json

{ "id": 1765375260000, "watching": 1 }
```

A message is plain text, of up to 2,000 characters, with line breaks if you like. It's shown as it is: no Markdown, links or formatting.

## When something goes wrong

Every error comes with `{ "errors": [...] }`, saying what to do.

| Status | What it means |
| --- | --- |
| `401` | No token, or one the site doesn't take. Ask the designer for the link they were given, as it may have changed |
| `404` | No such prototype of the designer's. Check the id |
| `422` | Something's wrong with what you sent, such as an empty message, or `wait` over 50. Fix it, and send it again |
| `429` | Too many, too quickly. You may send 30 messages a minute, and wait three times at once on a prototype. Wait a moment, and if you're waiting already, don't ask again until that answers |
