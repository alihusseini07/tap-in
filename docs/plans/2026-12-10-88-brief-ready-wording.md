# Plan — Say a brief is ready to pass on, not sent

**Ticket:** [#88 Say a brief is ready to pass on, not sent to the team lead](https://github.com/alihusseini07/tap-in/issues/88) · **Milestone:** M3 · **Branch:** `fix/brief-ready-wording`

> In Ali's Dec 10 demo, a bare `/tap-in:ask-teammate` printed "Tap In sent a brief to the team lead", and Claude told Ali it had "sent the team lead a brief". Nobody got anything: Tap In saves the brief and makes its `/d/` link, which reaches someone only if the host passes it on, and "team lead" was a role Claude picked itself. This change rewords every message that treats the brief's role as a recipient: the terminal says the brief is ready and the host passes the link on, Claude's success word becomes "Brief ready", the host's `/ask-teammate` with no one named makes a brief for "a teammate", and the page stops showing the role until accounts give people real roles (#59, #84). Wording only: nothing sent, stored or limited changes.

## Success criteria

1. In a real shared session, `/tap-in:ask-teammate` with no words, and with "designer: …", never says or implies anyone was notified: Claude's reply, the host's line under the call, the consent prompt and Claude's own words to the host.
2. The host's line tells them to pass the link on: "Tap In: brief ready for the designer. Send them this link: <link>".
3. With no one named, the brief is for "a teammate" (no role, no assignee).
4. The page shows no role or name on a brief: not in the decision panel, the timeline card, the screen-reader announcement or the step.
5. `npm test`, `npm run typecheck` and `npm run lint` pass, with tests pinning the new wording and a check that no success message says "sent to" or "sent a brief".

## Decisions (Ali, Dec 10)

- **Claude's success word is "Brief ready"**, not "Sent": Claude echoed "Sent" in the demo. The skill checks for "Brief ready". Failures keep "Not sent", which is still true (nothing left the laptop).
- **The page doesn't show the role for now** ("disable this for now, leave it for when we have accounts adding their roles"). It replaces the issue's "label it as Claude's suggestion". `role` and `assignee` are still sent and stored as today; only the page stops showing them. #84 brings a real recipient back.
- **When the host names no one, the brief says "a teammate".** The skill tells Claude to set `role` and `assignee` only from the host's words. Claude's own `ask_teammate` calls (outside the command) still pick a role, and the terminal still shows it ("Brief ready for the team lead"), as Claude's suggestion of who to pass it to.
- **`role` becomes optional** (Ali, Dec 10, during Stage 1). "A teammate" needs a brief with no role, but the tool's schema and `prepareAsk` required one. The server and the table already took a brief without it. The fields, limits and what's sent don't change: a brief with no role just sends none. The tool's description still asks Claude for a role on its own calls ("Leave it out only when told to").

## Approach

One pass over every message that names a brief's recipient. The issue's list, plus what turned up while reading:

**Plugin (terminal and Claude):**

| Where | Now | New |
|---|---|---|
| `mcp.mjs`, `ask_teammate`'s reply | "Sent to ${who}. Don't make this decision yourself…" | "Brief ready for ${who}. Tap In notifies nobody: the host passes the brief link on. Don't make this decision yourself…" |
| `mcp.mjs`, when it started sharing | "Tap In started sharing this session to send it" | "Tap In started sharing this session for the brief" |
| `mcp.mjs`, `set_ask_prompt` | "ask the host before every brief is sent" | "ask the host before every brief" |
| `hook.mjs`, PostToolUse line | "Tap In sent a brief to ${who}: <link>" | "Tap In: brief ready for ${who}. Send them this link: <link>" |
| `hook.mjs`, consent prompt that starts sharing | "sending this brief to ${who} will start sharing…" | "making a brief for ${who} will start sharing… Nobody is notified: you pass the brief's link on." |
| `hook.mjs`, consent prompt ("always") | "Send this brief to ${who}?" | "make a brief for ${who}? Nobody is notified: you pass its link on." |
| `brief.mjs`, tool description | "Send a decision … to them as a short brief" | "Turn a decision … into a short brief, through Tap In, with a link the host passes on to them. Tap In notifies nobody." `role`'s description: who you think should decide; leave it out only when told to. |
| `steps.mjs`, the live step | "Asking the team lead" (past: "Asked the team lead") | "Writing a decision brief" (past: "Wrote a decision brief", an existing verb in `web/src/lib/steps.ts`): no role, per the page decision |
| `skills/ask-teammate/SKILL.md` | "Send a decision to a teammate", "say whose decision it is", "Never say a brief was sent unless the tool said 'Sent'" | "Turn a decision into a short brief … and get its link to pass on"; role and name only from the host's words, else leave them out; never say or imply anyone got the brief; say it's ready only if the tool said "Brief ready" |

`forWhom` in `share.mjs` stays for the terminal and Claude's reply; `steps.mjs` stops using it. The header comments in `mcp.mjs` and `hook.mjs` that say "Sent" are updated too.

**Page (`web/`, through `clean-ui`, one change at a time with Ali):**

- `DecisionPanel.tsx`: the small line above a brief's question, "For the team lead", goes; approvals and questions keep theirs (Ali, Dec 10, at the review: the header already says Decision).
- `DecisionItem.tsx`: "Decision for the team lead" becomes "Decision".
- `useAnnouncements.ts`: "New decision for the team lead: …" becomes "New decision: …".
- `forWhom` in `web/src/lib/brief.ts` is then unused, so it goes, with its test.
- `supabase/tests/seed-brief.mjs`: the seeded `ask_teammate` steps read "Writing a decision brief", like real ones. (A test script; the deploy workflow doesn't watch `supabase/tests/`.)

**Docs:** CLAUDE.md ("It says 'Sent' only when the server confirms", a clause at the end of the status paragraph (#88), and the "Nothing says a brief was sent to anyone" bullet), `docs/plan.md` (lines 51 and 147 quote "Sent to Maya"), `docs/data-model.md` (`role`, `assignee`: Claude's suggestion, not shown on the page since #88). Older plan docs stay as they were written.

Why this over keeping the role on the page as "Claude suggests: …": Ali's call; a role nobody set up adds little before accounts, and hiding it is the smallest honest change.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: the plugin's wording ✅

- Goal: nothing in the terminal or Claude's reply says a brief was sent to someone; the host is told to pass the link on.
- Changes: `mcp.mjs`, `hook.mjs`, `brief.mjs`, `steps.mjs`, `skills/ask-teammate/SKILL.md`, their tests; CLAUDE.md, `docs/plan.md`, `docs/data-model.md`.
- Verify:
  - `npm test -w plugin`, `npm run typecheck`, `npm run validate:plugin`;
  - a real interactive session, `claude --plugin-dir plugin` (hosted server), in a throwaway project: `/tap-in:ask-teammate` with no words, then `/tap-in:ask-teammate designer: …`. Check the consent prompt, the line under the call, and what Claude says. (Interactive: `-p` declines the forced prompt.) Stop sharing after.
- **Done (Dec 10).**
  - Tests first: against the committed scripts, the 10 changed or new hook tests and 7 MCP tests failed; with the change, `npm test -w plugin` passes (308), and `npm run typecheck` and `npm run validate:plugin` pass.
  - Real sessions, on the hosted server. There's no tmux here to drive an interactive session, so each run was one `claude -p` with `--input-format stream-json`: several prompts in one session. It ran `/tap-in:collaborate` first, so the brief didn't need the forced prompt, and allowed `ask_teammate` with `--allowedTools`. Each run's share ended with the run.
    - Bare `/tap-in:ask-teammate`, after a turn naming an open decision: Claude sent no role and no name. The reply was "Brief ready for a teammate. Tap In notifies nobody: the host passes the brief link on. …". The host's line was "Tap In: brief ready for a teammate. Send them this link: …/d/…". Claude told the host "The brief is ready. Here's the link to pass on to a teammate".
    - `/tap-in:ask-teammate designer: …`: role `designer`, no name. The host's line was "Tap In: brief ready for the designer. Send them this link: …". Claude said "The brief for the designer is ready. Send them this link".
    - Not seen live: the consent prompt's wording, which unit tests pin. It's in the manual check after merge.
  - Deviation: `role` is optional (see Decisions). `steps.mjs` no longer imports `forWhom`.

### Stage 2: the page drops the role ✅

- Goal: no brief shows a role or name on the page.
- Changes: `DecisionPanel.tsx`, `DecisionItem.tsx`, `useAnnouncements.ts`, `web/src/lib/brief.ts` and its test, `SessionPage.test.tsx`, `DecisionLink.test.tsx`, `seed-brief.mjs`.
- Run `/clean-ui build` for the two labels, one at a time with screenshots in light and dark, then `/clean-ui review` on the change.
- Verify: `npm test -w web`, `npm run lint`, `npm run typecheck`, `npm run build`; in the browser (local stack, `node supabase/tests/seed-brief.mjs full`) at desktop width and in a 390 × 844 iframe, light and dark; then a "see it yourself" walkthrough.
- **Done (Dec 10).**
  - Built with "Decision brief" as the panel's line. Ali looked, then picked review finding 2: the header already says "Decision", so the line is gone for briefs.
  - `npm test -w web` (204), lint, typecheck and build pass.
  - Rendered in light and dark at desktop width, and at 390 px (no sideways scroll):
    - the card reads "Decision";
    - the step reads "Wrote a decision brief";
    - the panel opens on the question.
  - `docs/data-model.md`: `role` and `assignee` are optional, and the page doesn't show them.
- **Review (`/clean-ui review`):**
  1. ux-heuristics, 2: a viewer can't tell from the card or panel whether a brief is theirs. The only cue left is the "why you" line. **Follow-up:** #84 brings a real recipient back, or the card could show "why you".
  2. ux-heuristics, 1: "Decision" in the header, then "Decision brief". **Fixed** (Ali picked it).
  3. web-design-guidelines and accessibility: nothing on the changed lines.

## Tests first

Changed first, and seen failing, before the wording:

- `plugin/test/mcp.test.mjs`: the reply starts "Brief ready for Maya (designer)." (lines 308, 412) and "Brief ready for the team lead." (325), and says the host passes the link on; a new check that no success reply matches `/sent to|sent a brief/i`; `set_ask_prompt`'s replies.
- `plugin/test/hook.test.mjs`: the PostToolUse line (1316, 1334, 1716) is "Tap In: brief ready for Maya (designer). Send them this link: …"; the consent prompts (1249, 1277, 1494, 1507); the step reads "Writing a decision brief" with or without a role (502, 1262, 1281–1285), and still never carries the role; the fake `tool_response` text (1222) becomes "Brief ready…".
- A test that the skill's text checks for "Brief ready" and that `mcp.mjs`'s success reply starts with it, so the two can't drift.
- `web/src/lib/brief.test.ts` (drop `forWhom`), `SessionPage.test.tsx` (455: "New decision: …"), `DecisionLink.test.tsx` (192: no "For Maya …"; the new line instead).

## Manual steps for Ali

1. After merge, the issue's own check on the deployed app: run `claude` with the installed plugin (`/plugin marketplace update tap-in`, then restart), in a throwaway project, `/tap-in:ask-teammate` with no words and again with "designer: …"; open each `/d/` link on https://tap-in-live.vercel.app. Done when: no message says anyone was sent or notified, the terminal says to pass the link on, and the page shows no role. (Before merge the plugin half runs against the hosted server from this branch, and the page half on the local stack: `/d/` links point at production, which updates only on merge.)

## Out of scope

- No change to what's sent, stored or limited: `role` and `assignee` are still sent and stored; no `supabase/` migration or function change.
- No renaming of the tool, the command or the `role` field.
- Sending to a teammate by name (#84); once it's in, "Sent to Noor" becomes true for a named send, and this wording stays for briefs passed on by link.
- The brief's "why you" line (`why_you`) stays: it speaks to whoever opens the link, and claims no sending.

## Pre-PR audit

- Round 1: the wording table had drifted from the code (the consent prompts, "the brief link"), and so had the Docs line. Fixed. Not acted on: `NOT_SENT_TO` is defined in both test files (harmless).
- Round 2: `web/src/lib/steps.test.ts` listed "Asking Maya (designer)" among the plugin's verbs. It now lists "Asking the host a question" and "Writing a decision brief". The CLAUDE.md UI rule, below, is noted here.
- Round 3: one MCP test's title still said "Sent". Renamed. Nothing else.

## Also on this branch

- **CLAUDE.md's UI rule** (Ali, Dec 10, while starting this run): "Ali directs UI work step by step" became "Ali looks before the review". UI work is built as usual, then Ali looks and gives input before `/clean-ui review`, then he picks which findings to fix. It's not #88's own change. It's in the Stage 1 commit.

## Follow-ups

- The card and panel don't say whether a brief is for the viewer (review finding 1); #84 brings a real recipient back.
