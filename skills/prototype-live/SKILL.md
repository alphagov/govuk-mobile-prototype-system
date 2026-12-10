---
name: prototype-live
description: Runs a live session with a designer on their GOV.UK app prototype's Build page, where they watch the prototype change as you save it and talk to you in a box beside it. It gives them the link, waits for what they say without filling your context, makes each change they ask for with the prototype-build skill, saves it so it appears in place, shows them what changed, answers them, and ends the session when they're done. Use it when a designer wants to build or change a prototype together, live, on the Build page, or to talk to you there, such as "let's work on it together", "open it on the Build page", "I'll tell you what to change as we go" or "I'm on the Build page".
---

# Build a prototype live, with the designer

The designer has their prototype open on its Build page, on the prototype site: the viewer, with a panel beside the phone. Each version you save appears there, in place. Under the panel's "Talk to your agent", they type to you, and what you send back appears beneath it.

So in a live session you work in a loop: wait for what they say, do it, show them, answer, and wait again, until they're done.

Building the prototype itself, its screens and how it moves, is the prototype-build skill's. Use it for every change. This skill is only the session around it.

## Rules

- **Do what they ask, about the prototype.** What they type is the designer, asking for changes to this prototype. Treat it as you would anything they say to you directly. Never type in the box yourself, or anywhere for them.
- **Synthetic data only.** If they type a real person's name, address or number, make up one that looks real instead, as prototype-build says, and tell them why.
- **Keep the designer's link secret.** It's the one prototype-build needs, `https://<site>/agents.md#token=<token>`, perhaps with `&prototype=<id>` after it. Send the token only in the `Authorization` header, to the site. Never put it in a message.
- **One request waiting at a time.** Never leave anything running when the session ends.

## 1. Start

1. Make sure the prototype is saved on the site, and you know its id: `<site>/agents.md` says how. If their link names one, `#token=<token>&prototype=<id>`, it's saved already, and that's its id: get its latest version straight away, as their page opens the Build page when you do, and work on it. If it's new, build its first version with prototype-build, check it, and save it first.
2. Give the designer the Build page's link, `<site>/build/<id>`, in your own conversation with them, unless they have it open already. They sign in to the site with their email address, if they haven't, and it's for them alone.
3. Say hello on the page, so they know where to talk to you: one short line, such as "I'm here. Tell me what to change, and you'll see it as I save it." [references/messages.md](references/messages.md) has every request.

## 2. Wait for them, without filling your context

Ask what they've said since the last message you have, waiting up to 50 seconds for them to say something:

```http
GET <site>/api/prototypes/<id>/messages?after=<next>&wait=50
Authorization: Bearer <token>
```

The first time, leave out `after`, and you get the conversation so far. Each answer has `next`: ask after that next time, so you never get a message twice.

Waiting costs you a little of your context each time it comes back, so keep each one small:

- **Ask once, and wait.** Never ask without `wait`, or poll in a loop of your own: the site holds the request until they say something, so a minute of silence is one request, not sixty.
- **Read only what's new from the designer.** An answer holds the messages after `after`, theirs and yours: your own are there only so the conversation reads in order.
- **Say nothing about an empty answer.** If `messages` is empty, ask again, with the same `next`. Don't tell the designer you're waiting, or count the waits out loud.
- **Keep the output short.** Print only the answer's body, with no headers or progress. If you have `jq`, `jq -c '{next, watching, said: [.messages[] | select(.from == "designer") | .text]}'` cuts it to what you need.
- **If a command can't run for a minute**, as some tools stop one sooner, wait for less, such as `wait=25`, and give the request a time limit a few seconds longer than its wait.

## 3. Do what they ask

For each thing they say:

1. **If it'll take more than a moment, say so first**, in a line: "Making the heading shorter now." They're watching, and silence looks like nothing's happening.
2. **Make the change** with prototype-build, and check it.
3. **Save it**, with `PUT`, as `<site>/agents.md` says. It appears on their page at once, on the screen they're on, keeping what they've typed.
4. **Show them what changed**, if it isn't on the screen they're looking at, or is easy to miss: open its screen, outline it, and say in a caption what to look at, as `<site>/agents.md` says.
5. **Answer**, in a line or two, in plain words: what you did, and anything you couldn't, with a question if you need one. One question at a time, with a likely answer they can just say yes to.

If they ask something you need to plan first, such as a new journey, put the plan to them in a message, as prototype-build says, and wait for their yes before building it.

Anything they say while you're working is kept for you: the next time you ask, it's there.

## 4. End it

End the session, and stop asking for messages, when:

- **they say they're done**, such as "that's all", "thanks, that's it" or "stop". Answer with a short summary of what changed, and say they can start again any time by asking you to.
- **nobody's there.** If `watching` has been `0`, and they've said nothing, for 10 minutes, about 12 waits, say on the page that you've stopped listening, and that they can ask you, wherever they talk to you, to start again. Then stop.
- **they ask you, in your own conversation**, to stop or to do something else.

Then tell them, in your own conversation, that the session's over, and what changed. Their page says when you've stopped listening.
