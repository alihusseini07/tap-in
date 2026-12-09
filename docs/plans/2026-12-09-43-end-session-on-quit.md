# Plan — End the shared session when the host quits Claude Code

**Ticket:** [#43 End the shared session when the host quits Claude Code](https://github.com/alihusseini07/tap-in/issues/43) · **Milestone:** M1 · Session log · **Branch:** `feat/end-session-on-quit`

> Today a share stops only when the host runs `/tap-in:stop-sharing`, resumes the session, or clears it (#4). If the host just quits Claude Code (`/exit`, closing the terminal, a crash) and never resumes, the session stays `live` and its `/s/` and `/d/` links keep opening. Ali (Dec 8, #4 review): whenever the host quits Claude Code, the session should end. This adds a `SessionEnd` hook that stops a shared session's share on a normal quit, and a server-side fallback that ends sessions whose host vanished without a hook (crash, `kill -9`, laptop died).

## Success criteria

1. **Normal quit (from the issue):** a shared session whose host types `/exit` (or closes the terminal, if Stage 1 shows `SessionEnd` runs then) is `ended` with every link revoked, and its share file is gone. Open pages show "The host stopped sharing" (the #13 trigger already pushes it).
2. **Crash (from the issue):** a session whose host never ran `SessionEnd` is ended by the fallback within about 65 minutes (60 idle, checked every 5; Ali, Dec 9).
3. **Plugin tests cover `SessionEnd`** with the server up, down and hanging. With a hanging server the hook still exits by itself well inside `SessionEnd`'s 1.5 s budget.
4. **Nothing new is sent.** `SessionEnd` sends only `{action: "stop", session_id}`, and only for a session that was shared. A session never shared still makes no network call on any event (the "not shared" test loop gains `SessionEnd`).
5. **One path for `/clear`:** if `SessionEnd` fires on `/clear` with the old session id, it replaces #4's `CLAUDE_PID` lookup, which is removed.
6. CI stays green: plugin tests on Node 20 and 24, `supabase test db`, unchanged `db:types` after regeneration, `validate:plugin --strict`.

## What the docs say (checked Dec 9, https://code.claude.com/docs/en/hooks)

- **Reasons:** `clear` ("Session cleared with `/clear`"), `resume` ("Session switched via interactive `/resume`"), `logout`, `prompt_input_exit` ("User exited while prompt input was visible"), `other`. Matchers filter on `reason`.
- **Input:** the common fields (`session_id`, `transcript_path`, `cwd`, …) plus `reason`.
- **No control, no message:** "They can't block session termination … Claude Code discards their JSON output fields, such as `systemMessage`." Exit 2 shows stderr only.
- **Timeout: a shared 1.5 s budget.** A per-hook `timeout` raises it up to 60 s, but "**Timeouts set on plugin-provided hooks don't raise the budget.**" Only the host's own `CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS` would, and we can't ask every host to set it.
- **Background work:** for work that "must outlive a `claude -p` session, start a fully detached process from it" (the async hooks section).
- **Not in the docs:** whether `SessionEnd` runs when the terminal is closed (SIGHUP), on SIGTERM, or at the end of a `-p` run; which `session_id` it carries on `/clear`; and whether it runs before the new conversation's SessionStart.

So a stop POST can't run inside the hook itself: today's stop waits up to 6 s (a cold start), and reading stdin may wait 2 s.

## Approach

### Normal quit: `SessionEnd` marks the stop, a detached process makes it

`hooks.json` gets a seventh event, `SessionEnd`, running the same `hook.sh SessionEnd`. In `hook.mjs`:

1. `handle()` deals with `SessionEnd` first and returns. It must never fall through to `eventOutput`, which would post an `event` the Edge Function rejects.
2. If the session has a live share (or a stop-pending one), mark it `stop_pending` at once (a local file write, a few ms). From this moment nothing more is sent, even if what follows is cut off.
3. Start a **fully detached** Node process (`spawn(process.execPath, [hook.mjs, "--finish-stop"], { detached: true, stdio: "ignore" }).unref()`; no session id on its command line, audit round 2) that posts `stop` with the usual 6 s timeout and deletes the share file once the server confirms. The hook exits right after spawning, in tens of ms.
4. The child stops every stop-pending share and does nothing else; it takes no session id on its command line (audit round 2). It's the same `stopShare` as today, moved where both can use it (`session-end.mjs`).

If the child can't finish (server down, laptop asleep), the share stays `stop_pending`: nothing is sent, and the stop is finished later by one of:

- **the next launch of Claude Code (SessionStart `startup` or `resume`, any session) retrying every stop-pending share** in the same detached child (Ali, Dec 9; narrowed from "any source" in Stage 1);
- the next `/tap-in:stop-sharing`, as today;
- the server fallback below, which ends the session anyway.

**Alternative considered: just post `stop` inside the hook with a ~1.2 s timeout.** Simpler, but a cold start or slow Wi-Fi would leave the links open until the fallback runs. Stage 1 checks the detached child really survives; if it doesn't, this is the fallback design.

### `/clear` and interactive `/resume`

If Stage 1 shows `SessionEnd` fires with the **old** session id on `/clear` (and on interactive `/resume`), the same code stops the old share, and the SessionStart `clear` branch with its `CLAUDE_PID` lookup is deleted (one path, not two).

- **The host's message.** SessionEnd's output is discarded, so today's "Tap In stopped sharing because the conversation was cleared" line would be lost. SessionStart `clear` messages are shown (#4), so SessionEnd leaves a one-time note keyed by `CLAUDE_PID` (`notices/pid-<pid>.txt`, if `CLAUDE_PID` is in SessionEnd's environment) and the new conversation's SessionStart `clear` shows it. If there's no `CLAUDE_PID`, the stop still happens; only the line is lost.
- If Stage 1 shows SessionEnd doesn't fire on `/clear` or carries the new id, the `CLAUDE_PID` path stays and this is recorded as a key finding.

**SessionStart `resume` stays.** A crash leaves a live share file, and `claude --continue` after a crash still needs to stop it (and its one-time note on the next prompt stays too).

### Crash or kill: an idle timeout on the server (Ali, Dec 9: 60 minutes)

No hook runs on `kill -9`, a crash, a dead battery or a closed laptop lid that never wakes. The fallback is an **idle timeout on the server**, the same pattern as the `ai-interview` repo's interrupted-session sweep (`iir-intake-backend/utils/interview_interruption.py`: a `last_activity_at` stamp plus a sweep whose update re-checks idleness, so it's safe to run twice):

- **New column `sessions.last_seen_at`,** set by the Edge Function on every plugin request for a live session (`start`, `event`, `ask`, `ack`). Done inside `record_step`, `start_sharing` and `create_decision`, so no extra round trip. *(Changed in Stage 3: worked out from existing timestamps by `session_last_seen`, with no column; see Stage 3 results.)*
- **New function `end_idle_sessions(p_idle interval)`,** service role only: for each `live` session with `last_seen_at` older than `p_idle`, revoke its links and set it `ended`, exactly as `stop_sharing` does (it calls the same code). The #13 trigger pushes `ended` to open pages.
- **Scheduled with `pg_cron`** every 5 minutes. Stage 3 first checks that `pg_cron` is available under the local stack and CI's `supabase db start`; the pgTAP tests call `end_idle_sessions` directly with a backdated `last_seen_at`, so they don't depend on the scheduler.
- **The host's laptop must learn it was ended.** If the host was only idle (not crashed), their share file still says "sharing", and the next prompt would show a dead link. So the `event` reply says when the session isn't live (`{"live": false}`, from `record_step` returning null), and the hook then deletes the share file and tells the host. *(Built in Stage 3: the function checks the session's status when `record_step` returns null, since a Stop with no reply returns null too.)*

**The trade-off: an idle host waiting on a brief.** Only the host's own hooks prove the host is still there; a teammate answering or steering doesn't. If the host asks a teammate, then walks away for longer than N, the session ends and the brief's `/d/` link stops opening before the teammate answers. A longer N is safer for that, and a shorter N closes a crashed session's links sooner.

**Other options (not chosen):**

- **Fixed link lifetime** (e.g. links expire 12 h after sharing starts). Simplest, but a long working session ends mid-way, and a crashed one stays open for up to 12 h.
- **Laptop-side sweep:** at the next SessionStart, stop shares whose `pid` is no longer running. Cheap, but only runs when the host opens Claude Code again, so it can't meet "within the agreed time" alone. Could be added next to the idle timeout.

### What doesn't change

- No new data leaves the laptop: SessionEnd sends `stop` with the session id only, like `/tap-in:stop-sharing`.
- Fail open: SessionEnd prints nothing and exits 0 whatever happens.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Spike: what SessionEnd really does (no product code) ✅

- **Goal:** settle the undocumented points before building on them.
- **Changes:** a throwaway plugin in the scratchpad (not committed) whose SessionEnd and SessionStart hooks log their input, `CLAUDE_PID`, the time, and whether a detached child they spawn finishes. Run on the pinned 2.1.337 (`node_modules/.bin/claude`), interactive through a pseudo-terminal, and `-p`.
- **Verify, recording each result in this doc:**
  - which exits fire SessionEnd, and with which `reason`: `/exit`, Ctrl+D, Ctrl+C twice, SIGHUP to Claude Code (closing the terminal), SIGTERM, the end of a `-p` run, and `kill -9` (expected: nothing);
  - `/clear` and interactive `/resume`: does SessionEnd carry the old `session_id`, does it come before the new conversation's SessionStart, and is `CLAUDE_PID` set?
  - the 1.5 s cut: is a hook that sleeps 3 s killed at about 1.5 s, and does Claude Code wait for SessionEnd before exiting?
  - a detached child spawned by the hook: does it survive the hook being killed **and** Claude Code exiting (including after SIGHUP), and finish a 3 s fake POST?
- **What each answer decides:** the detached-child design (or the in-hook fallback); whether the `CLAUDE_PID` path goes; whether closing the terminal is covered by SessionEnd or only by the server fallback.

#### Stage 1 results (done, Dec 9)

Run on the pinned 2.1.337, interactive through a Python pseudo-terminal driver, plus one `-p` run. A throwaway plugin (in the scratchpad, not committed) logged each SessionStart and SessionEnd input with `CLAUDE_PID`, and its SessionEnd spawned a fully detached Node child (`detached: true`, `stdio: "ignore"`, `unref()`) that slept 3 s then logged "done".

| How the session ended | SessionEnd? | `reason` | Detached child finished? |
| --- | --- | --- | --- |
| `/exit` | yes | `prompt_input_exit` | yes, after Claude Code exited |
| Ctrl+D twice | yes | `prompt_input_exit` | yes |
| Ctrl+C twice | yes | `prompt_input_exit` | yes |
| Terminal closed (pty master closed) | yes | `other` | yes |
| SIGHUP | yes | `other` | yes |
| SIGTERM | yes | `other` | yes |
| End of a `-p` run | yes | `other` | yes |
| SIGKILL | **no** | none | none (server fallback's job) |
| `/clear` | yes, with the **old** `session_id` | `clear` | yes |
| Interactive `/resume` | yes, with the **old** `session_id` | `resume` | yes |

- **`CLAUDE_PID` is set in SessionEnd**, the same as in the other hooks.
- **SessionStart `clear` waits for SessionEnd:** with SessionEnd sleeping 800 ms, the new conversation's SessionStart ran 85 ms after it exited. So a note SessionEnd writes is there for SessionStart `clear` to show. Interactive `/resume` gives SessionEnd (`resume`, old id) then SessionStart (`resume`, the picked id).
- **The 1.5 s cut kills the child too, unless the hook has exited.** With SessionEnd sleeping 3 s, Claude Code sent SIGTERM to the hook **and** its detached child about 1.5 s in, even though the child had its own process group. When the hook exited at once (2–6 ms), the child was re-parented to `launchd` (`ppid` 1) and finished normally. So **the hook must spawn the child and exit immediately**; it must not wait on anything.
- Claude Code exited 0.9–3.6 s after the quit, so the host never waits on the stop.
- Stdin reached the hook in 0–3 ms every time.

**What this decides:**

- The detached-finisher design holds (no in-hook POST).
- **One path for `/clear`:** SessionEnd `clear` carries the old id, so the SessionStart `clear` branch and its `CLAUDE_PID` lookup go. SessionEnd `clear` writes a one-time note keyed by `CLAUDE_PID`, and SessionStart `clear` shows it (its messages are displayed, #4).
- **Interactive `/resume`** now stops the conversation it leaves, which nothing did before.
- **Closing the terminal is covered by SessionEnd**, not only by the server fallback.
- **`-p` runs** end their share when the run ends (accepted, Ali, Dec 9).
- **Deviation (detail):** the retry of stop-pending shares runs at SessionStart `startup` and `resume` only (a new launch). On `clear`, SessionEnd's own finisher is already running for the old share, and `compact` changes nothing, so a retry there would only send the same stop twice.

### Stage 2: SessionEnd stops the share ✅

- **Goal:** a normal quit ends the session, with the server up, down or hanging.
- **Changes:**
  - `plugin/hooks/hooks.json`: the `SessionEnd` entry (no matcher, `timeout` left at the budget).
  - `plugin/scripts/hook.mjs`: `SessionEnd` handled first in `handle()`; mark `stop_pending`; spawn the detached finisher; `--finish-stop <id>` entry that runs `stopShare`. A shorter stdin wait for SessionEnd so a slow pipe can't eat the budget.
  - If Stage 1 allows: the SessionStart `clear` branch and `CLAUDE_PID` lookup removed; the pid-keyed note for the cleared message.
  - SessionStart retries stop-pending shares in the detached finisher.
  - `plugin/scripts/share.mjs`: `stopShare` moved here if both entry points need it.
- **Verify:** `npm test -w plugin` (Node 20 and current), `npm run typecheck`, `npm run validate:plugin`; a real interactive run with the plugin and the local stack: `/tap-in:collaborate`, open the link, `/exit`, then the page shows "The host stopped sharing", the session row is `ended`, links revoked, share file gone.

#### Stage 2 results (done, Dec 9)

- **`hooks.json`:** a `SessionEnd` entry, with no `timeout` (a plugin's can't raise the 1.5 s budget; the description says so).
- **`hook.mjs`:**
  - `SessionEnd` is handled first in `handle()` and never reaches `eventOutput`. It marks the share `stop_pending`, spawns `hook.mjs --finish-stop <id>` fully detached, and returns. Stdin waits at most 500 ms for SessionEnd (2 s elsewhere).
  - The finisher (`finishStops`) stops each id that is a UUID **and** still stop-pending, in parallel, with the usual 6 s timeout.
  - `stopShare` now deletes the file only if it's still stop-pending, so a share started again while an old stop was on its way (a quick resume and `/tap-in:collaborate`) is kept.
  - SessionStart `startup` and `resume` spawn the finisher for every stop-pending share. `resume` still stops its own live share (a crash) synchronously, with its message and next-prompt note.
  - The SessionStart `clear` branch's `CLAUDE_PID` lookup is gone. SessionEnd `clear` of a live share writes `notices/pid-<CLAUDE_PID>.txt` ("Tap In stopped sharing because the conversation was cleared, and is turning its links off. …"), and SessionStart `clear` shows it once.
- **Deviation (detail):** the share file no longer stores `pid` (`share.mjs`'s `startShare` and `mcp.mjs` drop it): only the removed `/clear` lookup read it. `stopShare` stayed in `hook.mjs`, its only user.
- **Tests:** the three old `/clear` tests were replaced with 16 SessionEnd tests (quit reasons, server up, down and hanging, the next launch retrying, `clear` and its note, the finisher's checks, the kept re-share). `SessionEnd` joined the "not shared" and "wrapper without Node" loops. Against the committed script, 11 failed; the re-share test was also checked to fail with the guard removed.
- **Verified:**
  - `node --test` on Node 26 and on Node 20.20.2: 159 pass, 0 fail; `npm run typecheck -w plugin`, `npm run validate:plugin` pass.
  - **Real runs** (pinned 2.1.337, `--plugin-dir plugin`, local stack and `supabase functions serve`, `TAP_IN_HOME` in the scratchpad): `/tap-in:collaborate`, then `/exit`; then closing the terminal; then `/clear`. Each time the share file was gone within 8 s, and the session row was `ended` with no live links. After `/clear`, the new conversation showed "Tap In stopped sharing because the conversation was cleared, and is turning its links off. Run /tap-in:collaborate to share the new one."
  - The "The host stopped sharing" page state comes from #13's trigger on `ended`, which these runs set; not re-checked in a browser here.

### Stage 3: The crash fallback (idle timeout) ✅

- **Goal:** a session whose host vanished is ended within the agreed time.
- **Changes:**
  - migration (`supabase migration new end_idle_sessions`): `sessions.last_seen_at`, stamped by `start_sharing`, `record_step` and `create_decision`; `end_idle_sessions(interval)`; the `pg_cron` job; grants (service role only).
  - `supabase/functions/hook/index.ts`: `event` replies `{"live": false}` when `record_step` returns null.
  - `plugin/scripts/hook.mjs`: on `live: false`, delete the share file and tell the host once.
  - `npm run db:types`.
- **Verify:** pgTAP (`supabase/tests/database/idle_sessions.test.sql`): an idle live session is ended with its links revoked; a recent one and an ended one are untouched; running it twice is safe; browsers can't call it; the trigger still fires. Plugin tests for `live: false`. Confirm `pg_cron` works under `supabase db start` (CI) and the full stack.

#### Stage 3 results (done, Dec 9)

- **Migration `20261209221804_end_idle_sessions.sql`:**
  - `session_last_seen(session_id)`: the latest of the session's `created_at`, its links' `created_at` (a new link when it's shared again), its steps' `started_at` and `finished_at`, and its decisions' `created_at`. All of these come only from the host's plugin.
  - `end_idle_sessions(interval)`: for each live session not seen for that long, locks it (`for update skip locked`), checks again, and calls `stop_sharing`, so the #13 trigger tells open pages. Refuses an interval under a minute (`22023`). Returns how many it ended.
  - Both are service-role only. `create extension if not exists pg_cron with schema pg_catalog`, then `cron.schedule('end-idle-sessions', '*/5 * * * *', … interval '60 minutes')`.
- **Deviation: no `sessions.last_seen_at` column.** "Last seen" is worked out from timestamps the plugin's requests already write, instead of stamping a new column from `start_sharing`, `record_step` and `create_decision`. Same behaviour, but no event writes the `sessions` row. Such a write would send every viewer a Realtime update per step, and it would have meant redefining three large functions. Requests that write nothing (an `ack`, a Stop with no reply, SessionStart `compact`) don't count, which makes no difference against 60 minutes.
- **Edge Function (`event`):** `record_step` returns null both for a session that isn't live **and** for a Stop with no reply (a live session). So on null the function checks the session's status, and replies `{"live": false}` only if it isn't live.
- **`hook.mjs`:** on `{"live": false}`, it deletes the share file and shows the host "Tap In's server had already ended this share (it ends one after 60 minutes without activity from Claude Code), so sharing stopped. …", instead of the reminder.
- **Tests:**
  - pgTAP `idle_sessions.test.sql`, 20 checks: grants, the schedule, last seen, idle versus recent steps and decisions, already-ended sessions, running it twice, sharing again. It failed before the migration (`Bad plan`) and passes after. The other files all still pass.
  - The test ends other live sessions inside its own transaction, so a dev database's sessions don't change its counts.
  - Two plugin tests for `{"live": false}` failed against the Stage 2 commit and pass now: 161 plugin tests pass.
- **Verified:**
  - `supabase migration up --local` applied it without a reset, and `supabase test db` passed.
  - `npm run db:types` added the two functions to `web/src/lib/database.types.ts`. `npm run typecheck`, `npm run lint` and the web tests (102) pass.
  - Against the served function: a Stop with no reply on a live session got `{}`. After moving its times back 2 h and running `end_idle_sessions`, the next event got `{"live": false}` and the row was `ended`.
  - `cron.job_run_details` showed the job succeeding at 22:20 UTC on the local stack.
  - Not run separately: CI's `supabase db start`. It uses the same Postgres image, which preloads `pg_cron`.

### Stage 4: Docs ✅

- **Changes:** CLAUDE.md (key behaviours, hook list, status line), `docs/claude-code-integration.md` (SessionEnd row in the hook table and the Stage 1 findings), `docs/data-model.md` (`last_seen_at`, `end_idle_sessions`), `docs/plan.md` (when a session ends), this plan's results.
- **Verify:** docs read against the code; `/pre-pr-audit` and `/pr-architecture-review` suggested to Ali.

#### Stage 4 results (done, Dec 9)

- **CLAUDE.md:** the status line; SessionEnd in the hook list; how a session stops sharing when it ends (the detached finisher, the next launch's retry, the `/clear` note); the idle timeout and `{"live": false}` under "Stopping sharing"; `hooks.json` now has seven hooks; the Edge Function's `event` reply; the pgTAP list; a `-p` share ends with the run.
- **`docs/claude-code-integration.md`:** SessionEnd's input fields, its row in the hook table, the SessionStart row, a "SessionEnd" section with Stage 1's results and what Tap In does, and its 1.5 s budget under "Timeouts".
- **`docs/data-model.md`:** `session_last_seen` and `end_idle_sessions` (with the `pg_cron` job), `stop_sharing`'s callers, and the `event` action's `{"live": false}`.
- **`docs/plan.md`:** the decisions (a session ends when the host quits; the server ends one idle for 60 minutes, with the trade-off) and SessionEnd in the hook list.

## Tests first

Written and seen failing before the implementation (`TAP_IN_HOOK_UNDER_TEST` against the committed script):

- `SessionEnd`, not shared: sends nothing, prints nothing, exits 0 (added to the per-event loop).
- `SessionEnd`, shared, server up: the share is marked `stop_pending` before the hook exits; a `stop` request arrives; the share file is gone shortly after.
- `SessionEnd`, shared, server down: the hook exits fast; the share stays `stop_pending`; nothing more is sent on later events; the next retry (`/tap-in:stop-sharing`, or the next SessionStart) turns the links off.
- `SessionEnd`, shared, server hanging: the hook itself exits in well under 1.5 s; the detached finisher gives up after its 6 s.
- `SessionEnd` with `reason: "clear"`: the old session's share is stopped, others aren't (if Stage 1 confirms the old id).
- The finisher stops every stop-pending share and leaves live ones alone, and takes no session id on its command line (audit round 2; it first took ids, checked against `UUID`).
- Stage 3: `{"live": false}` from an event clears the share and shows the host's line once.

## Manual steps for Ali

1. **Optional, after Stage 2:** check one real terminal-window close by hand. Run `claude --plugin-dir plugin` in a Terminal window, `/tap-in:collaborate`, open the link, then close the window (⌘W, confirm "Terminate"). Done when: the page shows "The host stopped sharing" within a few seconds. Stage 1 simulates this with SIGHUP; this confirms it with a real window.
2. **For #32 (hosted project), not now:** the migration enables `pg_cron` itself (`create extension if not exists pg_cron with schema pg_catalog`, the form Supabase documents) and schedules the job. After the first deploy, check it under Integrations → Cron (or `select jobname, schedule from cron.job;` in the SQL editor). Done when: `end-idle-sessions` is listed with `*/5 * * * *`, and its runs show "succeeded".

## Out of scope

- Ending the session when the host is idle but Claude Code is still open (beyond the agreed fallback).
- Notifying teammates by any channel other than the existing "The host stopped sharing" page state.
- Re-sharing automatically after a resume.

## Decisions (Ali, Dec 9)

- **Crash fallback: an idle timeout on the server,** with no laptop-side sweep. A live session whose host's plugin has sent nothing for **60 minutes** is ended (links revoked), checked every 5 minutes by `pg_cron`. Accepted trade-off: a host idle for over 60 minutes while waiting on a brief loses its `/d/` link.
- **The next launch of Claude Code (SessionStart `startup` or `resume`, any session) retries every stop-pending share** in the detached finisher, so a quit while the server was down is finished at the next launch.
- **`-p` runs:** if SessionEnd fires when a `-p` run ends, its share ends with it. Accepted; CLAUDE.md's `-p` testing note is updated in Stage 4.

## Open questions

- None: Stage 1 settled the undocumented points (`/clear` carries the old session id).

## Pre-PR audit

- **Round 1 (Dec 9):** every gate passed (plugin 161/161 on Node 26 and 20, web 102/102, pgTAP 268/268, types unchanged, lint, typecheck, build, secret scan, plugin validation). Fixed: three lines of this doc that didn't match the code ("sixth" hook, and "any source" for the retry, which runs on a new launch only, as Stage 1 records). Left for Ali: `hook.mjs` grew from 398 to 493 lines; say why in the PR (SessionEnd, the detached finisher, the notices keyed by process, the server-ended share).
- **Round 2 (Dec 9):** every gate passed again (plugin 161/161, web 102/102, pgTAP 268/268, types unchanged, lint, typecheck, build, secret scan). Fixed:
  - **The finisher took the session id on its command line,** which `ps` shows to other users on the laptop, and the id is the server's only proof. It now takes no ids and stops every stop-pending share.
  - **Interactive `/resume` stopped the share it left without telling the host.** SessionEnd `resume` now leaves a process note like `clear`, and the next prompt shows it (resume messages aren't shown, #4). A quit leaves none: a later process could get the same pid.
  - **The "server had already ended this share" line** no longer implies the idle timeout is always the cause.
  - **The Approach section** now notes the Stage 3 changes (no `last_seen_at` column; the status check on null).
  - New tests (the finisher stopping every pending share and leaving live ones; no ids on its command line; the `/resume` note; no note after a quit) failed before and pass now: 164 plugin tests.
  - Left for Ali: `hook.mjs` is now about 500 lines (see round 1).
- **Round 3 (Dec 9):** every gate passed (plugin 164/164 on Node 26 and 20, web 102/102, pgTAP 268/268, types unchanged, lint, typecheck, build, secret scan, plugin validation). Fixed:
  - **A `/resume` note could outlive its process.** If the host quit the resumed conversation before typing anything, the note stayed in `notices/`, and a later process with the same pid would have shown it. SessionEnd for any reason but `clear` or `resume` now drops the process's note. A new test failed before and passes now: 165 plugin tests.
  - **Three stale lines in `docs/claude-code-integration.md`:** who retries pending stops, what SessionStart `startup` does, and the MCP server's pid, which is no longer used.
  - Accepted, not changed: an interactive `/resume` can send the old share's stop twice (SessionEnd's finisher and SessionStart `resume`'s retry). A repeated stop is harmless.
  - Left for Ali: `hook.mjs` is now about 500 lines (see round 1); the audit suggests moving the session-end and notice code into its own module.
- **Round 4 (Dec 9):** every gate passed; nothing left to fix. Left for Ali:
  - **An answer can be held up by an idle end.** If a teammate answers while the host is away, and the server ends the session before the host's next hook, the answer isn't delivered then: `claim_answers` only leases for a live session. It isn't lost, though: it's still `answered` with no `delivered_at`, so it reaches Claude at the next hook once the host shares again (`/tap-in:collaborate`). Options: leave it and document it; mention waiting answers in the "server had already ended this share" line; or don't end a session that has an undelivered answer (up to a cap).
  - `hook.mjs` is now 500 lines (see round 1).
- **After round 4 (Ali, Dec 9):**
  - **Waiting answers: say so in the message.** The "server had already ended this share" line now ends "teammates' answers still waiting reach Claude once you share it again". No change to when the server ends a session.
  - **`hook.mjs` size: extract a module now.** The session-end, stop and notice code moves to `plugin/scripts/session-end.mjs`.
  - Done: `plugin/scripts/session-end.mjs` (140 lines) now holds `stopShare`, the pending-stop finisher and its detached spawn, `sessionEnd` and the notices. `hook.mjs` is back to 387 lines (398 before #43). The finisher runs `hook.mjs --finish-stop`, found next to the module. Plugin tests: 165/165 on Node 26 and 20; typecheck and `validate:plugin` pass.
- **Round 5 (Dec 9):** every gate passed (plugin 165/165, web 102/102, pgTAP 268/268, types unchanged, lint, typecheck, `deno check` of the function with main's #42 setup, secret scan, plugin validation). Fixed: two plan-doc lines still describing the finisher's session-id argument. Left for Ali: `origin/main` is 25 commits ahead (#11, #42), and a trial merge conflicts in `CLAUDE.md`, `docs/claude-code-integration.md`, `docs/data-model.md`, `docs/plan.md` and `plugin/scripts/hook.mjs` (its import block). Merge it before the PR, then rerun the gates (including `npm run typecheck:functions`).

## Merge of `origin/main` (Ali, Dec 9)

- Brought in #11 (`/ask-teammate`) and #42 (the Edge Function type-check). Five files conflicted (`CLAUDE.md`, `docs/claude-code-integration.md`, `docs/data-model.md`, `docs/plan.md`, `plugin/scripts/hook.mjs`); each was resolved by keeping both sides. #11's code had no use of the share's removed `pid`, and `SessionEnd` is still handled first in `handle()`. #11 sweeps old command files, so a quit mid-turn leaves none behind for long.
- After the merge: plugin 184/184 on Node 26 and Node 20; web 106/106; lint, typecheck and build clean; `deno check` (Deno 2.1.4 in Docker) exit 0; pgTAP 268/268; `db:types` unchanged; `validate:plugin` passes; gitleaks found no leaks in the branch's commits.
- `hook.mjs` is 425 lines after the merge (#11 added about 38 to the 387); `session-end.mjs` is 140.

## Architecture review (Dec 9)

`/pr-architecture-review` found two Strong findings and one Worth exploring; Ali asked for all three.

- **Strong: the process note's key was worked out in `hook.mjs`.** `session-end.mjs` now exports `takeProcessNotice()`, and `processNoticeKey` is private to it. `hook.mjs` no longer knows notes are keyed by `pid-<CLAUDE_PID>`.
- **Strong: `pendingStopIds` was exported for one caller's check.** `finishStopsDetached()` now starts nothing when no stop is pending, and `pendingStopIds` is private.
- **Worth exploring: the "no session id on the command line" test read the source.** It now holds the finisher open (server hanging) and checks `ps -A -ww -o args=`: the finisher is listed, and no finisher line holds the session id. It failed against a copy that put the ids on the command line, and passes now.
- **Found while checking on Linux (Docker, `node:20`):** "SessionStart resume retries pending stops too" failed every time. `sessionStart` started the detached finisher before stopping the resumed session's own share. On Linux the child started late enough to see that share already pending, and sent its stop a second time. It now starts the finisher after the resume's own stop. CI runs on Linux, so this would have failed there.
- **Verified:** plugin tests 184/184 on Linux Node 20 (twice) and Node 24 in Docker, and on macOS Node 26 and Node 20; typecheck and lint clean. `hook.mjs` is 427 lines and `session-end.mjs` is 151.
