# Plan — /ask-teammate: the host sends a decision by hand

**Ticket:** [#11 /ask-teammate slash command: host sends a decision by hand](https://github.com/alihusseini07/tap-in/issues/11) · **Milestone:** M3 · Decision hand-off · **Branch:** `feat/ask-teammate-command`

> The host's way into the decision hand-off (epic #48). `ask_teammate` (#8) lets Claude send a brief when it decides a decision belongs to someone else. `/ask-teammate` lets the host decide that: mid-session they type `/ask-teammate` (optionally with who and what, e.g. `/ask-teammate designer: one-page signup or a wizard?`), and Claude writes the brief for the current decision from the conversation and sends it through the same `ask_teammate` tool. Everything after the call is #8's and #10's, unchanged: the host's permission prompt (forced when the call would start sharing), redaction on the laptop, the `/d/` link under the call, the non-blocking reply, and the answer coming back at Claude's next hook. The new piece is one skill, `plugin/skills/ask-teammate/SKILL.md`, plus marking the decision `source = 'host'` so the record says who asked.

## Decisions (Ali, Dec 9)

- **Mark host-sent briefs `source = 'host'`,** through the hooks (Stage 2).
- **After sending, Claude carries on, and tells the host first.** It says the brief went out (with the link), what it's carrying on with, and that the host can stop it (Esc) if they'd rather it waited. With nothing to carry on with, it stops.
- **The permission prompt stays as in #8:** forced when the call would start sharing, or for every brief with `ask_prompt: always`.

## Success criteria

1. **From the issue:** the host runs `/ask-teammate` mid-session (interactive, plain name from the autocomplete, or `/tap-in:ask-teammate`), Claude calls `ask_teammate` with a brief for the current decision, and the brief appears on the brief page (`/d/<token>`).
2. **Arguments steer the brief.** `/ask-teammate <who and/or what>` uses them (role, name, question); with no arguments, Claude takes the open decision from the conversation and picks the role it belongs to.
3. **No invented decisions.** If there's no clear decision in the conversation and no arguments, Claude asks the host what to send instead of making one up. If the tool isn't available, Claude says so; it never claims a brief was sent.
4. **Consent unchanged.** The skill doesn't pre-allow the tool (no `allowed-tools`), so the host's permission prompt works as in #8: forced when the call would start sharing (even in auto mode), and for every brief with `ask_prompt: always`.
5. **Host-only command.** `disable-model-invocation: true`, as `/collaborate` and `/stop-sharing`: Claude already has the tool, so the command is for the host only.
6. **The decision says the host asked:** `source = 'host'` for a brief sent from the `/ask-teammate` turn, `claude` otherwise. The mark comes from the hooks, not from a tool argument Claude could set.
7. **Checks pass:** `npm test` (Node 24 and 20), `npm run typecheck`, `npm run lint`, `npm run build`, `npm run validate:plugin` (`--strict`).

## Approach

### The skill (`plugin/skills/ask-teammate/SKILL.md`)

- Frontmatter: `description` (for the host's autocomplete), `disable-model-invocation: true`, `argument-hint` (e.g. `[who] [what to decide]`, if 2.1.337 supports it; Stage 1 checks).
- Body, short, pointing at the tool rather than repeating its brief-writing guidance (the tool's description already has it, `brief.mjs`):
  - The host wants a decision sent to a teammate now. `$ARGUMENTS` says who and/or what, if given.
  - Find the decision: from the arguments, else the open decision in the conversation. If there isn't a clear one, ask the host what to send and stop.
  - Call `ask_teammate` once with the brief; the role from the arguments, or whose decision it is.
  - Then tell the host: the result (the brief link, and the sharing line if it started sharing), what it's carrying on with, and that they can stop it (Esc) if they'd rather it waited. Then carry on with any work from before that doesn't depend on the decision; if there's none, stop.
  - If the tool isn't available or says "Not sent", tell the host why; never say it was sent.
- No `allowed-tools`: pre-allowing the tool could let a brief, or a share start, go without the host's prompt.

### Who asked: `source = 'host'`

The server already takes `source` (`claude` or `host`; `create_decision`, the `ask` action), and only a check constraint reads it, so #10's delivery is unaffected. Nothing in `web/` shows it yet.

- **UserPromptSubmit** sees `/tap-in:ask-teammate` before the skill runs (#4 finding). It writes the turn's `prompt_id` to a local file (`~/.claude/tap-in/commands/<session_id>.json`). Local only; nothing is sent, shared or not.
- **PreToolUse for `ask_teammate`:** if the event's `prompt_id` matches, the call file gets `source: "host"`.
- **`mcp.mjs`** sends `source: "host"` when the call file says so, else `claude`.
- Why the hooks and not a tool argument: Claude could set an argument itself. Fails safe: if the hook doesn't run, the brief is just marked `claude`.
- Known edge: a prompt queued while a tool runs keeps the running turn's `prompt_id` (#5 finding), so an `ask_teammate` call Claude makes later in that same turn would also be marked `host`. Rare, and only a label.

### Why this shape

- **One path for both.** Going through `ask_teammate` reuses #8's consent, redaction, limits, idempotency and links, and #10's answer delivery. A hook that sent a brief by itself couldn't write it; Claude has the context.
- **No change to the server or the database.** `data-model.md` gets one fix: it says the host's `/ask-teammate` sends a null call id, but through the tool it has one, so idempotency applies as for Claude's calls.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Spike on the pinned Claude Code (2.1.337)

- **Goal:** confirm the pieces before building: `$ARGUMENTS` and `argument-hint` in a plugin skill, that a skill with `disable-model-invocation` gets Claude to call the MCP tool, and that PreToolUse's `prompt_id` equals the command's UserPromptSubmit `prompt_id`.
- **Changes:** none in the repo. A scratchpad copy of `plugin/` with the draft skill, and a logging hook; `TAP_IN_HOME` in the scratchpad.
- **Verify:**
  - `-p` with `/tap-in:ask-teammate designer: …` and `--allowedTools mcp__plugin_tap-in_tapin__ask_teammate` against a stub server (no network): the arguments arrive, the tool is called, the call is non-blocking;
  - interactive (driven with `expect`): plain `/ask-teammate` from the autocomplete, the `argument-hint` shown, the forced prompt shown when unshared;
  - `prompt_id` on UserPromptSubmit vs PreToolUse in the same turn.
- **Results** go into this plan and `docs/claude-code-integration.md`.

### Stage 2: The skill and the `source` mark

- **Changes:**
  - `plugin/skills/ask-teammate/SKILL.md`;
  - `hook.mjs` (record the command's `prompt_id`; mark the call file), `share.mjs` (the command file helpers), `mcp.mjs` (send the mark);
  - tests: `hook.test.mjs` (the command records its `prompt_id` and sends nothing when unshared; a matching PreToolUse marks the call `host`, a different `prompt_id` doesn't), `mcp.test.mjs` (`source: "host"` from the call file; `claude` without it).
- **Verify:** the new tests seen failing first, then `npm test -w plugin` on Node 26 and 20, `npm run typecheck`, `npm run lint`, `npm run validate:plugin`.

### Stage 3: Real session end to end, and docs

- **Goal:** the issue's "done when".
- **Verify** (local stack; `TAP_IN_HOME` in the scratchpad so the host's real `~/.claude/tap-in` is untouched):
  1. The stack is shared with #50's worktree. This issue needs no migration, so nothing changes in the database; check what's already running (`supabase status`, `functions serve`, Vite on 5173) before starting anything.
  2. In `claude --plugin-dir plugin`, start a task with an open design decision, then type `/ask-teammate designer`.
  3. Unshared: the forced prompt shows with the sharing reason; approve.
  4. The host sees the sharing line and the brief link; Claude repeats them and carries on.
  5. The `/d/` link opens the brief page with the brief.
  6. `select source, role, question from decisions` shows the row with `source = 'host'`.
  7. `/ask-teammate` with no open decision: Claude asks what to send.
  8. `/tap-in:stop-sharing` revokes the links.
- **Docs:**
  - `CLAUDE.md`: status line (#11), the slash command under the MCP server bullet, the layout (`skills/ask-teammate/`);
  - `docs/data-model.md`: the `source` and null-call-id lines;
  - `docs/claude-code-integration.md`: Stage 1's findings.

## Tests first

- **Stage 2:** the hook and MCP cases above, written and seen failing first. The skill itself is prose; `validate:plugin --strict` checks its frontmatter.
- **Stages 1 and 3** are real-session checks.

All test data is fake. Keys are built at runtime.

## Manual steps for Ali

None. No migration, no settings, no new secrets. Stage 3 runs a real `claude --plugin-dir plugin` session under the host's own plan, as #8 did.

## Out of scope

- Showing who asked (`source`) on the brief or live page.
- Choosing a teammate from a list, or sending to a person (role routing #25, Slack #23).
- Deadlines and fallback (#19).
- A brief written without Claude (e.g. a form the host fills in).

## Open questions

- None left from Stage 0 (see Decisions).
