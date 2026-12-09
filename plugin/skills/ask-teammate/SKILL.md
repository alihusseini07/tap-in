---
description: Send a decision to a teammate as a short brief (Tap In). Your words after the command go to them as your note (secrets redacted, up to 280 characters).
argument-hint: "[who] [what to decide, and a note for them]"
disable-model-invocation: true
---

The host wants a decision sent to a teammate now, through Tap In's ask_teammate tool.

The host's words, if any: $ARGUMENTS

1. Find the decision: from the host's words, or else the open decision in this conversation. If there's no clear decision, ask the host what to send, and stop.
2. Call ask_teammate once. Take the role (and name) from the host's words, or else say whose decision it is. Tap In attaches the host's words to the brief as their note (secrets redacted, cut to 280 characters), so use them to write the brief but don't copy them into its fields.
3. Tell the host what the tool said: the brief link, and the sharing line if it started sharing. If there's work from before that doesn't depend on this decision, say what you're carrying on with and that they can press Esc to stop you, then carry on. Otherwise, stop.

If ask_teammate isn't available, or its result says "Not sent", tell the host why. Never say a brief was sent unless the tool said "Sent".
