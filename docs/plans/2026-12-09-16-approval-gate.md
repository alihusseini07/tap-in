# Plan — Sync the host's permission prompts to the live page (PermissionRequest)

**Ticket:** [#16 Approve or deny hard-to-undo actions from the page (PreToolUse gate)](https://github.com/alihusseini07/tap-in/issues/16) · **Milestone:** M2 · Live session · **Branch:** `feat/approval-gate`

> While a session is shared, **every permission prompt the host gets in their terminal also shows on the live page**, and the host or a viewer can answer it (Ali, Dec 9: "synced: if it shows up in the host's terminal it shows up in the live session, and vice versa"). Tap In's list of hard-to-undo commands (`git push`, `rm -rf`, a migration…) always causes a prompt, even in auto mode.
>
> A viewer can answer only what the host's permissions would have asked about. Anything the host's settings deny stays denied. The host's own instructions to Claude (for example "don't push") still win: Claude follows them before it calls a tool, and a viewer's note that contradicts them makes Claude ask the host (#14).
>
> If nobody on the page answers within 3 minutes, the page's card closes and the prompt stays with the host.

## Decided with Ali (Dec 9, during planning)

- **Synced prompts.** While sharing, every permission prompt shows in both places. Whoever answers first decides, if Claude Code allows that (Stage 1 checks).
- **What an approval means.** A viewer answers the prompt in the host's place. The host's permission settings still apply: a call they deny never reaches a prompt. Their instructions to Claude still win too. Tap In can't read those instructions, so it relies on Claude following them.
- **Time-out.** After 3 minutes, the prompt is the host's alone.
- **The list.** Tap In's hard-to-undo commands force a prompt even in auto mode.
- **Follow-up (Ali), drafted as #71:** a permissions feature where the host decides what viewers may do from the live session: answer prompts, prompt Claude in the chat, make decisions, and so on.

## Success criteria

1. A gated command waits, is approved or denied from the browser, and falls back to the host's prompt on time-out (the issue's "Done when").
2. While sharing, any permission prompt the host gets also shows on the page, and the host can still answer it in the terminal. Once either side answers, the page shows who answered.
3. Not shared: no prompt is forced, nothing is held and nothing is sent.
4. A viewer can't approve anything the host's settings deny, and an approval adds no permission rules.
5. A viewer's deny reaches Claude with the viewer's name and note, labelled as not from the host. The step closes as "Denied by Maya", not "Didn't finish".
6. The approver sees what they approve: the whole Bash command (redacted), the file's path for edits (never its text), the host for a web fetch, the tool's name for others.
7. A prompt's answer reaches Claude only through that prompt, never again later as a "teammate answered" context.
8. Every wait ends inside the hook's timeout. If Claude Code ever kills the hook, the host's prompt goes ahead; a command never runs because of it.
9. The host can change the list. Claude has no tool to loosen it.

## Approach

### Two hooks

- **PreToolUse (existing, timeout stays 10 s):** while shared, a Bash command on Tap In's list returns `permissionDecision: "ask"`.
  - The reason reads "Tap In: `git push` is on the hard-to-undo list. You or a viewer on the live page can answer."
  - That forces the host's prompt even in auto mode, as `ask_teammate` does (#8).
  - It also notes the call locally (session, tool_use_id, a hash of the input), because PermissionRequest gets no `tool_use_id`.
- **PermissionRequest (new):** it runs "when Claude Code is about to ask you for permission" (hooks docs). It's registered in `hooks.json` with a 240 s timeout. While shared, for any tool, in the main agent and in subagents, it:
  1. matches the prompt to its call from PreToolUse's local note (same session, same input), to get the `tool_use_id`;
  2. creates an approval on the page (`gate`);
  3. polls `gate_result` every 1.5 s, for up to 180 s (its own limit, well inside 240 s);
  4. returns:
     - for a viewer's **Approve:** `decision.behavior: "allow"`. The prompt exists only because the host's settings asked, so this stays within them. No `updatedPermissions` and no `updatedInput`;
     - for a viewer's **Deny:** `decision.behavior: "deny"`, with a `message` naming the viewer and their note, labelled as not from the host. It also closes the step as "Denied by Maya";
     - **on time-out, an unreachable server, or a share that stopped mid-wait:** nothing, so the prompt stays with the host. The page's card closes.
