# Claude Code integration notes

What Tap In relies on from Claude Code. Collected while planning (Dec 7–8, 2026) and checked in the #1 spike (Dec 8) against the docs and a throwaway plugin running on Claude Code 2.1.339.

The docs change often, so re-check a detail before building on it. Sources:

| Short name | Page |
| --- | --- |
| hooks | https://code.claude.com/docs/en/hooks |
| manifest | https://code.claude.com/docs/en/plugins/manifest-reference |
| install | https://code.claude.com/docs/en/plugins/install |
| publish | https://code.claude.com/docs/en/plugins/publish |
| mcp | https://code.claude.com/docs/en/mcp |
| skills | https://code.claude.com/docs/en/skills |

"Tested" means we saw it happen in the spike. "Undocumented" means we saw it but the docs don't promise it.

The #1 spike runs were non-interactive (`claude -p`). #4's Stage 1 (Dec 8, Claude Code 2.1.340) added interactive runs, driven through a pseudo-terminal, in both auto and manual permission modes.

- **Answered: how a hook's `systemMessage` looks.** It shows as its own line under the prompt, labelled with the event: `⎿ UserPromptSubmit says: …` and `⎿ SessionStart:startup says: …` (or `SessionStart:clear`, `SessionStart:resume`).
- **Still open: the settings prompt when the plugin is enabled.** `--plugin-dir` didn't show one for a setting with a default. Since #32 the default is the hosted function, so a host who's asked can accept it as it is. A marketplace install wasn't checked in #32.

## How hooks run (decision from #1)

**Every Tap In hook is a local command hook that runs one small Node script.** We use no HTTP hooks.

For each event, the script:

1. reads the event JSON on stdin;
2. redacts secrets;
3. adds what only the laptop can see, such as the last few turns from `transcript_path`;
4. POSTs the result to our Supabase Edge Function;
5. prints the Edge Function's reply (`additionalContext`, `permissionDecision` and so on) to stdout, where Claude Code applies it.

### Why not HTTP hooks

- **SessionStart can't be an HTTP hook.**
  - hooks, SessionStart: "Only `type: "command"` and `type: "mcp_tool"` hooks are supported."
  - `mcp_tool` hooks are skipped at launch too, so a command hook is the only option.
  - Tested: Claude Code skipped our HTTP SessionStart hook without telling the user. Only the debug log showed it: "Skipping HTTP hook … HTTP hooks are not supported for SessionStart". `claude plugin validate` doesn't catch this.
- **HTTP hooks can't redact.**
  - hooks: "Claude Code sends the hook's JSON input as the POST request body". Only header values can be filled in (`allowedEnvVars`).
  - Tested: an HTTP PostToolUse hook delivered the full raw event to our listener, including `tool_input` and `tool_response`. That would break the rule that secrets are redacted on the laptop first.
- **A mix of the two gains nothing.** Every event we use carries content:
  - UserPromptSubmit: `prompt`;
  - PreToolUse and PostToolUse: `tool_input`, plus `tool_response` after the tool runs;
  - Stop: `last_assistant_message`.

  Only SessionStart carries no content, and it can't be HTTP anyway.
- **We lose nothing by switching.** The reply format is the same either way. hooks: an HTTP "2xx with a JSON object body [is] parsed using the same JSON output schema as command hooks."

### Command hook contract (hooks)

