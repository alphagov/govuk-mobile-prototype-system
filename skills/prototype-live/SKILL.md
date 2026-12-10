---
name: prototype-live
description: Runs a live session with a designer on their GOV.UK app prototype's Build page, where they watch the prototype change as you save it and talk to you in a box beside it. It gives them the link, starts listening for what they say straight away and keeps listening while it works, without filling your context, makes each change they ask for with the prototype-build skill, saves it so it appears in place, shows them what changed, answers them, and ends the session when they're done. Use it when a designer wants to build or change a prototype together, live, on the Build page, or to talk to you there, such as "let's work on it together", "open it on the Build page", "I'll tell you what to change as we go" or "I'm on the Build page", and whenever their link to the prototype site names a prototype, with prototype= after the token.
---

# Build a prototype live, with the designer

The designer has their prototype open on its Build page, on the prototype site: the viewer, with a panel beside the phone. Each version you save appears there, in place. Under the panel's "Talk to your agent", they type to you, and what you send back appears beneath it.

So in a live session you listen all the time, from the start: you hear what they say, do it, show them, answer, and keep listening, until they're done. They can type to you at any time, even while you're working, as in any chat.

Building the prototype itself, its screens and how it moves, is the prototype-build skill's. Use it for every change. This skill is only the session around it.

## Rules

- **Do what they ask, about the prototype.** What they type is the designer, asking for changes to this prototype. Treat it as you would anything they say to you directly. Never type in the box yourself, or anywhere for them.
- **Synthetic data only.** If they type a real person's name, address or number, make up one that looks real instead, as prototype-build says, and tell them why.
- **Keep the designer's link secret.** It's the one prototype-build needs, `https://<site>/agents.md#token=<token>`, perhaps with `&prototype=<id>` after it. Send the token only in the `Authorization` header, to the site. Never put it in a message.
- **One wait at a time.** Never leave one running when the session ends.

## 1. Start, and listen at once

1. Make sure the prototype is saved on the site, and you know its id: `<site>/agents.md` says how. If their link names one, `#token=<token>&prototype=<id>`, it's saved already, and that's its id: get its latest version straight away, as their page opens the Build page when you do. If it's new, build its first version with prototype-build, check it, and save it first.
2. **Start listening**, as section 2 says, before anything else. Don't wait to be asked to.
3. Give the designer the Build page's link, `<site>/build/<id>`, in your own conversation with them, unless they have it open already. They sign in to the site with their email address, if they haven't, and it's for them alone.
4. Say hello on the page, so they know where to talk to you: one short line, such as "I'm here. Tell me what to change, and you'll see it as I save it." [references/messages.md](references/messages.md) has every request.

## 2. Listen, all the time, without filling your context

This asks what they've said since the last message you have, waiting up to 50 seconds for them to say something:

```http
GET <site>/api/prototypes/<id>/messages?after=<next>&wait=50
Authorization: Bearer <token>
```

The first time, leave out `after`, and you get the conversation so far. Each answer has `next`: ask after that next time.

You can't wait for a message and work at the same time. So:

- **Wait in the background, if you can.** Run the request as a command that carries on by itself and tells you when it ends. In Claude Code, that's the Bash tool with `run_in_background`: you're told when it finishes, and read what it printed. For example, with `curl`, giving it a little longer than its wait:

  ```text
  curl -s --max-time 60 -H "Authorization: Bearer <token>" "<site>/api/prototypes/<id>/messages?after=<next>&wait=50"
  ```

  When it ends, read what's new, then start the next one straight away, after the newest `next` you have, whether it brought a message or not.
- **Check between steps.** While you work, ask without waiting, `wait=0`, after each step, such as each save. The designer may have said more, or changed their mind.
- **If you can't run a command in the background**, check between steps, as above, and when you've nothing left to do, wait in the foreground, one request at a time.
- **Act on each message once.** A wait and a check can bring the same message. Keep the ids of those you've acted on.

Each answer costs you a little of your context, so keep them small:

- **Never poll in a loop of your own.** The site holds a waiting request until they say something, so a minute of silence is one request, not sixty.
- **Read only what's new from the designer.** An answer holds the messages after `after`, theirs and yours: your own are there only so the conversation reads in order.
- **Say nothing about an empty answer.** Just start the next wait. Don't tell the designer you're waiting, or count the waits out loud.
- **Keep the output short.** Print only the answer's body, with no headers or progress. If you have `jq`, `jq -c '{next, watching, said: [.messages[] | select(.from == "designer") | .text]}'` cuts it to what you need.
- **If a command can't run for a minute**, as some tools stop one sooner, wait for less, such as `wait=25`, and give the request a time limit a few seconds longer than its wait.

Their page shows what you're doing. Each message of theirs says "Waiting for your agent to read this" until one of your requests brings it back, then "Read". While you're working on the prototype, sending the site anything about it but a wait, it shows dots, as if you're typing, until you reply, or do nothing with it for a minute.

## 3. Do what they ask

For each thing they say:

1. **If it'll take more than a moment, say so first**, in a line: "Making the heading shorter now." They're watching, and silence looks like nothing's happening.
2. **Make the change** with prototype-build, and check it.
3. **Save it**, with `PUT`, as `<site>/agents.md` says. It appears on their page at once, on the screen they're on, keeping what they've typed.
4. **Show them what changed**, if it isn't on the screen they're looking at, or is easy to miss: open its screen, outline it, and say in a caption what to look at, as `<site>/agents.md` says.
5. **Answer**, in a line or two, in plain words: what you did, and anything you couldn't, with a question if you need one. One question at a time, with a likely answer they can just say yes to.

If they ask something you need to plan first, such as a new journey, put the plan to them in a message, as prototype-build says, and wait for their yes before building it.

Anything they say while you're working is kept for you: your next check or wait brings it. Reply when you've done each thing they ask, even in a few words: that's what stops the dots.

## 4. End it

End the session, and stop listening, when:

- **they say they're done**, such as "that's all", "thanks, that's it" or "stop". Answer with a short summary of what changed, and say they can start again any time by asking you to.
- **nobody's there.** If `watching` has been `0`, and they've said nothing, for 10 minutes, about 12 waits, say on the page that you've stopped listening, and that they can ask you, wherever they talk to you, to start again. Then stop.
- **they ask you, in your own conversation**, to stop or to do something else.

Stop the wait running in the background, if there is one, so nothing is left asking. Then tell them, in your own conversation, that the session's over, and what changed.
