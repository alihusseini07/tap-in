# Plan — Live session timeline (Supabase Realtime)

**Ticket:** [#13 Live session timeline (Supabase Realtime)](https://github.com/alihusseini07/tap-in/issues/13) · **Milestone:** M2 · Live session · **Branch:** `feat/live-timeline`

> After #5 and #6, a shared session writes a row to `steps` for every prompt, tool call and reply, and a viewer's browser may read them once it joins with a link (#3). But `/s/<token>` is still a placeholder. This issue builds the live session page. The viewer gives a name, the page signs the browser in anonymously, joins with the link's token, subscribes to the session's rows over Realtime, then loads what's already there. Each step shows as it happens: "Running `sleep 5`" appears as running before the command finishes, then turns done or failed. Prompts, Claude's replies, notices, viewers' steers and decisions sit in the same timeline. When the host stops sharing, a database trigger pushes "sharing stopped" to the page. Kept lean (Ali, Dec 9): M3 (#8–#11) comes next, and reuses this page's connection layer for the brief page (#9).

## Success criteria

1. **From the issue:** two browsers watch a real session, and new steps appear in both without a refresh.
2. **From the issue:** an action shows while it runs. In a real session, `sleep 5` shows "Running `sleep 5`" as running for about 5 seconds, then turns done with its duration.
3. **Every step kind and state shows clearly:**
   - `prompt` (the host's), `reply` (Claude's), `notice` and `tool`;
   - a tool step is `running` (with a live elapsed time), `done` (with its short result and duration) or `failed` ("Failed (exit 1)", "Didn't finish");
   - subagent steps (`agent_id` set) are marked as a subagent's;
   - `content` (the prompt, Bash output, an error, the reply) is folded by default, with its line breaks kept.
4. **Summaries render as text.** Backticks in a summary ("Reading `src/signup.tsx`") become code spans, built as React text, never as HTML. A summary holding `<script>` shows those characters.
5. **Decisions and steers inline, read-only** (Ali, Dec 9):
   - a decision is one line where it was asked: the question, who it's for, its status, and once answered, the answer and who made it. The full brief and answering are #9 and #10;
   - a steer shows who sent it and the note. The steer box is #14.
6. **The viewer gives a name** (Ali, Dec 9): a name field before joining, remembered in that browser. A returning viewer joins straight away under that name, with a "Change name" link (Ali, Dec 9, Stage 1). Blank joins as "Guest". A better way to identify viewers is for later (see Out of scope).
7. **The page follows the Realtime rules in `docs/data-model.md`:**
   - subscribe first, then load the rows, and load them again after a reconnect;
   - merge rows by id, so an insert, an update and the first load can arrive in any order without duplicates, and a finished step never goes back to running;
   - name the `sessions` columns (`select('*')` is refused);
   - ignore delete events for ids it doesn't hold.
8. **"Sharing stopped" is pushed, not polled** (Ali, Dec 9). When a session's status turns `ended`, by any path (`/tap-in:stop-sharing`, a resumed or cleared session, later #43), the open page shows "The host stopped sharing." within a few seconds. A page that was disconnected at that moment finds out when it reconnects.
9. **Clear messages instead of a blank page:**
   - an invalid or revoked link (`P0002` from `join_session`): "This link doesn't work. It may have been turned off.";
   - the web app has no Supabase settings: a message naming the missing variable;
   - anything else: a short error with a retry.
10. **Anonymous sign-ins aren't wasted.** A refresh or a second tab reuses the browser's existing anonymous user (Supabase allows 30 an hour per IP locally), and React's StrictMode double effect doesn't sign in twice.
11. **Checks pass:** `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` with no `VITE_` variables set (as in CI); `supabase test db` with the trigger's tests; `npm run db:types` leaves the types unchanged after they're regenerated.

## Approach

**One data hook, one pure merge module, small view components, and one trigger.**

- `web/src/lib/supabase.ts`: creates the typed client (`Database` from `database.types.ts`) the first time it's asked for, not at import. When `VITE_SUPABASE_URL` or `VITE_SUPABASE_PUBLISHABLE_KEY` is missing, it returns their names instead, and the page shows them; so tests and the CI build don't need them. The anonymous session is kept in `localStorage` (the default), so a refresh reuses it.
- `web/src/lib/timeline.ts`: pure functions with no Supabase in them, so Vitest tests them directly.
  - `merge(state, table, row)` and `remove(state, table, id)`: rows kept by id per table. A `running` step never replaces a finished one. A delete for an unknown id does nothing.
  - `timelineItems(state)`: steps, decisions and steers in one list, ordered by time (`started_at` or `created_at`, all set by the database's clock), then by id.
  - `codeSpans(summary)`: splits a summary on backtick pairs into text and code parts. An unmatched backtick stays as text.
- `web/src/lib/useLiveSession.ts`: the React hook the page uses, once the viewer has given a name. It returns the page's state (`connecting`, `live`, `invalid-link`, `stopped`, `error`) and the timeline. (Built as `connectLiveSession` in `liveSession.ts`, with the hook as a thin wrapper; see Stage 1 results. Missing settings are handled by the page, before the hook.)
  1. Gets the browser's anonymous session, or signs in once. One shared promise, so StrictMode's second run doesn't sign in again.
  2. Calls `join_session(token, name)`. `P0002` means the link doesn't work.
  3. Opens one channel with `postgres_changes` on `steps`, `decisions` and `steers` (filtered `session_id=eq.<id>`) and `sessions` (filtered `id=eq.<id>`). RLS still applies on top of the filters.
  4. Opens a second channel on the Broadcast topic `session:<id>` and listens for `ended`.
  5. On every `SUBSCRIBED`, including after a reconnect, and on every `ended` push, it loads the session (named columns), steps, decisions and steers. Events that arrive during the load are held, then merged after it. No session row (the link was revoked) or `status = 'ended'` means stopped.
  6. Removes both channels when the page closes.
- **Why a push is needed.** `stop_sharing` revokes the links in the same transaction that sets the session `ended`, and Realtime checks RLS after the commit. So a viewer most likely receives no `postgres_changes` event at all when sharing stops (confirmed or not in Stage 1), and the page would look live forever.
- **The push: a trigger on `sessions`** (new migration, `supabase migration new session_ended_broadcast`).
  - `after update of status on sessions`, when the status turns `ended`: `realtime.send('{}'::jsonb, 'ended', 'session:' || id, false)`.
  - The topic is public, so it needs no Realtime policies. Anyone who knows a session's random id could hear that it ended, and nothing else; the payload is empty.
  - **Anyone can also send `ended` on a public topic** (found in Stage 1: a signed-in stranger with no link could, and the viewer received it). So the push is only a hint: the page reloads its session row, and only a missing row (links revoked) or `status = 'ended'` means stopped. A fake push just costs one reload.
  - The trigger function is server-only: `revoke execute … from public, anon, authenticated`, as the migration rules in `docs/data-model.md` require.
  - It covers every path that ends a session, today's and later ones (#43), with nothing for the Edge Function to remember.
- **The name field.** Before joining, the page asks "Your name" (up to 60 characters, as `viewers.display_name` allows). It's kept in `localStorage` and filled in next time. Blank joins as "Guest".
- `web/src/pages/SessionPage.tsx` plus a few small components in `web/src/pages/session/`:
  - a header: project folder, "Live" or "Sharing stopped", when it started;
  - `StepItem`: the status mark, the summary with code spans, the result and duration (live elapsed time while running), a "subagent" tag, and a fold for `content`;
  - `DecisionItem`: one line, question, for whom, status, answer and who made it;
  - `SteerItem`: who sent it and the note;
  - the page scrolls to new items only when the viewer is already at the bottom.
- **Replies are shown as plain text with line breaks kept,** not Markdown. No new dependency; Markdown can come in polish (#24).

**Alternatives not taken:**

- **Poll the tables instead of Realtime.** Simpler, but the issue asks for Realtime, and #3 proved it respects the access rules.
- **Load first, then subscribe.** Anything written between the two is lost. The data-model doc says to subscribe first.
- **Re-read the session every 30 seconds to notice a stop.** Works, but it's polling (Ali, Dec 9: push instead).
- **Send the "ended" broadcast from the Edge Function's `stop` action.** No migration, but any other path that ends a session (#43) would have to remember to send it.
- **A private Broadcast topic.** It would stop strangers sending, but needs Realtime policies on `realtime.messages`, and whether a viewer whose link was just revoked still receives the message was not tried. The reload makes a fake push harmless anyway.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Connection, live data and the stop push (the risky parts)

- **Goal:** the page joins with a real link and shows steps arriving live, as a bare list. The page hears "sharing stopped" through the trigger.
- **Changes:**
  - `.env` at the root (gitignored), from `supabase status`: `VITE_SUPABASE_URL` and the local publishable key only;
  - the migration with the trigger, and its pgTAP test (`supabase/tests/database/session_ended.test.sql`);
  - `web/src/lib/supabase.ts`, `web/src/lib/timeline.ts`, `web/src/lib/useLiveSession.ts`;
  - `SessionPage.tsx`: the name field, then each step's summary and status, plus the error and stopped states;
  - tests: `timeline.test.ts`, and `App.test.tsx`'s `/s/` test updated (no Supabase settings in tests).
- **Verify:**
  - `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` with no `VITE_` variables;
  - pgTAP: ending a session queues one `ended` message on `session:<id>` in `realtime.messages`; other updates (title, a session that's already ended) queue none; browsers can't execute the trigger function;
  - local stack, `supabase functions serve`, `npm run dev:web`. A small script posts fake hook events to the Edge Function as the plugin would: `start`, then PreToolUse for "Running `sleep 5`", 5 seconds later PostToolUse, then `stop`. The page in Chrome shows the step running, then done, then "The host stopped sharing", with no refresh;
  - first, before adding the trigger: record whether the page got any event when sharing stopped (the reason for the push);
  - a refresh reuses the same anonymous user (no new user in `auth.users`), and keeps the name;
  - a bad token shows the invalid-link message.

**Stage 1 results (Dec 9).** Done.

- **The stop is invisible without the push (confirmed).** A probe viewer, joined and subscribed, received a control step, then nothing at all when `stop_sharing` ran. With the trigger, it receives `ended` on `session:<id>`.
- **`realtime.send()` exists only where the Realtime service runs.** It and `realtime.messages` come from Realtime's own migrations (`realtime.schema_migrations`), not the database image. CI starts the database only, so there:
  - the trigger catches `undefined_function`, so stopping still works. Simulated, not run on a database-only stack: `realtime.send` was renamed inside a rolled-back transaction, and the stop checks passed while the message checks skipped;
  - the pgTAP message checks `skip()` (12 checks; all 12 run on the full local stack);
  - the end-to-end check is in `supabase/tests/realtime-check.mjs` instead, which already needs the full stack: a viewer gets `ended` when sharing stops, gets no update to `ended` (why the push is needed), and a viewer of another session gets nothing. 21 of 21 pass.
- **Anyone can send `ended` on the public topic (found by a probe).** A signed-in stranger with no link sent `ended` on `session:<id>`, and the viewer received it. Had the page trusted the push, any viewer could have made everyone's page say "The host stopped sharing". Fixed: the push only makes the page reload its session row, and only a missing row (links revoked) or `ended` status means stopped. Tested both ways (a fake push with the session still live stays live; a push after the links are revoked stops), and in Chrome (a stranger's fake push left the page live).
- **Split from the plan:** the connection logic is `web/src/lib/liveSession.ts` (`connectLiveSession`, a plain function tested with a fake client: 13 tests), and `useLiveSession.ts` is a small React wrapper. The plan had both in the hook.
- **Name:** remembered in `localStorage` (`tap-in:viewer-name`). A returning viewer joins straight away, with "Watching as Maya · Change name", rather than seeing the form filled in (Ali confirmed, Dec 9).
- **In Chrome against the local stack** (fake hook events posted to the Edge Function, as the plugin would):
  - "Running `sleep 5`" showed as running, then done ("0 lines") about 5 seconds later, with no refresh;
  - a refresh kept the same anonymous user (1 user in `auth.users` before and after) and the name;
  - stopping showed "The host stopped sharing." within 2 seconds, with no refresh;
  - a made-up token showed "This link doesn't work. It may have been turned off.";
  - "Change name" re-joined under the new name, and the next step still arrived live;
  - **a real reconnect:** with the Realtime container stopped, a step was posted, then Realtime was started again. The page reconnected on its own and showed the step. A stop made during a gap the same way showed "The host stopped sharing." after the reconnect;
  - no console errors.
- **Checks:** web tests 28 (timeline 12, connection 13, app 3), plugin 79, lint, typecheck, build (with the `/s/` test stubbing the `VITE_` settings empty, as in CI), `supabase test db` 186, the Realtime check 21, `db:types` unchanged (trigger functions aren't in the types). Not yet run: `validate:plugin` (the plugin is unchanged) and gitleaks (nothing committed yet); both are in Stage 3's full set.
- **Seen again:** the first probe run of the day received nothing at all, not even the control step (the #3 note about the first subscriber). Every later run was fine. The page loads on every `SUBSCRIBED`, but can't detect a subscription that silently gets nothing.

### Stage 2: The timeline

- **Goal:** the page Ali would show in the demo: every kind and state of step, decisions and steers inline, the header, the stopped and error states.
- **Changes:** `StepItem`, `DecisionItem`, `SteerItem`, the header and auto-scroll, in `web/src/pages/session/`.
- **Verify:**
  - component tests (Vitest, with `useLiveSession` mocked): a running step shows as running; done and failed show their results; code spans render as text (a `<script>` summary stays text); `content` starts folded; a subagent step is tagged; an answered decision shows the answer and who made it; a steer shows its author; the invalid-link and stopped messages show;
  - in the browser: the fake-event script from Stage 1, extended with a prompt, a failed step, a subagent step and a reply. A fake decision and a fake steer are inserted as the server, then the decision is answered by a second fake viewer through `answer_decision`. Screenshots in the stage report, on a phone-width window too.

**Stage 2 results (Dec 9).** Done, except the phone-width check (below).

- **Files:** `web/src/pages/session/` holds `StepItem.tsx`, `DecisionItem.tsx`, `SteerItem.tsx`, `parts.tsx` (`Summary` with code spans, `Folded` for content), `useNow.ts` (the ticking clock for running steps) and `format.ts` (durations). `SessionPage.tsx` has the header, the messages and auto-scroll. The plan named only the three items and the header; the small helpers are split out so each file exports components only (the linter's fast-refresh rule).
- **What each entry shows:**
  - host prompt and Claude's reply: a "Host" or "Claude" card, the first line, and the full text folded when it's longer;
  - notice: a grey line;
  - tool step: a spinner with "Running for 3 s" while running, then a tick or a cross with the result and duration ("84 lines · <0.1 s", "Failed (exit 1)"), a "Subagent" tag, and the output or error folded;
  - decision: "Decision for Maya (designer)", the question, then "Waiting for an answer" or "Priya answered: Two-step" with the note. Provisional, escalated and cancelled each have a line. Options aren't listed (the minimal line Ali chose);
  - steer: "Priya steered", the note, and "Waiting for Claude's next step" or "Sent to Claude" (`delivered_at`, set by #14).
- **Header:** the project, a "Live" or "Sharing stopped" badge, when it started, "Watching as … · Change name". An empty live session says "Claude's actions will appear here as they happen."
- **Durations under 0.1 s show "<0.1 s"**, not "0.0 s" (seen in the browser check). Running time ticks in whole seconds and never goes below 0, in case the browser's clock is a little behind the database's.
- **Auto-scroll:** the page follows new entries only while the viewer is within 80 px of the bottom. Not exercised by a test (jsdom can't scroll) or in this stage's browser check (the timeline fit the window); checked in Stage 3.
- **In Chrome** (`full.mjs` in the scratchpad: fake hook events, a decision inserted as the server, and a second fake viewer who steered and then answered through `send_steer` and `answer_decision`): every entry appeared live with no refresh. The running `sleep 5` showed "Running for 1 s", then "0 lines · 5.0 s". The decision changed from "Waiting for an answer" to "Priya (fake) answered: Two-step" with the note. The prompt, error and reply folds opened with their line breaks kept.
- **Not checked:** phone width. Chrome ignored the window resize, probably because the window was maximized. The page is a single `max-w-xl` column. A phone can't open a localhost link until #32. Checked in Stage 3 instead, in a 390 px frame (see Stage 3 results).
- **Checks:** web tests 44 (page 14, format 2, timeline 12, connection 13, app 3), lint, typecheck, build.

### Stage 3: A real session, two browsers, and the docs

- **Goal:** the issue's "done when", in a real Claude Code session, and the docs up to date.
- **Changes:**
  - `CLAUDE.md`: status line (#13), repo layout (the new `web/src/lib/` and `web/src/pages/session/` files), key behaviours (the stop push);
  - `docs/data-model.md`: "Who uses what" for #13, the Realtime notes (filters, the `session:<id>` Broadcast topic and the trigger);
  - `docs/plan.md`: the new order (Ali, Dec 9): #13 lean, then M3 (#8–#11), then #14–#17 reusing #10's answer channel;
  - this plan doc: results and findings.
- **Verify:**
  - a real interactive session, as in #5 and #6: pinned CLI, `--plugin-dir plugin`, the local stack, driven through a pseudo-terminal. `/tap-in:collaborate`, then a prompt that runs `sleep 5`, reads a file and runs a failing command, then `/tap-in:stop-sharing`;
  - the link open in two browsers (two separate anonymous users: Chrome, plus Ali's second browser, see Manual steps). Both show "Running `sleep 5`" as running before it finishes, every step appears without a refresh, and both show "The host stopped sharing" at the end;
  - the full local CI set: lint, typecheck, tests (plugin on Node 24 and 20, web), build, `supabase test db`, `db:types` unchanged, `validate:plugin`, the Realtime check, gitleaks.

**Stage 3 results (Dec 9).** Done; the issue's "done when" is met.

- **A real session in two browsers.** Pinned CLI 2.1.337, `--plugin-dir plugin`, the local stack, driven through a pseudo-terminal from Python in a scratch folder that holds only a fake README. Ali trusted that folder himself, and approved `--allowedTools Bash,Read` for it: Claude doesn't answer Claude Code's trust or permission prompts for him. The script ran `/tap-in:collaborate`, waited until both browsers had the link open, then sent one prompt (`sleep 5`, read `README.md`, `ls missing-folder`), then `/tap-in:stop-sharing`.
  - **Chrome (viewer "Priya (fake)")** showed "Running `sleep 5`" with the spinner 3.2 s after the prompt went in, before the command finished. Then, with no refresh: done "5.3 s", "Reading `README.md`" "3 lines · <0.1 s", "Running `ls missing-folder`" failed "Failed (exit 1)" with the error folded, and Claude's reply. After the stop: "Sharing stopped" and "The host stopped sharing."
  - **Ali's second browser (viewer "Ali")** showed the same: `sleep 5` running then done, every step and the reply without a refresh, and "The host stopped sharing." at the end (Ali, Dec 9).
  - **In the database:** prompt, then `sleep 5` (started 15:27:01.5, finished 15:27:07.0, 5317 ms), the read (done, "3 lines"), the `ls` (failed, "Failed (exit 1)"), then the reply. The session is `ended`, with 0 live links and 2 viewers.
- **Phone width and auto-scroll** (not checked in Stage 2). Chrome ignores window resizes here, so the page was loaded in a 390 × 600 frame on the same origin, and a fake session was run into it:
  - nothing overflows sideways; long summaries wrap;
  - at the bottom, the page followed each new entry down to Claude's reply;
  - scrolled to the top, a new step arrived and the view stayed where it was.
- **The full local CI set, all pass:**
  - lint, typecheck and build;
  - tests: web 44, plugin 79 on Node 26 and on Node 20 (20.20.2, in `node:20-slim`);
  - `supabase test db` 186, and `db:types` with no diff;
  - `validate:plugin` and the Realtime check (21);
  - gitleaks over the branch's commits: no leaks. Gitleaks over the 23 files the branch adds or changes: no leaks. A wider scan of the working tree flagged only gitignored local files: the root `.env` (the local publishable key) and `supabase/.temp/` (the Supabase CLI's local stack secrets).
- **Fixed: a step still running when sharing stops.** Once stopped, the page gets no more updates, so that step's spinner and "Running for …" would have counted forever (an interrupted tool, a cleared or resumed session, a subagent). It now shows a grey mark and "Still running when sharing stopped". Tested (web tests now 45).
- **Not run: a fresh database.** `supabase db reset` (then `supabase test db` and the Realtime check) was blocked by Claude Code's permission check, so the migration has only been applied to a used database. CI applies all migrations from scratch on every PR. After a reset, the browsers' stored anonymous users no longer exist; what the page does then is untested.
- **Docs:** `CLAUDE.md` (status line, key behaviours for the stop push and the live page, repo layout, the Realtime check), `docs/data-model.md` (the trigger, the stop push and its public topic, the live page's filters, the first-subscriber note, who uses what, testing) and `docs/plan.md` (the Dec 9 order and the epics #47 and #48).

**Pre-PR audit, round 1 (Dec 9):** PASS, with three nits.

- **Fixed:** a viewer who cleared their name saw "Watching as Guest" while the server kept their earlier name (`join_session` keeps it when given a blank one). A blank name is now sent as "Guest". Test added; it failed before the fix.
- **Fixed:** the two `as never` casts in `liveSession.ts` now say why they're there.
- **Not acted on:** if a load throws (rather than returning an error), events after it are held until the next successful load. The page shows the error with "Try again", and the held events are replayed, not lost.
- The audit also checked CI's database-only path for real, in a bare container of the same database image: `realtime.send` is missing there, and the trigger's handler catches it, so stopping still works.

**Pre-PR audit, round 2 (Dec 9):** PASS, with three nits, all fixed.

- A `sessions` delete event made the page say "stopped" without checking the id. Only the subscription filter kept other sessions' deletes out; the audit's probe confirmed the filter holds. Delete events skip RLS, so the page now acts only on its own session's id. Test added; it failed before the fix.
- `App.test.tsx` restores the stubbed `VITE_` settings in `afterEach`, so a failing assertion can't leak them into later tests.
- This plan doc's Approach section now matches the code: no `not-configured` status, and `getSupabase()` returns the missing settings' names.
- Checks after the fixes: web tests 47, lint, typecheck and build.

**Pre-PR audit, round 3 (Dec 9):** PASS, nothing to fix; the loop stopped here. Open, not blocking:

- a human click-through of `/s/<token>` before merging;
- `supabase db reset` not run locally (blocked by Claude Code's permission check). CI applies the migrations from scratch;
- for #9: in `@supabase/realtime-js` 2.120, `client.channel(topic)` returns an existing channel with the same topic, and `removeChannel` lets go only after the server confirms. A very fast reconnect to the same session could pick up a channel being torn down. Read in the library, not reproduced; "Change name" (the only reconnect today) worked in Chrome.

## Tests first

- `web/src/lib/timeline.test.ts`, written before `timeline.ts`:
  - an insert then an update of the same step leaves one step with the update;
  - an update that arrives before its insert, or a first load that returns an older copy, never takes a finished step back to running;
  - a delete for an unknown id changes nothing; for a known id, removes it;
  - steps, decisions and steers come out in time order, ties by id;
  - `codeSpans`: "Reading `a.ts`" gives text then code; an unmatched backtick stays text; `<script>` stays text.
- `supabase/tests/database/session_ended.test.sql`, written before the migration: the cases listed under Stage 1's Verify.
- `web/src/pages/SessionPage.test.tsx`, written before the components (Stage 2): the cases listed under Stage 2's Verify.
- The real-session check in Stage 3 is manual, recorded in this doc.

## Manual steps for Ali

1. **Second browser for the two-browser check.** Needed in Stage 3. Two tabs in one Chrome profile share one anonymous user, so they count as one viewer. When I post the `/collaborate` link, open it in Safari, Firefox or a Chrome incognito window, and keep it open while the session runs. Done when: that window shows "Running `sleep 5`" as running, then done, without a refresh, and "The host stopped sharing" at the end.
2. **Milestone dates (optional, any time).** With M3 before the rest of M2, you may want to move #14–#17 or change the M2 due date on the [project board](https://github.com/users/alihusseini07/projects/2). I won't touch GitHub.

Nothing else: the local stack is already up, and I create the gitignored `.env` from `supabase status` in Stage 1 (local URL and publishable key only).

## Out of scope

- The steer box (#14), presence (#15), approvals (#16), Claude's questions (#17).
- Answering a decision, and the brief page (#9, #10). Decisions here are one read-only line.
- A better way to identify viewers than a typed name (Ali, Dec 9: brainstorm later). Ideas so far: named links (`/collaborate maya` gives a link that carries the name), the Slack identity when briefs go by Slack DM (#23), optional Google or GitHub sign-in.
- The Vercel deploy and public links (#32).
- Ending the shared session when the host quits Claude Code (#43). The trigger will already push it to the page.
- Markdown rendering of Claude's replies (polish, #24).
- Any Edge Function change.

## Decisions (Ali, Dec 9)

- **Order:** #13 first but lean, since #9's brief page reuses its connection layer; then M3 (#8, #9, #10, #11); then #14–#17, reusing #10's answer channel.
- **Decisions inline:** a minimal read-only line now; the full brief stays in #9.
- **Steers:** shown read-only now; the box is #14.
- **Viewer name:** ask for a name now; a better solution later (brainstorm). A returning viewer joins straight away under the remembered name (Stage 1).
- **Key findings** (Stage 1): the stop is invisible to viewers' table subscriptions; the first-subscriber glitch recurred without a reset.
- **Sharing stopped:** pushed by a database trigger over Realtime Broadcast, not polled.

## Open questions

- None.
