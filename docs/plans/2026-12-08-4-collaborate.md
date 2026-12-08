# Plan — /collaborate: start sharing this session and print the link

**Ticket:** [#4 /collaborate: start sharing this session and print the link](https://github.com/alihusseini07/tap-in/issues/4) · **Milestone:** M1 · Session log · **Branch:** `feat/collaborate`

> `/collaborate` is the base everything else builds on. Today the plugin is installed but does nothing: every hook reads its event and exits, and the skill just says sharing isn't built. This issue makes `/collaborate` turn sharing on for the current session. It creates the `sessions` row and a session-wide `links` row through the Edge Function, then shows the host the `/s/<token>` link. From then on, the hooks forward each event to the Edge Function. Before `/collaborate`, they still send nothing. It also adds a way to stop sharing that revokes every link for the session. Merges #7.

## Success criteria

1. **From the issue:**
   - With the plugin installed and no `/collaborate`, a session sends nothing. A test points the hooks at a local listener and checks it gets **zero** requests for all five events. (Today's tests only check that stdout is empty.)
   - After `/collaborate`:
     - the `sessions` and `links` rows exist;
     - the host sees the link;
     - events from that point on reach the Edge Function.
2. **Stopping sharing:**
   - revokes every link for the session, `/d/` links included;
   - marks the session `ended`;
   - stops the hooks sending anything.

   It stops locally first, so it works even when the server is unreachable.
3. **Running `/collaborate` again:**
   - while sharing: shows the same link, and creates no new rows;
   - after stopping: shares the same session again with a new link. The old links stay revoked.
4. **Privacy holds:**
   - In #4 the hooks send only an envelope: session id, event name, and `tool_use_id` / `tool_name` where present. `/tap-in:collaborate` also sends the project's folder name, never the full path.
   - Prompts, tool input and output, Claude's replies and `transcript_path` are not sent until redaction exists (#5, #6).
   - The Edge Function logs ids and event names only, never the link token or content.
5. **Fails open:** if the server is unreachable or slow, every hook exits 0 within a few seconds, well inside its 10 s timeout. The host's session carries on.
6. CI stays green:
   - plugin tests on Node 20 and 24;
   - `supabase test db`;
   - `npm run db:types` leaves the types unchanged after they're regenerated;
   - `validate:plugin --strict`.

## Approach

### How `/collaborate` runs (Stage 1 decides between two)

The skill has to get the hooks' `session_id`, the server URL from the plugin settings, and a local place to record "sharing is on". There are two candidates. Each has an open point the #1 spike didn't settle, so Stage 1 tests both in a real interactive session before anything is built:

- **A. The skill runs a script.** `SKILL.md` runs `` !`"${CLAUDE_PLUGIN_ROOT}/scripts/collaborate.sh"` ``, as proposed in the integration doc. The script reads `CLAUDE_CODE_SESSION_ID`, which is undocumented but was tested in #1.
  - Open: does an interactive host get an approval prompt, and does `allowed-tools` in the frontmatter remove it?
  - Open: does the script see `CLAUDE_PLUGIN_OPTION_*` (the server URL)? `CLAUDE_PLUGIN_DATA` already wasn't set for it in #1.
  - If the session id is missing, the script refuses and says so; it never guesses.
- **B. The UserPromptSubmit hook does it.** The hook already has `session_id` on stdin and the plugin settings in its environment, so it needs nothing new.
  - When the host's prompt starts with `/tap-in:collaborate`, the hook starts sharing itself. Plain `/collaborate` typed interactively reaches the hook as `/tap-in:collaborate` (Stage 1). It shows the link with a `systemMessage`, and adds it as `additionalContext` so Claude can repeat it.
  - The skill body then only tells Claude to repeat the link.
  - Claude can't trigger this, since only a prompt the host submits fires UserPromptSubmit. That's on top of `disable-model-invocation`.
  - Open: does UserPromptSubmit fire for a plugin skill's slash command, and what prompt text does it see in each case: plain `/collaborate` picked from the autocomplete, the full name, and in `-p`?

**B, the UserPromptSubmit hook** (Stage 1; Ali, Dec 8). It needs one code path and no permission rules, and the settings reach it the documented way. A works too, with `allowed-tools` and an unquoted command, and stays the fallback.

### Where "sharing is on" lives

**A local file per session:** `~/.claude/tap-in/sharing/<session_id>.json`, holding the link and the session row's id, with mode 0600.

- Every hook checks for it first. If it's missing, the hook exits at once with no network call, so "nothing is sent before `/collaborate`" holds by construction.
  - Asking the server on every hook would break that rule, and cost a round trip.
- **A fixed path, not `CLAUDE_PLUGIN_DATA`:**
  - the skill script can't see `CLAUDE_PLUGIN_DATA` (#1);
  - its folder name differs between `--plugin-dir` and an installed copy.
- **`TAP_IN_HOME` overrides the folder**, so tests never touch the real home folder.
- **Session ids are checked** before they're used in a file name (UUID shape only), so a crafted id can't write outside the folder.
- **After `/clear`, Claude Code gives the session a new id**, so the new conversation isn't shared. The old share is stopped too (Ali, Dec 8, after Stage 1):
  - the flag file stores `CLAUDE_PID`, which is the same before and after `/clear`;
  - SessionStart with `source: "clear"` stops every share whose flag has the same `CLAUDE_PID`, as on resume.
- **A resumed session doesn't keep sharing** (Ali, Dec 8; may change later). Stage 1 checks whether `--resume` keeps the same `session_id`. If it does, SessionStart (`source: "resume"`) finds the old flag and stops sharing:
  - it deletes the flag;
  - it asks the server to stop (revoke the links, end the session), so old links don't stay open;
  - it shows a one-line `systemMessage`: "Tap In stopped sharing this session when it was resumed. Run /collaborate to share it again."

  That stop call is the only time a hook contacts the server without sharing being on. It sends only the session id, and only for a session the host shared before.

### Reminder while sharing (Ali, Dec 8)

While sharing is on, every UserPromptSubmit shows a one-line `systemMessage`, for example `Tap In: sharing this session · <link> · stop with /tap-in:stop-sharing`. It's read from the local flag file, so it makes no network call. Stage 1 checks how it looks in the terminal. If UserPromptSubmit's `systemMessage` turns out not to display, I'll stop and check with you.

### Database: two server-only SQL functions

New migration, created with `supabase migration new collaborate`:

- **`start_sharing(p_claude_session_id, p_project)`** creates (or reuses) the session and returns `(session_id, token)`. In one statement block:
  - **New session:** insert `sessions` and a session-wide `links` row.
  - **Session is live and has a live session link:** return that link, with no new rows.
  - **Session ended (sharing was stopped):** set `status = 'live'`, clear `ended_at`, and create a new link.
- **`stop_sharing(p_claude_session_id)`**, in one transaction:
  - sets `links.revoked_at = now()` on every live link for the session, `/d/` links included;
  - sets `status = 'ended'` and `ended_at`;
  - returns how many links it revoked.
- **Why SQL functions, not queries in the Edge Function:**
  - the session and its link are created atomically;
  - two `/collaborate`s at once can't create two links;
  - pgTAP tests them in CI, where Edge Functions don't run.
- **Grants**, per "Rules for later migrations":
  - `revoke execute … from public, anon, authenticated`; only the server (`service_role`) can call them;
  - pgTAP checks that a browser can't.
- **No extra check needed for ended sessions.** #3's carry-over asked whether an ended session should still accept steers and answers. Stopping revokes every link, and `send_steer` / `answer_decision` already require a live link (`viewer_name`). So after a stop, viewers can't steer or answer. A pgTAP test proves it.
- `project` is the folder name only (`basename(cwd)`), as the schema requires. `title` and `host_name` stay empty for now.

### Edge Function (`supabase/functions/hook/`)

The function takes one JSON body, `{ action, session_id, … }`, and has three actions:

- **`start`:** calls `start_sharing` and returns `{ url }`.
  - The URL is built by the function from its own env, `TAP_IN_WEB_URL` (default `http://localhost:5173`), plus `/s/<token>`.
  - So the plugin needs no web URL setting, and #32 only changes one server-side value.
- **`stop`:** calls `stop_sharing`.
- **`event`:** looks up a live session by `claude_session_id`. If there isn't one, it ignores the event.
  - It logs the event name and the session row's id. Writing steps is #5's job.
  - It returns `{}`. Later issues return answers and steers here.
- **Database access:** `ctx.supabaseAdmin` from `@supabase/server`, which bypasses RLS and is available in every auth mode (`docs/security.md` in the package).
- **Auth: none** (Ali, Dec 8). `auth: 'none'`, and Claude's session id is the proof (see Open questions).
- **Logs:** ids and event names only. Lesson from palladium and subkonshis: "ids and counts only, never content or secrets".
- **Input checks:**
  - session id must be UUID-shaped;
  - action must be one of the three;
  - bad input gets a 400 with a generic message.

### Plugin

- **`hook.mjs`:**
  - **No flag file:** return at once.
  - **With a flag:** POST the envelope with a hard timeout (`AbortSignal.timeout`, about 3 s), then print nothing (#4 returns nothing to Claude).
  - **Allowed list:** the envelope is built from an allowed list of fields, not by deleting fields from the event. Any new event field stays local until someone chooses to send it.
  - **Start and stop:** handled per Stage 1's pick, in the hook (B) or a small script next to it (A).
- **Server URL:**
  - from `CLAUDE_PLUGIN_OPTION_SERVER_URL`, a new non-sensitive `userConfig` setting `server_url`;
  - the script's own fallback is the local stack (`http://127.0.0.1:54321/functions/v1/hook`), since a setting's default doesn't reach hooks (#1).
- **`/collaborate`:**
  - shows the link plus one line saying how to stop;
  - on failure (server down, no session id), says sharing did **not** start and why.
- **Stop:**
  - a second skill, `/tap-in:stop-sharing` (`disable-model-invocation: true`);
  - it deletes the flag file first, then tells the server;
  - if the server call fails, it says the link may still open until the server is reachable, and to run it again.

### Lessons from other AXL repos (company cards)

- **palladium, subkonshis:** "logging standard: ids and counts only, never client content or secrets." This applies to the Edge Function's logs.
- **palladium:** "never hand-write a migration version." Use `supabase migration new`.
- No card has a share-link or plugin-hook module that fits.
  - axl-website's "Password-protected link" is checked in the browser only, so it isn't a fit.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Spike how `/collaborate` runs (risky part first)

- **Goal:** pick A or B from evidence, before building on either.
- **Changes:**
  - **A throwaway copy of the plugin in the scratchpad.** Nothing in the repo changes except the integration doc. Its hooks and script log what they receive: env names (never values), stdin fields, and prompt text.
  - **Test interactively** (driven through `tmux`, or by Ali if that doesn't work) and in `-p`:
    1. Does UserPromptSubmit fire for `/tap-in:collaborate`, and for plain `/collaborate` picked from the autocomplete? What `prompt` text does it get in each case?
    2. Does `!` in the skill run the script without an approval prompt? With `allowed-tools`? Is `${CLAUDE_PLUGIN_ROOT}` substituted before the permission check?
    3. What does that script's environment contain (`CLAUDE_CODE_SESSION_ID`, `CLAUDE_PLUGIN_OPTION_*`)?
    4. How does a `systemMessage` from UserPromptSubmit (and SessionStart) look in the terminal? This was still open from #1.
    5. Does `--resume` keep the same `session_id`, and does `/clear` change it?
  - **Write the results into `docs/claude-code-integration.md`.** They replace "How `/collaborate` could create the link (proposed for #4)" and answer #1's two interactive open points.
- **Verify:** each question has an observed answer in the doc, and the A/B pick is written into this plan.

**Stage 1 results (Dec 8, Claude Code 2.1.340):** done. Full write-up in `docs/claude-code-integration.md`, "How `/collaborate` starts sharing". Runs were in `-p` and interactive, through a pseudo-terminal, in auto and manual permission modes.

1. **UserPromptSubmit fires for the skill's slash command**, before the skill runs.
   - Plain `/collaborate` picked from the autocomplete arrives as `"/tap-in:collaborate"`, as does the full name.
   - In `-p`, plain `/collaborate` arrives as `"/collaborate"`, but the skill doesn't run. So the hook matches only `/tap-in:collaborate` (and `/tap-in:stop-sharing`).
   - The hook's `additionalContext` reached Claude, which repeated the link.
2. **A skill's `` !`…` `` script:**
   - **Without `allowed-tools`, it fails with no approval prompt,** in manual mode and `-p`. It ran in auto mode.
   - **With `allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/scripts/…:*)` and an unquoted command, it runs with no prompt.** A quoted command failed.
   - `${CLAUDE_PLUGIN_ROOT}` and `${user_config.*}` are substituted in the skill text before the check.
3. **The script's environment:**
   - has `CLAUDE_CODE_SESSION_ID`;
   - has no `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PLUGIN_DATA` or `CLAUDE_PLUGIN_OPTION_*`.
   - Hooks get `CLAUDE_PLUGIN_OPTION_SERVER_URL` once the setting has a value.
4. **`systemMessage` shows** as `⎿ UserPromptSubmit says: …` and `⎿ SessionStart:startup says: …`. So the reminder on each prompt and the resume message will both be visible.
   - When a skill's `!` command fails, the hook's `systemMessage` for that prompt isn't shown.
5. **Session ids:** `--resume` and `--continue` keep the same `session_id`, with SessionStart `source: "resume"`. `/clear` gives a new one, with `source: "clear"`.
   - So "a resumed session stops sharing" is needed, and works as planned.
   - After `/clear`, sharing stops for the new id. Its old links stay live until the host stops sharing, which can't be done from the new id.

**Pick: B**, the UserPromptSubmit hook (Ali, Dec 8).

**Deviation:** `/clear` leaves the old session's links live. **Ali (Dec 8): stop it, like resume,** using `CLAUDE_PID` as below.

- SessionStart after `/clear` gets only the new id. Its fields are `session_id`, `transcript_path`, `cwd`, `source` and a few more, but not the previous id.
- So nothing in the plan stops the old share. The flag for the old id just sits there, and its links stay open.
- **Chosen:** store the Claude Code process id (`CLAUDE_PID`, in every hook's environment, undocumented) in the flag file. On SessionStart with `source: "clear"`, stop every share whose flag has the same `CLAUDE_PID`:
  - delete the flag;
  - send one stop call;
  - show "Tap In stopped sharing because the conversation was cleared."

  It's the same rule as resume.
- **Or leave it:** the old links stay open until the server-side session is stopped some other way.

### Stage 2: Server side (migration + Edge Function)

- **Goal:** the server can start and stop sharing and receive events, all checked without the plugin.
- **Changes:**
  - **Migration:** `start_sharing`, `stop_sharing`, and the grants.
  - **pgTAP tests** in `supabase/tests/database/`:
    - start creates one session and one link;
    - a re-run while live returns the same token;
    - a restart after stop creates a new link, and the old ones stay revoked;
    - stop revokes `/s/` and `/d/` links;
    - after stop, a viewer can't read, steer or answer;
    - `anon` and `authenticated` can't call either function.
  - **Regenerated `web/src/lib/database.types.ts`.**
  - **`supabase/functions/hook/index.ts`:** the three actions, input checks, `TAP_IN_WEB_URL`, and logs with ids only.
  - **`docs/data-model.md`:** the two functions, plus the "Who uses what" row for #4.
- **Verify:**
  - `supabase db reset`, `supabase test db` and `npm run db:types`, with no diff after the commit;
  - against `supabase functions serve`, with curl and a fake session id:
    - `start` returns a URL, and a re-run returns the same one;
    - `event` on an unknown session is ignored;
    - `stop` revokes the links;
    - the function's log lines hold no token or content.

**Stage 2 results (Dec 8):** done.

- **Migration `20261208222756_collaborate.sql`** (made with `supabase migration new`):
  - `start_sharing` and `stop_sharing` run with the caller's rights (no `security definer`), since only `service_role` calls them.
  - `start_sharing` locks the session row before checking for a link.
- **pgTAP:** `collaborate.test.sql` has 36 checks, and `supabase test db` passes 117 of 117 with `access.test.sql`. Covered:
  - anon and signed-in browsers can't call either function;
  - first start, a start while live (same token, one link), and a stop that revokes the `/s/` and `/d/` links and ends the session;
  - after the stop, viewers from either link can't read, steer, answer or re-join;
  - a restart makes a new link while the old ones stay revoked, and keeps `project`;
  - stopping an unknown session returns 0 and creates nothing;
  - a blank id is refused.
- **Types:** `database.types.ts` was regenerated; only the two functions were added.
- **Edge Function**, checked with curl against `supabase functions serve` and a made-up session id:
  - an event before start: `{}`, and nothing logged;
  - start: returns a URL, and `project` `/Users/fake-user/code/demo-app` was stored as `demo-app`;
  - start again: the same URL, `reused: true`;
  - an event while live: logged;
  - stop: `links_revoked: 1`;
  - an event after stop: ignored;
  - restart: a new URL;
  - stopping an unknown session: 0;
  - bad id, action, event name or body: 400; GET: 405.
  - **10 starts at once for a new session:** one link, and every call got the same URL.
  - **The function's log lines** hold only row ids, event names and counts. A grep for the tokens, Claude's session id and the fake path found nothing.
- **Other checks:**
  - `npm run typecheck`, `npm run lint` and `npm test` (plugin 13/13, web 3/3) pass.
  - gitleaks found nothing in the changed folders. Its only hits were the local stack's own keys in `supabase/.temp/`, which is gitignored.
- **Differences from the plan:**
  - `start` returns `{url, reused}`, not just `{url}`.
  - `stop` logs only the count of revoked links, since there's no session row id to hand.
- **Also passed:** `npm run build` and `npm run validate:plugin` (strict).
- **Not type-checked:** the Edge Function's TypeScript. There's no Deno on this laptop, and no CI job for it; the edge runtime strips types without checking them. It ran correctly in every case above. Follow-up: [#42](https://github.com/alihusseini07/tap-in/issues/42) adds `deno check` to CI.

### Stage 3: Plugin

- **Goal:** the plugin turns sharing on and off, and forwards envelopes only while sharing.
- **Changes:**
  - `hook.mjs`: the flag check, the envelope, the POST with a timeout, and start/stop (per Stage 1).
  - `skills/collaborate/SKILL.md` rewritten, plus a new `skills/stop-sharing/SKILL.md`.
  - `plugin.json`: `userConfig.server_url`. `network.hosts` waits for the hosted project (#32).
  - The reminder on each prompt, and stopping on resume (if Stage 1 shows resume keeps the id).
- **Tests first**, in `plugin/test/`, with a `node:http` listener that records requests and a temp `TAP_IN_HOME`:
  - no flag: zero requests for all five events, and stdout stays empty;
  - flag set: one request per event, whose body has **only** the allowed fields (a test event carrying a fake prompt, tool input and response shows none of them in the body);
  - server unreachable, or slow (it never replies): exit 0 in under about 4 s;
  - start: writes the flag (mode 0600) and shows the link;
  - stop: deletes the flag even when the server is down, and says so;
  - a session id with `../` is refused, and no file is written;
  - while sharing: UserPromptSubmit prints the reminder `systemMessage` and makes no request for it;
  - SessionStart with `source: "resume"` and an old flag: deletes the flag, sends one stop request, and shows the "stopped sharing" message. Other SessionStarts with no flag send nothing.
  - SessionStart with `source: "clear"`: stops the shares whose flag has the same `CLAUDE_PID` (one stop request each) and leaves other processes' flags alone.
- **Verify:** `npm test` (and `npm test -w plugin` on Node 20), `npm run typecheck`, `npm run validate:plugin`.

**Stage 3 results (Dec 8):** done.

- **`plugin/scripts/hook.mjs`:**
  - **Not shared:** with no share file for the session, a hook returns before any network call.
  - **Commands:** `/tap-in:collaborate` and `/tap-in:stop-sharing` are matched only at the start of a host prompt. Plain names don't count.
  - **Share file:** written as mode 0600 in `~/.claude/tap-in/sharing/` (`TAP_IN_HOME` overrides the folder), holding the link, `CLAUDE_PID` and when sharing started.
  - **While shared:** each event sends an envelope built from an allowed list (`session_id`, `hook_event_name`, `tool_use_id`, `tool_name`).
  - **Timeouts:** 3 s for events and 6 s for start and stop, against the hooks' 10 s limit.
  - **SessionStart:**
    - `resume` stops its own share;
    - `clear` stops shares with the same `CLAUDE_PID`;
    - `compact` keeps sharing, since it's the same conversation. This case wasn't in the plan.
- **Skills:**
  - `collaborate/SKILL.md` and the new `stop-sharing/SKILL.md` tell Claude to repeat the hook's result and never invent a link.
  - If the hook gave no result, Claude says sharing didn't start (or didn't stop).
- **`plugin.json`:** `userConfig.server_url`, with the local stack as its default. The script has the same fallback, since a default doesn't reach hooks.
- **Fixes after review** (found before reporting):
  - **A stop the server didn't confirm couldn't be retried.** The share file was deleted first, so `/tap-in:stop-sharing` then said "isn't sharing". Now:
    - a stop marks the file `stop_pending` (nothing more is sent), and deletes it only once the server confirms;
    - `/tap-in:stop-sharing` retries every pending stop, including ones left by `/clear` under the old session id.
  - **Resume and `/clear` claimed "stopped sharing"** even when the server was down. They now say the links may still open, and how to turn them off.
  - **Re-running `/tap-in:collaborate` while shared, with the server down,** said "nothing was shared". It now shows the stored link and keeps sharing.
- **Tests:** `plugin/test/hook.test.mjs` has 39 tests (36 before the fixes), with a `node:http` listener as the Edge Function and a temp `TAP_IN_HOME`.
  - **Deviation from "tests first":** the tests were written right after the script, not before. To check they test something, I ran them against the committed (no-op) hook: 16 failed, and the 20 that passed are the "sends nothing" cases the old script also meets. Against the new script: 39/39, after the fixes.
  - **Covered:**
    - zero requests for all five events while not shared;
    - plain `/collaborate` and a mid-prompt `/tap-in:collaborate` don't start sharing;
    - a non-UUID session id writes nothing;
    - start: the request body, the 0600 file, the link in both messages; also with arguments, server down, server error, and a server that never answers (gives up in under 8 s);
    - while shared: an envelope only. The fake prompt, tool input and output, reply and paths appear in no request body;
    - while shared: a prompt gets the reminder, for the host only (no `additionalContext`);
    - a hanging server: an event gives up in under 4.5 s;
    - stop: normal, then nothing more sent; when not shared (sends nothing); server down (stop pending, no events or reminder, then a retry turns the links off);
    - `/tap-in:collaborate` while shared with the server down keeps the stored link;
    - resume of a shared session (server up and down), and of one that wasn't;
    - `/clear` with the server down, then `/tap-in:stop-sharing` in the new conversation, retries the old stop;
    - compact keeps sharing;
    - `/clear` stops only the same process's shares;
    - bad JSON and empty stdin;
    - the sh wrapper, with and without Node.
- **Checks:**
  - `npm test` (plugin 39/39, web 3/3), `npm run typecheck`, `npm run lint` and `npm run validate:plugin` (strict) pass.
  - gitleaks finds nothing in `plugin/` or `docs/`.
  - **Known cost:** while the server hangs, each event waits up to 3 s, so one tool call (PreToolUse plus PostToolUse) can take about 6 s longer. When it's down (connection refused), the wait is milliseconds.
  - **Node 20 not run locally:** downloading Node 20 here was blocked. CI's `plugin-node20` job covers it. The script uses nothing newer than Node 18 (`fetch`, `AbortSignal.timeout`).
- **Smoke test** of the real script against the local Edge Function (not Claude Code; that's Stage 4):
  - an event before `/collaborate`: no request;
  - `/collaborate`: link shown;
  - an event and a prompt: logged by the function, and the reminder shown;
  - `/tap-in:stop-sharing`: links revoked and the session `ended`;
  - an event after the stop: no request.

### Stage 4: End to end, and docs

- **Goal:** the issue's "done when", seen in a real session.
- **Changes:** docs only.
  - **CLAUDE.md:** status line, repo layout (the new skill, the flag folder) and the key behaviours wording.
  - **`docs/claude-code-integration.md`:** the final `/collaborate` flow.
  - **`docs/plan.md`:** record Ali's #4 decisions (no plugin secret, `/tap-in:stop-sharing`, a reminder on every prompt, resume and `/clear` stop sharing). Its "how the plugin proves itself is decided in #4" line was updated too.
  - **Before the end-to-end check:** `supabase db reset`. Stage 2's curl runs left two fake sessions in the local database.
- **Verify, with `claude --plugin-dir plugin` and the local stack:**
  1. Run a session without `/collaborate`, with a tool call or two. `supabase functions serve` logs nothing, and the `sessions` table is empty.
  2. Run `/collaborate`. The host sees the link, the `sessions` and `links` rows exist, and opening the link reaches the `/s/` page. The page itself is still the #2 placeholder; #13 builds it.
  3. Make more tool calls. The function logs `PreToolUse`, `PostToolUse` and the rest for that session.
  4. Run `/tap-in:stop-sharing`. The links are revoked, the session is `ended`, and later tool calls log nothing.
  5. The secret scan passes locally (gitleaks command in CLAUDE.md).

**Stage 4 results (Dec 8):** done.

**End to end:** a real interactive `claude --plugin-dir plugin` session (Claude Code 2.1.340, auto mode, driven through a pseudo-terminal) in a fresh folder holding a fake `notes.txt`. It ran against the local stack after `supabase db reset`, with `supabase functions serve` running. The database and the function's log were checked after each step.

1. **Before `/collaborate`:** a prompt that read `notes.txt`. `sessions` was empty, and the function logged nothing. No share file.
2. **Plain `/collaborate`, picked from the autocomplete:**
   - the host saw `UserPromptSubmit says: Tap In is sharing this session … http://localhost:5173/s/<token> · Stop with /tap-in:stop-sharing`, and Claude repeated the same link;
   - one `live` session (`project = e2e`) with one live link;
   - the function logged `start`;
   - the share file held the link, `CLAUDE_PID` and when sharing started.
3. **A prompt that read `notes.txt` again:**
   - the reminder showed under the prompt;
   - the function logged `UserPromptSubmit`, `PreToolUse`, `PostToolUse` and `Stop` for that session (plus the `Stop` that ended the `/collaborate` turn).
4. **`/tap-in:stop-sharing`:**
   - the host saw "Tap In stopped sharing…";
   - the session was `ended` with 0 live links;
   - the function logged `stop` with 1 link revoked;
   - the share file was gone.
5. **Another prompt that read the file:** the function logged nothing more.
6. **The `/s/<token>` link** returned 200 from `npm run dev:web` (still #2's placeholder page; #13 builds it). The dev server was stopped afterwards.

**Docs:**

- **CLAUDE.md:** status line, how `/collaborate` and `/tap-in:stop-sharing` work, the no-secret rule, key behaviours (the resume/clear exception, envelopes only, stopping revokes everything, a pending stop), and the repo layout.
- **Integration doc:** the hook table's SessionStart row, and a pointer to the `/collaborate` section.
- **`plan.md`:** a "decided during #4" list, and "How it works".

**Final checks:**

- `npm test` (plugin 39/39, web 3/3), `typecheck`, `lint`, `build` and `validate:plugin` pass;
- `supabase test db`: 117/117;
- `npm run db:types` leaves the types unchanged;
- gitleaks finds nothing in the branch's commits (`origin/main..HEAD`) or in the changed files.

**Stage 4, after review (Dec 8):**

- **"Sends nothing" is now proved by request counts, not only by action lines.** The edge runtime logs `serving the request` for every request, ignored ones included (checked with a curl event for an unknown session). Over the e2e run there were 7 requests and 7 action lines (start, Stop, UserPromptSubmit, PreToolUse, PostToolUse, Stop, stop). So steps 1 and 5 sent zero requests.
- **Node 20:** the plugin tests pass 40/40 in Docker (`node:20`, v20.20.2).
- **Stops now run in parallel** in `/tap-in:stop-sharing` and on `/clear`. One after another, two stops to a hanging server could exceed the 10 s hook timeout. A test covers it (40 plugin tests).
- **`/clear` with the real plugin:** "Tap In stopped sharing because the conversation was cleared" showed; the session was `ended` with its link revoked; the share file was gone.
- **Resume with the real plugin** (`/collaborate`, quit, `claude --continue`):
  - the share was stopped: session `ended`, link revoked, `stop` logged, file gone;
  - **but the host saw no message.** Claude Code doesn't show SessionStart's `systemMessage` on resume. The spike plugin showed the same: only the replayed startup message appeared.
  - **Ali (Dec 8): tell the host on the next prompt.**
    - SessionStart now also writes a one-time note (`~/.claude/tap-in/notices/<session_id>.txt`), which the next UserPromptSubmit shows and deletes.
    - Two tests cover it, for 42 plugin tests: the note shows once and sends nothing, and it's combined with `/tap-in:collaborate`'s own message.
    - Re-run with the real plugin (`/collaborate`, quit, `--continue`, then a prompt): the prompt showed "Tap In stopped sharing this session when it was resumed…", the session was `ended`, and the note was deleted.
- **Follow-up (Ali, Dec 8): quitting Claude Code should end the session.** That's out of scope for #4, and is now [#43](https://github.com/alihusseini07/tap-in/issues/43).
- **Integration doc:** the final flow, plus the resume-message finding.

## Manual steps for Ali

None: #4 stays on the local stack (Ali, Dec 8). If driving an interactive session through `tmux` doesn't work in Stage 1, I'll ask you to run 2–3 short checks in a terminal, with exact steps.

## Out of scope

- **Writing `steps`** (#5): in #4 the function only logs that events arrived.
- **Redaction** (#6). That's why #4 sends no content at all.
- **The `/s/` page itself** (#13). Deploying the web app (#32).
- **Ending the session when Claude Code exits** (a SessionEnd hook): left for #43 (Ali, Dec 8). Until then, a resumed session stops sharing at its next start.
- **The hosted Supabase project**, `network.hosts` and the plugin's default hosted `server_url`: these come with #32.
- **Host name and title** on the session.

## Open questions

All answered by Ali on Dec 8:

- ~~How does the plugin prove itself to the Edge Function?~~ **No secret.** `auth: 'none'`, and Claude's session id is the proof.
  - It's random, and browsers can never read it (column grant).
  - Accepted risk: anyone who finds the function URL can create junk sessions for made-up ids. That's spam, not access to anyone's session.
- ~~Local only, or a hosted Supabase project in #4?~~ **Local only.** The hosted project comes with #32.
- ~~Stop command: shape, and does it end the session?~~ **A separate `/tap-in:stop-sharing`.** It revokes every link and marks the session `ended`.
- ~~A reminder that sharing is on?~~ **Yes, on every prompt.** A one-line `systemMessage` from UserPromptSubmit.
- ~~Does a resumed session keep sharing?~~ **No.** Sharing stops when a session is resumed, and the host runs `/collaborate` again to share it. This may change later.