- **If Claude Code kills the hook** (its timeout), the prompt stays with the host (Stage 1). A command never runs because of it.
- **Closing the card when the host answers in the terminal** (Stage 1):
  - **Yes:** the hook keeps running, and the call's PostToolUse fires. PostToolUse closes the card as "The host approved it in their terminal", unless a viewer already answered. The waiting hook sees it closed and exits with nothing. PostToolUse also shows the host the line for a viewer's approval, since PermissionRequest's `systemMessage` isn't shown.
  - **No, or Esc:** the hook gets SIGTERM at once, and no PostToolUse or Stop follows. The hook closes the card itself ("The host stopped it in their terminal") with a short POST, then exits.
  - A card a dead hook left open stops taking answers at its deadline (`answer_decision`).
- **`-p` runs:** a PreToolUse `ask` is declined straight away, and PermissionRequest never fires (Stage 1). So in a shared `-p` run, a command on the list is declined, since nobody can answer its prompt; only prompts from the host's own settings reach the page.

### The list

- **Bash commands only,** matched anywhere in the command, case-insensitive, at word boundaries, with spacing collapsed (`git push` matches `cd web && git  push origin main`).
  - A miss lets a command through without a forced prompt, while a false match only costs a prompt. So the matching leans towards matching.
  - It's best effort, like the guard.
- **Defaults** (a draft for Ali to trim):
  - git: `git push`, `git reset --hard`, `git clean -f`, `git branch -D`;
  - files: `rm -r`, `rm -rf`, `rm -fr`;
  - SQL: `drop table`, `drop database`, `drop schema`, `truncate`;
  - migrations: `supabase db push`, `supabase db reset`, `prisma migrate`, `db:migrate`;
  - publishing: `npm publish`;
  - infrastructure: `terraform apply`, `terraform destroy`, `kubectl delete`;
  - GitHub: `gh pr merge`, `gh release create`, `gh repo delete`.
