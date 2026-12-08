# Plan — Hook approach and plugin bundling (spike)

**Ticket:** [#1 Spike: decide how hooks run (HTTP vs local command hook) and how the plugin bundles MCP + slash command](https://github.com/alihusseini07/tap-in/issues/1) · **Milestone:** M0 · Setup · **Branch:** `spike/hook-approach`

> CLAUDE.md says the plugin's hooks are HTTP hooks posting straight to Supabase. It also says secrets are redacted on the host's laptop before anything is sent, and the brief wants Claude's reasoning from `transcript_path`. Those can conflict. This spike checks the current Claude Code docs, decides how hooks run, confirms how a plugin ships hooks, an MCP server and a slash command (plus how secrets reach them), and records the decision in the docs. No product code: #2 does the scaffold.

## Success criteria

1. `docs/claude-code-integration.md` answers both questions with sources:
   - how hooks run (HTTP, local command hook, or a mix) and why;
   - how a plugin bundles `hooks/hooks.json`, an MCP server and a slash command, and how env vars and secrets reach them.
2. The decision is recorded in `docs/plan.md` ("How it works") and in CLAUDE.md's Architecture section.
3. Knock-on effects on other issues (#4, #6, #8, #11, #21) are flagged to Ali, not edited quietly.

## What the docs say (preliminary, fetched Dec 8)

From https://code.claude.com/docs/en/hooks, `/plugins-reference`, `/mcp` and `/skills`. The quotes came through a summarising fetch, so Stage 1 checks the exact wording on the live pages.

- **SessionStart can't be an HTTP hook.** Only `command` and `mcp_tool` hooks are supported there, and `mcp_tool` hooks are skipped at launch. So SessionStart needs a local command hook whatever else we pick.
- **HTTP hooks send the raw event JSON as the body.** Only header values are interpolated (`allowedEnvVars`). There's no documented way to filter or redact the body. A PostToolUse event carries tool output and a UserPromptSubmit event carries the prompt, so an HTTP hook would send unredacted content off the laptop. That breaks the redaction rule.
- **HTTP responses use the same JSON output schema as command hooks** (`additionalContext`, `permissionDecision`, `updatedInput`). Non-2xx, connection failures and timeouts are non-blocking errors. So both hook types can return answers to Claude equally well.
- **Command hooks:** event JSON on stdin; exit 0 with a single JSON object on stdout gets applied; exit 2 blocks with stderr as the reason. Plugin scripts are referenced with `${CLAUDE_PLUGIN_ROOT}`, and state can live in `${CLAUDE_PLUGIN_DATA}`. `async: true` exists but then the hook can't return anything, so it only suits pure logging.
- **Plugin layout:** `.claude-plugin/plugin.json` (only `name` required), `hooks/hooks.json`, `.mcp.json` (or `mcpServers` inline in `plugin.json`), `skills/<name>/SKILL.md` (preferred over `commands/`). Local dev: `claude --plugin-dir <path>`; check with `claude plugin validate`.
- **Everything is namespaced.** The slash command becomes `/tap-in:ask-lead` (bare `/ask-lead` also works unless another command takes the name). The MCP tool becomes `mcp__plugin_tap-in_<server>__ask_teammate`. Hook matchers must use that full form.
- **Secrets:** `userConfig` in `plugin.json` with `sensitive: true` prompts the host once and stores the value in the OS credential store. It reaches hooks as `CLAUDE_PLUGIN_OPTION_<KEY>` and the MCP config as `${user_config.KEY}`. `.mcp.json` also expands `${VAR}` in a stdio server's `command`, `args` and `env`.
- **Gap: the MCP server isn't told the `session_id`.** Hooks get it on stdin, but nothing documented passes it to an MCP server (it gets `CLAUDE_PROJECT_DIR`, `CLAUDE_PLUGIN_ROOT` and `CLAUDE_PLUGIN_DATA`). `ask_teammate` (#8) must tie each decision to a session, so we need a way across. Candidate: the SessionStart hook writes the session id to a file in `${CLAUDE_PLUGIN_DATA}` that the MCP server reads. Two sessions in one project would clash, so Stage 1 tests this and looks for something better.

## Approach

**Recommendation (Ali decides): every hook is a local command hook running one small Node script.** No HTTP hooks.

The script reads the event from stdin, redacts it, adds what only the laptop can see (the last few turns from `transcript_path`), POSTs it to the Edge Function with the plugin secret, and prints the Edge Function's JSON reply to stdout for Claude Code to apply.

Why this over the alternatives:

- **HTTP hooks only:** ruled out. They can't do SessionStart and can't redact.
- **Mix (command hooks for SessionStart and content-carrying events, HTTP for the rest):** possible. But in practice every event we use carries content: prompts, tool input and output, `AskUserQuestion` questions, and Stop's `last_assistant_message`. So there'd be almost nothing left for HTTP, and we'd keep two code paths.
- **One command script:** one place for redaction (#6) and transcript reading (#21), and the same reply format as HTTP would have used.
  - Cost: a Node process starts on every hook, roughly 50–100 ms each. Stage 1 measures this.
  - Rules: give each hook an explicit timeout, and make the script fail open (print nothing, exit 0) if Supabase is unreachable, so Tap In never blocks the host's session.

Node because it's already on the laptop (v26) and the MCP SDK is TypeScript-first. The language choice is formally #2's.

**Ali agreed to this direction on Dec 8. Stage 1 confirms it before it's recorded as decided.**

## How others at AXL install Tap In

- **Teammates who answer decisions install nothing.** They open a link and tap an answer, with no Claude account.
- **Hosts install the plugin once, from GitHub, using Claude Code's built-in plugin marketplace:**
  1. `/plugin marketplace add alihusseini07/tap-in`
  2. `/plugin install tap-in`
  3. Restart Claude Code. Sharing stays off until they turn it on.
- **The helper script ships inside the plugin.** It needs Node on the host's Mac. To keep that painless:
  - the hook script is one file with no npm dependencies, so there's no install step;
  - if Node is missing, the host sees a clear message with the fix instead of a silent failure;
  - fallback, after the hackathon if needed: compile it to a standalone app that doesn't need Node.
- **Still open:**
  - installing from a private GitHub repo (Stage 1 checks this);
  - how each host's plugin gets its server key, shared or one per person (a later issue).

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Verify the docs and test them on a throwaway plugin

- **Goal:** turn the preliminary findings into verified, sourced answers, and test the uncertain points on the local Claude Code (2.1.339).
- **Changes:**
  - Rewrite `docs/claude-code-integration.md`:
    - Replace "Plugins and hooks" with "How hooks run" (the options, the recommendation and why) and "Plugin bundling" (layout, namespacing, env vars and secrets, local dev). Each claim gets a URL.
    - Fix line 15: `transcript_path` is readable by our command hook.
    - Add the async, timeout and fail-open notes.
  - A throwaway plugin in the session scratchpad, not in the repo. It holds:
    - a command hook that logs its stdin and returns `additionalContext`;
    - an HTTP-type SessionStart hook, to confirm it's rejected;
    - a stub stdio MCP server that dumps its env, to look for a session id;
    - one skill.
- **Verify:**
  - `claude plugin validate` passes.
  - In a `claude --plugin-dir` session:
    - the hook's `additionalContext` shows up for Claude;
    - the skill appears as `/tap-in:...` (and as bare `/...`?);
    - the MCP tool name matches the documented form;
    - we see what the MCP server's env contains.
  - Time the hook script's overhead.
  - **Install as a colleague would:**
    - Push the throwaway plugin to a temporary private GitHub repo. Ask Ali before creating it, and delete it afterwards.
    - Add it with `/plugin marketplace add` and `/plugin install`.
    - Confirm it installs using the existing GitHub login and that the hook script runs from the installed copy.
  - **No Node:** run a session with `node` hidden from the hook's PATH. Confirm the host sees a clear "Node is needed" message and the session carries on.
  - Results are written into the integration doc, including a "Distributing the plugin" section.

**Stage 1 results (Dec 8):** done. Everything is written into `docs/claude-code-integration.md`. In short:

- **The preliminary findings held**, and the exact quotes were checked against the raw doc pages.
- **HTTP hooks:**
  - An HTTP SessionStart hook is skipped without telling anyone; only the debug log mentions it, and `claude plugin validate` misses it.
  - An HTTP PostToolUse hook sent the full raw tool output to our server.
- **The command-hook approach worked end to end:**
  - additionalContext reached Claude from SessionStart, UserPromptSubmit and PostToolUse;
  - both `/tap-in-test:ask-lead` and plain `/ask-lead` worked;
  - the MCP tool name matched the documented form;
  - each hook costs about 33 ms.
- **Session id (answers the open question):**
  - The MCP server gets `CLAUDE_CODE_SESSION_ID` (undocumented).
  - Each tool call carries an id that matches PostToolUse's `tool_use_id` (also undocumented).
  - Plan for #8: use both, rather than the file fallback.
- **New gotcha:** a plugin setting's `default` reaches the MCP server but not hooks. A hook that uses `${user_config.*}` in `args` fails with "option isn't set". The hook script reads the `CLAUDE_PLUGIN_OPTION_*` variables itself, with its own fallback.
- **Distribution:**
  - Installing from a private GitHub repo worked with the existing `gh` login and no prompt.
  - Hooks ran from the installed copy.
  - The no-Node message showed and the session carried on, but it showed on every hook, so the real plugin shows it only at SessionStart.
- **Cleanup:**
  - Done: the local install, marketplace entry and test data were removed.
  - Not done: deleting the GitHub repo `tap-in-plugin-test` needs the `delete_repo` permission, so it's left for Ali.

### Stage 2: Record the decision

- **Goal:** the decision Ali confirms after Stage 1 is written everywhere the docs describe the architecture.
- **Changes:**
  - **CLAUDE.md:**
    - Architecture: command hooks via one local script instead of HTTP hooks; plugin layout; secrets via `userConfig`.
    - Key behaviours: the "HTTP hooks default to 600 s" line becomes command hooks.
  - **`docs/plan.md`:** the "How it works" plugin bullet.
  - **`docs/claude-code-integration.md`:** any line still saying "HTTP hooks".
  - **This plan doc:** brought up to date.
- **Verify:**
  - `grep -ri "http hook"` across docs and CLAUDE.md finds only the "why not" explanation.
  - The issue's "done when" is re-read line by line.

**Change of scope (Ali, Dec 8, before Stage 2):**

- **`/collaborate` is the base, built first.** It turns sharing on and prints the link; decision hand-off builds on top.
- The host's hand-off command is `/ask-teammate` (or similar), not `/ask-lead`.
- The live view must show each concrete action while it happens (reading a file, searching, editing), not spinner text, so people can steer during the work.

So Stage 2 also records these in CLAUDE.md, `plan.md` (including a reordered schedule) and the integration doc.

**Extra tests:**

- **A slash command's script can see the session id** (`CLAUDE_CODE_SESSION_ID`), so `/collaborate` can create the link by itself.
  - Plain `/collaborate` works too, once the skill and its script have permission.
  - Still open for #4: where the "sharing is on" flag lives, and what an interactive host sees the first time.
- **A PreToolUse hook logs "started" before the tool runs.** For `sleep 3` it came about 3.1 s before "finished", so viewers see actions while they happen.

**Not changed:** steers are still delivered on PostToolUse/Stop. The schedule keeps approvals and question cards in the live-session day (now Wed).

**Issue changes** are drafted for Ali to review, not applied:

- #4 and #7 merge into a `/collaborate` issue;
- #11 is renamed to `/ask-teammate`;
- #5 and #13 get the "show each action as it happens" requirement;
- the milestones are reordered.

**Stage 2 results (Dec 8):** done.

- **CLAUDE.md:**
  - What we're building: `/collaborate` as the base, with live actions.
  - Architecture: command hooks, slash commands, settings, distribution.
  - Key behaviours: nothing sent before `/collaborate`; actions shown live; when steers arrive; timeouts.
  - Rules: the privacy line.
- **`plan.md`:**
  - the Dec 8 decisions;
  - the live session must-haves;
  - "How it works";
  - the schedule reordered so the base comes first.
- **Integration doc:**
  - the hook table;
  - how actions are shown live;
  - the plugin layout;
  - how `/collaborate` could create the link (proposed; session-id part tested).

## Tests first

This is a docs spike, so there are no automated tests. The proof is Stage 1's throwaway-plugin run against the real Claude Code, with results written into the integration doc.

## Manual steps for Ali

None. The throwaway plugin runs locally with no accounts or keys. Stage 1 starts a nested `claude --plugin-dir` session under your Claude plan for a few short prompts.

## Out of scope

- Scaffolding `plugin/`, `supabase/` or `web/`, and picking the web stack (#2).
- Writing the redaction code (#6), the MCP server (#8), the slash command (#11) or the transcript reader (#21).
- Editing other issues. Knock-on changes get flagged instead:
  - #4: SessionStart must be a command hook.
  - #8: the tool's full name, and how it gets the session id.
  - #11: the command is `/tap-in:ask-teammate` (renamed from `/ask-lead`, Dec 8).

## Open questions

- ~~All command hooks via one Node script, or a mix?~~ Ali: all command hooks, pending Stage 1.
- ~~Is the throwaway-plugin test in scope?~~ Ali: yes, plus the install-from-GitHub and no-Node checks.
- ~~How should `ask_teammate` learn the session id?~~ Stage 1: `CLAUDE_CODE_SESSION_ID` plus the tool-call id, confirmed by the PostToolUse hook.
- ~~Can a host install the plugin from a private GitHub repo?~~ Stage 1: yes, using their existing git login.
