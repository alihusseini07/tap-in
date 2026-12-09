# Plan — /ask-teammate: the host sends a decision by hand, with a note

**Ticket:** [#11 /ask-teammate slash command: host sends a decision by hand](https://github.com/alihusseini07/tap-in/issues/11) · **Milestone:** M3 · Decision hand-off · **Branch:** `feat/ask-teammate-command`

> The host's way into the decision hand-off (epic #48). `ask_teammate` (#8) lets Claude send a brief when it decides a decision belongs to someone else. `/ask-teammate` lets the host decide that: mid-session they type `/ask-teammate` (optionally with who, what, and anything they want the teammate to know, e.g. `/ask-teammate designer: one-page signup or a wizard? Kerry, mobile drop-off was bad last time`), and Claude writes the brief for the current decision from the conversation and sends it through the same `ask_teammate` tool. Everything after the call is #8's and #10's, unchanged: the host's permission prompt (forced when the call would start sharing), redaction on the laptop, the `/d/` link under the call, the non-blocking reply, and the answer coming back at Claude's next hook. The new pieces are one skill (`plugin/skills/ask-teammate/SKILL.md`); the hooks marking the decision `source = 'host'`; and the **host's note**: the command's text exactly as the host typed it, captured by the hook, redacted, capped at 280 characters, sent with the brief, and shown on the brief page as one plain line marked as the host's. The note is MicroMentor's "asker's own words" half (idea 1 of `docs/explorations/2026-12-09-micromentor.md`, on the `tap-in-micromentor-exploration` checkout), and answers Tovi's Dec 9 ask to let the host add context in their own words.

## Decisions (Ali, Dec 9)

- **Mark host-sent briefs `source = 'host'`,** through the hooks (Stage 2).
- **After sending, Claude carries on, and tells the host first.** It says the brief went out (with the link), what it's carrying on with, and that the host can stop it (Esc) if they'd rather it waited. With nothing to carry on with, it stops.
- **The permission prompt stays as in #8:** forced when the call would start sharing, or for every brief with `ask_prompt: always`.
- **The host's note folds into #11** (MicroMentor exploration, idea 1): the `/ask-teammate` text exactly as typed, from the UserPromptSubmit hook next to the `source` mark, sent with the brief, redacted, capped at about 280 characters, shown on the brief page as one plain line marked as the host's. Keep the brief-page change small, because #50's visual pass touches the brief page too.

## Success criteria

1. **From the issue:** the host runs `/ask-teammate` mid-session (interactive, plain name from the autocomplete, or `/tap-in:ask-teammate`), Claude calls `ask_teammate` with a brief for the current decision, and the brief appears on the brief page (`/d/<token>`).
2. **Arguments steer the brief.** `/ask-teammate <who, what, a note>` uses them (role, name, question); with no arguments, Claude takes the open decision from the conversation and picks the role it belongs to.
3. **No invented decisions.** If there's no clear decision in the conversation and no arguments, Claude asks the host what to send instead of making one up. If the tool isn't available, Claude says so; it never claims a brief was sent.
4. **Consent unchanged.** The skill doesn't pre-allow the tool (no `allowed-tools`), so the host's permission prompt works as in #8: forced when the call would start sharing (even in auto mode), and for every brief with `ask_prompt: always`. When a forced prompt is for a brief with a note, its reason says the note goes with it.
5. **Host-only command.** `disable-model-invocation: true`, as `/collaborate` and `/stop-sharing`: Claude already has the tool, so the command is for the host only.
6. **The decision says the host asked:** `source = 'host'` for a brief sent from the `/ask-teammate` turn, `claude` otherwise. The mark comes from the hooks, not from a tool argument Claude could set.
7. **The host's note reaches the brief page in the host's words.**
   - It's the text after `/tap-in:ask-teammate`, exactly as typed (trimmed at the ends only), taken by the UserPromptSubmit hook, never by Claude: a `host_note` tool argument is dropped, as every field outside the schema is.
   - It's redacted on the laptop like every other field (`textCleaner`: key shapes, `.env` values, the home folder as `~`), then cut to 280 characters (see Open questions). If redaction throws, nothing is sent (fail closed, as #8).
   - It's stored as `brief.host_note` and shown on the brief page as one plain line, marked as the host's ("From the host: …"), apart from Claude's text, as text never HTML.
   - No arguments, no note. Claude's own `ask_teammate` calls never carry one.
8. **Checks pass:** `npm test` (Node 24 and 20), `npm run typecheck`, `npm run lint`, `npm run build`, `npm run validate:plugin` (`--strict`).

## Approach

### The skill (`plugin/skills/ask-teammate/SKILL.md`)

- Frontmatter: `description` (for the host's autocomplete; says the words after the command go to the teammate as the host's note), `disable-model-invocation: true`, `argument-hint` (e.g. `[who] [what to decide, and a note for them]`, if 2.1.337 supports it; Stage 1 checks).
- Body, short, pointing at the tool rather than repeating its brief-writing guidance (the tool's description already has it, `brief.mjs`):
  - The host wants a decision sent to a teammate now. `$ARGUMENTS` says who, what, and anything else they want the teammate to know, if given.
  - Tap In attaches the host's words to the brief as their note (secrets redacted, cut to 280 characters), so use them to write the brief but don't copy them into its fields.
  - Find the decision: from the arguments, else the open decision in the conversation. If there isn't a clear one, ask the host what to send and stop.
  - Call `ask_teammate` once with the brief; the role from the arguments, or whose decision it is.
  - Then tell the host: the result (the brief link, and the sharing line if it started sharing), what it's carrying on with, and that they can stop it (Esc) if they'd rather it waited. Then carry on with any work from before that doesn't depend on the decision; if there's none, stop.
  - If the tool isn't available or says "Not sent", tell the host why; never say it was sent.
- No `allowed-tools`: pre-allowing the tool could let a brief, or a share start, go without the host's prompt.

### The hooks: who asked, and the host's note

The server already takes `source` (`claude` or `host`; `create_decision`, the `ask` action), and only a check constraint reads it, so #10's delivery is unaffected. `brief` is display-only JSON that the server checks only as an object under 40,000 characters, so `brief.host_note` needs no migration and no Edge Function change.

- **UserPromptSubmit** sees `/tap-in:ask-teammate` before the skill runs (#4 finding). It writes `{prompt_id, note}` to a local file (`~/.claude/tap-in/commands/<session_id>.json`, mode 0600), where `note` is the text after the command name, raw (redaction happens before sending, as for every field). Local only; nothing is sent, shared or not (a shared session sends the prompt as its usual step). If the note is over 280 characters, the host is told it will be cut to 280.
- **PreToolUse for `ask_teammate`:** if the event's `prompt_id` matches, the call file gets `source: "host"` and `host_note`. When the call would start sharing and there's a note, the forced prompt's reason adds "Your note goes with it." Old command files are swept with the old call files.
- **`mcp.mjs`** sends `source: "host"` when the call file says so, else `claude`. It cleans the call file's note with `prepareHostNote` (new, `brief.mjs`: redact with the same `textCleaner`, then cut to 280 with `…`; fail closed) and adds it to `fields.brief.host_note`, after `prepareAsk` has built `brief` from the schema's fields.
- **Why the hooks and not a tool argument:** Claude could set or reword an argument. The hook has the host's exact text. Fails safe: if the hook doesn't run, the brief is just marked `claude`, with no note.
- **Known edge:** a prompt queued while a tool runs keeps the running turn's `prompt_id` (#5 finding), so an `ask_teammate` call Claude makes later in that same turn would also be marked `host` and carry the note. Rare, and the note is still the host's own words.

### The brief page: one line, kept small (#50)

- **#50's branch (`feat/visual-pass`) replaces `web/src/pages/brief/Brief.tsx` with `Digest.tsx`,** which also reads the brief through `parseBrief` (`web/src/lib/brief.ts`). #50 doesn't change `brief.ts`.
- So: `parseBrief` gains `hostNote: string | null` (a non-blank string, else null), the note's display is a tiny component in its own file (`web/src/pages/brief/HostNote.tsx`), and `Brief.tsx` gets one line rendering it under "For <who>", before Claude's text.
- **On merge with #50:** `Brief.tsx` is a modify/delete conflict; keep #50's deletion and add the same one line to `Digest.tsx`. Whichever PR merges second does it.
- The label is "From the host". `sessions.host_name` would allow "From Ali", but nothing sets it yet; the component uses it if present.
- The live page's decision entry doesn't show the note (out of scope).

### Why this shape

- **One path for both.** Going through `ask_teammate` reuses #8's consent, redaction, limits, idempotency and links, and #10's answer delivery. A hook that sent a brief by itself couldn't write it; Claude has the context.
- **No change to the server or the database.** `data-model.md` gets the `host_note` brief key and its limit, and one fix: it says the host's `/ask-teammate` sends a null call id, but through the tool it has one, so idempotency applies as for Claude's calls.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Spike on the pinned Claude Code (2.1.337)

- **Goal:** confirm the pieces before building: `$ARGUMENTS` and `argument-hint` in a plugin skill; that a skill with `disable-model-invocation` gets Claude to call the MCP tool; that PreToolUse's `prompt_id` equals the command's UserPromptSubmit `prompt_id`; and that UserPromptSubmit's `prompt` holds the arguments exactly as typed.
- **Changes:** none in the repo. A scratchpad copy of `plugin/` with the draft skill, and a logging hook; `TAP_IN_HOME` in the scratchpad.
- **Verify:**
  - `-p` with `/tap-in:ask-teammate designer: …` and `--allowedTools mcp__plugin_tap-in_tapin__ask_teammate` against a stub server (no network): the arguments arrive, the tool is called, the call is non-blocking;
  - interactive (driven with `expect`): plain `/ask-teammate` from the autocomplete, the `argument-hint` shown, the forced prompt shown when unshared;
  - `prompt_id` on UserPromptSubmit vs PreToolUse in the same turn;
  - UserPromptSubmit's `prompt` for plain and full names, with arguments that have extra spaces, quotes and a colon: what's kept exactly, and whether the plain name arrives as `/tap-in:ask-teammate …`.
- **Results** go into this plan and `docs/claude-code-integration.md`.

**Stage 1 results (Dec 9):** done; everything the plan relies on held. Details are in `docs/claude-code-integration.md` ("`/ask-teammate`: a skill that has Claude call the MCP tool").

- **`$ARGUMENTS`** reaches the skill trimmed, inner spacing kept. **`argument-hint`** shows after the command in the autocomplete.
- **UserPromptSubmit's `prompt`** is `/tap-in:ask-teammate` plus the words exactly as typed, for plain `/ask-teammate` picked with Tab and for the full name. So the hook's note (trimmed) equals what Claude sees.
- **One `prompt_id`** across the command, the `ask_teammate` PreToolUse and PostToolUse, and Stop.
- **Claude called the tool once** from the host-only skill, taking role and name from the arguments, in `-p` and interactive.
- **The forced prompt** showed in auto mode when unshared. In `-p` it can't be answered, so the call is declined and nothing is sent.
- **Not a blocker, but worth knowing:** typing `/ask-tea` and Tab picked a personal `/task-start` skill, so the demo should type the full `/ask-teammate`.
- The draft skill ran as planned, and becomes Stage 2's `SKILL.md` unchanged.

### Stage 2: The plugin: skill, `source` mark, host note

- **Changes:**
  - `plugin/skills/ask-teammate/SKILL.md`;
  - `hook.mjs` (record the command's `prompt_id` and note; mark the call file; the prompt reason), `share.mjs` (the command file helpers and their sweep), `brief.mjs` (`prepareHostNote`), `mcp.mjs` (send `source` and `brief.host_note`).
- **Verify:** the new tests (below) seen failing first, then `npm test -w plugin` on Node 26 and 20, `npm run typecheck`, `npm run lint`, `npm run validate:plugin`.

**Stage 2 results (Dec 9):** done, as planned.

- **`SKILL.md`:** Stage 1's draft, unchanged.
- **`share.mjs`:** `readCommand` and `writeCommand` (now `keepAskCommand`, `hostMarkFor` and `endAskCommand`, after the architecture review) (`commands/<session_id>.json`, 0600, UUID-named only); `sweepCalls` now sweeps day-old command files too; `CallRecord` gains `source` and `host_note`.
- **`hook.mjs`:**
  - UserPromptSubmit on `/tap-in:ask-teammate` keeps `{prompt_id, note}`, the note being the words after the command, trimmed, raw (kept up to 4,000 characters locally at first; the architecture review dropped that cap; redacted and cut only when sent). Over 280, the host is told it will be cut to 280. Shared or not, nothing extra is sent; a shared session sends the prompt step as usual.
  - PreToolUse for `ask_teammate` in that turn (same `prompt_id`) writes `source: "host"` and `host_note` into the call file, and adds "Your note goes with it." to a forced prompt's reason.
- **`brief.mjs`:** `HOST_NOTE_MAX` (280) and `prepareHostNote`: trimmed, redacted, cut with `…`; fail closed.
- **`mcp.mjs`:** sends `source: "host"` and `brief.host_note` only from the call file. A `host_note` or `source` tool argument is dropped, as any field outside the schema.
- **Tests:** 10 new in `hook.test.mjs` (7 failed before the change; the 3 negative cases already passed) and 7 in `mcp.test.mjs` (failed first at import: no `prepareHostNote` yet).
- **Checks:** `npm test -w plugin` 161 pass on Node 26; `npm run typecheck`; `npm run lint`; `npm run validate:plugin` passes (its plugin-directory notes about a licence and icon were there before).
- **Not run: Node 20.** Auto mode refused `npx node@20` (downloading another Node). CI's `plugin-node20` job runs it; nothing here uses a newer Node API.

### Stage 3: The note on the brief page

- **Changes:** `web/src/lib/brief.ts` (`hostNote`), `web/src/pages/brief/HostNote.tsx` (new, a few lines), one line in `Brief.tsx`; tests in `brief.test.ts` and `BriefPage.test.tsx`.
- **Verify:** tests seen failing first; `npm test -w web`, `npm run typecheck`, `npm run lint`, `npm run build`; a seeded brief (`node supabase/tests/seed-brief.mjs`, if it can take a note, else a fake row) checked at phone width in a 390×844 iframe (Chrome min-width finding), screenshot for Ali.

**Stage 3 results (Dec 9):** done, as planned.

- **`brief.ts`:** `parseBrief` reads `host_note` as `hostNote` (a non-blank string, trimmed; anything else is null).
- **`HostNote.tsx` (new, a few lines):** "From <host_name>: <note>", or "From the host: …" without a name; a left rule sets it apart from Claude's text; React text, never HTML.
- **`Brief.tsx`:** one import and one line, under "For <who>". On merging with #50, add the same line to `Digest.tsx` (see "The brief page").
- **`seed-brief.mjs`:** the `full` brief is now `source: "host"` with a `host_note`, since it fills every field.
- **Tests:** 3 in `brief.test.ts` (one new, two expectations gained `hostNote: null`) and 3 in `BriefPage.test.tsx` (the note with the host's name, without it, and none), all seen failing first. A note holding `<b>` renders as text.
- **Checks:** `npm test -w web` 106 pass; `npm run typecheck`; `npm run lint`; `npm run build`.
- **Seen at phone width:** a seeded `full` brief, served from this checkout on port 5174 (#50's server keeps 5173), in a 390×844 iframe: the note sits under "For Maya (data model owner)", before Claude's "why you", and wraps over three lines. Screenshot in the scratchpad (`brief-host-note-390.png`).

### Stage 4: Real session end to end, and docs

- **Goal:** the issue's "done when", with the note.
- **Verify** (local stack; `TAP_IN_HOME` in the scratchpad so the host's real `~/.claude/tap-in` is untouched):
  1. The stack is shared with #50's worktree. This issue needs no migration, so nothing changes in the schema; check what's already running (`supabase status`, `functions serve`, Vite on 5173) before starting anything.
  2. In `claude --plugin-dir plugin`, start a task with an open design decision, then type `/ask-teammate designer: <a note with a fake key in it>`.
  3. Unshared: the forced prompt shows the sharing reason and that the note goes with it; approve.
  4. The host sees the sharing line and the brief link; Claude repeats them, says what it's carrying on with, and carries on.
  5. The `/d/` link opens the brief page with the brief and the "From the host" line, the fake key `[REDACTED]`.
  6. `select source, brief->>'host_note' from decisions` shows `host` and the redacted note.
  7. `/ask-teammate` with no open decision: Claude asks what to send.
  8. `/tap-in:stop-sharing` revokes the links.
- **Docs:**
  - `CLAUDE.md`: status line (#11), the slash command and the note under the MCP server bullet, "`ask_teammate` sends only its schema's fields" plus the host's note, the layout (`skills/ask-teammate/`, `HostNote.tsx`);
  - `docs/data-model.md`: `brief.host_note` and its 280 limit, the `source` and null-call-id lines;
  - `docs/claude-code-integration.md`: Stage 1's findings.

**Stage 4 results (Dec 9):** done; the issue's "done when" holds.

- **Setup:** the shared stack was up with no function server, so `supabase functions serve` ran from this checkout with `TAP_IN_WEB_URL=http://localhost:5174`, and this checkout's web app ran on 5174 (#50's Vite keeps 5173). No migration; nothing reset. `TAP_IN_HOME` in the scratchpad.
- **A real interactive session** (`claude --plugin-dir plugin`, default permission mode, driven with `expect`, on 2.1.337), told not to use any tools for the task itself:
  1. Claude named the open decision (one page or a wizard; the designer's).
  2. `/ask-teammate` + Tab, then `designer: one page or a wizard?  Kerry, mobile drop-off was bad last time. Staging key is <fake key>`.
  3. Unshared, so the prompt was forced, with the sharing reason and "Your note goes with it."; approved.
  4. The host saw the sharing line and the brief link under the call. Claude reported both, said the note goes on the brief redacted, and stopped, as there was no other work.
  5. The row: `source = 'host'`, role `designer`, assignee `Kerry`, Claude's question and options, and `brief.host_note` = the words exactly as typed (inner double space kept), the key `[REDACTED]`.
  6. `/tap-in:stop-sharing`: the session `ended`, its links revoked.
  7. After `/clear`, `/tap-in:ask-teammate` with no words: Claude sent nothing and said there was no open decision (no tool call).
- **The brief page:** a second run left the share on; its `/d/` link at 390×844 showed "From the host: designer: one page or a wizard? … Staging key is [REDACTED]" under "For Kerry (designer)" (screenshot `e2e-brief-390.png` in the scratchpad). That share was then stopped through the function's `stop`, as the hook does.
- **A test-script slip, not a product bug:** the first run's `expect` waited for the prompt's text, which the terminal draws without spaces, so it cancelled the prompt; matching "Do you want to proceed" fixed it. That cancelled call left a call file, swept after a day as designed.
- **Docs:** `CLAUDE.md` (status, the `/ask-teammate` bullet, the note's exception to "only schema fields", the layout), `docs/data-model.md` (`source`, `brief.host_note` and its cut, the null call id line, the issue table), `docs/claude-code-integration.md` (hooks table), `docs/plan.md` (the brief's first item).
- **Bare `/ask-teammate`, rerun on the final code (after the audit fixes, Dec 9):** turn 1 named the open decision, then `/ask-teammate` + Tab + Enter with no words. Claude took the decision from the conversation and the designer as the role; the forced prompt had no "Your note goes with it"; the row is `source = 'host'` with no `host_note`; the command file was gone after Stop; `/tap-in:stop-sharing` ended the session and revoked its links.
- **Left on the shared local stack:** two ended fake sessions from these runs, and Stage 3's seeded `full` brief (live; `node supabase/tests/seed-brief.mjs clean` removes every seeded session, #50's included, so it's left for Ali).

## Tests first

- **Stage 2:**
  - `hook.test.mjs`:
    - `/tap-in:ask-teammate designer:  a "note"` writes the command file with its `prompt_id` and the note exactly as typed, and sends nothing when unshared; with no arguments, no note;
    - a PreToolUse for `ask_teammate` with the same `prompt_id` marks the call file `source: "host"` with the note; a different `prompt_id` gets neither;
    - the forced prompt's reason mentions the note only when there is one;
    - a note over 280 characters tells the host it will be cut;
    - old command files are swept.
  - `mcp.test.mjs`:
    - a call file with `source: "host"` and a note: the `ask` request has `source: "host"` and `brief.host_note`, a fake key `[REDACTED]` and the home folder `~`;
    - a note over 280 characters is cut to 280 with `…`, after redaction;
    - a `host_note` tool argument (or one inside `context`) is never sent;
    - without the mark: `source: "claude"`, no note;
    - redaction throws on the note: nothing sent.
  - `prepareHostNote` tested directly, as `prepareAsk` is.
- **Stage 3:** `parseBrief`'s `hostNote` (string trimmed; blank, missing or not a string gives null); the brief page shows "From the host" with the note as text (a note holding `<b>` renders literally) and shows nothing without one.
- **Stages 1 and 4** are real-session checks. The skill itself is prose; `validate:plugin --strict` checks its frontmatter.

All test data is fake. Keys are built at runtime.

## Manual steps for Ali

None. No migration, no settings, no new secrets. Stage 4 runs a real `claude --plugin-dir plugin` session under the host's own plan, as #8 did.

## Out of scope

- Showing who asked (`source`) on the brief or live page, beyond the note's own label; the note on the live page's decision entry.
- A note on Claude's own `ask_teammate` calls (the permission prompt is yes or no, so the host can't type one there).
- Ideas 2 and 7 of the exploration ("what Claude just did", "decided so far" from answered briefs): their own brief-page issue (Ali, Dec 9).
- Choosing a teammate from a list, or sending to a person (role routing #25, Slack #23).
- Deadlines and fallback (#19).
- A brief written without Claude (e.g. a form the host fills in).

## Open questions

- **A note over 280 characters (Stage 0's one open question): the default was taken, for Ali to confirm.** It's cut to 280 with `…` after redaction, and the host is told when they type it ("Tap In will cut your note to 280 characters for the teammate…"). Refusing would leave Claude with an error it can't fix.

## Pre-PR audit

**Round 1 (Dec 9):** one blocker, fixed; the rest pass.

- **Fixed (blocker): the raw note was cut with a plain slice before redaction.** `askCommand` kept at most 4,000 characters with `.slice`, which can split a key so its tail no longer matches the redactor (the audit reproduced it: a pasted private key redacted away, then a `ghp_` token across the 4,000 mark, sent as 35 of its 36 characters). It now uses `head()` from `redact.mjs`, which cuts back to a line break or space, as `textCleaner` does. New test: a token across the mark never survives in part. Seen failing before the fix.
- **Fixed (nit): the raw note lingered on disk** until a later `ask_teammate` swept it a day later. The command file is now deleted at its turn's Stop (the main agent's, same `prompt_id`). New test, seen failing first.
- **Fixed (nit):** the host's message for a long note said "the first 280 characters", but 279 and `…` are sent; it now says the note is cut to 280.
- **Fixed (drift):** `promptOutput`'s docstring ("the three commands"), CLAUDE.md's layout (`hook.mjs` imports from `brief.mjs` and `redact.mjs`), and `docs/plan.md`'s UserPromptSubmit line.
- **Not acted on:** a server-level "redaction throws on the note" test; `prepareHostNote`'s unit test covers fail closed, and the server can't be made to throw from outside without a test hook.
- **Ali's call, for the PR body:** `hook.mjs` is now about 440 lines, past the ~400 mark.
- **Also from the audit:** plugin tests passed on Node 20 in a `node:20` Docker container (161 then), covering the Stage 2 gap.
- **Checks after the fixes:** plugin tests 163 on Node 26; typecheck; lint; `validate:plugin`.

**Round 2 (Dec 9):** every section passes; nothing blocking.

- **Fixed (drift):** the `AskCommand` comment in `share.mjs` and the Stop row in the integration notes now say the command file is deleted at its turn's Stop.
- **Known edges, accepted (only labels; the brief still goes):**
  - If `/ask-teammate` has no clear decision, Claude asks the host and stops; the host's reply is a new turn, so that brief goes as `claude`, without a note.
  - When Stop delivers answers and the turn carries on, the command file is already gone, so a later `ask_teammate` in that turn isn't marked as the host's.
  - The "note will be cut" message compares the raw length to 280; redaction can move it by a few characters.
  - A denied `ask_teammate` call leaves its call file (with the raw note, 0600) until the day-old sweep, as #8's call files do.
- **Also from the audit:** plugin tests 163 on Node 26 and on Node 20 (Docker); web 106; gitleaks clean over the branch.
- **Ali's call:** the PR body's line on `hook.mjs` at about 440 lines; `/pr-architecture-review`.

**Round 3 (Dec 9):** every section passes; only nits. The loop stops here.

- **Fixed (nit):** `SKILL.md` said the note goes "word for word"; the host reads that in the autocomplete, so it now says secrets are redacted and it's cut to 280 characters.
- **Accepted edge:** an `ask_teammate` call a subagent makes in the `/ask-teammate` turn is marked as the host's, with the note, like a second call in that turn. It still answers the host's request; only labels.
- **Not acted on:** the new `/** @type {any} */` casts in `mcp.test.mjs` follow that file's pattern (reading fields of the recorded request).
- **Already done:** the brief page click-through with a real note (Stage 4, 390×844).

## Architecture review

**`/pr-architecture-review` (Dec 9), one Strong and two Worth exploring findings; two acted on (Ali: "do strong, and the others if you think they should be done"):**

- **Strong, done: the hook's 4,000-character cap on the raw note was redundant.** The note is only sent through `textCleaner`, which already caps raw text with `head()` (16,000) before redacting, so the hook's cap only limited a local, short-lived file, and it was the line behind audit round 1's leak. The hook now keeps the words whole; the round-1 test now checks that a long note is kept whole, and `mcp.test.mjs`'s "cut to 280 after redaction" test still covers what's sent.
- **Worth exploring, done: the command turn's rule was spread over three places in `hook.mjs`.** `share.mjs` now owns it behind `keepAskCommand`, `hostMarkFor` and `endAskCommand`; matching the turn's `prompt_id` lives in one private `commandIn`. `hook.mjs` makes one call in each place. No behaviour change; the existing tests pass unchanged.
- **Worth exploring, not done: `prepareHostNote` repeats `cutBlock`'s two lines.** Reusing it would make the pure, import-free `brief.mjs` depend on `steps.mjs` (and so on `share.mjs` and `redact.mjs`), or move `cutBlock` out of `steps.mjs`, reaching past #11 to save a line.
- **Checks:** plugin tests 163 on Node 26; typecheck; lint; `validate:plugin`.

## Pre-PR audit, after the architecture review

**Round 4 (Dec 9):** one fix; the rest pass (plugin tests 163 on Node 26 and on Node 20; web 106; gitleaks clean).

- **Fixed: the 280-character cut could split an emoji.** `prepareHostNote` cut by UTF-16 units, so an emoji across the cut left a lone surrogate, which the database refuses as JSON (the audit got `400 PGRST102` from `create_decision`). The brief would then fail on every retry, which is the error Claude can't fix that cutting was meant to avoid. The cut now drops a trailing half emoji. New test with an emoji at the cut, seen failing first.
- **Fixed (wording):** the plan's Approach and Stage 2 lines, and a hook test title, still said "word for word" or "the first 280".
- **Pre-existing, outside #11:** `cut` and `cutBlock` in `steps.mjs` cut the same way, so a step cut through an emoji may be refused too. Worth its own issue.
- **Left on the shared local stack by the audit:** one more live seeded `full` brief.

**Round 5 (Dec 9): clean.** Every section passes (plugin tests 163 on Node 26 and on Node 20; web 106; gitleaks clean over 12 commits). One wording fix: Stage 2's results now name the helpers as they are after the architecture review. The loop stops here.

- **Ali's call, for the PR body:** `hook.mjs` is about 436 lines, past the ~400 mark.