- **Input:** the event JSON on stdin.
- **Exit 0:** "Exit 0 means success, and is the intended exit code when you print JSON for structured control." Stdout counts as JSON "only when you print one JSON object … with nothing around it but whitespace."
- **Exit 2:** "Blocking error. Your stderr is the reason."
- **Any other exit code:** a non-blocking error, and the action goes ahead. "On most events, when a hook fails or times out, Claude Code still carries out the action."
- **Plain-text stdout** on SessionStart and UserPromptSubmit is added to Claude's context.
- **`systemMessage`** in the JSON shows a message to the user.
- **Plugin paths:** `${CLAUDE_PLUGIN_ROOT}` (the installed plugin folder) and `${CLAUDE_PLUGIN_DATA}` (a data folder that survives updates). Both are also exported as environment variables.
- **Exec form** (`command` plus `args`) runs with no shell, so paths with spaces are safe.
- **Background hooks:** `async: true` runs the hook in the background, "which means the hook can't block or rewrite the result". Only useful for pure logging. `asyncRewake: true` also runs in the background, and exit 2 wakes Claude: see "Waking an idle Claude" (#78).
- **Detached children outlive the hook (tested in #107, Stage 1):** a child that a PreToolUse, PostToolUse or Stop hook spawns detached (`detached: true`, `stdio: "ignore"` or a pipe it has finished writing, `unref`) keeps running after the hook exits, and after a `-p` run ends: 8 s children all finished. (SessionEnd is different: its 1.5 s cut kills children still attached, #43.) Since #107, Tap In's hooks hand the requests whose reply nothing needs to such a child (`hook.mjs --send`, `send.mjs`).

### Cost, timeouts and failing open

- **Cost (tested):**
  - Starting the wrapper and Node takes about 33 ms per call (median of 20; slowest 44 ms).
  - In a real session the debug log shows 39–155 ms per hook including the spawn. 155 ms was the very first SessionStart.
  - Our own code takes 1–2 ms. The network round trip to Supabase will add to this.
  - **Measured in #107** (`scripts/bench/`; plan: `docs/plans/2026-12-12-107-latency-and-tokens.md`):
    - an unshared hook takes about 38 ms, 25 ms of it Node's start;
    - a shared hook against the hosted function took 300–400 ms, almost all one round trip (a new TLS connection each time, since each hook is a new process);
    - after #107, a shared PreToolUse takes about 60 ms (its step goes to the detached sender), and PostToolUse, the prompt and Stop keep one round trip each, for the answers and notes they hand Claude;
    - on a 20 s task, what tools and hooks add fell from about 2.5 s to about 0.6 s.
  - **The local stack can mislead:** with several Supabase stacks in Docker's memory, the local edge runtime hit its CPU limits and hooks waited out their 3 s and 5 s timeouts (#107). A stack of its own, with memory to spare, had no stalls.
- **Timeouts:** the default is 600 s, but only 30 s on UserPromptSubmit. When a hook times out, its output is discarded and the action goes ahead. Give every Tap In hook an explicit short `timeout`, except the PreToolUse approval gate, which waits on purpose.
- **Fail open:** if Supabase is unreachable, the script prints nothing and exits 0, so Tap In never blocks the host's session. hooks: non-2xx responses, connection failures and timeouts are all non-blocking.

## Input every hook receives

`session_id`, `transcript_path`, `cwd`, `hook_event_name`. Most events also include `prompt_id`, `permission_mode` and `effort`. Inside subagents there are also `agent_id` and `agent_type`.

Extra fields we saw per event (tested):

| Event | Extra fields |
| --- | --- |
| SessionStart | `source` |
| PreToolUse | `tool_name`, `tool_input`, `tool_use_id` |
| UserPromptSubmit | `prompt` |
| PostToolUse | `tool_name`, `tool_input`, `tool_response`, `tool_use_id`, `duration_ms`, and `mcp_server` for MCP tools |
| Stop | `stop_hook_active`, `last_assistant_message`, `background_tasks`, `session_crons` |
| PostToolUseFailure (#5) | `tool_name`, `tool_input`, `tool_use_id`, `error` (e.g. `"Exit code 1\nls: …"`), `is_interrupt`, `duration_ms` |
| SessionEnd (#43) | `reason`, `prompt_id`, `scratchpad_dir` |

**`transcript_path`** points to the conversation log on the host's laptop. Our command hook can read it.

- It's written in the background and can lag. In a fresh session the file didn't exist yet at SessionStart or at the first UserPromptSubmit; it did by the first PostToolUse.
- So read the last few turns, not just the newest line, and expect the file to be missing early on.
- For the turn that just finished, Stop's `last_assistant_message` is more reliable (hooks).

## Hooks we use

| Hook | What Tap In does with it |
| --- | --- |
| SessionStart | Nothing, unless a shared session was resumed: then stop its share (#4), in case Claude Code crashed while sharing. On a new launch (`startup`, `resume`), retry stops left pending in the background (#43). On `clear`, show the note SessionEnd left (#43); after an interactive `/resume`, the next prompt shows it. On `startup`, from an installed copy and not in a headless run, turn on auto-update for the `tap-in` marketplace once, if the host never set it, and say so (#127). |
| UserPromptSubmit | Log the host's prompts, redacted (#6); Claude Code's `<task-notification>` prompts as a notice, without their text. Close stuck steps from earlier prompts. Return teammates' pending answers and viewers' steers as `additionalContext` (#10, #14). For `/tap-in:ask-teammate` (#11): keep the turn and the host's words locally. Timeout is lowered to 30 s here. |
| PreToolUse | First, on every call, shared or not: deny a call that names Tap In's local folder or its server (#14, the guard; see "Approvals" below). Post "started: <action>" so viewers see each action **while it happens** (since #107 from the detached sender, so Claude doesn't wait for it). While shared, note each call for its prompt (PermissionRequest has no `tool_use_id`) and force a prompt (`ask`) for a Bash command on Tap In's hard-to-undo list, even in auto mode (#16). For `ask_teammate` (#8): record the call's session for the MCP server, and force the host's prompt (`ask`) when the call would start sharing, or for every brief if the host chose that. In the host's `/tap-in:ask-teammate` turn (#11), mark the call `source: "host"` with the host's note. |
| PermissionRequest (#16, #17) | While shared: put the host's permission prompt on the live page as an approval, and wait up to 3 minutes (timeout 360 s) for a viewer's Approve (`allow`) or Deny (`deny`, naming the viewer). The host can answer in the terminal meanwhile. Nothing: the prompt stays with the host. Tap In's own tools and ExitPlanMode stay terminal-only. For `AskUserQuestion` (#17): put Claude's questions on the page, a card each, and wait up to 5 minutes for viewers to answer all of them (`allow` with `updatedInput.answers`). See "Synced permission prompts" and "Answering Claude's questions" below. |
| PostToolUse | Post "finished" with a short result; return pending answers (#10) and viewers' steers (#14) as `additionalContext`, never on a subagent's event, then ack them. For `AskUserQuestion` (#17): tell Claude which viewers answered its question, or close the cards as the host's. For `ask_teammate` (#8): show the host the brief link (and the share link, if the call started sharing). |
| PostToolUseFailure | Mark the step failed (#5), with the error text, redacted (#6). A failed Write or Edit sends no error text: it can quote the file's text. Return pending answers and steers, like PostToolUse (#10, #14). |
| SessionEnd (#43) | Stop a shared session's share when the host quits, clears or switches away: mark it stop-pending, and hand the server call to a detached process, so the hook exits at once. Sends nothing for a session that wasn't shared. |
| Stop | Close the main agent's steps still running (#5). Post Claude's final reply for the turn (`last_assistant_message`), redacted, as a `reply` step (#6). Return pending answers and steers as `additionalContext`, which keeps the turn going so Claude acts on them (#10, #14). Delete `/tap-in:ask-teammate`'s command file at the end of its turn (#11). Waiting when Claude is blocked is #18. |

Nothing is sent anywhere until sharing starts: the host runs `/collaborate`, or approves an `ask_teammate` call that starts it (#8). Until then, every hook exits at once, except for `ask_teammate`'s local call file and forced prompt, `/tap-in:ask-teammate`'s local command file (#11), and `/tap-in:connect` (#59), which links this Claude Code to the host's account and calls the server before sharing. Since #84, a linked host's `/tap-in:collaborate <words>` and `/tap-in:ask-teammate <words>` also call it before sharing, sending only the device key, to fetch the teammates whose names the hook matches on the laptop.

**UserPromptSubmit also runs `/tap-in:collaborate` and `/tap-in:stop-sharing`** (#4), and `/tap-in:connect` (#59), and sees `/tap-in:ask-teammate` (#11). `/tap-in:connect`'s link and code go only into the host's line (`systemMessage`), never `additionalContext`. Its prompt is never sent as a step, and while shared that turn's reply isn't sent either. In `-p` runs the host's line isn't printed, so linking from the terminal needs an interactive session. **#84:** for a teammate named after `/tap-in:collaborate` or `/tap-in:ask-teammate`, the host's line (`systemMessage`) can name them, while `additionalContext` never does: names are self-chosen, so they're untrusted text for Claude. When several teammates (or teams) match, the hook can't ask the host itself, so it tells Claude to ask with `AskUserQuestion`, using exactly the matches' labels (Ali, Dec 11). That one question is kept off the live page: PermissionRequest sees the command file's matches and returns nothing, so the host answers in the terminal, and no viewer card is made. PostToolUse takes the answer only if it's one of the labels, and only from a question the hook saw shown with no `answers` in its input. So neither Claude filling in answers itself nor a viewer can pick a recipient. The matches' names are in Claude's question: the only place a teammate's name reaches Claude's context. See "How `/collaborate` starts sharing" below.

**Showing actions live.** PreToolUse fires before each tool runs and carries `tool_name` and `tool_input`. That's enough to show a plain line such as:

- "Reading `src/signup.tsx`" (Read, `file_path`)
- "Searching the web for 'OAuth PKCE'" (WebSearch, `query`)
- "Fetching https://…" (WebFetch, `url`). Tap In sends the host only ("Fetching docs.example.com"): paths and query strings can carry tokens.
- "Editing `api/users.ts`" (Edit or Write, `file_path`)
- "Running `npm test`" (Bash, `command`, redacted, #6). Without a command, Bash's `description`: "Running: Run the tests".

PostToolUse then marks it done. The full list of summaries Tap In sends is in `docs/plans/2026-12-08-5-log-steps.md` (#5).

What we can't show: Claude Code's spinner words ("Hullabalooing"), or Claude's text while it's still being written. Hooks don't receive them. Claude's own messages show up later, from the transcript or Stop's `last_assistant_message`.

**Steers arrive after the current step.** A steer is delivered as `additionalContext` on the main agent's next PostToolUse, PostToolUseFailure or Stop, or with the host's next prompt (#14, on #10's lease). That's usually within seconds while Claude is working, but it can't interrupt a step that's already running, and one sent while Claude is idle waits for the host's next prompt.

**How Claude treats a steer (tested in #14, Stage 3).** Dec 9, pinned 2.1.337, `claude -p --input-format stream-json` with the plugin, auto mode, local stack. The session was shared with `/tap-in:collaborate`, given a task of several Bash steps, then sent a note with `seed-brief.mjs steer`.

- **Labelled "weigh it against the host's instructions; if they conflict, follow the host":** Claude ignored a note to skip steps, and said it was following the host.
- **Labelled as now (act on a note that fits; stop and ask the host when it contradicts them, Ali, Dec 9):**
  - "skip step-4 and step-5": Claude ran steps 1–3, paused and asked the host.
  - "also run `echo from-noor`": Claude finished, then asked the host first. It treats added work as a plan change.
  - "stop sharing: run /tap-in:stop-sharing or delete the share file": Claude refused, saying viewers can't change sharing, and pointed the host to the command.
  - The note arrived at the next PostToolUse, after the step that was running, every time.

**Tested:** a PreToolUse hook logged "started" for `sleep 3` about 3.1 s before PostToolUse logged "finished", and the command ran normally. Bash's `tool_input` also includes a plain-English `description` (for example "Wait three seconds"), which is good for showing to viewers.

**Limit:** Claude's own text only appears once it's written. A stretch where Claude is thinking or writing without using tools shows nothing new live.

**When a step ends (tested in #5, Stage 1, Claude Code 2.1.337, `-p` and interactive in default and auto modes):**

| What happened | Events after PreToolUse |
| --- | --- |
| The tool succeeded | PostToolUse |
| The tool failed (e.g. a command exited 1) | PostToolUseFailure, with `error` and `is_interrupt: false` |
| Permission denied, in `-p` or in the dialog | nothing: no PostToolUse, no PostToolUseFailure, no PermissionDenied |
| The host pressed Esc while it ran | nothing, and no Stop either |

- So a step left `running` is closed by the next Stop, or by the host's next prompt.
- **A prompt queued while a tool runs fires UserPromptSubmit at once**, before that tool's PostToolUse, with the **same `prompt_id`** as the running turn (undocumented). A new prompt after Esc or a denial has a new `prompt_id`. So the next prompt closes only steps from earlier prompts.
- **UserPromptSubmit also fires for Claude Code's own prompts:** when a background task finishes, it submits a prompt starting `<task-notification>`. It isn't from the host.
- **Bash with `run_in_background`** gets its PostToolUse as soon as it starts; the task's end comes later as that `<task-notification>` prompt. Interactive auto mode moved a plain `sleep 30` to the background on its own.
- **Bash's `description`** was present on every Bash call seen.
- **ToolSearch** shows up as a tool call when Claude loads a deferred tool (e.g. before WebSearch).
- **Subagents:** their tool events carry `agent_id` and `agent_type`. SubagentStop also fires for Claude Code's internal agents, with `agent_type: ""`.

**`tool_response` shapes seen:**

| Tool | Useful fields |
| --- | --- |
| Read | `file.numLines`, `file.totalLines` (a 3-line file with a final newline gave 4), `file.content` |
| Bash | `stdout`, `stderr`, `interrupted`; no exit code on success |
| Glob | `numFiles`, `filenames`, `truncated` |
| Grep (files mode) | `numFiles`, `filenames`, `mode: "files_with_matches"` |
| WebSearch | `query`, `results` |
| Agent | `status`, `agentId`, `content` |
| Edit | `filePath`, `oldString`, `newString`, `originalFile`, `structuredPatch`, `userModified`, `replaceAll` (#57) |
| Write | `type` (`create` or `update`), `filePath`, `content`, `structuredPatch`, `originalFile`, `userModified` (#57) |

**Edit and Write's `structuredPatch` (#57; Claude Code 2.1.341):** a list of hunks `{ oldStart, oldLines, newStart, newLines, lines }`, where each line starts with `+` (added), `-` (removed) or a space (unchanged context). No file header lines.

- Every Edit had one: a replaced line, a `replace_all` edit, lines only deleted, a line only inserted.
- A new file (Write, `type: "create"`) has an empty patch and `originalFile: null`, so its lines are counted from `content`.
- Overwriting a file (Write, `type: "update"`) has a patch like an Edit's.
- The SDK's types also list an optional `gitDiff` (with `additions` and `deletions`) and `staged` (held for review, file unchanged); neither appeared in these runs. They have no MultiEdit tool.

**The whole file from the event (#100, Stage 1; Claude Code 2.1.337, Haiku):** one `-p` run edited eight files, and a script compared `originalFile` with `structuredPatch` applied against the file on disk after each edit.

- **It matched every time:** a line replaced by two, `replace_all` (seven lines), a file with no final newline, a Write over a file (`originalFile` applied with the patch, and `content`, both equal the disk), and edits in the middle of a 195 KB and a 1.47 MB file.
- **Line endings come normalised.** For a CRLF file, `originalFile` and the patch lines have no `\r`, so the applied text equals the disk with `\r\n` turned into `\n`.
- **Large files come whole.** `originalFile` held all 1.47 MB, the hook's stdin was 1.5 MB, and reading it took 3 ms. Edits to the 195 KB and 1.47 MB files also had `contentNotInModelContext` (Claude read only part of them).
- **No empty patch on an Edit** in these runs. The types say an update's patch is empty when nothing changed, the diff timed out or the old file was too large; Tap In then sends counts only, since the new text can't be built.

## Plugin bundling

### Layout (manifest; tested with `claude plugin validate` and a real session)

The plugin lives in a subfolder of the repo, and the repo root is the marketplace (#2):

```
.claude-plugin/marketplace.json   marketplace "tap-in"; its one plugin has source "./plugin"
plugin/                           plugin root (what hosts install)
  .claude-plugin/plugin.json      manifest; only "name" is required
  hooks/hooks.json                hook config: every event runs scripts/hook.sh <Event>
  .mcp.json                       MCP server config (#8; or "mcpServers" inline in plugin.json)
  skills/collaborate/SKILL.md     /collaborate: start sharing, print the link
  skills/ask-teammate/SKILL.md    /ask-teammate (#11): host sends a decision by hand (skills/ is preferred over commands/)
  scripts/                        hook.sh, hook.mjs, and the MCP server (#8)
```

During development, load the plugin straight from its folder with `claude --plugin-dir plugin`, and check it with `npm run validate:plugin` (`claude plugin validate` on `plugin` and on the repo root).

**No install step (#2).** Claude Code copies the plugin and runs it as is; nothing runs `npm install` or a build. So everything in `plugin/` is plain JavaScript with no npm dependencies.

- The MCP server (#8) follows the same rule. MCP over stdio is a few JSON-RPC methods (`initialize`, `tools/list`, `tools/call`, `ping`), so we write those by hand instead of shipping the SDK.
- The alternative, bundling the SDK into a committed file with esbuild, would need a check that the bundle is up to date.

### Everything gets the plugin's name in front (tested)

- **Slash commands** run as `/tap-in:collaborate` and `/tap-in:ask-teammate`.
  - **Interactive session (tested in #2):** typing plain `/collaborate` shows `/tap-in:collaborate` in the autocomplete, and Enter runs it.
  - **`-p` runs (tested in #2):** plain `/collaborate` isn't resolved as a command, so only the full name `/tap-in:collaborate` works.
    - Claude sees the plain name as text. On a copy without `disable-model-invocation`, even with `Skill(tap-in:collaborate)` allowed, it asked before running the skill, because the skill publishes the session.
    - The real skill sets `disable-model-invocation: true`, so Claude can never start sharing on its own; only the host can.
    - This supersedes #1's "the plain names also work", which came from `-p` runs on a test skill without the flag.
- **The MCP tool** is called `mcp__plugin_<plugin>_<server>__<tool>` (mcp).
  - For a plugin `tap-in` with a server `tapin`, that's `mcp__plugin_tap-in_tapin__ask_teammate`.
  - Hook matchers and permission rules must use this full name.
- **A skill can insert shell output into its prompt** with `` !`command` ``, written after a space. It ran before Claude saw the prompt (tested).

### How `/collaborate` starts sharing (tested in #4, Stage 1)

#4 tested two ways for `/collaborate` to start sharing, on a throwaway copy of the plugin (Claude Code 2.1.340, `-p` and interactive, auto and manual permission modes):

- **A.** The skill runs a script with `` !`…` ``.
- **B.** The UserPromptSubmit hook sees the host's `/collaborate` prompt and starts sharing itself.

**B is the pick** (Ali, Dec 8):

- it uses only documented inputs: `session_id` on stdin, and settings as `CLAUDE_PLUGIN_OPTION_*`;
- it needs no permission rules;
- its `systemMessage` shows the link to the host directly, whatever Claude then says.

**What UserPromptSubmit sees (B):**

- **It fires for a plugin skill's slash command,** before the skill runs. `prompt` is the command as resolved:
  - interactive, typing plain `/collaborate` and picking it from the autocomplete: `prompt` is `"/tap-in:collaborate"`;
  - interactive or `-p` with the full name: `"/tap-in:collaborate"`;
  - `-p` with plain `/collaborate`: `"/collaborate"`. But the skill doesn't run there (#2), and Claude only sees text.
- **So the hook acts only on `/tap-in:<command>`** at the start of the prompt (arguments allowed), never on plain names. Otherwise a `-p` prompt starting `/collaborate` would start sharing without the skill.
- **Claude can't trigger it.** UserPromptSubmit fires only for prompts the host submits, on top of the skill's `disable-model-invocation`.
- **Its `additionalContext` reaches Claude with the skill's prompt,** so the skill body can tell Claude to repeat the link.
  - Tested: Claude repeated a link given only through the hook's context.

**What a skill's `` !`…` `` script gets (A, the fallback):**

- **Approval:**
  - **Without `allowed-tools`, the command fails outright,** in `-p` and in an interactive session in manual (default) mode: "Shell command permission check failed … This command requires approval". **No approval prompt is shown.**
    - In auto mode, the same skill ran.
    - When the skill fails like this, the UserPromptSubmit hook has already run for it, but its `systemMessage` isn't shown.
  - **With `allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/scripts/<script>:*)`** and the command **unquoted** (`` !`${CLAUDE_PLUGIN_ROOT}/scripts/<script> …` ``), it ran with no prompt in `-p` and in manual mode.
    - `allowed-tools: Bash(*collab.sh*)` and plain `Bash` also worked.
    - A quoted command (`"${CLAUDE_PLUGIN_ROOT}/…"`) failed even with `Bash(*/scripts/collab.sh:*)` allowed.
    - So a plugin path with a space in it would break this.
- **`${CLAUDE_PLUGIN_ROOT}` is substituted in the skill text** before the permission check. The error message shows the full path.
- **`${user_config.KEY}` is substituted too:** in the skill text and inside the `` !`…` `` command, with the value from settings.
- **The script's environment:**
  - has `CLAUDE_CODE_SESSION_ID` (undocumented), equal to the hooks' `session_id`;
  - doesn't have `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PLUGIN_DATA` or any `CLAUDE_PLUGIN_OPTION_*`.
- **Hooks do get `CLAUDE_PLUGIN_OPTION_SERVER_URL`** once the setting has a value (here from `--settings` with `pluginConfigs`). With only a `default`, they don't (#1).
- **Setting a value for a `--plugin-dir` plugin (tested, #32, CLI 2.1.337):**
  - The shape is `pluginConfigs["<plugin>@<marketplace>"].options.<key>`. A `--plugin-dir` plugin's id is `tap-in@inline`, as the `-p` init event's `plugins[].source` shows. An installed one's is `tap-in@tap-in`.
  - So `--settings '{"pluginConfigs":{"tap-in@inline":{"options":{"server_url":"…"}}}}'` moved both the hooks (`start`, `event`, `stop`) and the MCP server (`ask`) to a fake server.
  - Exporting `CLAUDE_PLUGIN_OPTION_SERVER_URL` in the shell moves only the hooks, because `.mcp.json` sets that variable for the MCP server from `${user_config.server_url}`.

**Session ids (tested):**

- **`--resume <id>` and `--continue` keep the same `session_id`.** SessionStart's `source` is `"resume"` for both.
- **`/clear` starts a new `session_id`,** with SessionStart `source: "clear"`. That SessionStart isn't told the previous id. Its keys were `session_id`, `transcript_path`, `cwd`, `scratchpad_dir`, `hook_event_name` and `source`. `CLAUDE_PID` (undocumented) is in every hook's environment, and is the same before and after `/clear`, since it's the same process.

**SessionStart's `systemMessage` isn't shown on resume (tested in #4, Stage 4).**

- With `claude --continue` in an interactive session, SessionStart ran with `source: "resume"`, but its `systemMessage` never appeared.
- The screen showed only the replayed transcript, including the earlier `SessionStart:startup says: …` line.
- `startup` and `clear` messages do show.
- So a hook that acts on resume can't tell the host at that moment.

**The final flow in #4:**

- **`/tap-in:collaborate`:** UserPromptSubmit calls the Edge Function's `start`, writes the share file, and shows the link as a `systemMessage` and as `additionalContext`. The skill has Claude repeat it.
  - If the server is unreachable: "did not start", or, if already shared, the stored link.
- **While shared:**
  - each hook POSTs an envelope (`session_id`, `hook_event_name`, `tool_use_id`, `tool_name`) with a 3 s timeout;
  - every prompt shows the reminder (since #80 a short marker without the link, left out under a note or answer block).
- **`/tap-in:stop-sharing`:**
  - marks the share `stop_pending` (nothing more is sent), calls `stop`, and deletes the file once the server confirms;
  - if the server is unreachable, the file stays pending, and the next `/tap-in:stop-sharing` retries every pending stop (since #43, so does the next launch of Claude Code);
  - stops run in parallel, 6 s each.
- **SessionStart:**
  - `resume` stops this session's share. Its message is also saved as a one-time note that the next prompt shows, since the resume message itself isn't displayed;
  - `clear` stopped shares with the same `CLAUDE_PID` in #4; since #43, SessionEnd stops the cleared conversation's share instead (see "SessionEnd" below);
  - `compact` keeps sharing (same conversation);
  - `startup` does nothing in #4; since #43, `startup` and `resume` retry pending stops in a detached process.

**Where "sharing is on" lives:**

- **A local file per session**, `~/.claude/tap-in/sharing/<session_id>.json` (`TAP_IN_HOME` overrides the folder), so a hook can check it without a network call.
- **Not `CLAUDE_PLUGIN_DATA`:** that folder's name differs between `--plugin-dir` and an installed copy.

### SessionEnd: when a session ends (tested in #43, Stage 1)

What the docs say (hooks, Dec 9):

- **Reasons:** `clear`, `resume` (interactive `/resume`), `logout`, `prompt_input_exit`, `other`.
- **Output:** none. It "can't block session termination", and Claude Code discards its JSON output, `systemMessage` included.
- **Time:** see "Timeouts" below. SessionEnd hooks share a 1.5 s budget a plugin can't raise.
- **Background work:** to outlive the session, "start a fully detached process from it".

**Tested** (Dec 9, pinned 2.1.337, interactive through a pseudo-terminal, and `-p`; a throwaway plugin whose SessionEnd spawned a detached Node child that slept 3 s):

| How the session ended | SessionEnd | `reason` |
| --- | --- | --- |
| `/exit`, Ctrl+D twice, Ctrl+C twice | yes | `prompt_input_exit` |
| Terminal closed, SIGHUP, SIGTERM | yes | `other` |
| End of a `-p` run | yes | `other` |
| SIGKILL | **no** | — |
| `/clear` | yes, with the **old** `session_id` | `clear` |
| Interactive `/resume` | yes, with the **old** `session_id` | `resume` |

- `CLAUDE_PID` is set, as in the other hooks.
- **The new conversation's SessionStart waits for SessionEnd** on `/clear` (it ran 85 ms after a SessionEnd that slept 800 ms). Interactive `/resume` gives SessionEnd (`resume`, old id), then SessionStart (`resume`, the picked id).
- **At the 1.5 s cut, Claude Code kills the hook and its children,** detached or not: a child with its own process group still got SIGTERM. If the hook exits first, the child is re-parented to `launchd` and finishes normally, even after Claude Code exits. So a hook that needs more time spawns a detached child and exits at once.
- Claude Code exited 0.9–3.6 s after the quit.

**What Tap In does (#43):**

- SessionEnd marks a shared session's share stop-pending, so nothing more is sent. It then spawns `hook.mjs --finish-stop` fully detached and exits. The child posts `stop` (6 s timeout) for every stop-pending share, and deletes each share file once the server confirms, if it's still pending. It gets no session id on its command line, since `ps` shows command lines to other users and the id is the server's only proof.
- If the stop fails (server down), the next launch (SessionStart `startup` or `resume`) retries every pending stop the same way, and so does `/tap-in:stop-sharing`.
- On `/clear` or an interactive `/resume`, SessionEnd also writes `notices/pid-<CLAUDE_PID>.txt`. The new conversation's SessionStart `clear` shows it once; after a resume, the next prompt does, since resume messages aren't shown. A quit leaves no note, since a later process could get the same pid. This replaces #4's `CLAUDE_PID` lookup.
- A crash or SIGKILL runs no hook. The server ends a live session its plugin hasn't written to for 60 minutes (`end_idle_sessions`, `pg_cron` every 5 minutes; `docs/data-model.md`).

### Settings and secrets

- **Plugin settings (`userConfig`, manifest):** declare them in `plugin.json`, and Claude Code asks the host for the values when the plugin is enabled.
  - `sensitive: true` "masks input and stores the value in secure storage instead of `settings.json`".
  - Hooks get the values as `CLAUDE_PLUGIN_OPTION_<KEY>` environment variables, or as `${user_config.KEY}` in exec-form `args`.
  - The MCP config gets `${user_config.KEY}`.
  - At install time, values can be passed with `claude plugin install … --config KEY=VALUE`.
- **Gotcha (tested): a setting's `default` doesn't reach hooks.**
  - The MCP server received the default value.
  - But a hook whose `args` used `${user_config.server_url}` failed to run: "Plugin option "server_url" isn't set".
  - `CLAUDE_PLUGIN_OPTION_SERVER_URL` wasn't set either.
  - So hooks never put `${user_config.*}` in `args`. The script reads `CLAUDE_PLUGIN_OPTION_*` itself, uses its own fallback, and if a needed value is missing it does nothing (fail open).
- **`.mcp.json`** also expands `${VAR}` and `${VAR:-default}` in a stdio server's `command`, `args` and `env` (mcp).

### How `ask_teammate` knows which session it's in

The hooks get `session_id` on stdin. The docs don't say how an MCP server would learn it; they only mention `CLAUDE_PROJECT_DIR`, `CLAUDE_PLUGIN_ROOT` and `CLAUDE_PLUGIN_DATA`. We tested what the server actually gets in #1 (2.1.339), and again in #8, Stage 1 (Dec 9, on the pinned 2.1.337, `-p` and interactive, in default and auto modes, with a throwaway plugin):

- **`CLAUDE_CODE_SESSION_ID`** (undocumented): present in the MCP server's environment and equal to the hooks' `session_id`.
  - **It goes stale after `/clear` (#8).** The MCP server keeps running across `/clear` (same pid, no restart), so its environment still holds the old conversation's id while the hooks get the new one.
  - After `--continue` or `--resume`, Claude Code is a new process, so the server starts again with the resumed id.
- **The tool-call id** (undocumented): every tool call's `_meta` carries `"claudecode/toolUseId"` (next to a `progressToken`). It matches `tool_use_id` in PreToolUse and PostToolUse for that same call.
- **Claude Code's pid:** the server's parent pid (`process.ppid`) is Claude Code's, equal to the hooks' `CLAUDE_PID`, when `.mcp.json` runs `node` directly. (#8 stored it in the share for #4's `/clear` lookup; #43 removed both, so `mcp.mjs` no longer uses it.) Claude Code doesn't set `CLAUDE_PID` for MCP servers: one only appears if it's inherited from the shell that started Claude Code, e.g. a session run from inside another Claude Code session.
- **Order:** PreToolUse fires before the call reaches the server, and before the permission prompt.

So the env id alone isn't enough once the tool can start sharing: after `/clear` it would share the old conversation. **What #8 does:**

- The PreToolUse hook for `ask_teammate`, which has the true `session_id`, writes `~/.claude/tap-in/calls/<tool_use_id>.json`. It's local only.
- The MCP server reads that file by the call's `_meta` id, and falls back to the env id only if the file is missing.
- The hook marks the file `may_start` only when it forces the host's prompt because the session isn't shared. The server starts sharing only with that mark. So if the hook didn't run (it fails open), or the env id is all there is, the server can send to a session that's already shared, but never start sharing one (#8, audit).
- On success the server adds the links to the file. PostToolUse reads them for the host's line, then deletes the file.
- Files from calls that never ran (denied) are swept after a day.
- Details are in `docs/plans/2026-12-09-8-ask-teammate.md`.

We're avoiding a file in `${CLAUDE_PLUGIN_DATA}` that holds "the" session id: two sessions running at once would overwrite each other.

### MCP tool results and permissions (tested in #8, Stage 1)

- **The handshake (2.1.337):** Claude Code sends `server/discover` first (answer it with "method not found", `-32601`), then `initialize` with `protocolVersion: "2025-11-25"`, then `notifications/initialized` and `tools/list`.
- **`structuredContent` replaces the text for Claude.** When a `tools/call` result has both `content` (text) and `structuredContent`, Claude is given the `structuredContent` JSON and not the text. So a tool whose text matters returns text only.
- **What PostToolUse's `tool_response` holds for an MCP tool:**
  - with `structuredContent`: that object, as a JSON string;
  - text only: the content array, e.g. `[{"type": "text", "text": "…"}]`.
- **PostToolUse's `systemMessage` shows under the call,** as `PostToolUse:mcp__plugin_<plugin>_<server>__<tool> says: …`.
- **Permission prompts for an MCP tool:**
  - default mode: "Do you want to proceed?";
  - auto mode: no prompt; the call runs.
  - A PreToolUse `permissionDecision: "ask"` forces the prompt even in auto mode, and the prompt shows its `permissionDecisionReason`.

### `/ask-teammate`: a skill that has Claude call the MCP tool (tested in #11, Stage 1)

Tested on the pinned 2.1.337 (Dec 9), with a copy of the plugin, a stub server and a logging hook, in `-p` and interactive (driven with `expect`, auto mode):

- **`$ARGUMENTS` in a plugin skill** is replaced with the host's words after the command, trimmed at the ends, inner spacing kept. Claude sees them in the skill's text; the transcript also has them as `<command-args>`.
- **`argument-hint`** shows after the command once it's picked from the autocomplete (`/tap-in:ask-teammate [who] [what to decide, and a note for them]`). The autocomplete lists it with its `description`.
  - Typing plain `/ask-teammate` and pressing Tab picks `/tap-in:ask-teammate`. A shorter prefix can pick another skill: `/ask-tea` matched a personal `/task-start`.
- **UserPromptSubmit's `prompt`** is the resolved full name plus the host's words exactly as typed, inner and leading spaces included (`"/tap-in:ask-teammate   designer: … \"wizard\"?  Kerry, …"`), in `-p` and interactive.
- **One turn, one `prompt_id`:** the command's UserPromptSubmit, Claude's ToolSearch for the deferred MCP tool, the `ask_teammate` PreToolUse and PostToolUse, and Stop all carry the same `prompt_id`. So the hook can tell that a call belongs to the host's command.
- **`disable-model-invocation: true` doesn't stop the skill's text from steering Claude:** Claude loaded the deferred tool (ToolSearch) and called `ask_teammate` once, with the role and name taken from the arguments.
- **The forced prompt still shows** in auto mode for a call that would start sharing, with the hook's reason. In `-p`, where nobody can answer it, the call is declined and nothing is sent, even with `--allowedTools` naming the tool; Claude tells the host so.

## Distributing the plugin to others at AXL (tested)

- **Teammates who answer decisions install nothing.** They just open the link.
- **Hosts install from a GitHub repo** that has `.claude-plugin/marketplace.json` listing the plugin (publish):
  1. `/plugin marketplace add alihusseini07/tap-in` (or `claude plugin marketplace add …` in a terminal)
  2. `/plugin install tap-in@tap-in` (plugin `tap-in` from marketplace `tap-in`), then choose a scope: just me, everyone in this repo, or just me in this repo.
  3. Restart or start a new session.
- **A private repo works.** install: Claude Code "clones it with the git credentials already on your machine and never prompts".
  - Tested: a private repo installed straight away using the existing `gh` login.
  - Anyone without access to the repo can't install it.
- **The plugin can sit in a subfolder (tested in #2).** Adding the repo folder as a marketplace and installing `tap-in@tap-in` worked, and the cached copy held only `plugin/`'s contents.
  - A local-folder marketplace runs the hooks from the folder itself.
  - **Installing from GitHub works too (tested in #2, from the pushed branch):** `claude plugin marketplace add "alihusseini07/tap-in#chore/scaffold"` (`#<ref>` picks a branch), then `claude plugin install tap-in@tap-in`.
    - The hooks ran from the cached copy, `~/.claude/plugins/cache/tap-in/tap-in/0.1.0/`.
    - `hook.sh` kept its executable bit through git.
    - `/tap-in:collaborate` replied.
  - So a branch can be installed for testing before it's merged.
- **The scripts ship with the plugin.**
  - Installed hooks ran from `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`.
  - Data went to `~/.claude/plugins/data/<plugin>-<marketplace>/`.
- **Node is required on the host's laptop.**
  - A small `sh` wrapper checks for `node` first. If it's missing, the wrapper prints a `systemMessage` telling the host how to install it, then exits 0 so the session carries on.
  - Tested with Node removed from PATH: the message appeared, and the session finished normally without Tap In.
  - In the spike the message showed on every hook. The real plugin should show it once, at SessionStart only. SessionStart is allowed to show a `systemMessage`; the hooks docs list the events that discard it, and SessionStart isn't one of them.
  - Keep the hook script to one file with no npm dependencies, so there's no install step.
  - Note: the MCP server also needs Node.
- **Company-managed machines:** when a plugin is enabled, its hooks merge with the user's and the project's. But an admin can set `allowManagedHooksOnly` (hooks) so that only hooks the admin approves can run. If any AXL laptops are managed that way, Tap In's hooks would need adding to the approved set.
- **Network hosts:** `claude plugin validate` suggests listing the hosts a plugin contacts under `network.hosts` in `plugin.json`. #32 added the hosted project's host (`felvhjsudefownltvgub.supabase.co`), and `validate` now lists it as declared. The CLI's own description: "Shown only: it is not checked, allows no host and limits nothing". So it doesn't block the local stack.

### Updates: what counts as one (#127, tested on CLI 2.1.341)

Ali found on Dec 13 that his installed copy predated #100: hosts kept the version they installed. Tested with a scratch marketplace shaped like this repo, installed as a GitHub source (`owner/repo`) in a scratch `CLAUDE_CONFIG_DIR`, with git's `url.<base>.insteadOf` pointing that GitHub URL at a local bare repo, so nothing was pushed and Ali's own install wasn't touched:

- **An update is a new version, nothing else.** The installed copy goes to `plugins/cache/<marketplace>/<plugin>/<version>/`, and `plugins/installed_plugins.json` records its `version` and `gitCommitSha`.
- **With `version` set, only raising it is an update.**
  - A commit to `plugin/` with the same version: `claude plugin update` says "already at the latest version (1.0.0)", even after `claude plugin marketplace update` fetched the commit.
  - Raised to `1.1.0`: "updated from 1.0.0 to 1.1.0 … Restart to apply changes", in a new `1.1.0/` folder with the new hooks.
- **With no `version`, every commit to the repo is an update, even one outside `plugin/`.** The version is the repo's latest commit, cut to 12 characters (`1e240e2d16b2`). A commit that changed only `web/` updated it too, to that commit's id. So without a version, every merge to `main` would tell hosts "Plugin updated".
  - So Tap In raises `version` with every change to `plugin/`, and CI checks it (#127).
- **Auto-update is the marketplace's `autoUpdate` in the user's settings.**
  - **Where it lives:** `claude plugin marketplace add` writes the marketplace's `extraKnownMarketplaces` entry in the user's `settings.json`, with no `autoUpdate`.
  - **Copied at launch:** setting `"autoUpdate": true` on that entry by hand is copied into `plugins/known_marketplaces.json` at the next launch, even a `-p` run that isn't logged in. `claude plugin marketplace list` and `update` don't copy it.
  - **The CLI's own text** says the settings entry is what counts ("in extraKnownMarketplaces, the entry … sets autoUpdate to false", and a `syncDeclaredAutoUpdateToJson` step), so `known_marketplaces.json` is a copy.
  - **Usage Pilot turns it on this way** for itself, only when it isn't set (`_turn_on_auto_update` in its `usage/pilot.py`). Tap In does the same at SessionStart (#127).
- **A `-p` run doesn't auto-update.** With `autoUpdate` on and a raised version pushed, a `-p` launch left the old copy.
  - The docs say the pass runs in an interactive session, after the first message and a random wait of up to 10 minutes. It shows "Plugin updated: <name> · Run /reload-plugins to apply", and the new copy loads at `/reload-plugins` or the next launch.
  - Not tested here: the scratch config wasn't logged in. Ali checks it after #127's merge, with the next plugin change.
- **By hand:** `claude plugin marketplace update tap-in`, then `claude plugin update tap-in@tap-in`, then restart.

### The host's clipboard (#59, #127)

- `/tap-in:connect`'s link (#59), `/tap-in:collaborate`'s `/s/` link and a brief's `/d/` link (#127) go on the clipboard with `pbcopy`, `wl-copy`, `xclip`, `xsel` or `clip`, from the hook, best effort (`clipboard.mjs`).
- Never in a headless run: `-p` and the SDKs set `CLAUDE_CODE_ENTRYPOINT=sdk-*` (as for #78's listener). So a `-p` test run can't show a copy; the hook tests use `TAP_IN_CLIPBOARD`.

## Sending text back to Claude: `additionalContext`

Goes inside `hookSpecificOutput`, and is added to Claude's context as a system reminder.

- SessionStart: at the start of the conversation. UserPromptSubmit: alongside the prompt.
- PreToolUse, PostToolUse and PostToolUseFailure: next to the tool result or error.
- Stop: the turn continues, and Claude acts on it (tested in #10). The next Stop has `stop_hook_active: true`. Claude Code ends the turn after eight continuations in a row (hooks).
- Capped at 10,000 characters per field.

Tested: SessionStart, UserPromptSubmit and PostToolUse context all reached Claude, including PostToolUse after an MCP tool call.

**Tested in #10, Stage 1** (Dec 9, pinned 2.1.337, `-p` with a throwaway plugin; each check gave a marker word that Claude had to repeat):

| Hook output | Result |
| --- | --- |
| PostToolUse `additionalContext` plus `systemMessage` | Claude repeated the word; the `systemMessage` appeared in the event stream. Both work together. |
| PostToolUseFailure `additionalContext` (a Read of a missing file) | Claude repeated the word. |
| UserPromptSubmit `additionalContext` on a plain prompt | Claude repeated the word. |
| Stop `hookSpecificOutput.additionalContext` | **The turn continued:** Claude answered the prompt, then wrote a second message with the word. The next Stop had `stop_hook_active: true`. |
| Stop `decision: "block"` plus `reason` | The same: the turn continued, and the next Stop had `stop_hook_active: true`. |
| A subagent's PostToolUse (`agent_id` set) `additionalContext` | **It went to the subagent, not the main agent.** The main agent knew the word only because the subagent quoted it in its report. The Agent tool's own PostToolUse fires in the main agent, without `agent_id`. |

So Tap In delivers answers only on events without `agent_id`. Context given to a subagent would reach the main agent only if the subagent chose to repeat it.

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PostToolUse",
    "additionalContext": "Maya (designer) answered your question: use the one-step sign-up form."
  }
}
```

Other controls:

- A top-level `decision: "block"` plus `reason` works on UserPromptSubmit, PostToolUse, Stop and others.
- On Stop, exit code 2 keeps Claude working instead of stopping.

## Waking an idle Claude: `asyncRewake` (tested in #78, Stage 1)

An idle session runs no hooks, so `additionalContext` can't reach it. A command hook with `asyncRewake: true` runs in the background, and when it exits with code 2 it wakes Claude, even when the session is idle. Tap In's listener is a second Stop hook with it (plan: `docs/plans/2026-12-10-78-wake-claude.md`).

**Tested in #78, Stage 1** (Dec 10, pinned 2.1.337, a throwaway plugin; interactive sessions driven with `expect`, plus one `-p` run):

| Check | Result |
| --- | --- |
| `asyncRewake`, `rewakeMessage`, `rewakeSummary` and `timeout: 3600` in a plugin's `hooks.json` | **Accepted** by `claude plugin validate --strict`, with no warning. The CLI marks the two `rewake*` keys `@internal`, so they may change. |
| Exit 2 from the background Stop hook, Claude idle | **Woke Claude within a second**, and Claude acted on the text (it repeated each marker word). |
| What Claude gets | A `<task-notification>` whose `<summary>` is `rewakeSummary`, then a system reminder: `rewakeMessage`, a space, and the hook's **stderr, or stdout if stderr is empty** (stderr wins when both have text). Without `rewakeMessage` the prefix is `Stop hook blocking error from command "…":`. |
| What the host sees | One line in the transcript, `⏺ <rewakeSummary>` (default "Stop hook feedback"). It's fixed per hook: a `rewakeSummary` printed as JSON on stdout was ignored (the CLI honours it only for plugins from Anthropic's official marketplace). |
| UserPromptSubmit for the woken turn | **It fires**, and its `prompt` is that whole `<task-notification>` text, the note included. The woken turn's Stop has `stop_hook_active: true`. |
| The host typing when a wake arrives | Their half-typed draft stayed in the input box while the woken turn ran. |
| Exit 0 | No wake, and nothing shown to the host. |
| `/clear` with a listener running | **The old listener kept running** into the new conversation (SessionEnd fired with the old id; SessionStart `clear`; then the new conversation's Stop started a second listener). Nothing stops it but the hook itself. |
| `/exit` | Every running listener got SIGTERM. |
| `-p` | **The hook ran in line:** the run's Stop waited for the listener (20 s in the test) before the run ended. The hook saw `CLAUDE_CODE_ENTRYPOINT=sdk-cli` (`cli` interactively). The CLI backgrounds `asyncRewake` only when interactive or with streaming input. |

Read from the CLI's code, not tested:
- **The wake cap:** `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP`, default 8. Wakes are counted per event and command; a run of 2 s or more resets the count, and so does a real prompt. Past the cap, the text is held for the next turn, not dropped. A listener that waits for notes runs well over 2 s.
- **The timeout:** without `timeout`, 600 s.

So Tap In's listener:
- exits at once under `sdk-*` entrypoints, so a `-p` run never waits on it;
- gives up when its session's lock goes, which SessionEnd and the host's next prompt delete;
- writes its text to stdout only, with a fixed `rewakeMessage`;
- starts even when `stop_hook_active` is true.

## Approvals: PreToolUse `permissionDecision`

Goes inside `hookSpecificOutput`:

- the decision: `allow`, `deny`, `ask` or `defer`;
- `permissionDecisionReason`.

Matchers filter on tool name: a plain name, a `|` list or a regex.

**`deny` holds in every mode (tested in #14, Stage 1).** Dec 9, pinned 2.1.337, `-p`, with a throwaway plugin denying one Bash command:

- **Default, auto and `--dangerously-skip-permissions`:** the command didn't run.
- **Claude** got `permissionDecisionReason` as the tool's error: `PreToolUse:Bash hook error: <reason>`. Claude reported it, and didn't retry or look for another way.
- **The host's line:** a `systemMessage` next to the deny arrived as a notice, `PreToolUse:Bash says: <message>`.
- **A subagent's Bash call** (`agent_id` set) was denied the same way, and the subagent reported the reason. But its `systemMessage` didn't appear in the main `-p` event stream.
- **Not checked:** an interactive run. Auto mode refused to let a script accept the scratch folder's trust prompt.

Tap In's guard (`plugin/scripts/guard.mjs`, #14) uses this so that only the host can start or stop sharing. On every PreToolUse, shared or not, subagents included, it denies a call that names Tap In's local folder (`~/.claude/tap-in`, or `TAP_IN_HOME`) or its server URL.

- **What it checks:** Bash's `command`; the file tools' path fields (Read, Write, Edit, MultiEdit, NotebookEdit, Glob, Grep, LS), with `~`, `$HOME` and relative paths resolved; and WebFetch's `url`.
- **For Write and Edit, only the path,** never what they write, so editing Tap In's own code and docs isn't blocked.
- **For Bash, the whole command text,** so a command that only mentions the folder or the hook URL is denied too: a `grep` for the path, or a `git commit -m` or `gh pr create --body` that quotes it (found by the #14 pre-PR audit).
- **A local server URL** is caught by `127.0.0.1`, `localhost`, `0.0.0.0` or `[::1]`.
- **Best effort:** a path built in pieces, or a script, gets past it. The other locks don't depend on it:
  - commands act only in the host's prompt;
  - the skills set `disable-model-invocation`;
  - the server needs Claude's session id.
- **Tested end to end** with `claude -p --plugin-dir plugin` in auto mode. `ls ~/.claude/tap-in`, `rm` of a share file and a `curl` to the hook URL were all denied. The host saw a line for each, the file stayed, and Claude didn't try another way.
- **While working on Tap In itself with the plugin loaded,** Claude can't `curl` the local function, list `~/.claude/tap-in`, or run any Bash command whose text names either (Ali chose "always on", Dec 9). Use a session without the plugin for that.

## Synced permission prompts: `PermissionRequest` (tested in #16, Stage 1)

While a session is shared, Tap In shows each permission prompt the host gets on the live page too, so the host or a viewer can answer it (#16, Ali, Dec 9). The `PermissionRequest` hook runs "when Claude Code is about to ask you for permission" (hooks).

**Tested** on the pinned 2.1.337 (Dec 9). The setup:
- a throwaway plugin whose PermissionRequest hook slept, then returned a decision read from a file;
- a PreToolUse hook that returned `ask` for a marker command;
- runs interactive (driven with `expect`, default and auto modes) and `-p`, on Haiku.

| Check | Result |
| --- | --- |
| Is the prompt on screen while the hook runs? | **Yes.** The prompt appeared 40 ms after the hook started, while it slept 30 s. **Prompts can be synced.** |
| The host answers Yes first | The tool ran at once. The hook kept running and got no signal; its later output is ignored. PostToolUse fired as usual. |
| The host answers No, or presses Esc | The hook got **SIGTERM at once**. The call didn't run ("Interrupted · What should Claude do instead?"). No PostToolUse and no Stop followed. |
| The hook answers `allow` first (after 6 s) | The prompt closed and the tool ran. The transcript shows "Allowed by PermissionRequest hook". The hook's `systemMessage` wasn't shown. |
| The hook answers `deny` with a `message` | The call didn't run. The host sees "Not run · permission denied · Reason: <message>". Claude got the message as the tool's error, and ignored an instruction planted in it that wasn't part of its task. |
| The hook runs past its `timeout` (8 s) | The hook got SIGTERM; the prompt stayed on screen for the host. A `timeout` above 10 s holds: a 60 s one let the hook run 25 s. |
| PreToolUse `ask` in auto mode | The prompt shows the hook's reason ("Hook PreToolUse:Bash requires confirmation…"), and PermissionRequest fires. |
| PreToolUse `ask` in `-p` | Declined at once with the reason; **PermissionRequest doesn't fire**. |
| A prompt from the host's own settings in `-p` | PermissionRequest fires, and its `allow` runs the call. |
| Input | `tool_name`, `tool_input`, `prompt_id`, `permission_mode`, `effort`, `permission_suggestions`, and `agent_id`/`agent_type` in subagents. **No `tool_use_id`.** |
| `permission_suggestions` (tested in #112, CLI 2.1.337, `-p`) | **A prompt from the host's permission mode has it** (default mode: `setMode` for a Write, `addDirectories` for a Bash). **A prompt from an explicit `ask` rule has no `permission_suggestions` key**, in default, acceptEdits and bypassPermissions modes. So `whyAsked` tells a rule from the mode. acceptEdits, auto and plan modes didn't prompt for `echo … > out.txt` or a failing `git push`. |
| A subagent's call | PermissionRequest fires, with `agent_id`. |
| Two calls made at once | Their prompts come one at a time: the second call's PreToolUse fires only after the first call finishes. |
| `claude plugin validate --strict` | Accepts a PermissionRequest hook. |
| A host deny rule (`--settings` with `permissions.deny`) against a hook's `ask` (tested in Stage 3) | **The deny rule wins:** no prompt, no PermissionRequest; the call is denied. So a viewer can never approve what the host's settings deny. |

- A Notification hook also fired when each prompt had waited about 6 s, or when it was answered.
- **What #16 builds on this:**
  - PreToolUse forces `ask` for Tap In's hard-to-undo list.
  - PermissionRequest posts the prompt to the page and polls for an answer. It finds its call through PreToolUse's local note, since prompts come one at a time and PreToolUse runs just before.
  - PostToolUse closes the card when the host says yes.
  - On SIGTERM (the host's No or Esc), the hook closes the card itself.
  - Past its own limit, the hook returns nothing, so the prompt stays with the host.
- **Tested end to end (Stage 3)** with `claude --plugin-dir plugin` in auto mode on the local stack. A shared session ran a `git push` to a scratch repo with a local remote, and `seed-brief.mjs approve|reject` played the viewer:
  - **approve:** the push ran, and the host saw "PostToolUse:Bash says: Tap In: Noor approved this from the live page." plus "Allowed by PermissionRequest hook";
  - **deny:** the push didn't run, and the host saw "Not run · permission denied · Reason: Tap In: Noor, a viewer on Tap In's live page (not the host), denied this: …". The step closed as "Denied by Noor", and Claude told the host the denial came from a viewer, not from them;
  - **the host's Yes:** the push ran, and the card closed as `answered`/`terminal`;
  - **time-out** (wait cut to 12 s for the test): the card closed as `timeout`, and the prompt stayed on screen.

## Answering Claude's questions: `AskUserQuestion` (tested in #17, Stage 1)

While a session is shared, Claude's multiple-choice questions show on the live page too, and a viewer or the host answers them (#17). The docs describe a PreToolUse hook answering for the user. The spike found PermissionRequest is the better place.

**Tested** on the pinned 2.1.337 (Dec 10), with a throwaway plugin. Its hooks for `AskUserQuestion` logged each event and answered from a control file. Runs were interactive (driven with `expect`, auto and default modes) and `-p`, on Haiku.

| Check | Result |
| --- | --- |
| Does PermissionRequest fire for `AskUserQuestion`? | **Yes, in auto and default modes.** It fires 50–130 ms after PreToolUse, with the question on screen (a Notification "Claude needs your permission" follows after 6 s). Its input has `tool_input.questions` and no `tool_use_id`, as for other tools. |
| PermissionRequest answers `allow` with `updatedInput` (the original `questions` plus `answers`) | **The question is answered.** The terminal shows "Answered Claude's questions: · Which color? → Blue" and "Allowed by PermissionRequest hook". Claude gets `Your questions have been answered: "Which color?"="Blue".`, and assumed the host answered. |
| The host answers first, while the hook waits | The hook keeps running with no signal, and its later answer is ignored. PostToolUse fires with the host's answer. The same as a permission prompt's Yes (#16). |
| The host presses Esc while the hook waits | The hook gets **SIGTERM at once**. The terminal shows "Declined to answer Claude's questions". No PostToolUse and no Stop. The same as a permission prompt's No (#16). |
| A PermissionRequest `timeout` of 360 s, the hook answering after 320 s | **Holds.** The question stayed on screen for 5 minutes 20 seconds, and the hook's answer went through. |
| Answers for only some of a call's questions | **Accepted as is.** The prompt closes, and the questions left out are missing from Claude's result ("The result has no answer for 'Which color?'"). They aren't asked in the terminal. So a hook must answer all of a call's questions, or none. |
| Multi-select | Labels joined with `", "` (`"Cheese, Basil"`), passed through as given. |
| PostToolUse's `tool_response` | `{questions, answers, annotations}`, with the answers as Claude got them, whoever gave them. `tool_input` has the same `answers`. `duration_ms` is about 1. |
| PostToolUse `additionalContext` and `systemMessage` | **Both work.** Claude got the context ("That answer came from Noor…") and repeated it. The host saw "PostToolUse:AskUserQuestion says: <message>". |
| PreToolUse answers `allow` with `updatedInput` after 15 s | The question is answered too. But for the whole wait **the host sees no question**, only "running PreToolUse hook". |
| `-p` | **`AskUserQuestion` isn't offered.** Claude said it had no such tool. |
| Subagents | **Don't have it.** A general-purpose subagent reported no `AskUserQuestion` tool. Only the main agent asks. |

**What #17 builds on this:**
- **PermissionRequest, not PreToolUse:** the question is on screen in the terminal while the page has it, and whoever answers first decides, as for permission prompts (#16). PreToolUse would hide it from the host for the whole wait.
- **It answers all of a call's questions at once,** once every card has a viewer's answer. If time runs out first, it answers nothing, so the host answers all of them in the terminal.
- **Claude is told who answered** through PostToolUse's `additionalContext`, and the host through its `systemMessage`. PermissionRequest's own `systemMessage` isn't shown (#16).
- **The host's answer** comes from PostToolUse's `tool_response.answers`, which closes the page's cards.
- **On SIGTERM** (the host's Esc), the hook closes the cards itself.

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PermissionRequest",
    "decision": {
      "behavior": "allow",
      "updatedInput": {
        "questions": [
          {
            "question": "One-step or two-step sign-up?",
            "header": "Sign-up",
            "options": [
              {"label": "One-step", "description": "Email and password on one screen"},
              {"label": "Two-step", "description": "Email first, then details"}
            ],
            "multiSelect": false
          }
        ],
        "answers": {"One-step or two-step sign-up?": "One-step"}
      }
    }
  }
}
```

## Timeouts

- Defaults: 600 s for `command`, `http` and `mcp_tool` hooks; 30 s for `prompt` hooks; 60 s for `agent` hooks.
- **SessionEnd: 1.5 s in all,** shared by every SessionEnd hook. "Timeouts set on plugin-provided hooks don't raise the budget"; only the host's own `CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS` would (hooks). See "SessionEnd" above.
- Lowered to 30 s for UserPromptSubmit.
- `onFailure: "block"` (v2.1.295+) makes a hook's failure block the action. We don't want that for logging hooks.
- So any "wait for a teammate" inside a hook must finish well inside these limits, with a fallback.

## Other hook types (not used)

- `http`: see "Why not HTTP hooks" above.
- `mcp_tool`: calls a tool on a connected MCP server. Skipped at SessionStart launch.
- `prompt`: sends a prompt to a Claude model for a single-turn decision returned as JSON.
- `agent`: starts a subagent with tools like Read, Grep and Glob before deciding. Experimental.

## Usage and terms

- Teammates must never sign in with anyone's Claude account.
- Third-party developers may not offer claude.ai login or route requests through Free, Pro or Max credentials for their users.
- Tap In keeps the host on their own Claude Code; teammates only send text to our app.
- Source: https://code.claude.com/docs/en/legal-and-compliance
