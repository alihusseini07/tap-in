# Plan — Measure and cut the plugin's latency and token cost

**Ticket:** [#107 Measure and cut the plugin's latency and token cost](https://github.com/alihusseini07/tap-in/issues/107) · **Milestone:** none · **Branch:** `spike/cut-latency-and-token-cost`

> In #105's real test (Dec 12), Claude felt "super slow" once sharing started. Tap In runs on every event in the host's Claude Code, so any time or tokens it adds land on every turn. This change measures where the time and tokens go (each hook, the Edge Function, and a fixed task run with and without the plugin), then cuts what the numbers show matters, keeping every rule in CLAUDE.md's "Key behaviours".

## Success criteria

1. This doc has before-and-after numbers on the same task for hook latency, model requests and tokens.
2. The plugin's added time and tokens are cut to what the numbers show is needed.
3. In a real interactive test, a shared session no longer feels slower than an unshared one.
4. Fail open, nothing sent before sharing, redaction and exactly-once delivery all still hold: the existing tests pass, and new ones pin any changed path.

## What the code does today (read for this plan)

**Every hook event** runs `hook.sh` (a `sh` process), then `exec node hook.mjs`.
- `hook.mjs` imports all 17 other modules up front (about 6,300 lines), shared or not.
- The integration doc measured Node's start at about 33 ms, and 39–155 ms per hook in a real session (#1). That was before most of these modules existed.

**Unshared,** a hook does local work only:
- PreToolUse runs the guard on every call, subagents included;
- UserPromptSubmit checks for Tap In's commands.

**Shared, each tool call blocks Claude twice:**
- **PreToolUse:**
  - posts the "running" step and waits for the reply (up to `EVENT_TIMEOUT_MS`, 3 s);
  - the reply is used only for `{"live": false}`;
  - also notes the call for its prompt (`gate.mjs`, a local file, sweeping `prompts/`).
- **PostToolUse:**
  - posts the "done" step with `deliver: true` and waits;
  - a Write or Edit also uploads its file change, and the hook waits for both, up to `FILE_TIMEOUT_MS` (5 s);
  - if anything was delivered, the hook prints it, then waits for the `ack` (another round trip, up to 3 s) before it exits.
- **Every request is a fresh process,** so a fresh TCP and TLS connection to Supabase each time.

**The Edge Function's `event` with `deliver`** makes three database calls in a row: `record_step`, then `claim_answers`, then `claim_steers`. A step for a session that isn't live adds a fourth (`notLive`).
- `record_step` already tolerates steps arriving out of order: a PreToolUse after its PostToolUse does nothing (`on conflict do nothing`), and PostToolUse upserts the row. That matters if a step post stops blocking.

**Redaction** (`redactorFor`, `steps.mjs`) reads the project's `.env` files again on every event that sends text.

**Per-prompt context while shared:**
- `DESCRIBE_COMMANDS` (#80, #105) and `KEEP_CONTEXT` (#100) go on every host prompt as `additionalContext`, about 600 characters;
- they stay in the conversation, so 30 prompts carry about 30 copies.

**Model output that Tap In asks for:**
- `KEEP_CONTEXT` asks Claude to call `set_context` whenever the goal, decisions or constraints change. A call alone in its message is a whole extra model request.
- `DESCRIBE_COMMANDS` makes every Bash description longer ("…whether that can be undone, then Why: …"), which is output tokens on every Bash call.

**Tool definitions:**
- the MCP server's three tools are about 4,450 characters of JSON (`ask_teammate` alone is 3,300);
- in this session they're deferred behind ToolSearch (only their names are listed), so they may cost far less than the issue assumes, and a deferred tool costs a ToolSearch call before its first use;
- whether a host with only Tap In's MCP server gets them deferred is unknown: Stage 1 measures it.

## Approach

Measure first, with scripts we keep so the "after" numbers come from the same runs. Then pick the cuts with Ali from the numbers. The candidate cuts below are a menu, not a commitment.

### Stage 1's measurements

**1. Each hook's wall time** (`scripts/bench/hooks.mjs`, new, not shipped in the plugin):
- **What it runs:** `plugin/scripts/hook.sh <Event>` with fake events, 30 runs each, for every event the plugin handles, with a Write and an Edit among the tool calls.
- **Four configurations:**
  1. unshared;
  2. shared against a fake local server that answers at once (the script's own cost, as the plugin's tests do);
  3. shared against the local stack;
  4. shared against the hosted function (Ali runs this one, see "Manual steps").
- **The split:**
  - **process start:** `node -e 0` and `sh -c 'exec node -e 0'`;
  - **imports:** a script that imports the hook's modules and exits;
  - **script work:** configuration 2 minus the two above;
  - **request:** configurations 3 and 4 minus configuration 2;
  - **connection set-up:** the same request timed in one process, cold, then warm on a kept-alive connection;
  - **server time:** a request that fails validation (no database call), against `event` with and without `deliver`, and the first request after the function has been idle (cold start).
- **Data:** fake only. `TAP_IN_HOME` is a scratch folder; each run starts its own fake share and stops it.
- **Report:** median, p90 and max per event and configuration.

**2. A fixed task, end to end** (`scripts/bench/session.mjs`, new):
- **The project:** a small fake project in a scratch folder (a JS module and its `node --test` tests).
- **The task:** the same each time, e.g. "Add `slugify` to src/text.js with tests, run them, fix what fails". It uses Read, Grep, Write or Edit and Bash, and no command on the hard-to-undo list (a forced `ask` is declined in `-p`).
- **The runs:** `claude -p --output-format stream-json --verbose --debug`, with the pinned CLI (`node_modules/.bin/claude`, 2.1.337; the version goes in the results). Runs per configuration and model: Q1 below.
- **Configurations:**
  1. no plugin;
  2. plugin, unshared;
  3. plugin, shared, local stack;
  4. plugin, shared, hosted (Ali).
- **Sharing in `-p`:** stream-json input with two user messages, `/tap-in:collaborate` and then the task. If the CLI doesn't take two, a share made beforehand for a fixed `--session-id`.
- **The installed plugin:** this machine's installed Tap In is off in every run, so only `--plugin-dir plugin` loads (e.g. `enabledPlugins` set to false through `--settings`). The first runs check it from the debug log.
- **Recorded per run:**
  - total time, and API time (the gap is tool and hook time);
  - model requests (`num_turns`);
  - input, output, cache-read and cache-creation tokens, kept apart;
  - tool calls by name (`set_context`, `ToolSearch`, `ask_teammate`), and how many of them were alone in their message, so each is a model request of its own;
  - Bash descriptions' length;
  - each hook's time, from the debug log.
- **Report:** median and range per configuration.

**3. Tool definitions' tokens:**
- `-p "Reply with OK"` with and without the plugin, comparing input tokens;
- whether the tools are deferred in `-p` and in an interactive session.

**4. A feasibility probe for the cuts:**
- **The question:** does a fully detached child of a PreToolUse or PostToolUse hook survive the hook's exit, and the end of a `-p` run?
- **Why it's needed:** #43 saw SessionEnd's cut kill children, so the "don't wait on the network" cuts depend on the answer.
- **How:** a throwaway hook in a scratch plugin, not this one.

### Candidate cuts (chosen in Stage 2, from the numbers)

**A. Cheaper hook processes:**
- an entry that reads stdin, runs the guard and checks for a share, and loads the other modules only when it needs them;
- Node's compile cache (`module.enableCompileCache()`, Node 22.1+, skipped on Node 20);
- the `.env` values read once per process, not per redactor.

**B. Hooks that don't wait on the network.** Only the network post can move; the guard, a forced `ask`, the call files and delivery (print, then ack) stay in the blocking hook.
- **Small:**
  - PreToolUse's step post, the ack and the file upload go to a detached sender;
  - the file upload goes after its step, in the same child, since `record_file` needs the step row;
  - `{"live": false}` is then handled at the next hook that waits for a reply.
- **Bigger:**
  - **an outbox:** each hook appends its already-redacted request to a local queue (a new `~/.claude/tap-in/outbox/`);
  - **a sender:** one background process per session sends them in order;
  - **deliveries:** the sender also keeps a lease on waiting answers and notes, like the listener does (#78), so PostToolUse only reads a local file;
  - **what it saves:** no hook waits on the network at all;
  - **what it costs:** more moving parts, a process to end cleanly, and step text kept on disk until it's sent.
- **In between:** PostToolUse asks for deliveries only every few seconds (Stop always does), so a quick run of tool calls blocks once, not each time.

**C. The server:**
- one database call for `record_step` plus both claims;
- a look at cold starts and slow queries, if the numbers point there.

**D. Tokens and turns:**
- **instructions once per share:** `DESCRIBE_COMMANDS` and `KEEP_CONTEXT` when sharing starts, and again after a compaction, not on every prompt;
- **fewer `set_context` requests:** ask Claude to call it beside another call rather than alone, or only before a question or brief, or merge it into `ask_teammate` and drop it;
- **shorter wording:** a shorter Bash-description instruction, and shorter tool descriptions if they turn out not to be deferred.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Measure (no behaviour change)

- **Goal:** baseline numbers in this doc for hooks, the Edge Function and the fixed task, plus the detached-child probe's answer.
- **Changes:**
  - `scripts/bench/hooks.mjs`, `scripts/bench/session.mjs`, a fake project fixture and a short `scripts/bench/README.md`. Nothing in `plugin/`, `supabase/` or `web/` changes.
  - A "Baseline" section here with the tables.
- **Verify:** the scripts run against the fake server and the local stack. Each run's fake session is stopped. A spot check of one run's tokens against its stream-json output.

### Stage 2: Choose the cuts

- **Goal:** with Ali, pick which candidate cuts to make from Stage 1's numbers, and rewrite Stages 3 onward here.
- **Changes:** this doc only.
- **Verify:** Ali agrees the stages.

### Stages 3 and on: the cuts (provisional, rewritten in Stage 2)

A likely shape, most gain per risk first:

3. **Hook process cost (A),** and the PreToolUse step, ack and file upload off the blocking path (B, small), if the probe says detached children survive.
4. **Server (C):** one database call per `event`; a migration plus pgTAP tests.
5. **Tokens and turns (D):** instructions once per share; fewer `set_context` requests. The Agree page and `TERMS_VERSION` if what Claude is asked to do or what's sent changes.
6. **After numbers and a real test:** the same Stage 1 runs, the before-and-after tables here, Ali's real interactive test, then the docs: CLAUDE.md, `docs/claude-code-integration.md`, `docs/data-model.md`.

The bigger outbox and sender (B) gets its own stage only if Stage 1 shows the network round trip is still most of the cost after 3 and 4.

## Tests first

- **Stage 1:** no plugin change, so no new plugin tests. The bench scripts check their own runs (every run exited 0, and each fake share was stopped).
- **Every cut:** a test seen failing first wherever a path changes, for example:
  - an unshared PreToolUse loads no network module;
  - a PreToolUse step is still recorded when its post is detached;
  - a file change still lands after its step;
  - deliveries are still acked exactly once;
  - `DESCRIBE_COMMANDS` is sent once per share, not per prompt.
- **Server changes:** pgTAP tests of the combined call, keeping `record_step`'s and the claims' current behaviour.

## Manual steps for Ali

1. **Hosted hook numbers,** in your own terminal (the guard stops Claude from running commands that reach the hosted function). Needed in Stage 1, and again in the last stage.
   - Command: `node scripts/bench/hooks.mjs --server hosted`.
   - What it does: about 300 small requests, all on fake sessions it starts and stops.
   - Done when: it prints a table and says every share was stopped.
2. **Hosted end-to-end runs,** in your own terminal: `node scripts/bench/session.mjs --config shared-hosted`. Needed in Stage 1 and the last stage. It uses your Claude plan (Q1). Done when: it prints the results table.
3. **Hosted "after" numbers for server changes (Stage 4)** need the function and migration deployed. Either merge first and measure after, or deploy by hand (CLAUDE.md, "Deploying"). Q3.
4. **The real interactive test, at the end:** share a session and work as in #105's test, against the hosted function. Done when: it doesn't feel slower than unshared.

## Risks and assumptions

- **Model runs vary a lot.** Several runs, medians and ranges. Run-to-run noise can hide a small cut; hook timings and token counts are steadier than total time.
- **`-p` isn't the interactive test.** No listener, no `AskUserQuestion`, and forced asks are declined. The last stage's real test covers that.
- **The local stack** (`supabase functions serve` in Docker) may be much slower than hosted, so #105's test may have overstated it. Both are measured.
- **Detached children** may be killed with the hook on some events, as at SessionEnd (#43). The probe decides; if they are, B is out.
- **Not waiting on the network** moves `{"live": false}` handling to a later hook, and order to the server (`record_step` already copes). Delivery must stay print-then-ack.
- **Fewer `set_context` requests** may make the context viewers see with questions staler. A trade-off for Ali.
- **What's sent:** dropping or merging `set_context`, a new local folder (an outbox), or a change to what's sent updates the Agree page (`whatTapInDoes.ts`, whose test checks tools and folders) and maybe `TERMS_VERSION`.
- **The installed Tap In** on this machine is older than the repo (no `set_context`), and must be off in the bench runs, or both copies' hooks run.

## Out of scope

- The web app's own load time (the issue says so).
- The idle listener's own polling, unless the numbers point at it.

## Open questions

Answered by Ali, Dec 12:

- Q1, the end-to-end runs: 3 runs per configuration, on the default model, so `set_context` calls and Bash descriptions match real use. The same again for the "after" numbers.
- Q2, the hosted measurements: Ali runs them in his own terminal; Claude writes the scripts.
- Q3, the server cut: local-stack "after" numbers before the PR; hosted ones after the merge deploys it (#83).
- Q4, where #105's session felt slow: between every tool step, and extra Claude turns (updating the context for viewers); otherwise no clear pattern. So Stage 1 looks hardest at the per-tool hooks and `set_context`.
