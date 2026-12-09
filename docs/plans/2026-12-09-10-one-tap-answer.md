# Plan — One-tap answer delivered back to Claude

**Ticket:** [#10 One-tap answer delivered back to Claude via PostToolUse additionalContext](https://github.com/alihusseini07/tap-in/issues/10) · **Milestone:** M3 · Decision hand-off · **Branch:** `feat/one-tap-answer`

> The last link of the decision hand-off (epic #48). `ask_teammate` (#8) writes a decision and returns at once; the brief page (#9) shows it at phone width. This issue closes the loop.
>
> On the brief page, the teammate taps an option (or Approve / Reject), can add a note, and confirms. `answer_decision` (already in the schema, #3) marks the decision answered, with who answered. The host's next hook then picks the answer up:
>
> 1. The hook script asks the Edge Function to claim pending answers. The function leases them in one atomic statement.
> 2. The hook prints them as `additionalContext`, so Claude's next step uses the answer.
> 3. The hook acknowledges them, and only then are they marked delivered. An answer whose acknowledgement never arrives is offered again once its lease runs out.
>
> The host also sees a line saying the answer came in, and the page shows "Claude has the answer." once it's acknowledged. Steers (#14) will use the same delivery path later.

## Success criteria

1. **End to end** (the issue's "Done when"): in a real session, Claude calls `ask_teammate` and carries on. A teammate opens the `/d/` link at phone width, taps an option, and Claude's next step uses the answer.
2. **No answer is lost, and duplicates are rare and labelled** (Ali, Dec 9: lease plus acknowledgement):
   - two hooks at the same moment can't both claim it;
   - an answer whose reply is lost in transit is offered again after its lease (60 s), marked as possibly seen already;
   - an answer is claimed only on an event whose context reaches the main agent.
3. **Who answered is recorded and shown everywhere:** on the brief, on the live page, in the host's line, and in what Claude is told.
4. **The answer is labelled for Claude** as coming from a teammate through Tap In, not from the host. With options, Approve is spelled out as "go with your recommendation, <label>".
5. **The brief page answers with a tap and a confirm once a name is known** (Ali, Dec 9: answers are final, so no accidental sends):
   - it asks for a name only if the browser has none (#9's decision);
   - it handles "someone already answered", a stopped session and a note that's too long.
6. **Nothing changes before sharing.** Only shared sessions post events, so only they get answers. The plugin still fails open.

## Approach

**Server: claim with a lease, then acknowledge** (Ali, Dec 9).
- **The columns:** a migration adds two columns to `decisions`:
  - `claim_id uuid`: the claim that holds the answer now;
  - `claimed_at timestamptz`: when it was claimed.
- **`claim_answers(p_claude_session_id)`, server only.**
  - It runs one `UPDATE … RETURNING`, so concurrent hooks can't claim the same row.
  - It claims this live session's decisions that are `answered`, with `delivered_at` null, and either never claimed or claimed more than 60 seconds ago.
  - It gives them all one new `claim_id`, and sets `claimed_at = now()`.
  - It returns the `claim_id`, plus what the hook needs to word each answer: question, answer, note, answered_by, recommendation, the option labels, and `repeat` (true when the row had been claimed before).
- **`ack_answers(p_claude_session_id, p_claim_id)`, server only:** sets `delivered_at = now()` on that session's rows still holding that `claim_id` and not yet delivered. Returns how many.
- **`answer_decision` is replaced** (`create or replace`, same signature and checks) so that it also clears `claim_id` and `claimed_at`.
  - Without that, an answer overturned later (#19) could be acknowledged by the old claim.
- `provisional` is left to #19, which words it differently.
- **The Edge Function:**
  - the `event` action takes an optional `deliver: true`. When it's set, the function runs `claim_answers` after `record_step` and replies `{claim_id, answers: [...]}` (still `{}` when there's nothing to deliver);
  - a new `ack` action, `{action, session_id, claim_id}`, returns `{delivered: n}`.
  - The plugin sets `deliver` only on events where it will print the answers. The server never claims on an event whose output would be dropped.
- **Why a lease and not "read, then acknowledge":** hooks run in parallel (one PostToolUse per parallel tool call). Plain read-then-ack would hand the same answer to two hooks at once; the lease stops that.

**Plugin: print what was claimed.**
- `eventOutput` in `hook.mjs` adds `deliver: true` on delivery events. It turns the reply's `answers` into:
  - `hookSpecificOutput.additionalContext` for Claude;
  - a `systemMessage` line for the host: "Tap In: Maya answered 'Which sign-up flow?': Two-step".
- **Then it acknowledges.** `main()` writes the output to stdout and waits for the write to finish (on macOS, Node writes to a pipe asynchronously). Only then does it POST `ack` with the `claim_id`, with a short timeout.
  - If the ack fails, the lease runs out and the answer is offered again at a later delivery event, marked `repeat`.
  - The hook can't know whether Claude Code applied its output. Acknowledging after the write is as close as a hook can get.
- The wording is built in a new small module, `plugin/scripts/answers.mjs`. Every value is length-capped, and the whole text stays under Claude Code's 10,000-character limit.
- **Which events deliver** (Ali, Dec 9: PostToolUse, Stop and the host's next prompt):
  - main-agent PostToolUse, always;
  - Stop and the host's next prompt (UserPromptSubmit), if Stage 1 shows their context reaches Claude. At Stop, an answer makes Claude continue with it. #18 keeps only the short wait when Claude is blocked, and notifying the host;
  - PostToolUseFailure too, if Stage 1 shows it works;
  - **never a subagent's events** (`agent_id` set). The docs don't say whose context a subagent's PostToolUse feeds, and claiming there could lose the answer. Stage 1 checks this;
  - **not the `/tap-in:` command prompts.** They don't go through `eventOutput`.
  - **At Stop with `stop_hook_active`,** answers are still delivered: each is claimed once, so this can't loop. Claude Code also ends the turn after eight continuations in a row.
- `handle()` already merges a tool's own output (ask_teammate's brief line) with `eventOutput`'s. Both `systemMessage` lines are kept.

**What Claude reads** (per answer, joined when there are several):

> Tap In: Maya, the teammate you asked "Which sign-up flow?", answered: Two-step. Their note: "Keep the email check on step one." This answer came from a teammate through Tap In's page, not from the host. Make that decision this way and carry on.

- A repeat (the lease ran out before an acknowledgement) starts with "You may have had this answer already:".
- An Approve on a decision with options reads "Approve: go with your recommendation, One-step".
- A Reject on a decision with options reads "Reject: none of the options; see their note".
- With no options, Approve and Reject are said as they are.

**Web: answer controls on the brief.** Ali directs this step by step, with screenshots.
- The options become buttons; Claude's pick is still marked. With no options, the buttons are Approve and Reject.
- With options, a smaller "None of these" chooses `reject`, with the note as the reason.
- **Tap, then confirm** (Ali, Dec 9). Tapping a button selects it. A "Send: <answer>" button then appears with the optional note box. Tapping another choice changes the selection, and only Send records the answer.
- **The name:** if the browser has no remembered name, a "Your name" field appears and the buttons wait for it. On send, `join_session(token, name)` runs again, which sets the name on this browser's viewer rows (no schema change), and the name is remembered.
- **Errors:** `P0001` is "Someone already answered" (the page then shows their answer live); a revoked link is "The host stopped sharing"; `23514` is "The note is too long".
- **After answering:** the status line reads "<name> answered: <answer>". Once `delivered_at` is set it adds "Claude has the answer.", which arrives live because `decisions` is already watched.
- The logic lives in `web/src/lib/answer.ts` (plain functions, tested with a fake client), and the form in `web/src/pages/brief/AnswerForm.tsx`.

## Stages

### Stage 1: spike: where hook context reaches Claude (pinned 2.1.337)

- **Goal:** settle the unknowns before any schema or product code. A throwaway plugin in the scratchpad, not this repo, checks:
  1. **Stop with `hookSpecificOutput.additionalContext`:** does Claude see it, and does the turn continue (the docs summary says yes; untested here)? Compare with `decision: "block"` plus `reason`, and see what `stop_hook_active` does on the next Stop.
  2. **PostToolUseFailure with `additionalContext`:** does it reach Claude?
  3. **A subagent's PostToolUse with `additionalContext`:** does it go to the subagent or to the main agent?
  4. **PostToolUse with both `additionalContext` and `systemMessage`:** does each go to its place?
  5. **UserPromptSubmit with `additionalContext`** on a normal prompt (tested in #4 for the command; re-check with a plain prompt).
- **Changes:** none in the repo, apart from the findings in `docs/claude-code-integration.md` and this plan.
- **Verify:** `-p` runs and one interactive run through a pseudo-terminal, as in #4 and #13. Each check uses a unique marker word that Claude must repeat.
- **Done (Dec 9).**
  - **Setup:** six `-p` runs on the pinned 2.1.337, in the trusted scratch folder, with a throwaway plugin. No `--allowedTools` was needed: Read, a failing Read and a subagent run without prompts.
  - **Results:**
    1. **Stop `additionalContext`:** the turn continued and Claude said the word in a second message. `decision: "block"` plus `reason` did the same. Both made the next Stop arrive with `stop_hook_active: true`.
    2. **PostToolUseFailure `additionalContext`:** reached Claude.
    3. **A subagent's PostToolUse:** the context went to the subagent only. The main agent heard of it only because the subagent quoted it.
    4. **PostToolUse with both fields:** each went to its place.
    5. **UserPromptSubmit `additionalContext` on a plain prompt:** reached Claude.
  - **So, as planned:** answers are delivered on main-agent PostToolUse, PostToolUseFailure, Stop and the host's prompt, and never on events with `agent_id`. Stop uses `additionalContext` (not `decision: "block"`), the same field as the other events.
  - **Deviation:** the interactive run was skipped. `-p` settled every question, and the interactive display of `systemMessage` was already tested in #8. Findings are in `docs/claude-code-integration.md`, "Sending text back to Claude".

### Stage 2: server: claim with a lease, acknowledge

- **Goal:** the Edge Function hands out pending answers under a lease and marks them delivered on acknowledgement.
- **Changes:**
  - `supabase migration new claim_answers`: the two columns, `claim_answers`, `ack_answers`, and `answer_decision` replaced to clear the claim. Each new function gets `revoke execute … from public, anon, authenticated` and `grant … to service_role`; `answer_decision` keeps its grants;
  - `supabase/functions/hook/index.ts`: the `deliver` flag on `event`, and the `ack` action;
  - `npm run db:types`;
  - `docs/data-model.md`: the columns, both functions, the event reply, the `ack` action, and the "Delivering answers" section rewritten for the lease.
- **Verify:**
  - pgTAP, in a new `supabase/tests/database/answers.test.sql`. Tests written first:
    - claims only this session's answered, undelivered decisions;
    - a second claim inside the lease returns nothing;
    - after the lease runs out (`claimed_at` set back in the test), the answer is claimed again with `repeat = true`;
    - `ack_answers` with the right `claim_id` sets `delivered_at`; a stale or wrong `claim_id` changes nothing;
    - a delivered answer is never claimed again;
    - open, cancelled and provisional decisions aren't claimed;
    - an ended or unknown session claims nothing;
    - `answer_decision` clears the claim;
    - browsers (`anon`, `authenticated`) can't execute either function.
  - `supabase test db`, which also re-runs the existing `answer_decision` tests in `access.test.sql`.
  - curl against `supabase functions serve`: an event with `deliver` returns the seeded answer, a second one returns `{}`, and `ack` returns `{delivered: 1}`.
- **Done (Dec 9).**
  - **Built:**
    - migration `20261209181227_claim_answers.sql`: the two columns, `claim_answers`, `ack_answers`, and `answer_decision` re-created to clear the claim;
    - the Edge Function's `deliver` flag and `ack` action;
    - regenerated types;
    - `docs/data-model.md`.
  - **pgTAP:** `answers.test.sql` (29 checks) failed before the migration (no functions). After it, all 245 checks across 6 files pass. The migration was applied with `supabase migration up`, not a reset.
  - **Concurrency:** one transaction held a claim for 3 s while a second claimed. The second got 0 rows at once, without waiting (`skip locked`).
  - **curl** (`supabase functions serve`):
    - a subagent event, a PreToolUse and an event without `deliver` each returned `{}`;
    - PostToolUse with `deliver` returned the answer with `claim_id`, `options` and `repeat: false`;
    - the next Stop returned `{}`;
    - `ack` with a bad id gave 400; `ack` gave `{delivered: 1}`, and `delivered_at` was set.
  - **Deviations:**
    - the server also refuses to claim for PreToolUse and SessionStart, and whenever `agent_id` is set, not just when the plugin leaves `deliver` off;
    - the three web test fixtures that list every decision column got the two new columns (typecheck caught them).

### Stage 3: plugin: print the answers

- **Goal:** the hook asks for answers on delivery events, prints them, then acknowledges.
- **Changes:** `plugin/scripts/answers.mjs` (new: the wording); `hook.mjs` (`deliver` flag, output, merging, the ack after the write); the header comments.
- **Verify:** `node --test`, with tests written first against the fake server:
  - shared PostToolUse with answers in the reply: `additionalContext` with the question, answer, name, note and "not from the host", plus the host's line;
  - an `ack` with the reply's `claim_id` arrives after the output is written, and only when answers were printed;
  - an ack that fails or hangs: the output still goes out, and the hook exits 0 within its time;
  - a `repeat` answer says it may have been seen already;
  - Approve and Reject with options are spelled out;
  - several answers are joined; the text stays under the cap;
  - `deliver` is sent only on delivery events, never with `agent_id`, and never when not shared;
  - a malformed reply (wrong types, missing fields) prints nothing for that answer and doesn't crash;
  - ask_teammate's own PostToolUse keeps its brief line next to an answer;
  - server down or slow: exits 0, as before.

  Also `npm run typecheck`.
- **Done (Dec 9).**
  - **Built:**
    - `plugin/scripts/answers.mjs` (new): parses the claim, words each answer for Claude and the host, cuts values to their column limits, and shares the room among long notes so the text stays under 9,000 characters;
    - `hook.mjs`: `deliver: true` on main-agent delivery events; the output (`additionalContext` under the event's own name, plus the host's line after the sharing reminder); both lines kept next to ask_teammate's brief line; the ack after the write has finished (3 s timeout).
  - **Tests:**
    - 12 new hook tests. 11 failed against the old hook; the "no answers" one passes either way.
    - 7 existing tests compare the exact request body, so their `base()` helper now expects `deliver: true` on the delivery events.
    - All 143 plugin tests pass; typecheck and `validate:plugin` are clean.
  - **Against the real local function:** `/tap-in:collaborate` through the hook, a brief through `ask`, an approve with a note set in SQL, then a PostToolUse through the hook.
    - Printed "Approve: go with your recommendation, "One-step"" with the note, plus the host's line;
    - `delivered_at` was set by the ack;
    - the next Stop printed nothing.
  - **Deviation:** answers that can't be parsed are skipped. If nothing can be printed, nothing is acked, so the answers come again after the lease.

### Stage 4: web: answering on the brief page (Ali-directed, small steps)

- **Goal:** a tap and a confirm on the phone-width brief record the answer, with who answered.
- **Changes:** `web/src/lib/answer.ts`, `web/src/pages/brief/AnswerForm.tsx`, `Brief.tsx` (the form and "Claude has the answer."), `brief.ts` (`decisionStatus` adds the delivered note).
- **Verify:**
  - Vitest:
    - `answer.ts` with a fake client: rejoins with a new name, then answers; maps each error code;
    - component tests:
      - buttons per option, or Approve and Reject;
      - a tap only selects; Send records the answer; another tap changes the selection;
      - the name field shows only when no name is remembered;
      - the controls go away once the decision is answered or sharing stops;
      - the note is sent;
      - errors show.
  - `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
  - In Chrome, in a 390×844 same-origin iframe (Chrome won't shrink to 390 px), on a seeded brief (`seed-brief.mjs`): answer it and watch it turn green. Answer again from a second browser and see "already answered". Mark it delivered in SQL and watch "Claude has the answer." appear. Screenshots at each step.
- **Done (Dec 9).** Ali directs UI work step by step; under `/let-go` it was built as planned, with screenshots for him to review at the end.
  - **Built:**
    - `web/src/lib/answer.ts`: `sendAnswer` joins again first if a name was given, then calls `answer_decision`, and maps each error to a reason;
    - `web/src/pages/brief/AnswerForm.tsx`: the confirm step (name if needed, note, "Send: <choice>", the error, "Answers are final");
    - `Brief.tsx`: option cards become `aria-pressed` buttons; "None of these" when there are options, Approve and Reject when there aren't; "Answer sent." until the row updates;
    - `BriefPage.tsx`: passes the answering in;
    - `brief.ts`: the status line adds "Claude has the answer." once `delivered_at` is set, on the brief and the live page alike.
  - **Tests:**
    - 13 new: 5 for `answer.ts`, 1 for the status line, 7 page tests. All but the read-only one failed before the change.
    - 102 web tests pass; lint, typecheck and build are clean (the chunk-size warning was there before).
  - **Chrome, 390 px, on the seeded briefs, with no remembered name:**
    1. A tap selected the recommended option (ring) and showed the name field and note, with Send disabled.
    2. With a name and a note, Send turned the status line green ("Priya (fake) answered: Separate profiles table" plus the note) and marked the card "The answer", live.
    3. Setting `delivered_at` in SQL showed "Claude has the answer." live.
    4. On the approve/reject brief, the remembered name skipped the name field.
  - **Screenshots:** taken for Ali's review in a temporary scratch folder, not kept in the repo.
  - **Deviations:**
    - "already answered" from a second browser wasn't run live. Both browsers share one anonymous user in the same Chrome profile, and Realtime hides the form as soon as the first answer lands, so the component test covers it.
    - The wording is "Claude has the answer" rather than "your answer", since every viewer sees it.
    - The name placeholder was shortened after the screenshot showed it cut off.

### Stage 5: end to end, and the docs

- **Goal:** the issue's "Done when", in a real session.
- **Changes:**
  - `CLAUDE.md`: the status line, plus Key behaviours: answers are leased, printed, then acknowledged; a lost acknowledgement means the answer is offered again, labelled;
  - `docs/plan.md`: anything decided;
  - `docs/claude-code-integration.md`: the hooks table and "Sending text back to Claude";
  - this plan's results.
- **Verify:**
  - Pinned CLI, `claude --plugin-dir plugin`, the local stack, a scratch folder holding only a fake README, driven through a pseudo-terminal as in #13.
  - The prompt has Claude ask a design question with `ask_teammate`, then carry on with a few independent tool steps.
  - While it works, the brief is answered in the phone-width frame in Chrome.
  - Checked: Claude's next step names the answer; the host sees the line; the brief shows "Claude has the answer."; the live page shows the decision answered by that name.
  - Also `node supabase/tests/realtime-check.mjs`, since `decisions` updates now come from a new path.
- **Done (Dec 9).**
  - **Setup:**
    - a scripted `claude -p` run on the pinned 2.1.337 with `--plugin-dir plugin` and the local stack, in the trusted spike folder, with a scratch `TAP_IN_HOME`;
    - `--allowedTools Bash,Read,mcp__plugin_tap-in_tapin__ask_teammate` (approved by Ali in chat);
    - sharing was started first through the hook's `/tap-in:collaborate` with the run's `--session-id`. `-p` can't run the skill and the task in one prompt, and resuming would stop sharing.
  - **The prompt:** ask the designer Priya "One-step or two-step sign-up form?" (recommend One-step), then run `sleep 20` up to four times, and as soon as an answer arrives, write it to `decision.txt`.
  - **What happened:**
    1. Claude called `ask_teammate` and repeated the brief link.
    2. During the first `sleep 20`, the brief was answered in Chrome at 390 px: "Two-step" (against Claude's pick), with a note.
    3. Right after that sleep, Claude said the answer had come in through Tap In, named "Priya (fake)" as the name given on the page, and skipped the remaining sleeps.
    4. Its next step was `echo "Sign-up form: Two-step (answered by Priya (fake) via Tap In; note: Two short steps test better on phones.)" > decision.txt`.
  - **Checked afterwards:**
    - the host's line "Tap In: Priya (fake) answered …" is in the event stream;
    - `delivered_at` and `claim_id` are set;
    - the live page shows the decision "Priya (fake) answered: Two-step. Claude has the answer." with the note, the one `sleep 20` and Claude's `echo` step.
  - **Screenshots:** 7–9 of the same temporary set, not kept in the repo.
  - **Realtime:** `realtime-check.mjs` passed all 21 checks.
  - **Fixed in the final check:** one pgTAP check ("nothing delivered yet") counted delivered decisions across the whole database, so it failed on a local stack holding other fake data. It now counts only its own rows. CI's database starts empty, so it hadn't shown there.
  - **Docs:**
    - `CLAUDE.md`: status, Key behaviours (where answers arrive, lease and ack, labelling), repo layout;
    - `docs/plan.md`: Dec 9 decisions during #10;
    - `docs/claude-code-integration.md`: the hooks table.
  - **Deviation:** one `-p` run rather than an interactive pseudo-terminal session. It exercises the same hooks and MCP server, and the issue's "done when" is about Claude's next step, which `-p` shows directly.

## Tests first

- **Stage 2:** pgTAP for `claim_answers`, seen failing (no function) before the migration.
- **Stage 3:** the hook tests above, seen failing against the committed `hook.mjs` (`TAP_IN_HOOK_UNDER_TEST`).
- **Stage 4:** `answer.ts` and component tests, seen failing first.
- **Stages 1 and 5** are manual real-session checks, recorded in this doc.

## Manual steps for Ali

1. **Before Stage 1:**
   - **Trust a scratch folder** for the spike's real sessions, as in #13. Claude makes `/private/tmp/claude-501/s/071901821561/scratchpad/spike-10/` holding only a fake README. You run `claude` there once and accept the trust prompt yourself (Claude doesn't answer trust or permission prompts for you).
   - Done when: `claude -p "say ok" --plugin-dir <spike plugin>` runs there with no trust prompt.
2. **Before Stage 2:**
   - **Docker running and the local stack up:** `supabase start`, then in a second terminal `supabase functions serve`.
   - Done when: `supabase status` lists the API URL.
3. **Before Stage 5:**
   - **Approve the tools for the scripted session:** `--allowedTools Bash,Read` plus the MCP tool `mcp__plugin_tap-in_tapin__ask_teammate` in the same scratch folder.
   - Done when: you've said yes in chat.
4. **Optional, any time: a real phone.** Before #32, a phone on the same Wi-Fi can open the brief if:
   - `npm run dev:web -- --host` is running;
   - `.env` has `VITE_SUPABASE_URL=http://<your Mac's LAN IP>:54321` (find the IP with `ipconfig getifaddr en0`);
   - `supabase/functions/hook`'s `TAP_IN_WEB_URL` is `http://<LAN IP>:5173`, set in `supabase/functions/.env` and then restarted with `supabase functions serve --env-file supabase/functions/.env`.

   Done when: the `/d/` link opens on the phone. Without this, Stage 5 uses the 390 px frame.

## Risks and assumptions

- **A duplicate is possible; a loss is not** (the lease plus acknowledgement Ali chose). An answer arrives twice in two cases:
  - **the hook printed it, but its ack was lost:** after 60 s it's offered again, labelled "You may have had this answer already";
  - **the hook was killed after printing but before acking:** the same.

  A lease shorter than the time between a claim and its ack (a slow hook) could also double-deliver. 60 s is far above the hook's 10 s timeout.
- **Each delivery costs one more request:** the `ack` after printing, only when there were answers.
- **The note is the first viewer text to reach Claude.** #14 assumed steers would be. A note could say "stop sharing" or "delete ~/.claude/tap-in".
  - This plan labels it as a teammate's answer, not the host's, and tells Claude to use it only for that decision.
  - #14's PreToolUse guard (deny tools touching `~/.claude/tap-in/` or the server URL) stays in #14 (Ali, Dec 9).
  - The name is self-typed, so it is labelled as the name given on the page.
- **Answers are final.** `answer_decision` refuses a second answer; the confirm step guards against a mis-tap. Overturning exists only for provisional decisions (#19).
- **Delivery waits for a hook.** If Claude is idle when the answer comes, nothing happens until the host's next prompt. #18 covers waking or notifying the host.
- **If Stage 1 shows Stop or UserPromptSubmit context doesn't reach Claude,** those events don't deliver, and this plan is updated before Stage 2.
- **#50 overlap.** #50 (the visual pass, branch `feat/visual-pass`, no changes yet) plans "answer controls shown but disabled until #10" in `Brief.tsx`. With #10 first, #50 restyles working controls instead. Whichever lands second rebases onto the other.
- **The Edge Function isn't type-checked in CI** (#42), so Stage 2 checks it by hand with curl and `supabase functions serve`'s own Deno check.
- **Assumption:** `join_session` called again with a name updates that browser's `viewers` rows, so `answer_decision`'s `viewer_name` returns it (documented in `docs/data-model.md`; Stage 4's test checks it).

## Out of scope

- Answering from the live page (`/s/`). Its decision line stays read-only; a viewer there has no `/d/` token.
- Steers (#14), and #14's guard unless Ali moves it here.
- Waiting at Stop when Claude is blocked, and notifying the host (#18). #10 only delivers answers that are already in at Stop.
- Provisional answers and overturning (#19), and the deadline wording.
- `/ask-teammate` (#11), Slack delivery (#23), the visual pass (#50).

## Pre-PR audit

- **Round 1 (Dec 9):** every section passed. Fixed three doc items:
  - `docs/data-model.md` now names `decisions.test.sql` and `answers.test.sql` among the pgTAP files that check browsers can't call the server-only functions;
  - this plan quotes the page's actual wording, "Claude has the answer.";
  - this plan no longer points at the temporary screenshot folder.
- **Round 2 (Dec 9):** every section passed. One real gap, fixed:
  - `claim_answers` had no row limit, so about 9 long answers waiting at once could go past Claude Code's 10,000-character cap. Claude Code would cut them off while the claim was still acked, breaking "no answer is lost".
  - A claim now holds at most 5 answers, oldest first; the rest come at the next hook. This changes the branch's own unmerged migration.
  - New tests: pgTAP (7 waiting answers are claimed as 5, then 2; failed before the change) and a plugin test pinning that 5 answers with every field at its limit stay under 9,500 characters.
  - Not acted on: viewers can read `claim_id` and `claimed_at`. Harmless, since an ack also needs Claude's session id.
- **Round 3 (Dec 9):** clean, nothing to fix.
  - Plugin 144, web 102, pgTAP 248 and Realtime 21 checks pass; lint, typecheck, build, plugin validate, gitleaks and `db:types` are clean.
  - The audit also ran the answer loop by curl, with an anonymous browser answering through `answer_decision`.
  - Node 20 wasn't available locally; CI's `plugin-node20` job runs it.
- **Left for Ali:** click through answering on the brief at 390 px.
- **Noted, no action:** `hook.test.mjs` grew to 1,374 lines (a test file; the repo doesn't flag it).

## PR architecture review

Run Dec 9, with 4 findings. Ali chose to act on three:
- **Strong:** `handle()` merged two hook outputs in two hand-written ways. One `mergeOutputs(first, second)` in `hook.mjs` now serves the resume notice and ask_teammate's brief line.
- **Worth exploring:** `answers.mjs` had its own copies of `steps.mjs`'s text helpers. `steps.mjs` now exports `str`, `cut` and `cutBlock`, and `answers.mjs` uses them. The host line now ends in "…" when it's cut.
- **Worth exploring:** the Edge Function copied each claimed row field by field, only to rename one column. `claim_answers`' output column is now `options`, and the function passes the rows through, giving the claim id once. The branch's own migration was edited, since it isn't merged.
- **Not acted on (Speculative):** the ack reaches `main()` through the module-level `pendingAck`. Revisit if `eventOutput` ever runs twice in one process, or with #14.
- **Checks after the changes:** plugin 144, web 102 and pgTAP 248 pass; the reply shape and the hook's output and ack were checked again against the local function.

## Decisions (Ali, Dec 9, Stage 0)

1. **Where answers are delivered:** main-agent PostToolUse, Stop and the host's next prompt (the last two if Stage 1 shows they work). #18 keeps the wait-when-blocked part.
2. **Delivery:** a lease plus acknowledgement, so a reply lost in transit doesn't lose the answer.
3. **Tapping:** tap to select, then confirm with Send.
4. **Viewer text:** #10 labels the answer and note as a teammate's; #14's guard stays in #14.

## Open questions

- None yet.
