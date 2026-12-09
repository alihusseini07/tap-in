# Plan — ask_teammate MCP tool: create a decision and return immediately

**Ticket:** [#8 ask_teammate MCP tool: create a decision and return immediately](https://github.com/alihusseini07/tap-in/issues/8) · **Milestone:** M3 · Decision hand-off · **Branch:** `feat/ask-teammate`

> The first piece of the decision hand-off (epic #48). The plugin gets a small MCP server, hand-written plain JavaScript with no SDK (#2), that exposes one tool: `ask_teammate`. When Claude hits a decision that belongs to someone else, it calls the tool with the question, the options and their trade-offs, its recommendation, and the brief's context. The host approves the call in Claude Code's normal permission prompt. On the host's laptop, the server starts sharing the session if it isn't shared yet, redacts every field, and sends the brief to the Edge Function. The function creates the `decisions` row and a `/d/<token>` link in one database call. The tool returns at once: "Sent to Maya (designer). Don't make this decision yourself; continue with work that doesn't depend on it." The host also sees the brief link directly, as a line under the call, to pass on until Slack delivery (#23). The brief page is #9, delivering the answer back to Claude is #10, and `/ask-teammate` is #11. Until #9, the decision already shows on the live session page (#13's `DecisionItem`).

## Decisions (Ali, Dec 9)

- **`ask_teammate` starts sharing if the session isn't shared.** `/collaborate` is the base the features build on, not a step the host must always take first. That applies even after the host stopped sharing: it starts again, with a new link if the old ones were revoked.
  - **The consent is the host's permission prompt for the call.** The plugin doesn't auto-allow the tool. If the host picks "always allow", or runs in a mode that skips prompts, a call can start sharing with no explicit OK. Stage 1 checks how auto mode treats it.
  - **When the tool starts sharing, the host is told what's shared,** exactly as `/collaborate` tells them: the `/s/` link, and that prompts, commands, output and replies are shared, with secrets redacted.
  - This changes two lines in CLAUDE.md ("Nothing is sent until the host runs `/collaborate`"; "Claude can never start sharing by itself"), and `docs/plan.md`. Both are updated in Stage 4.
- **Delivery before Slack:** the brief link reaches the host two ways:
  - Claude repeats it in the chat, from the tool's result;
  - the PostToolUse hook shows it as a line under the call ("Tap In sent a brief to Maya (designer): <link>"), so the host gets the exact link even if Claude garbles it.
  - The host copies it to the teammate. Anyone with the `/s/` link also sees the decision on the live page.
- **An optional `assignee`,** so the reply reads "Sent to Maya (designer)", or "Sent to the designer" without one.
- **Keep Claude Code's permission prompt** for `ask_teammate`, so the host sees each brief before it leaves.

**Stage 1 decisions (Ali, Dec 9):**

- **The tool finds its session from a per-call file.**
  - The PreToolUse hook for `ask_teammate` (which has the true `session_id`) writes `~/.claude/tap-in/calls/<tool_use_id>.json`. It's local only; nothing is sent.
  - The MCP server reads it by `_meta["claudecode/toolUseId"]`, so it's exact for every call, even after `/clear`.
  - The env id is the fallback if the file is missing.
  - On success the server adds the links to the same file, and the PostToolUse hook reads them for the host's line, then deletes the file. That avoids parsing the tool's text.
  - Files more than a day old (denied calls) are swept at the next PreToolUse.
- **A toggle for when Tap In asks the host,** set by asking Claude, for now. Ali later wants a web page that introduces Tap In and sets this up.
  - `ask_only_to_start` (the default): the PreToolUse hook forces the permission prompt (`ask`) when a call would start sharing, even in auto mode.
  - `always`: it forces the prompt for every `ask_teammate` call.
  - Kept in `~/.claude/tap-in/settings.json` (`ask_prompt`: `"start"` or `"always"`).
  - A second MCP tool, `set_ask_prompt`, changes it. Moving to `always` (stricter) just applies; moving back to `start` forces a prompt, so Claude can't loosen the safeguard on its own.
- **Stage 4 may add the migration to the local stack shared with #9** (`supabase migration up`).

## Success criteria

1. **From the issue:** Claude calls the tool in a real session (`claude --plugin-dir plugin`, against the local stack) and gets the non-blocking reply at once.
2. **From the issue:** the decision row holds every brief field: `role`, `assignee`, `question`, `options` (`{label, tradeoff}`), `recommendation`, `recommendation_reason`, `blocking`, and `brief` (`why_you`, `affects`, `undo`, `context` {`goal`, `decisions_so_far`, `constraints`}, `evidence`), plus `source = 'claude'` and the call's `tool_use_id`.
3. **An unshared session starts sharing on the call.**
   - The share file is written as `/tap-in:collaborate` writes it (`url`, `pid`, `started_at`). From then on the hooks send steps and show the reminder, and `/tap-in:stop-sharing`, resume and `/clear` stop it as usual.
   - The host sees the "now sharing" message with the `/s/` link.
   - A stopped (or `stop_pending`) session starts sharing again the same way.
4. **The host sees the brief link** as a line under the call, and Claude's result carries it too.
5. **Every value is redacted on the laptop** with `redact.mjs` (the same patterns, `.env` values and secret-named environment variables), and the home folder becomes `~`. If redaction throws, nothing is sent, sharing isn't started, and the tool says so (fail closed).
6. **The reply is honest.** The tool says "Sent" only when the server confirms the row. Otherwise (the server can't be reached within a short timeout, or sharing couldn't start) it says "not sent" and why, so Claude can tell the host.
7. **Bad input gets a clear error Claude can fix.** Over-long fields, more than 5 options, a blank label, or a recommendation that isn't one of the option labels: an `isError` result naming the problem, before anything is sent. Nothing is cut silently, because `answer_decision` matches answers by label.
8. **Idempotent:** a repeat of the same `tool_use_id` returns the same decision and link, with no second row.
9. **Server side follows the migration rules:** the new function is server-only (`execute` revoked from `public`, `anon`, `authenticated`), with pgTAP tests. The decision row and its `/d/` link are created together, for a live session only. The Edge Function logs ids only.
10. **Checks pass:** `npm test` (Node 24 and 20), `npm run typecheck`, `npm run lint`, `npm run build`, `npm run validate:plugin` (`--strict`), `supabase test db`, and `npm run db:types` leaves the types unchanged.

## Approach

### How the server finds its session (Stage 1 confirms)

- **Session:** from `CLAUDE_CODE_SESSION_ID` in the MCP server's environment. It's undocumented, and was seen in #1 on 2.1.339; the repo now pins 2.1.337.
- **Call id:** from `_meta["claudecode/toolUseId"]` on each `tools/call`. Also undocumented.
- **Risk, sharper now that the tool starts sharing:** the env var is fixed when the server starts. If the server keeps running across `/clear`, a call would share the old, cleared conversation's id. The new conversation's hooks wouldn't see that share, and the decision would land on the wrong session.
- **Stage 1 tests what really happens.** If the id goes stale, the fix is a local file per Claude Code process:
  - SessionStart writes `~/.claude/tap-in/current/<CLAUDE_PID>.json` holding the current `session_id`;
  - the MCP server reads it by its own Claude Code pid (`CLAUDE_PID` if it has it, else its parent's pid).
  - Keyed by process, two sessions running at once can't clash (#1's objection to a shared file). Nothing is sent.
- **#1's "PostToolUse confirms the link" is dropped.** `decisions.session_id` is required, so a decision always has its session when it's created, and there's nothing for the hook to fill in. Getting the right id up front (above) is what matters.

### The plugin

- **`plugin/.mcp.json`:** one stdio server, `tapin`, so the tool is `mcp__plugin_tap-in_tapin__ask_teammate`.
  - It runs `node ${CLAUDE_PLUGIN_ROOT}/scripts/mcp.mjs`.
  - `env` passes `CLAUDE_PLUGIN_OPTION_SERVER_URL: ${user_config.server_url}`. A setting's default reaches MCP config (#1), so the server reads the same variable as the hooks.
- **`plugin/scripts/share.mjs` (new, extracted from `hook.mjs`):** the share-file helpers, the server URL, `post()`, and the core of starting a share (call `start`, write the share file, return the link).
  - `hook.mjs` imports them. It's a move with no behaviour change, and its tests stay green.
  - It's needed because `hook.mjs` runs `main()` and exits when imported. One way to start sharing, used by both.
- **`plugin/scripts/mcp.mjs` (new): MCP over stdio, by hand.** Newline-delimited JSON-RPC 2.0, no SDK.
  - `initialize`: replies with a protocol version (the client's, if we support it), `capabilities: {tools: {}}` and `serverInfo`.
  - `notifications/initialized` and other notifications: no reply.
  - `tools/list`, `tools/call`, `ping`; `-32601` for an unknown method.
  - Only JSON-RPC goes to stdout; anything else goes to stderr.
  - The exact protocol details come from the MCP spec in Stage 3, not from memory.
- **`ask_teammate`'s input** (JSON Schema in `tools/list`). The description tells Claude when to use it (a decision that belongs to someone else), that calling it shares the session, and to put in only what the decision needs, never secrets:

  | Field | Required | Goes to |
  | --- | --- | --- |
  | `question` (1–500) | yes | `question` |
  | `role` ("designer", ≤100) | yes | `role` |
  | `assignee` (a name, ≤100) | no | `assignee` |
  | `options`: up to 5 `{label (1–200), tradeoff}` | no (empty means approve or reject) | `options` |
  | `recommendation` (an option's label, ≤200) | no | `recommendation` |
  | `recommendation_reason` (≤2,000) | no | `recommendation_reason` |
  | `why_you`, `affects` (list), `undo` (`easy`/`hard`) | no | `brief` |
  | `context`: `{goal, decisions_so_far: [{what, by}], constraints: []}` | no | `brief.context` |
  | `evidence`: `[{title, body}]` (bodies capped) | no | `brief.evidence` |
  | `blocking` (default false) | no | `blocking` |

  - `brief` is built from these keys only, so no stray input leaves the laptop.
  - Free-text caps for `brief` (e.g. 2,000 characters per evidence body, 5 evidence items) are set in Stage 3 and recorded in `docs/data-model.md`.
- **On a call:**
  1. check the input;
  2. find the session id;
  3. redact every string (fail closed);
  4. if there's no live share, start one (`start` with the project's folder name, then write the share file);
  5. POST `{action: "ask", session_id, tool_use_id, …}`, 6 s timeouts;
  6. reply.
- **The result** (text for Claude, plus `structuredContent` with the links for the hook):
  - **Sent:** "Sent to Maya (designer). Brief link for the host to pass on: <d link>. Don't make this decision yourself; continue with work that doesn't depend on it. The answer will reach you later as a message from Tap In."
  - **Sent, and sharing started:** the same, plus "Tap In started sharing this session to send it: <s link>. Tell the host that prompts, commands, command output and your replies are now shared, with secrets redacted, and that they can stop with /tap-in:stop-sharing."
  - **Not sent:** an `isError` result that says why, and to tell the host.
- **`hook.mjs`, PostToolUse for `ask_teammate`:** reads the tool's result locally and shows the host a `systemMessage`:
  - "Tap In sent a brief to Maya (designer): <d link>";
  - when sharing started, the `/collaborate`-style line first.
  - Nothing extra is sent. The step itself is recorded as usual.
  - Stage 1 checks that PostToolUse's `systemMessage` is displayed, and what `tool_response` looks like for an MCP tool (whether `structuredContent` is there, or only the text).
- **`steps.mjs`:** the generic MCP summary would show "Using `ask_teammate` (`plugin_tap-in_tapin`)". It becomes "Asking the designer" (role, redacted), so the live page reads well.

### The server

- **Migration** (`supabase migration new ask_teammate`): `create_decision(p_claude_session_id, p_tool_use_id, p_source, p_role, p_assignee, p_question, p_options, p_recommendation, p_recommendation_reason, p_brief, p_blocking)` returns `{decision_id, token, reused}`.
  - It works for a `live` session only (null otherwise).
  - It's idempotent on `tool_use_id`: it returns the existing decision and its link.
  - It inserts the decision and its `/d/` link in one transaction.
  - It checks that the recommendation is a label when there are options (`22023`).
  - Server-only grants, mirroring `collaborate.sql`.
  - `source` is a parameter so `/ask-teammate` (#11) can reuse it.
- **Edge Function: new action `ask`.**
  - Validates the field types and lengths, and that `brief` is an object.
  - Calls `create_decision`.
  - Returns `{url: <web>/d/<token>, decision_id, reused}`, `409 {"error": "not live"}` when the session isn't live (the plugin just started it, so that means a race or a bug), and `400` for bad input.
  - Logs ids only.
  - Starting sharing reuses the existing `start` action unchanged.
- **Types:** `npm run db:types`.

### Why this shape

- **The MCP server sends, not a hook.** A PreToolUse hook could create the decision using the documented `session_id`. But PreToolUse runs before the permission prompt, so a call the host denied would already have shared the session and sent the brief. And a hook that fails open would let the tool claim "Sent" falsely. The MCP server only runs once the host has allowed the call, and it knows the result.
- **Starting a share reuses `start` and the share file,** so a share begun by the tool is exactly like one begun by `/collaborate`: same link, reminder, stop, resume and `/clear` handling.
- **One database function** keeps the row and its link atomic, and makes retries safe.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Check the MCP route on the pinned Claude Code (2.1.337)

- **Goal:** confirm the undocumented pieces work on the pinned version, and settle the `/clear` question, before building on them.
- **Changes:** none in the repo. A throwaway plugin in the scratchpad:
  - a stub stdio MCP server whose one tool returns its env (`CLAUDE_CODE_SESSION_ID`, `CLAUDE_PID`, `ppid`, `pid`), the call's `_meta`, and a `structuredContent` field;
  - a hook that logs `session_id`, `tool_use_id`, `CLAUDE_PID` and the tool's `tool_response`, and returns a `systemMessage` on PostToolUse.
- **Verify, interactive and `-p`:**
  - the env id equals the hooks' `session_id`;
  - `_meta` toolUseId equals PostToolUse's `tool_use_id`;
  - after `/clear` and after `--resume`, whether the server restarts and what its env id is then;
  - whether the server can see Claude Code's pid (`CLAUDE_PID`, or `ppid` equal to the hooks' `CLAUDE_PID`);
  - what PostToolUse's `tool_response` holds for an MCP tool (text, `structuredContent`);
  - that PostToolUse's `systemMessage` shows under the call;
  - the permission prompt in default mode, and whether auto mode asks or runs the call.
- **Results** go into `docs/claude-code-integration.md` and this plan. If the id goes stale, the per-process file goes into Stage 3, agreed with Ali first.

**Stage 1 results (Dec 9):** done, on 2.1.337, `-p` and interactive (driven with `expect`), in default and auto modes. Details are in `docs/claude-code-integration.md` ("How `ask_teammate` knows which session it's in", "MCP tool results and permissions").

- **Held:**
  - the env id equals the hooks' `session_id`;
  - `_meta["claudecode/toolUseId"]` equals PreToolUse's and PostToolUse's `tool_use_id`;
  - `--continue` starts a new server with the resumed id.
- **The env id goes stale after `/clear`.** The MCP server kept running (same pid), and its env still held the old id while the hooks had the new one. So the tool needs another way to its session; see "Stage 1 decisions" below.
- **Claude Code's pid:**
  - The server's `ppid` is Claude Code's pid (equal to the hooks' `CLAUDE_PID`).
  - Claude Code doesn't set `CLAUDE_PID` for MCP servers. The one seen was inherited from the outer session that ran the test.
- **PreToolUse fires before the permission prompt:** about 10 s before the call, with the prompt held open for 10 s. So sending from a hook would send before the host approves, which confirms "Why this shape".
- **`structuredContent` replaces the text Claude sees.** With both, Claude got only the JSON. So the tool returns text only. For a text result, PostToolUse's `tool_response` is the content array, which the hook reads the link from.
- **PostToolUse's `systemMessage` shows** under the call ("PostToolUse:mcp__plugin_… says: …").
- **Auto mode doesn't prompt for the MCP tool:** the call just runs. A PreToolUse `permissionDecision: "ask"` forces the prompt in auto mode too, with the hook's reason shown.
- **The handshake:** Claude Code sends `server/discover` before `initialize` (protocol `2025-11-25`). The server answers it with `-32601`.

### Stage 2: Database and Edge Function

- **Goal:** the server can create a decision with its `/d/` link for a live session.
- **Changes:**
  - the migration;
  - `supabase/tests/database/decisions.test.sql`;
  - the `ask` action in `supabase/functions/hook/index.ts`;
  - regenerated types;
  - `docs/data-model.md` (the function, the action, any new `brief` keys and caps).
- **Verify:**
  - pgTAP: creates the row and link with every field, for a live session only; null for an ended or unknown session; idempotent on `tool_use_id`; a bad recommendation gives `22023`; browsers can't execute it; the `/d/` token joins through `join_session` and returns the decision id; `stop_sharing` revokes the `/d/` link;
  - `supabase test db`;
  - a `curl` against `supabase functions serve` with a fake session id;
  - `npm run db:types` leaves no diff after the commit.

**Stage 2 results (Dec 9):** done.

- **Migration `20261209162324_ask_teammate.sql`:** `create_decision`, as planned. One change: everything after `p_question` has a default (`p_source` defaults to `claude`). PostgREST needs every argument that has no default, and the generated types would refuse `null`, so the Edge Function leaves absent fields out, as `start` does with `project`.
- **pgTAP:** `decisions.test.sql`, 30 checks. Seen failing first (no function), then passing; `supabase test db` 216 in all.
- **Edge Function:** the `ask` action. A field that's present but empty, the wrong type or too long gets `400` instead of being dropped; so does a `brief` over 40,000 characters of JSON.
  - `curl`, 16 cases: unknown session `409`; full brief `200` with a `/d/` URL; a repeat gives the same decision and `reused: true`; nine kinds of bad input `400`; minimal `200`; after `stop`, `409`.
  - The rows held every field. The logs held ids only.
- **Types:** regenerated; the only change is `create_decision`. `npm run typecheck` passes.
- **Where it ran:** not on the local stack the #9 worktree shares (project id `tap-in`), but on scratchpad copies of `supabase/` with their own project id and ports.
  - Auto mode refused `supabase db reset` even on a copy, so the first copy got the migration through `psql`.
  - A second, fresh copy (`supabase db start`, as CI does) applied every migration from scratch: `supabase test db` passed and the types matched.
  - Both copies were stopped and removed afterwards.
  - The shared stack doesn't have the migration yet; Stage 4 needs it (see Stage 4).

### Stage 3: The MCP server and the hook line

- **Goal:** `ask_teammate` works from the plugin: it starts sharing when needed, redacts, validates, replies honestly, and the host sees the link.
- **Changes:**
  - `share.mjs` extracted from `hook.mjs`;
  - `mcp.mjs`;
  - `.mcp.json`;
  - the PostToolUse line in `hook.mjs`;
  - the `steps.mjs` summary;
  - `plugin/test/mcp.test.mjs`, plus new cases in `hook.test.mjs`.
- **Verify:**
  - `node --test` spawns `mcp.mjs`, speaks JSON-RPC to it, and uses a local HTTP listener as the Edge Function with `TAP_IN_HOME` in a temp folder (as `hook.test.mjs` does). Cases:
    - initialize, list, ping, an unknown method, a notification gets no reply;
    - shared: one `ask` request with every field, fake keys `[REDACTED]`, the home folder as `~`;
    - not shared or `stop_pending`: `start`, then the share file is written as `/collaborate` writes it, then `ask`, and the result says sharing started;
    - `start` fails: nothing else sent, no share file, "not sent";
    - redaction throws: nothing sent, no share started;
    - the server is down or returns 409: "not sent";
    - bad input: `isError`, nothing sent;
    - stdout holds only JSON-RPC.
  - Hook: PostToolUse for `ask_teammate` shows the link line (and the sharing line when it started); other tools are unchanged.
  - `hook.test.mjs` stays green after the extraction.
  - `npm test` on Node 20 and 24, `npm run typecheck`, `npm run validate:plugin`.

**Stage 3 results (Dec 9):** done.

- **`share.mjs` (new):** the share-file helpers, `post()` and `startShare()` moved out of `hook.mjs` unchanged, plus the call files and the settings file. `/tap-in:collaborate` and `ask_teammate` start sharing through the same `startShare()` and tell the host with the same `sharingMessage()`.
- **`mcp.mjs` (new):** the server, as planned.
  - `prepareAsk` checks and redacts the brief: fail closed, limits checked after redaction, only schema fields kept. The limits are recorded in `docs/data-model.md`.
  - It answers `server/discover` with `-32601` (#8, Stage 1).
  - Results are text only, since `structuredContent` would replace the text Claude sees.
- **`.mcp.json` (new):** the server `tapin`, run with `node` directly so its parent pid is Claude Code's. `server_url` reaches it as `CLAUDE_PLUGIN_OPTION_SERVER_URL`.
- **`hook.mjs`:** `tapInTool` handles the two tools:
  - **PreToolUse for `ask_teammate`:** sweeps old call files, writes the call file, and forces the host's prompt when the call would start sharing, or for every brief with `ask_prompt: always`. The reason shown says what sharing means.
  - **PostToolUse for `ask_teammate`:** shows the brief link (and the sharing message first, when the call started sharing), then deletes the call file. PostToolUseFailure deletes it too.
  - **PreToolUse for `set_ask_prompt` to `start`:** forces the prompt.
  - The header now says sharing starts with `/collaborate` or an approved `ask_teammate` call.
- **`steps.mjs`:** "Asking Maya (designer)", "Asking the designer" and "Changing when Tap In asks the host". It also exports `textCleaner()`, the redactor for text that isn't from a hook event.
- **Tests (written first and seen failing):**
  - `mcp.test.mjs`: 33 tests (protocol, sending, starting a share, failures, redaction, 12 kinds of bad input, fail closed, the setting, a stdout that holds only JSON-RPC);
  - 16 new tests in `hook.test.mjs`;
  - one summary in the summaries table changed on purpose, and a generic MCP case was added.
- **Checks:** `npm test -w plugin` 128 on Node 26 and on Node 20; `npm run typecheck`; `npm run lint`; `npm run validate:plugin` (passes; its plugin-directory notes about a README, licence and icon were there before).

### Stage 4: Real session end to end, and docs

- **Goal:** the issue's "done when", in a real session.
- **Changes:** docs only:
  - `CLAUDE.md`: status, layout, and the reworded key behaviours (a share starts with `/collaborate` or an approved `ask_teammate` call);
  - `docs/plan.md`: the Dec 9 decisions above;
  - `docs/claude-code-integration.md`: "How `ask_teammate` knows which session it's in", now built.
- **Verify:**
  1. Run `supabase start` and `supabase functions serve`, then `npm run dev:web`.
  2. In `claude --plugin-dir plugin`, without `/collaborate`, ask Claude to build something with a decision that's the designer's, so it calls `ask_teammate`.
  3. Approve the prompt.
  4. Check that the reply arrives at once and Claude carries on.
  5. Check that the host sees the sharing line and the brief link.
  6. Check that the reminder shows on the next prompt.
  7. Open the `/s/` link: the decision is on the live page, and later steps keep arriving.
  8. Check that `select * from decisions` shows every brief field.
  9. Check that the `/d/` link opens (the placeholder page until #9).
  10. A second call in the same session reuses the share.
  11. `/tap-in:stop-sharing` revokes both links.
  - For a `-p` rerun, `--allowedTools mcp__plugin_tap-in_tapin__ask_teammate` is needed; a denied call fires no events.

**Stage 4 results (Dec 9):** done.

- **Setup:** `supabase migration up --local` added the migration to the stack shared with #9 (Ali's go-ahead), and `supabase functions serve` served this branch's function. #9's Vite server was already on 5173. `TAP_IN_HOME` pointed at the scratchpad, so the host's real `~/.claude/tap-in` was untouched.
- **A real interactive session** (`claude --plugin-dir plugin --permission-mode auto`, driven with `expect`, on 2.1.337):
  1. Unshared, Claude called `ask_teammate` for Maya (designer). Auto mode still showed the prompt, with the hook's reason ("Tap In: sending this brief to Maya (designer) will start sharing this session…").
  2. Once approved, the host saw the sharing message and "Tap In sent a brief to Maya (designer): …/d/…". Claude got the reply at once, repeated both links, and carried on.
  3. The next prompt showed the reminder.
  4. A second call (the architect) went out with no prompt (auto mode, already shared), and showed its brief link.
  5. `/tap-in:stop-sharing` said it stopped.
- **The database:**
  - both decisions held every field sent (question, role, assignee, options with trade-offs, recommendation and reason, `brief.affects`, `undo`, `context.goal`), `source = 'claude'` and the call ids;
  - the live timeline had "Asking Maya (designer)" and "Asking the architect" as done steps;
  - after the stop, the session was `ended` and all three links (`/s/` and both `/d/`) were revoked.
  - The first prompt has no step, because sharing started during that turn, as expected.
- **A browser's view,** through the publishable key, on a fresh fake share made through `start` and `ask`: an anonymous viewer joined with the `/d/` token, got the decision id back, and read the decision and the session's decisions. After `stop`, it saw none.
- **Docs:**
  - `CLAUDE.md`: status, the MCP server and its rules, the reworded "Nothing is sent until sharing starts", the privacy rule, the layout;
  - `docs/plan.md`: the Dec 9 decisions;
  - `docs/claude-code-integration.md`: the per-call file, and the hooks table.
- **Not checked in a browser:** the live page and the `/d/` page rendering the decision. The live page's `DecisionItem` is #13's tested code, and the brief page is #9.

## Tests first

- **Stage 2:** the pgTAP cases above, written and seen failing before the migration.
- **Stage 3:** `mcp.test.mjs` and the new hook cases, written and seen failing (no `mcp.mjs` yet) before the server is built. After the `share.mjs` extraction, `hook.test.mjs`'s existing cases must pass unchanged.
- **Stage 4** is the manual end-to-end check.

All test data is fake. Keys are built at runtime.

## Manual steps for Ali

None. Everything runs on the local stack. Stage 4 runs a real `claude --plugin-dir plugin` session under the host's own plan, as #4 and #13 did.

## Out of scope

- The brief page (#9), answering and delivering the answer to Claude (#10), `/ask-teammate` (#11).
- Deadlines and fallback (`deadline`, `fallback`; #19), the catch-up card (#20), Claude's reasoning from the transcript (#21).
- Slack delivery (#23), role routing (#25).
- Auto-allowing the tool (Ali, Dec 9: keep the prompt).

## Open questions

- None left from Stage 0. Stage 1 may raise the per-process session file (see "How the server finds its session").

## Pre-PR audit

**Round 1 (Dec 9, after merging `main` with #9):**

- **Fixed: the consent check lived only in the hook.** The hook fails open, so with no call file (the hook timed out, threw, or hooks are off), `mcp.mjs` fell back to the env id and could start sharing with no prompt in auto mode. After `/clear` it would also share a stale id.
  - Now the hook marks the call file `may_start` only on the path where it forces the prompt, and the server starts sharing only with that mark.
  - Without the mark, the server can send to a session that's already shared, but never start sharing one.
  - New tests: no call file and not shared; a call file without `may_start` while not shared; the hook's two marks. The three that cover the change were seen failing before it.
- **Fixed:** two out-of-date lines in CLAUDE.md's layout (who imports `redact.mjs` and `steps.mjs`).
- **Fixed:** `reply()` in `mcp.mjs` takes `unknown` and narrows it, instead of `any`.
- **Fixed ahead of #10:** `handle()` merged a tool's output over the event's with `??`, which would have dropped #10's `additionalContext` on an `ask_teammate` PostToolUse. It now keeps both.
- **For the PR description (Ali's call):** `mcp.mjs` (about 450 lines) and `mcp.test.mjs` (about 610) are over the ~400-line mark. The server is one file on purpose (plain JS, no SDK, no build step), and half of it is the brief's schema and checks.
- **Left on the shared local stack:** the audit's checks left two ended fake sessions, "audit-smoke" and "tap-in", with their links revoked.


**Round 2 (Dec 9): clean.** Every section passes. Two notes for Ali, neither blocking:

- **Restarting a stop-pending share hands back the old link.** If a stop never reached the server, the session is still live there. A later `start` returns the old `/s/` link, which the host believes is off. This is true on `main` already for `/tap-in:collaborate`; an approved `ask_teammate` call is a second way to reach it.
- **Modes that skip every prompt** (`bypassPermissions`) weren't checked. There, the forced `ask` may not show, so a call could start sharing without the host's OK. That's the open risk named under "Decisions".

## Architecture review

**`/pr-architecture-review` (Dec 9), all three findings done (Ali):**

- **Strong:** the schemas and `prepareAsk` move from `mcp.mjs` to a pure `brief.mjs`, as `steps.mjs` is for `hook.mjs`. So `mcp.mjs` no longer needs the realpath "am I main?" guard that let tests import it, and it's now an entry script that just runs. That also settles the audit's size note: `mcp.mjs` is 210 lines and `brief.mjs` 251.
- **Strong:** one `forWhom(role, assignee)` in `share.mjs`, instead of three copies (the hook's prompt, the tool's reply, the step summary). `steps.mjs` also uses `share.mjs`'s tool-name constants now.
- **Worth exploring, done:** one `readSettings()` behind `askPrompt` and `setAskPrompt`, which still keeps other keys (a test now checks that).
- **Checks:** plugin tests 131 on Node 26 and 20; typecheck; lint; `validate:plugin`. In a `-p` smoke run, Claude Code started the server and `set_ask_prompt` replied and wrote the setting.

