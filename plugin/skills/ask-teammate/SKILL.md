---
description: Turn a decision into a short brief for a teammate (Tap In) and get its link to pass on. Start with a teammate's name or role, or a team's name, to send it to them (once Claude Code is linked to your Tap In account). Your words after it go with it as your note (secrets redacted, up to 280 characters).
argument-hint: "[teammate's name or role, or a team] [what to decide, and a note for them]"
disable-model-invocation: true
---

The host wants a brief for a decision now, through Tap In's ask_teammate tool, to pass on to a teammate.

The host's words, if any: $ARGUMENTS

1. Find the decision: from the host's words, or else the open decision in this conversation. If there's no clear decision, ask the host what the brief is about, and stop.
2. Call ask_teammate once. Set role (and assignee) only from who the host's words name; if they name no one, leave both out, and the brief is for "a teammate". Tap In attaches the host's words to the brief as their note (secrets redacted, cut to 280 characters), so use them to write the brief but don't copy them into its fields. For an approve-or-reject brief (no options), also set does (what saying yes does, and whether it can be undone) and why (why you're asking now: what you're trying to do and what waits on the answer).
3. Tell the host what the tool said: the brief is ready, the brief link for them to pass on, and the sharing line if it started sharing. If there's work from before that doesn't depend on this decision, say what you're carrying on with and that they can press Esc to stop you, then carry on. Otherwise, stop.

If the host's words start with a teammate's name or role, Tap In's hook matched it and sends the brief to them. If Tap In says more than one teammate matches, first ask the host which one with AskUserQuestion, exactly as Tap In says; Tap In reads their answer itself. You don't set that, and never set role or assignee to send it: Tap In only sends to someone the host named in the command.

Tap In notifies nobody unless the tool's result says the brief is in the Tap In list of the teammate the host named: only then tell the host it reached them, and give the link too. Otherwise never say or imply that anyone got the brief or was told about it. If ask_teammate isn't available, or its result says "Not sent", tell the host why. Say the brief is ready only if the tool said "Brief ready".
