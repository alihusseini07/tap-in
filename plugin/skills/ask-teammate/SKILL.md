---
description: Turn a decision into a short brief for a teammate (Tap In) and get its link to pass on. Your words after the command go with it as your note (secrets redacted, up to 280 characters).
argument-hint: "[who] [what to decide, and a note for them]"
disable-model-invocation: true
---

The host wants a brief for a decision now, through Tap In's ask_teammate tool, to pass on to a teammate.

The host's words, if any: $ARGUMENTS

1. Find the decision: from the host's words, or else the open decision in this conversation. If there's no clear decision, ask the host what the brief is about, and stop.
2. Call ask_teammate once. Set role (and assignee) only from who the host's words name; if they name no one, leave both out, and the brief is for "a teammate". Tap In attaches the host's words to the brief as their note (secrets redacted, cut to 280 characters), so use them to write the brief but don't copy them into its fields.
3. Tell the host what the tool said: the brief is ready, the brief link for them to pass on, and the sharing line if it started sharing. If there's work from before that doesn't depend on this decision, say what you're carrying on with and that they can press Esc to stop you, then carry on. Otherwise, stop.

Tap In notifies nobody: never say or imply that anyone got the brief or was told about it. If ask_teammate isn't available, or its result says "Not sent", tell the host why. Say the brief is ready only if the tool said "Brief ready".