- **Setting:** `gated_commands` in the plugin's `userConfig`, as comma-separated fragments.
  - Empty means the defaults, which live in code (a `userConfig` default never reaches hooks, #1).
  - `none` turns the list off. Prompts from the host's own settings are still synced.
  - No MCP tool changes it.

### What the page is sent

Everything is built on the laptop from allowed fields, redacted (`textCleaner`), as steps are.

- **Bash:** the question "Run `<command>`?", plus the **whole command** as evidence, cut to 2,000 characters.
  - This is a new allowed field: today a command goes out only as the 180-character summary.
  - CLAUDE.md's list gets one line for it: a command the host is prompted for, redacted, up to 2,000 characters.
- **Write, Edit, MultiEdit, NotebookEdit:** "Edit `src/x.ts`?". The path as steps show it, never the file's text.
- **WebFetch:** the host only. **Other tools:** the step's summary.
- **`brief.why_you`:** "Claude Code is asking the host before this runs", or "It's on this session's hard-to-undo list (matched `git push`)".
- **`brief.undo`:** `hard` for a match on the list.
- If redaction fails closed, nothing is posted and the prompt stays terminal-only.

### Storage: a decision of kind `approval`

Reusing `decisions` gets the card, the panel's flip, Approve/Reject, the header count, Realtime and RLS nearly for free.

- **New migration** (`supabase migration new approval_gate`):
  - **`decisions.kind`:** `choice` (default, every existing row) or `approval`.
  - **`decisions.closed_reason`:** for an approval that closed without a viewer's answer, `timeout` or `terminal` (the host answered in their terminal).
  - **`create_approval(p_claude_session_id, p_tool_use_id, p_question, p_brief, p_wait)`:**
    - for a live session only, an `approval` decision with no options (only `approve` and `reject` answer it), `blocking = true`, `deadline = now() + p_wait`. No `/d/` link: viewers see it through the session they joined;
    - idempotent on the call id, which is required; the wait must be 10 s to 10 min.
  - **`approval_result(p_claude_session_id, p_tool_use_id, p_close, p_duration_ms)`** (the last added in audit round 2):
    - returns `status`, `answer`, `note`, `answered_by` and `closed_reason`;
    - `p_close` closes it if no viewer answered: `timeout` (`cancelled`, `timeout`: the card closes, and the prompt is the host's), `ran` (`answered`, `approve`, `terminal`: the host approved in the terminal) or `stopped` (`cancelled`, `terminal`: the host said no or pressed Esc). `ran` and `stopped` also apply after a time-out, since the host may still answer then;
    - one statement each, so a viewer's last-second answer either wins (and is returned) or is refused, never lost.
    - It sets `delivered_at` when it returns a viewer's answer.
  - **`claim_answers`** (create or replace) skips approvals (criterion 7).
  - **`answer_decision`** (create or replace) refuses an approval past its deadline (`P0001`), so a card left open by a killed hook can't be answered.
  - Server-only grants, pgTAP, `npm run db:types`, `docs/data-model.md`.
- **Edge Function:** `gate` (create) and `gate_result` (poll, or close with `close`). Both return `{live: false}` once the session isn't live.

### The plugin

- A new `plugin/scripts/gate.mjs` holds the list matching, the brief, the call notes and the wait loop.
  - `hook.mjs` gets the PreToolUse `ask`, a PermissionRequest branch, the closes in PostToolUse and PostToolUseFailure, and a SIGTERM handler that closes the card.
  - `steps.mjs` and `hook.test.mjs` aren't edited, to stay clear of #57. Tests go in a new `plugin/test/gate.test.mjs`.
- The guard still runs first on PreToolUse. A call it denies never reaches a prompt.
- Viewer text (name, note) goes through the same control-character stripping as answers and steers (`answers.mjs`).
- **For #17:** the wait loop is written once, so #17's question cards can reuse it.

### The page

The issue's #50 note applies: a card in the chat and in the panel's flip, the panel's Approve and Reject buttons, and a place in the "Decisions" count. All through `/clean-ui build`, one change at a time, with light and dark screenshots.

- **Card:** "Approval needed" instead of "Decision for …", and the question with the command in code. While open: "Claude is waiting. Answer by 3:05 PM, or it stays with the host."
- **Closed** (planned wording; what shipped is in the Stage 4 notes):
  - "Approved by Maya" or "Denied by Maya";
  - "The host answered in their terminal";
  - "Nobody answered here in time. It's with the host";
  - "Didn't run".
- **Panel:** the digest shows the whole command (evidence, open), and "Hard to undo" for list matches. The controls show Approve and Reject, which is what a decision with no options already gets.
- **Count:** an approval past its deadline doesn't count as open.
- **Seed:** `node supabase/tests/seed-brief.mjs approvals` posts a waiting approval (and one of each closed kind). `approve` and `reject` answer the newest one as the fake viewer Noor, so the plugin can be tested from a terminal before the UI is done.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Spike (no product code)

- **Goal:** find out whether Claude Code lets the host and a hook answer one prompt at the same time, before building on it.
- **Changes:** a throwaway plugin in the scratchpad, on the pinned CLI. Runs in `-p` and interactively (driven with `expect`), in default and auto modes. Findings go in `docs/claude-code-integration.md`; this plan changes if they change it.
- **Checks:**
  1. **Is the prompt on screen while PermissionRequest runs** (a 30 s sleep), and can the host answer it then? If they do, what happens to the hook: killed (which signal), or left running with its output ignored?
  2. A plugin PermissionRequest `timeout` above 10 s holds. `claude plugin validate --strict` accepts the event on the pinned CLI.
  3. PreToolUse `ask` in auto mode leads to PermissionRequest.
  4. PermissionRequest's input: `tool_use_id`, `prompt_id`, `agent_id`, `permission_suggestions`. Does it fire for subagents' calls and for parallel calls?
  5. `allow` runs the call. `deny`'s `message` reaches Claude. No output leaves the prompt with the host.
  6. In `-p` (nobody can answer), whether a hook's `allow` still runs the call.
  7. Which events follow a host's deny or an Esc.
- **Verify:** a findings table in the integration doc; nothing in `plugin/` changes. If check 1 fails, stop and bring Ali the options above.

**Stage 1 results (Dec 9, pinned 2.1.337):** done. The full table is in `docs/claude-code-integration.md`, "Synced permission prompts".
- **Syncing works:** the host's prompt is on screen while the PermissionRequest hook runs, and either side can answer first.
- **The host's Yes** leaves the hook running. **No or Esc** sends it SIGTERM, with no PostToolUse or Stop after.
- **The hook's answers:** `allow` closes the prompt, and `deny`'s message reaches both Claude and the host. Past its timeout, the hook is killed and the prompt stays.
- **In auto mode,** a PreToolUse `ask` leads to PermissionRequest. **In `-p`** it's declined without one.
- **No `tool_use_id`,** but prompts come one at a time, so the call note from PreToolUse matches. Subagents fire it too, with `agent_id`.
- **Plan changes:** the card closes on SIGTERM rather than at Stop (Esc fires no Stop), and the host's line for an approval comes from PostToolUse. Both are in "Two hooks" above.

### Stage 2: Server

- **Goal:** approvals can be created, answered, polled and closed; approvals never leak into `claim_answers`.
- **Changes:** the migration, the Edge Function's `gate` and `gate_result`, pgTAP (`supabase/tests/database/approvals.test.sql`), `npm run db:types`, `docs/data-model.md`.
- **Verify:**
  - `supabase db reset`, `supabase test db`, `npm run typecheck:functions`;
  - pgTAP covers: live only, idempotent, approve and reject, refused past the deadline, each close against a late answer, `claim_answers` skips approvals, and browsers can't call the server functions.

**Stage 2 results (Dec 9):** done.
- **Migration** `20261210013402_approval_gate.sql`: `decisions.kind` and `closed_reason`, `create_approval`, `approval_result`, and `claim_answers` and `answer_decision` replaced as planned. Both new functions are server-only.
- **Edge Function:** `gate` and `gate_result` added.
- **Docs and types:** `docs/data-model.md` updated, `npm run db:types` regenerated.
- **Checks:** `supabase db reset` then `supabase test db` passed: 360 tests, 43 of them new in `approvals.test.sql`, which failed before the migration. `deno check` passed (Docker, Deno 2.1.4). A `curl` smoke test of both actions on the local function covered create, repeat, poll, an unknown call, the time-out close, a bad close, and the live-false reply after a stop.
- **Web:** typecheck and tests pass, after adding `kind` and `closed_reason` to three test fixtures.
- **Deviations:**
  - No `/d/` link for approvals, as nothing uses one.
  - The host's answer is recorded in a new `closed_reason` column (`terminal`, `timeout`), so the page can word who answered.
  - The plan's `didnt_run` close is named `stopped`.

### Stage 3: Plugin

- **Goal:** in a real shared session, prompts show as approvals. `seed-brief.mjs approve|reject` answers them, the host can answer in the terminal, and on time-out the prompt stays with the host.
- **Changes:** `gate.mjs`, the `hook.mjs` wiring, `hooks.json` (PermissionRequest), `userConfig.gated_commands`, the seed's `approval`/`approve`/`reject`, `plugin/test/gate.test.mjs`. Docs: `docs/claude-code-integration.md`, and CLAUDE.md's key behaviours and allowed fields.
- **Verify:**
  - `npm test`, `npm run typecheck`, `npm run validate:plugin`, the Node 20 tests;
  - **Tests:**
    - matching: fragments, spacing, word boundaries, `none`, defaults;
    - not shared means no `ask` and no request;
    - a list match asks even in auto mode;
    - approve, deny, time-out, server down mid-wait, `live: false` mid-wait;
    - the hook always answers before its timeout;
    - only allowed fields are sent: the command is redacted (a fake key in it never leaves), and an Edit sends its path only;
    - the call note matches the right call;
    - PostToolUse and SIGTERM close open cards;
    - a subagent's prompt syncs too.
  - **End to end:** `claude --plugin-dir plugin` on the local stack, with a gated `git push` to a scratch repo: viewer approve, viewer deny, host answers first, time-out (with a short wait set for the test).

**Stage 3 results (Dec 9):** done.
- **Built:**
  - `plugin/scripts/gate.mjs`;
  - `hook.mjs` wiring (`gateStep`, and the PermissionRequest branch);
  - the PermissionRequest hook in `hooks.json` (timeout 240);
  - `userConfig.gated_commands`;
  - the seed's `approvals`, `approve` and `reject`;
  - `plugin/test/gate.test.mjs` (22 tests).
- **The tests:** 13 of them failed against the committed hook (run with `TAP_IN_HOOK_UNDER_TEST`). The other 9 are list unit tests, or "steps aside" cases where the old hook's silence looks the same. `npm test` (234 plugin, 166 web), `npm run typecheck`, `npm run lint` and `npm run validate:plugin` pass. Node 20 isn't installed here, so CI's `plugin-node20` job is the check for that.
- **End to end:** `claude --plugin-dir plugin`, auto mode, local stack, a shared session, `git push` to a scratch repo with a local remote. Viewer approve, viewer deny, the host's Yes, and time-out all behaved as planned; details are in `docs/claude-code-integration.md`.
- **One more spike check:** a host deny rule beats a hook's `ask`. No prompt shows, PermissionRequest doesn't fire, and the call is denied (criterion 4).
- **Deviations:**
  - **Some prompts stay terminal-only:** Tap In's own tools (`ask_teammate`, `set_ask_prompt`), ExitPlanMode and AskUserQuestion. A viewer answering them would make the host's own choices about briefs and sharing (#8, #14), approve the host's plan, or do #17's job.
  - **Test-only settings:** `TAP_IN_GATE_WAIT_MS` and `TAP_IN_GATE_POLL_MS`, like `TAP_IN_HOME`.
  - **Shared helpers:** `share.mjs` now exports `writePrivate`. `answers.mjs` exports its viewer-text cleaners as `viewerText` and `viewerName` (renamed from `field` and `name`).
  - **The host's line:** for a viewer's approval it comes from PostToolUse ("Tap In: Noor approved this from the live page."), since PermissionRequest's `systemMessage` isn't shown.

### Stage 4: The page

- **Goal:** the issue's "Done when", from the browser.
- **Changes:** `DecisionItem`, `brief.ts` (wording and the open count), `Digest` and `DecisionControls` only if needed, Vitest. Each visual change goes through `/clean-ui build`, one at a time, with screenshots for Ali; then `/clean-ui review`.
- **Verify:**
  - `npm test`, lint, build;
  - a real session where a gated command is approved, then denied, from the page, one is answered in the terminal, and one times out;
  - desktop and phone width (390 × 844 iframe);
  - a "see it yourself" walkthrough with seeded links.

**Stage 4, build (Dec 9):** done; `/clean-ui review` waits for Ali (his call, Dec 9: stop before the review).
- **`brief.ts`:**
  - `awaitingAnswer`: open, and for an approval, before its deadline;
  - approval status lines: "Claude is waiting. Answer by …, or it stays with the host.", "Approved by …", "Denied by …", "The host approved it in their terminal.", "The host stopped it in their terminal.", "Nobody answered here in time. It's with the host.";
  - `answerLabel` says "Deny" for an approval;
  - `decisionOrder` treats an approval past its deadline as closed.
- **Card (`DecisionItem`):** "Approval needed" while it waits, "Approval" once closed.
- **Panel:** its header says "Approval", the question's eyebrow is "The host's Claude Code is asking", and the command's evidence is open.
- **Controls:** "Approve or deny", with Approve and Deny buttons, and no buttons once the deadline passes. The line under Send reads "Answers are final: Claude Code acts on it right away."
- **Elsewhere:**
  - The "Decisions" count leaves out an expired approval (`useNow` in `SessionPage`).
  - Screen readers hear "Approval needed: …".
  - The "why" line renders code spans, so `git push` shows as code.
- **Tests:** 9 new Vitest tests (7 in `brief.test.ts`, 2 component tests). The component tests failed without the component changes. `npm test` (175 web at the time; 176 after later changes), typecheck and lint pass.
- **Rendered:** checked at desktop width in light and dark with `seed-brief.mjs approvals`. Phone width waits for the review.
- **Ali's input (Dec 9):**
  - **Closed approvals** are now quiet outlined rows, about an action row's height: a shield icon, the question, then the status. Open ones stay full cards, to draw attention.
  - **The tray:** picking Approve or Deny grows it smoothly (0.25 s, instant under reduced motion) to fit the buttons and the note form, still capped at the tray's limit (40% of the panel on phones, 60% on desktop), instead of squeezing the form into the short tray. The first version grew it to the full cap, which Ali found too tall.
  - **Clicking a closed approval** now folds out a short view in place (`ClosedApproval.tsx`), rather than opening the panel. It shows the viewer's note, the command, and an "Open in panel" button for the whole of it.
  - **The panel shows no approve-or-deny tray** for an approval that's closed: there's nothing left to choose, and its status line says how it went.
  - **The seed's waiting approval** lasts 30 minutes rather than the plugin's 3, so a walkthrough link still has one to answer.

**Pre-PR audit, round 1 (Dec 9):** no invariant failed. Fixed: merged `origin/main` (#57; CLAUDE.md's Status line kept both clauses; 244 plugin and 176 web tests pass on the merged tree); updated `docs/plan.md` (the gate's lines, and the #16 decisions); CLAUDE.md now names `ClosedApproval` and `awaitingAnswer`, and words the fail-closed rule accurately (an Edit's card goes without event values; a Bash prompt isn't posted). Left for Ali: four files over 400 lines, to explain in the PR (final counts: `gate.test.mjs` 506, `seed-brief.mjs` 405, `hook.mjs` 485; `gate.mjs` went to 388 after the architecture review).

**Pre-PR audit, round 2 (Dec 9):** it found one bug, now fixed. When the host answered Yes in the terminal, the command ran while the card stayed open, and a viewer answering in that window was recorded wrongly. A Deny left "Denied by Noor" on a command that ran (the note was deleted, so no `ran` close followed). An Approve credited Noor.
- **The fix:** a viewer's answer keeps the note. PostToolUse's `ran` sends `duration_ms`, and `approval_result` lets `ran` override a viewer's answer given after the call started. The migration was edited in place, since it hasn't left the branch.
- **"Approved by" line:** the host is told a viewer approved only when the server's reply says the viewer's answer stands.
- **Tests added:** pgTAP for both orders (362 checks); a plugin test for the host-first race; and an `approvalFor` fail-closed test (246 plugin tests). The race test and the updated approve test failed against the previous hook.
- **CLAUDE.md:** line 14 now says viewers answer the host's permission prompts.

**Pre-PR audit, round 3 (Dec 9):** it found a narrower race: a viewer's Deny just before the host's Yes, inside a poll's 1.5 s gap, still stood on a call that ran.
- **The fix:** `ran` now overrides any viewer's deny, whatever the timing, since a call that ran wasn't denied. An approve still stands only if it came before the call started. The migration was edited in place again, with a pgTAP case (363 checks).
- **Checked end to end:** in a shared session, `sleep 8 && git push origin main` prompted. The host pressed Yes, and `seed-brief.mjs reject` denied it as Noor while it ran. The push reached the remote, the card ended `answered`/`approve`/`terminal`, and the step ended `done`.
- **The plan's title** now names the PermissionRequest design.

**Pre-PR audit, round 4 (Dec 9):** nothing blocked. Fixed its one optional nit: the SIGTERM close is now set before the card is made. Before, the host pressing No or Esc while the `gate` request was out (up to 3 s) left the card open until its deadline. A test with a slow `gate` reply checks it, and failed against the previous hook. Left for Ali: the file sizes, to explain in the PR.

**Pre-PR audit, round 5 (Dec 9), the last allowed:** it found that the host-facing sharing messages still said viewers can only "watch and steer". Since #16, they can also answer the host's permission prompts, and CLAUDE.md requires the message to say what sharing means. All four now say so: `/collaborate`'s result (`share.mjs`), the forced prompt before `ask_teammate` starts sharing (`hook.mjs`), its reply (`mcp.mjs`) and its description (`brief.mjs`). So does the collaborate skill's description, with `hook.test.mjs` updated to match. Also fixed: `docs/data-model.md`'s sentence on `ran` and a viewer's deny, and this plan's stale details. This round's fixes weren't audited again, since the loop stops at 5 rounds; the tests and checks pass. Ali then chose the wording (Dec 9): viewers can "approve or deny actions Claude asks you about".

**`/pr-architecture-review` (Dec 9):** I fixed both Strong findings, and the Worth exploring one too (Ali's call: "do it if worth it").
- **Seed script:** `seed-brief.mjs` now has `newSession`, `newestLiveSession` and `webUrl`, where `seed`/`seedApprovals` and `steer`/`answerApproval` each repeated the same queries. Every seed command was re-run.
- **Edge Function:** one `notLive` check in the Edge Function serves both `event` and `gate_result`. A smoke test against the local function gave `{"live": false}` for both when the session isn't shared, 404 for an unknown approval on a live session, and `{}` for a live Stop with no reply.
- **Per-call files:** `share.mjs`'s `callFiles(folder)` is now the one store for them: ask_teammate's `calls/` and #16's `prompts/`. It keeps the file-safety rule, and its sweep takes each folder's own maximum age (24 h and 1 h). `gate.mjs` dropped its copy and is now 388 lines, so it no longer needs explaining in the PR. `writePrivate` is private again.
- **Not done:** the Speculative `ClosedApproval` and `StepGroup` row, since a shared fold row's props would be about as large as the markup they'd hide.

**Stage 4, `/clean-ui review` (Dec 9):** I ran it at Ali's signal and chose the fixes (his call).
- **How it was checked:** rendered at desktop width in light and dark, and at phone width in a 390 × 844 same-origin iframe. The chat and the panel had no sideways scroll (`scrollWidth` 388 = `clientWidth`), and long statuses wrapped.
- **Passes:** global `:focus-visible` rings on the new buttons; names and `aria-expanded` on the fold-out; words beside every status dot; reduced motion on both new animations; curly quotes.
- **Fixed:**
  1. **Announcements:** screen readers now hear when an approval closes with no viewer's answer: the host's terminal, or time running out (accessibility, severity 2; `useAnnouncements`, test added and seen failing).
  2. **Tap target:** a closed approval's row is 44 px tall on phones (baseline and accessibility, severity 1).
- **Follow-ups, not fixed:**
  - **Countdown (ux-heuristics, severity 2):** "Answer by 9:56 PM" is coarse for a 3-minute window; "2 min left" would be clearer. Ali saw and accepted the current wording, so it's his call.
  - **Phone tray (ux-heuristics, severity 1):** on a phone, tapping Approve scrolls Approve and Deny out of the short tray. "Send: Approve" still names the choice. A decision's options tray does the same today.
  - **Time-out while typing (ux-heuristics, severity 1):** if an approval times out while a viewer is writing a note, the tray disappears. The status line says why.

## Tests first

- **Stage 2:** pgTAP for each function's rules, seen failing before the migration.
- **Stage 3:** `gate.test.mjs`. Matching, the brief's fields and the call notes first; then the hook paths against a fake server.
- **Stage 4:** Vitest for the approval wording and the open count, before the components change.

## Manual steps for Ali

None to build it; the local stack is enough. Stage 4 ends with a walkthrough Ali can follow in his own browser and terminal.

## Out of scope

- **The permissions feature** (Ali's follow-up, #71): the host choosing what viewers may do.
- #17 (Claude's questions from the page): it reuses this wait, but is its own issue.
- #18 (Stop waiting when blocked) and #19 (decision deadlines with a provisional fallback). An approval's deadline only closes the page's card.
- Forcing prompts for tools other than Bash. Their prompts from the host's own settings are still synced.
- Telling viewers outside the page (Slack, #23).

## Risks and assumptions

- **The whole design rests on Stage 1, check 1.** The docs don't say whether the terminal prompt shows while a PermissionRequest hook runs. One line, for desktop and VS Code sessions, suggests the two race ("If you or a PermissionRequest hook answer sooner…"). If they don't, Ali picks a fallback before Stage 2.
- **No `tool_use_id` in PermissionRequest.** The match by session and input hash could be fooled by two identical calls at once. Then either card answers either prompt, which is harmless: they're the same command.
- **`-p` runs:** a call that would prompt is denied unless a PermissionRequest hook allows it. So in a shared `-p` run, a viewer can approve what nobody else could answer. That's still within the host's settings, which asked.
- **Polling** costs about 120 small requests per 3-minute prompt. Fine for the demo.
- **Claude could loosen the list** by editing Claude Code's settings file, where `userConfig` values live. The guard doesn't cover that file. Best effort, as with the guard; flag it if Ali wants it covered.
- **#57 runs in parallel** (`steps.mjs`, `hook.test.mjs`, CLAUDE.md). This issue stays out of the first two; CLAUDE.md will need a small merge.
- **End-to-end checks** can't `curl` the local function from a session with the plugin loaded (the guard), so the seed script plays the viewer.

## Open questions

- None open. Ali's answers (Dec 9) are under "Decided with Ali". Ali can trim the default list above.
