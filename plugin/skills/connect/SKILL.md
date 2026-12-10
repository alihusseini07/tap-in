---
description: Link this Claude Code to your Tap In account (Tap In), so the sessions you share are yours. Shows a link and a code in your terminal to approve in the browser.
disable-model-invocation: true
---

Tap In's hook handled this command before you saw it. Its result is in your context as a line that starts with "Tap In".

Reply to the host with that result in one or two short sentences, and do nothing else:

- If it says the host's terminal shows a link and a code, tell them to open that link (it's also in their clipboard, if Tap In says so), check the page shows the same code, and approve it. Never write a link or a code yourself: you can't see them, and they must not appear in this conversation.
- If it says something went wrong, say so as the result says it.
- If there's no Tap In result in your context, reply: "Tap In didn't respond, so this Claude Code wasn't linked. Try /tap-in:connect again."
