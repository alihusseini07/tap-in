# Plan — Answer Claude's multiple-choice questions (AskUserQuestion) from the page

**Ticket:** [#17 Answer Claude's multiple-choice questions (AskUserQuestion) from the page](https://github.com/alihusseini07/tap-in/issues/17) · **Milestone:** M2 · Live session · **Branch:** `feat/answer-questions`

> While a session is shared, when Claude asks the host a multiple-choice question (`AskUserQuestion`), the question also shows on the live page: as a card in the chat and in the decision panel's flip, counted in "Decisions". A viewer taps an option and confirms, and Claude gets the answer, labelled as that viewer's, not the host's. If nobody on the page answers in time, the normal terminal prompt is the host's. It builds on #16's synced permission prompts: the same kind of card, wait loop and server calls.

## Success criteria

1. A question answered in the browser reaches Claude (the issue's "Done when").
2. If nobody answers in time, no answer is returned and the normal terminal prompt appears for the host (the issue's "Done when").
3. Claude is told who answered: a named viewer on Tap In's page, not the host. The host sees a line saying so.
4. Not shared: nothing is sent, nothing waits, and the question is the host's as today.
5. What the page gets is built on the laptop from allowed fields, redacted: each question, its header, and its options' labels and descriptions. If redaction fails, or the redacted options can't be told apart, or a field is over a limit, nothing is posted and the question stays terminal-only.
6. If the host answers in their terminal first, the card closes as "The host answered in their terminal", and a viewer can no longer answer it.
7. A question's answer reaches Claude only through its own call, never later as a "teammate answered" context (`claim_answers`).
8. Every wait ends inside its hook's timeout. If Claude Code kills the hook, the host's prompt goes ahead.

## Approach

### Which hook waits: PermissionRequest (Stage 1)

The issue says PreToolUse, which the docs support (`permissionDecision: "allow"` plus `updatedInput` with `answers`). The spike found PermissionRequest is better, and Ali agreed before the run to take it if it worked (Dec 10, `/let-go`):

- **PreToolUse runs before the question is shown.** While it waits, the host sees only "running PreToolUse hook", never the question. In a shared session with nobody on the page, every question would stall the host for the whole wait.
- **PermissionRequest fires with the question on screen,** in auto and default modes, and its `allow` with `updatedInput.answers` answers it. So the host and the page can both answer at once, as for approvals (#16). The host answering first leaves the hook running; Esc sends it SIGTERM.

So the plugin reuses #16's PermissionRequest hook and its call notes. `AskUserQuestion` leaves `NOT_SYNCED` and gets its own branch.

### What the page is sent (a new allowed field)

Today `AskUserQuestion` sends only "Asking the host a question" (pinned by `hook.test.mjs`); its input is tool input, which CLAUDE.md says is never sent. This adds one allowed field, built on the laptop:

- for each question: the question text, the header, and each option's label and description, redacted with `textCleaner`;
- the step's summary stays as it is.

CLAUDE.md's allowed list gets a line for it, like #16's for the whole Bash command.

**Fail closed** (the question stays terminal-only) if redaction throws, two options' labels match after redaction, or a field is over a `decisions` limit (question 500 characters, label 200, five options).

### Answers are mapped back by position

`answers` is keyed by the original question text, and its values are the original labels. The page only ever has redacted text. So the hook keeps the original input locally and maps the viewer's pick back by position (question n, option k), then sends Claude Code the original text. The page's labels are never trusted as the answer.

### All of a call's questions, or none (Stage 1)

Claude Code takes answers for only some of a call's questions, and the rest are simply missing from Claude's result; they aren't asked in the terminal. So the hook answers only once every card of the call has a viewer's answer. If time runs out first, it answers nothing, and the host answers all of them in the terminal.

### Storage: a decision of kind `question`

As in #16, reusing `decisions` gets the card, the panel, option rows with tap-then-confirm, the count, Realtime and RLS.

- **New migration** (`supabase migration new answer_questions`):
  - `decisions.kind` gains `question`;
  - `create_question(…)`: live sessions only, open, blocking, with options and `deadline = now() + wait`, idempotent on the call. No `/d/` link;
  - `question_result(…)`: poll, or close with `timeout`, `terminal` (the host answered) or `stopped` (Esc). A close never overrides a viewer's answer that came first, except for the host-first race below. Returning a viewer's answer marks it delivered;
  - answering a question: one of its option labels, or for multi-select a list of them (Ali, Dec 10), and nothing past its deadline. `approve` and `reject` are refused;
  - `claim_answers` already takes only `choice` decisions; a test pins that questions stay out.
- **A call with 2–4 questions is 2–4 decisions** (Ali, Dec 10), tied together by two new columns, `call_id` and `part` (Stage 2).
- **Edge Function:** `question` and `question_result` actions, beside `gate` and `gate_result`.
- pgTAP, `npm run db:types`, `docs/data-model.md`.

### The plugin

- **A new module, `plugin/scripts/question.mjs`,** with its own test file. It holds building the questions, the local copy of the original input, mapping the answer back, and the hook's answer.
- **#16's wait loop is moved out of `gate.mjs`, not copied** (`hook.mjs` is at 485 lines, `gate.mjs` at 388). It covers: create, poll every 1.5 s, stop on `live: false`, give up after 10 failed polls, and close on time-out, unless a viewer just answered. Approvals and questions both use it.
- **The answer:**
  - `allow` with `updatedInput`, which is the original `questions` plus `answers`;
  - Claude is told the answer came from a named viewer on Tap In's live page, not the host, through the call's PostToolUse `additionalContext` (Stage 1: it reaches Claude);
  - the host gets a line saying so, from the same hook's `systemMessage` (PermissionRequest's isn't shown, #16).
- **The host answers first:** PostToolUse closes the cards as `terminal`, and a viewer's answer that Claude didn't get doesn't stand. The hook notes locally what it answered, so PostToolUse can tell: if `tool_response.answers` differ from it, the host's answer won.
  - PostToolUse's `tool_response.answers` holds the host's picks (Stage 1), so the cards can show them ("The host picked One-step"), but only picks that are one of the options' labels, redacted as the labels were. Free text from the host is never sent.
- **The host's Esc** sends the hook SIGTERM (Stage 1): it closes the cards itself, as #16 does.
- **The hook's timeout** goes from 240 s to 360 s, for the 5-minute wait. Approvals keep their own 3-minute limit.
- **Sharing messages:** the four places that say what viewers can do (`share.mjs`, `hook.mjs`, `mcp.mjs` and `brief.mjs`, plus the collaborate skill's description and their tests) add "answer Claude's questions". #16's last audit round caught this late.
- **Seed:** `seed-brief.mjs questions` seeds a session with a waiting question and closed ones, and `seed-brief.mjs answer "<label>"` answers the newest live question as Noor. The guard blocks `curl` to the local function from a session with the plugin loaded, so the seed plays the viewer end to end.

### The page

As in the issue's #50 note: a card in the chat and in the panel's flip; the panel's option rows and tap-then-confirm (`DecisionControls`); a place in the "Decisions" count. Each visible change goes through `/clean-ui build`, one at a time, with light and dark screenshots for Ali, then `/clean-ui review`.

- **The `kind === 'approval'` checks are generalised** where a question behaves the same: the deadline (`awaitingAnswer`, `decisionOrder`, the count), the closed row and the status lines.
- **Wording (draft):**
  - the card says "Claude's question" while it waits;
  - the panel's eyebrow says "The host's Claude Code is asking";
  - status lines: "Claude is waiting. Answer by 3:05 PM, or it goes to the host.", "Answered by Noor: One-step", "The host answered in their terminal.", "Nobody answered here in time. It's with the host.";
  - the options keep their descriptions.
- A closed question is a quiet row, like a closed approval. Whether it reuses `ClosedApproval`'s fold-out is decided at build time, with Ali.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Spike (no product code)

- **Goal:** find which hook can answer `AskUserQuestion` while sharing, and what Claude Code accepts as an answer, before building on it.
- **Changes:** a throwaway plugin in the scratchpad, on the pinned CLI (2.1.337), driven interactively with `expect` (and `-p` where it applies), as #16's spike was. Findings go in `docs/claude-code-integration.md`'s "Answering Claude's questions" section; this plan changes if they change it.
- **Checks:**
  1. **PermissionRequest:** does it fire for `AskUserQuestion`, with the question on screen while the hook runs? Does `allow` with `updatedInput.answers` answer it? If the host answers first, is the hook left running (like Yes) or sent SIGTERM? What does Esc do? Is it the same in auto mode?
  2. **PreToolUse:** confirm that `allow` with `updatedInput` answers it. While the hook waits, what does the host see? Can a second PreToolUse entry with matcher `AskUserQuestion` and a longer timeout sit beside the general one? How do the two run together (both run; the script would need a distinct argument so the step isn't posted twice)? What does Esc do during the wait?
  3. **Answer shapes:** a multi-question call with answers for only some questions (is the rest asked in the terminal, or is it refused?); the multi-select format (labels joined with ", "); a value that isn't one of the labels (free text, "Other").
  4. **Telling Claude:** does `additionalContext` from the answering hook, or from the call's PostToolUse, reach Claude? Is a `systemMessage` shown to the host?
  5. **PostToolUse's `tool_response`** for `AskUserQuestion`: does it hold the host's picks?
  6. **A 5-minute wait** (Ali, Dec 10): a plugin PermissionRequest `timeout` of about 360 s holds, alone or as an `AskUserQuestion` matcher next to the general entry.
  7. **Where it can be called:** does a subagent ever call it (with `agent_id`)? Is it offered in `-p`?
- **Verify:** a findings table in the integration doc; nothing in `plugin/` changes. Then Ali picks the hook.

**Stage 1 results (Dec 10, pinned 2.1.337):** done. The full table is in `docs/claude-code-integration.md`, "Answering Claude's questions".
- **PermissionRequest works:** it fires for `AskUserQuestion` with the question on screen, in auto and default modes. Its `allow` with `updatedInput.answers` answers it ("Allowed by PermissionRequest hook").
- **The host first:** answering in the terminal leaves the hook running, and its later answer is ignored. Esc sends it SIGTERM, with no PostToolUse or Stop after. Both are the same as #16.
- **PreToolUse hides the question:** while it waits, the host sees only "running PreToolUse hook". So the hook is PermissionRequest, as agreed before the run.
- **Partial answers:** accepted as they are, and the missing questions are dropped, not asked in the terminal. So the hook answers all of a call's questions, or none.
- **Answer formats:** multi-select is labels joined with ", ". PostToolUse's `tool_response.answers` holds whatever Claude got, so the host's picks are there too.
- **Telling Claude and the host:** PostToolUse's `additionalContext` reaches Claude, and its `systemMessage` shows to the host.
- **The 5-minute wait:** a 360 s plugin timeout holds; the hook answered after 320 s.
- **Where it's called:** not in `-p`, where the tool isn't offered, and not in subagents, which don't have it. Only the main agent asks.
- **Plan changes:** PermissionRequest, not PreToolUse; all or nothing; the host's picks from `tool_response`. They're in "Approach" above. Not tested: free text ("Other"), now out of scope (Ali, Dec 10).

### Stage 2: Server

- **Goal:** questions can be created, answered from the page, polled and closed; they never reach `claim_answers`.
- **Changes:** the migration, the Edge Function's `question` and `question_result`, pgTAP (`supabase/tests/database/questions.test.sql`), `npm run db:types`, `docs/data-model.md`.
- **Verify:** `supabase db reset`, `supabase test db`, `npm run typecheck:functions` (Docker form). pgTAP covers:
  - live sessions only;
  - idempotent per call;
  - an option label is accepted, while `approve`, `reject` and anything else are refused;
  - refused past the deadline;
  - each close against a late answer, and the host-first race;
  - `claim_answers` skips questions;
  - browsers can't call the server functions.

  The tests are seen failing before the migration.

**Stage 2 results (Dec 10):** done.
- **Migration** `20261210144616_answer_questions.sql`:
  - `decisions` gains `kind = 'question'`, plus `call_id`, `part`, `multi_select` and `picks`;
  - new functions: `create_questions` and `question_result`, both server-only, and `answer_question` for browsers;
  - `answer_decision` now refuses a question.
- **Edge Function:** `question` and `question_result` added.
- **Docs and types:** `docs/data-model.md` updated, `npm run db:types` regenerated, and four new fields added to three web test fixtures.
- **Checks:**
  - pgTAP: `supabase db reset` then `supabase test db` passed 427 tests. The 64 new ones in `questions.test.sql` failed before the migration.
  - `deno check` passed (Docker, Deno 2.1.4).
  - A `curl` smoke test of both actions on the local function passed. It covered create, repeat, bad input, poll, an unknown call, a bad close, the time-out and terminal closes, and the live-false reply after a stop.
  - Web: typecheck and its 176 tests pass.
- **Deviations:**
  - **`call_id` and `part` columns,** not `<call id>:<n>` in `tool_use_id`. A call's rows are found without pattern matching (`_` is a `LIKE` wildcard in `toolu_…` ids), and `tool_use_id` stays the prompted call's id for the other kinds.
  - **A new browser function, `answer_question`,** that takes a list of picks for multi-select. `answer_decision` keeps its one-label signature and refuses questions.
  - **`decisions.answer` now holds up to 1,100 characters,** since a multi-select answer is up to five labels of 200 joined with ", ". `picks` keeps the labels themselves.
  - **The host's answer closes as `terminal`, not `ran`.** It takes the host's picks, which are kept only if they're all the question's options, so text the host typed is never stored.
  - **Esc (`stopped`) also clears viewers' answers** that Claude never got, since the hook answers all or none.

### Stage 3: Plugin

- **Goal:** in a real shared session, Claude's question shows as cards, `seed-brief.mjs answer` answers it and Claude carries on with that answer, knowing who gave it. The host can answer in the terminal, and on time-out the prompt is the host's.
- **Changes:**
  - `question.mjs`, and the wait loop moved out of `gate.mjs`;
  - the `hook.mjs` wiring, and `hooks.json`'s PermissionRequest timeout (360 s);
  - the sharing messages;
  - the seed's `questions` and `answer`;
  - `plugin/test/question.test.mjs`;
  - docs: `docs/claude-code-integration.md`, `docs/plan.md`, and CLAUDE.md's key behaviours, allowed fields and status line.
- **Verify:**
  - `npm test`, `npm run typecheck`, `npm run validate:plugin`; CI's `plugin-node20` for Node 20;
  - **tests:**
    - not shared means nothing is sent and no answer is given;
    - only allowed fields are sent, redacted: a fake key in an option never leaves;
    - colliding or oversized options fail closed;
    - the answer maps back to the original text by position;
    - a viewer's answer, a time-out, the server down mid-wait, and `live: false` mid-wait;
    - the host answering first closes the card;
    - Claude's text names the viewer, not the host;
    - the wait always ends inside the hook's timeout;
    - `gate.test.mjs` still passes after the loop moves;
  - **end to end:** `claude --plugin-dir plugin` on the local stack, with a prompt that makes Claude ask. Cover a viewer's answer, the host answering first, and a time-out (wait cut short for the test).

**Stage 3 results (Dec 10):** done.
- **Built:**
  - `plugin/scripts/question.mjs`: `questionsFor`, `answersFrom`, `hostPicks`, the PermissionRequest branch (`questionPermissionRequest`) and PostToolUse's `questionRan`;
  - `plugin/scripts/wait.mjs`: #16's wait loop, moved out of `gate.mjs`, which now uses it, and exports `findCall` for questions;
  - the `hook.mjs` wiring;
  - PermissionRequest's timeout, 240 → 360 s;
  - the sharing messages (four places, the collaborate skill, and `hook.test.mjs`);
  - the seed's `questions` and `answer`;
  - `plugin/test/question.test.mjs` (17 tests);
  - docs: CLAUDE.md, `docs/claude-code-integration.md`, `docs/plan.md`.
- **The tests:**
  - 7 of the 17 failed against the committed hook (run with `TAP_IN_HOOK_UNDER_TEST`). The other 10 are unit tests of the new functions, or "steps aside" cases where the old hook's silence looks the same.
  - `gate.test.mjs` passes unchanged after the loop moved, apart from its timeout check (now 360 s).
  - `npm test` (264 plugin, 176 web), `npm run typecheck`, `npm run lint` and `npm run validate:plugin` pass. Node 20 isn't installed here, so CI's `plugin-node20` job is the check for that.
- **End to end:** `claude --plugin-dir plugin` on the local stack, auto mode, Haiku, in a shared session:
  - **a viewer answers:** Claude asked two questions, one of them multi-select, and `seed-brief.mjs answer Two-step Name Company` answered them as Noor. The terminal showed "Allowed by PermissionRequest hook" and "Tap In: Noor answered Claude's question from the live page." Claude said both answers came from a viewer named Noor, not the host. The rows ended `answered` by Noor and delivered;
  - **time-out, then the host:** with the wait cut to 15 s, the card closed as `timeout` and the question stayed in the terminal. The host then picked "Light", and the card ended `answered`/`terminal` with picks `{Light}`;
  - **Esc:** the terminal showed "Declined to answer Claude's questions", the card closed as `cancelled`/`terminal`, and the local file was gone.
- **Deviations:**
  - **`mergeOutputs` in `hook.mjs` now joins both `additionalContext` texts.** Before, a question's "who answered" line would have replaced answers and steers delivered on the same PostToolUse. A test covers it.
  - **`hook.mjs` is now 504 lines** (485 before), to explain in the PR.
  - **Test-only setting:** `TAP_IN_QUESTION_WAIT_MS`, like `TAP_IN_GATE_WAIT_MS`.
  - **A question's local file** is `~/.claude/tap-in/questions/<tool_use_id>.json`. It holds the session, the labels as sent and, once answered, what the hook answered and who gave it. It's deleted at PostToolUse or on Esc, and swept after an hour.
  - **The seed's `answer`** takes labels: each waiting question of the newest call gets the given labels that are its options (all of them for multi-select), or its first option.

### Stage 4: The page

- **Goal:** the issue's "Done when", from the browser.
- **Changes:** `brief.ts` (status, deadline, order, count), `DecisionItem`, the panel's eyebrow, `DecisionControls` only where needed, the closed row, and Vitest. Each visible change goes through `/clean-ui build`, one at a time, with screenshots; then `/clean-ui review`.
- **Verify:**
  - `npm test`, lint, build;
  - a real session where a question is answered from the page, one is answered in the terminal, and one times out;
  - desktop width and phone width (390 × 844 iframe), in light and dark;
  - a "see it yourself" walkthrough with seeded links.

**Stage 4 results (Dec 10):** done.
- **Built** with `/clean-ui build`, using the existing tokens:
  - **logic:** `brief.ts` (a question's status lines, its deadline in `awaitingAnswer`, and `byAsked`); `answer.ts` (picks through `answer_question`); `timeline.ts` (a call's questions in Claude's order);
  - **the card:** "Claude's question · <header>" while it waits, then a quiet closed row (`ClosedApproval`, with a speech-bubble icon);
  - **the panel:** titled "Claude's question", with "The host's Claude Code is asking" above the question;
  - **the controls:** "Pick one" or "Pick one or more". Multi-select rows have tick boxes, Send names the ticks in Claude's order, and there's no "None of these";
  - **elsewhere:** screen-reader announcements; `questionCall.ts` (`DecisionsContext`, `useOtherQuestions`), so a question can see the rest of its call.
- **Ali's input (Dec 10):**
  - **The tray jumped:** picking an option showed the note form at full height for one frame, then the tray slid back down. A frame-by-frame measure showed 252 → 483 → 252 px. Motion applied the held height a frame late.
  - **The fix:** every tray (options, approve or deny, questions) is now pinned at its height before the form renders, then grows smoothly to fit, up to the existing cap (60% of the panel on desktop, 40% on phones). The growth uses explicit from/to keyframes. Measured painted: 252 → 449 px, with no flash. Reduced motion stays instant.
  - **The flip:** answering a decision or question in the panel no longer moves it to the end or drops it. The flip keeps everything that needed an answer while the panel was open, in the order asked (`DecisionLink.test.tsx` updated, and seen failing against the old page).
- **`/clean-ui review` (Dec 10):** rendered at desktop and phone width (a 390 × 844 iframe), light and dark, with a long question and four options; scored 8/10. Ali chose to fix all seven findings:
  1. **The empty tick box was too faint:** 1.54:1 in light, 1.84:1 in dark (WCAG 1.4.11 asks for 3:1). It's now drawn in the subtle text colour: 5.04:1 and 5.91:1.
  2. **Order:** a call's questions showed in random order (same `created_at`, then id). Ties now break by `part`, in the panel and the chat.
  3. **Phone, multi-select:** the first tick scrolled the tray to the form and hid the other options. Multi-select no longer scrolls; all options stay in view.
  4. **Partial answers:** an answered question whose call is still open says "… Claude gets it once the other question is answered". If time ran out on another one, it says "… Time ran out on another question, so it went to the host and Claude didn't get this."
  5. **Alignment:** option descriptions now line up with their labels, past the tick box.
  6. **Fine print:** "Claude gets it right away" for one question; "once both of its questions are answered" (or all N) for more.
  7. **Screen readers:** the options are a group named by the tray's title.
- **Tests:** 15 new or changed Vitest tests across `brief.test.ts`, `answer.test.ts`, `timeline.test.ts`, `SessionPage.test.tsx` and `DecisionLink.test.tsx`, each seen failing first. `npm test` (264 plugin, 189 web), typecheck, lint and build pass.
- **Follow-ups, not fixed:**
  - "Answer by 11:45 AM" is coarse for a 5-minute window (as for #16);
  - a time-out while a viewer is writing a note removes the tray (as for #16);
  - the tray animates `height`, which `baseline-ui` advises against, over 0.25 s. It's the pattern Ali chose in #16, and it's instant under reduced motion.

**Pre-PR audit, round 1 (Dec 10):** nothing failed outright; fixed:
- **Claude Code's 10,000-character limit:** a question's "who answered" text, joined in `mergeOutputs` with answers and steers delivered on the same PostToolUse, could reach about 12,800 characters (four long questions with 1,000-character notes, plus three long steers). `mergeOutputs` now caps the total at 9,500, keeping the answers and steers whole (they're acked once printed) and cutting the question's text, marked as cut. A new test measured 12,809 characters before the fix.
- **CLAUDE.md:** the `share.mjs` line names `question.mjs` and the `questions/` store; the delivery line says what's cut first.
- **`Record<string, any>` in `mergeOutputs`:** a comment says why (hook outputs are plain JSON of several shapes).
- **The tick box's `rounded-sm`,** a radius the house style didn't list: Ali kept it (Dec 10), since `rounded-control` makes the 16 px box look like a radio button. CLAUDE.md's house style now lists it as an exception.
- **Skipped (Ali, Dec 10):** a second whole-change `/clean-ui review`. The review already covered every UI file in this change, and the fixes were re-checked rendered in both modes and at phone width.

**`/pr-architecture-review` (Dec 10):** one Strong finding and three Worth exploring. Ali asked for the Strong one, and whichever of the others were worth it:
- **Fixed (Strong): the close on SIGTERM was written twice,** in `gate.mjs` and `question.mjs`, including the rule that it's set before the card is made. It's now one `closeOnStop(close, cleanup)` in `wait.mjs`. Both files' SIGTERM tests pass unchanged.
- **Fixed: what each kind is called** was spread over the card, the announcements and the panel. It's now one `kindName(kind)` in `brief.ts`, giving the waiting label ("Approval needed", "Claude's question") and the panel's title.
- **Fixed: the seed's two full-row builders** now share one `waitedRow`, with `approvalRow` and `questionRow` adding their own fields. Every seed command was re-run (`approvals`, `questions`, `demo`, `approve`, `reject`, `answer`), and every kind and state came out right. The script is 14 lines shorter.
- **Not done: a shared test setup** for `hook.test.mjs`, `gate.test.mjs` and `question.test.mjs`. Each file's fake server and settings differ enough that a shared module would need its own options. It would also touch two test files this issue otherwise leaves alone.
- **Checks:** `npm test` (265 plugin, 189 web), typecheck, lint, build and `validate:plugin` pass.

## Tests first

- **Stage 2:** pgTAP for each rule, seen failing before the migration.
- **Stage 3:** `question.test.mjs`: building and redacting the questions, the fail-closed cases and mapping the answer back first; then the hook paths against a fake server, seen failing against the current hook.
- **Stage 4:** Vitest for the wording, the deadline and the count, before the components change.

## Manual steps for Ali

None to build it: the local stack is enough. Stage 4 ends with a walkthrough Ali can follow in his own browser and terminal.

## Out of scope

- The host choosing what viewers may do (#71).
- Telling viewers outside the page (#23), and waiting when Claude is blocked (#18).
- `ExitPlanMode` stays terminal-only.
- Deploying (#32, in parallel on another worktree).

## Risks and assumptions

- **The whole design rests on Stage 1.** If neither hook can answer the question while leaving the host a working prompt, Ali picks between a short PreToolUse wait (the host waits that long) and dropping it.
- **PreToolUse path:** the host gets no question until the wait ends, so the wait would have to be short. A second PreToolUse entry needs care so the step isn't posted twice.
- **Claude writes the question and the options,** so they can quote code or secrets. Redaction is best effort; the allowed list (these fields only, never the transcript) stays the first line of defence.
- **#32 runs in parallel** and edits CLAUDE.md (deploy URL and steps). Expect a small merge in CLAUDE.md's status line.
- **Claude Code changes:** the `answers` format isn't in the hooks reference's schema. If a CLI update changes it, Stage 1's findings are what to re-check.

## Company cards

The closest is `palladium-law-harness`'s "Approve-before-write permission gate". Tap In's own #16 gate is the closer fit, so nothing is reused from outside.

## Decided with Ali (Dec 10, Stage 0)

- **One card per question.** A call with 2–4 questions shows as 2–4 cards. Claude gets the answers once every card is answered, or only some of them if Stage 1 shows Claude Code takes partial answers.
- **Single and multi-select are both in scope.** "Other" (free text in place of the options) stays terminal-only. A viewer's note still goes to Claude with their pick.
  - **Server:** a multi-select question takes a list of labels. Each label is checked against the question's options. A single-choice question takes exactly one. The exact column and function shapes are settled in Stage 2.
  - **Page:** a multi-select question gets checkboxes in place of single-pick rows, then the same confirm step.
- **The wait is 5 minutes.** That's longer than PermissionRequest's current 240 s timeout:
  - on the PermissionRequest route, the hook's timeout goes up to about 360 s, either for the whole entry or for an `AskUserQuestion` matcher. Stage 1 checks that a plugin timeout that long holds. Approvals keep their own 3-minute limit;
  - on the PreToolUse route, the host would see no question for up to 5 minutes. If Stage 1 forces that route, the wait comes back to Ali.
- **A viewer's answer is final, and labelled.** Like an approval, it answers the question in the host's place. Claude is told it came from the named viewer, not the host, and the host gets a line saying so.
