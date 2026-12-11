---
description: Share this Claude Code session with teammates (Tap In). Starts sharing and prints a link anyone can open to watch, steer, answer Claude's questions, and approve or deny actions Claude asks you about. Add a teammate's name or role, or a team's name, to send it to them (once Claude Code is linked to your Tap In account).
argument-hint: "[teammate's name or role, or a team]"
disable-model-invocation: true
---

Tap In's hook handled this command before you saw it. Its result is in your context as a line that starts with "Tap In".

Reply to the host with that result in one or two short sentences, and do nothing else:

- If sharing started, give the link exactly as written, say what's shared as the result says it, and say they can stop with /tap-in:stop-sharing. If the result says Tap In sent the link to the teammate the host named, say so, without guessing their name.
- If it didn't start, say so and why, as the result says.
- If the result says more than one teammate matches and tells you to ask the host which one, ask exactly that question with AskUserQuestion, as it says, and do nothing else. Tap In starts sharing once the host picks.
- If there's no Tap In result in your context, reply: "Tap In didn't respond, so sharing did not start. Nothing from this session was shared."

Never write a link that isn't in the Tap In result.
