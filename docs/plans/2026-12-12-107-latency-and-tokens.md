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

## Baseline (Stage 1, Dec 12)

Measured on Ali's Mac (Node 26.8.1, Claude Code 2.1.337 pinned, Opus 5.5) with `scripts/bench/` (see its README). Hosted numbers: Ali's runs in his own terminal, the same evening.

### The fixed task, end to end

`node scripts/bench/session.mjs --config none,unshared,shared-local --runs 3`. Adding `slugify` with tests to a fake project. Median [min–max] of 3 runs; only the task's turn.

| | no plugin | unshared | shared, local stack | shared, hosted |
| --- | --- | --- | --- | --- |
| Task time (s) | 20 [20–24] | 20 [20–24] | **32** [27–33] | **25** [24–26] |
| API time (s) | 20 [20–25] | 20 [19–24] | 23 [22–25] | 23 [21–24] |
| Tap In hooks' time (s) | 0 | 1.3 [1.3–1.3] | **17** [13–32] | **8.1** [7.6–8.3] |
| Hooks over 1 s | 0 | 0 | 5 [4–12] | 0 |
| Model requests | 6 [5–6] | 6 [6–6] | 5 [4–6] | 5 [5–5] |
| Requests only for Tap In | 0 | 0 | 0 [0–1] | 0 [0–1] |
| `set_context` calls | 0 | 0 | 1 in every run | 1 in every run |
| ToolSearch calls (loading `set_context`) | 0 | 0 | 1 in every run | 1 in every run |
| Output tokens | 2,448 | 2,316 | 2,408 | 2,475 |
| Input tokens, all (cache read) | 238k (212k) | 240k (214k) | 208k (193k) | 212k (197k) |
| Bash description (chars) | 18 | 18 | **132** [124–154] | **126** [118–133] |
| Warm-up turn's input tokens | 28,744 | 28,141 | 28,754 | 29,435 |
| Cost (US cents) | 42 | 41 | 33 | 33 |

The hooks' time can exceed the task's added time: Claude Code runs a turn's parallel tool calls' hooks side by side.

### Each hook, alone

`node scripts/bench/hooks.mjs --server fake|local|hosted`, 20 runs. Ali's hosted run was on a busier machine: Node itself started in 44 ms there, not 25. Median, p90 and max in ms.

| | fake server (the script's own cost) | local stack | hosted |
| --- | --- | --- | --- |
| `node -e 0` | 25 · 31 · 35 | 26 · 33 · 37 | 44 · 51 · 51 |
| Node plus every module `hook.mjs` imports | 37 · 79 · 304 | 38 · 42 · 44 | 67 · 80 · 81 |
| Any unshared hook | 38–39 · ~50 · ~70 | 39–40 · ~55 · ~70 | 63–73 · ~80 · ~95 |
| Shared PreToolUse | 53–54 · ~90 · ~140 | 88–119 · **~3,075** · 3,092 | **258–309** · ~400 · 753 |
| Shared PostToolUse (Read, Bash) | 53 · ~90 · ~120 | 113–116 · **1,015–3,073** · 3,088 | **366–390** · ~470 · 634 |
| Shared PostToolUse (Edit, Write) | 79 · ~140 · ~190 | 116–124 · **3,130–5,105** · 5,142 | **380–408** · ~570 · 1,333 |
| Shared UserPromptSubmit, Stop | 54 · ~75 · ~120 | 97–138 · **~3,070** · 3,101 | 343–382 · ~455 · 774 |
| One request, new connection: refused / step / step + claims | | 4 / 6 / 9 | 171 / 165 / 263 |
| One request, kept-alive connection | | 3 / 6 / 8 | 64 / 126 / 184 |

30 of the 200 shared local hooks took over 0.9 s, mostly exactly 3.07 s (the hook's `EVENT_TIMEOUT_MS`) or 5.1 s (`FILE_TIMEOUT_MS`). They came in bursts, around runs 6–8. Hosted: 1 of 200 (a 1.3 s Edit upload).

### What the numbers say

- **On the local stack, almost all of sharing's cost is hooks waiting out the request timeout, not the requests themselves.**
  - A request takes 6–9 ms, but every few seconds of steady traffic the local edge runtime logs "CPU time soft limit reached" for the function's isolate, then "early termination" or "CPU time hard limit reached… request has been cancelled by supervisor", and boots a new one.
  - Requests caught in that window hang until the hook gives up (3 s, or 5 s for a file), and their step or file is lost.
  - **Hosted doesn't stall:** 1 of 200 shared hooks went over 0.9 s. So the stalls are a local-stack problem; they explain most of #105's "super slow" local test.
- **On hosted, sharing costs about 5 s on a 20 s task (25 s against 20), about a quarter:**
  - **Hooks:** each shared hook waits on one round trip to the hosted function, about 300 ms for PreToolUse and 400 ms for PostToolUse, so about 0.7 s per tool call, 8 s over the task. Part of it overlaps with the model's streaming and with parallel tool calls, so about 2.5 s shows in the task's time (task time minus API time: 2.5 s shared, about 0 unshared).
  - **The round trip itself:** a new connection costs about 100 ms of the ~170 ms (a kept-alive one: 64 ms for a refused request). Each hook is a fresh process, so every request pays it.
  - **Claiming answers and notes** adds about 100 ms on the server (263 ms against 165 ms): `record_step`, `claim_answers` and `claim_steers`, one after another.
  - **The model's side:** API time rose about 2.7 s, with the same number of requests: ToolSearch and `set_context` in every run, longer Bash descriptions, and Tap In's per-prompt context. That's within the runs' spread (20–25 s with no plugin), so it's an upper bound.
- **Tap In's own script is cheap:**
  - about 38 ms per unshared hook, 25 ms of it Node's start;
  - about 54 ms per shared hook against an instant server, and 79 ms for a Write or Edit (`git check-ignore` and redaction);
  - unshared, 1.3 s over a 20 s task (about 20 hooks).
- **Tool definitions cost next to nothing.**
  - Claude Code defers MCP tools behind ToolSearch, in `-p` as in this interactive session. The warm-up turn's input is within noise with and without the plugin.
  - The cost moved: Claude calls ToolSearch to load `set_context` before its first use.
- **`set_context` and ToolSearch were called once each in every shared run,** but usually beside other tool calls. They added at most one model request, and API time rose about 3 s.
- **Bash descriptions grow sevenfold while shared** (18 to 132 characters, about 30 more output tokens per Bash call), from `DESCRIBE_COMMANDS`. Small in time.
- **Detached children survive.**
  - In `-p`, children that PreToolUse, PostToolUse and Stop hooks spawned detached, then exited, finished their work, even 8 s after the run ended.
  - Interactive is still to be checked (in the last stage's real test).
  - Not waiting on the network (cut B) is possible.
- **The idle listener (#78)** ran in the background in these `-p` runs. That's as `docs/claude-code-integration.md` already says for streaming input (stream-json), so it's not new (corrected in Stage 7).

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Measure (no behaviour change)

- **Goal:** baseline numbers in this doc for hooks, the Edge Function and the fixed task, plus the detached-child probe's answer.
- **Changes:**
  - `scripts/bench/hooks.mjs`, `scripts/bench/session.mjs`, a fake project fixture and a short `scripts/bench/README.md`. Nothing in `plugin/`, `supabase/` or `web/` changes.
  - A "Baseline" section here with the tables.
- **Verify:** the scripts run against the fake server and the local stack. Each run's fake session is stopped. A spot check of one run's tokens against its stream-json output.
- **Done (Dec 12):**
  - `scripts/bench/hooks.mjs`, `session.mjs`, `fixture/`, `README.md`, and a `.gitignore` for `results/`. The local numbers and the probe's answer are in "Baseline" above.
  - The probe was a throwaway plugin in the scratchpad, not kept.
  - **Changed from the plan:** the hook bench reads stdin and timings itself, and the session bench takes each hook's time from Claude Code's debug log (`--debug-file`), whose lines carry it.
  - **Hosted:** Ali ran Manual steps 1 and 2 (Dec 12); the numbers are in "Baseline".

### Stage 2: Choose the cuts

- **Goal:** with Ali, pick which candidate cuts to make from Stage 1's numbers, and rewrite Stages 3 onward here.
- **Changes:** this doc only.
- **Verify:** Ali agrees the stages.
- **Done (Dec 12): Ali's choices.**
  - **Hooks:** detach only. The PreToolUse step, the file upload and the ack leave the blocking path. PostToolUse keeps claiming answers and notes every time, so they keep today's timing. A "claim only every ~5 s" throttle comes later, and only if re-measuring shows PostToolUse still adds up (Ali asked the trade-off: about 1 s more of blocking saved on the bench task, for notes up to ~5 s later).
  - **`set_context`:** called only when it's needed, and the two instructions sent once per share, not on every prompt.
  - **The local stack:** try `policy = "oneshot"`; keep it only if the stalls go and requests stay fast.
  - **Not chosen:** a background sender per session (an outbox), dropping `set_context`, and shorter tool descriptions (they're deferred, so nearly free).

### Stage 3: Hooks that don't wait on the network

- **Goal:** a shared tool call blocks on one round trip (PostToolUse's claim), not two or three; about 0.7 s down to about 0.35 s on hosted.
- **Changes:**
  - **A detached sender,** `hook.mjs --send`, like #43's `--finish-stop`:
    - the hook spawns it detached and writes the requests to its stdin as JSON (never on the command line, where `ps` shows the session id);
    - it waits only until the child has taken them (local, a few ms), then exits;
    - the child posts them in order, each with today's timeout, then exits. It fails open, like the hook.
  - **PreToolUse:** its step post goes to the sender, so the hook no longer waits for the reply.
    - `{"live": false}` from it is lost. The next hook that waits for a reply (PostToolUse, the prompt, Stop) still sees it and drops the share, as today.
    - `record_step` already takes steps out of order: a late PreToolUse after its PostToolUse does nothing.
  - **PostToolUse of Write and Edit:** the step and its claim stay blocking. Once the step is recorded, the file change goes to the sender, since `record_file` needs the step row. That removes the 5 s `FILE_TIMEOUT_MS` hold.
  - **The ack (#10, #14):** posted by the sender after the hook has written its output, so print-then-ack still holds.
    - If the sender's ack is lost, the answers come again after 60 s, labelled as possibly seen already, as today.
  - **Unchanged:** UserPromptSubmit, Stop and PostToolUseFailure keep their blocking post, since their reply carries deliveries or ends the share. So do PermissionRequest's waits (#16, #17) and the commands.
  - **The local stack:** try `policy = "oneshot"` in `supabase/config.toml`'s `[edge_runtime]`, and run `hooks.mjs --server local` before and after. Keep it only if the stalls go and requests stay fast; otherwise revert it and note the stalls in CLAUDE.md, so local tests aren't read as hosted speed.
- **Verify:**
  - tests seen failing first:
    - a shared PreToolUse returns without waiting for a slow server;
    - its step still reaches the server;
    - a Write's file change lands after its step;
    - answers are printed, then acked once, with the ack sent after the output;
    - the sender's stdin and argv carry no session id on the command line;
    - a server that never answers holds no hook past today's limits;
  - `npm test`, `npm run typecheck`, `validate:plugin`;
  - `hooks.mjs --server fake|local` again, and a `session.mjs` round on local; Ali's hosted runs come in Stage 7.

- **Progress (Dec 12):**
  - **Built:**
    - `plugin/scripts/send.mjs`: `sendDetached` and `sendFromStdin`, as `hook.mjs --send`;
    - `hook.mjs`: PreToolUse's step, a Write's or Edit's file change (after its step) and the ack go to the sender;
    - `TAP_IN_SEND_LOG`, for tests only: it notes each sender started and done, so tests wait for them (`test/senders.mjs`).
  - **Tests:**
    - New: a slow server no longer holds up PreToolUse; the file change goes after its step; `send.test.mjs` (stdin only, never argv; in order; malformed requests skipped).
    - Tightened: a hanging file upload or ack no longer holds the hook (under 2.5 s; it was 5 s and 3 s).
    - The new and tightened timing checks fail against the committed hook (2.1 s, 5.1 s, 3.1 s). The order check passes there too, since the old hook sent the two requests side by side in that order.
    - Plugin tests 436/436, typecheck and `validate:plugin` pass.
  - **The local stack, and what the stalls really were:**
    - **The first run was unreliable:** the main checkout (`feat/dashboard`) shares the `tap-in` local stack and reset its database and applied its own migration mid-run (`PGRST202` errors), and the edge runtime was OOM-killed (exit 137), with 4–5 stacks in Docker's 7.75 GB.
    - **Unused stacks stopped,** with Ali's OK: `tap-in-15`, `tap-in-79` and the lone `tap-in-84-edge`, none used by any checkout and idle since Dec 10–11. Their data volumes are kept. Docker's memory in use went from about 6.5 GB to 3.1 GB. `subkonshis-298` (not Tap In) is still running.
    - **This branch's own stack:** `tap-in-107`, ports 57xxx, run from a scratch copy of `supabase/` with its own `config.toml`, so no tracked file changes. It's re-synced from the branch before each run, and runs without studio, analytics, vector, imgproxy, mailpit, the pooler or storage. The bench scripts take `--local-url`, and `hooks.mjs` takes `--hook`, to run the committed hook for comparison.
    - **The stalls were Docker's memory, not the runtime's policy.** On the own stack, the same bench had no stalls and logged no CPU-limit lines. So `policy = "oneshot"` isn't needed, and `config.toml` is unchanged. Stage 1's shared-local column overstates the local cost.
  - **Before and after on the own stack** (`hooks.mjs --server local`, 20 runs, median · p90 · max ms; the network is about 3 ms here):

    | | committed hook | Stage 3 |
    | --- | --- | --- |
    | Shared PreToolUse | 76–78 · ~90 · 136 | **43–44** · ~55 · 67 |
    | Shared PostToolUse (Read, Bash) | 80 · ~95 · 98 | 77–78 · ~97 · 136 |
    | Shared PostToolUse (Edit, Write) | 91 · ~140 · 346 | **78–79** · ~93 · 104 |
    | Shared UserPromptSubmit, Stop | 78–80 · ~92 · 103 | 76–78 · ~88 · 98 |

  - **A real run on the own stack** (`session.mjs --config shared-local --runs 1`): 20 s, 2 s in Tap In's hooks, no hook over 1 s, tests pass. Every tool step on the stack ended `done` or `failed` (none left `running`), and file changes were stored. So detached steps and uploads land in a real Claude Code run.
  - **Hosted, before and after** (Ali's runs, Dec 12; plugin only, so no deploy):

    | `hooks.mjs --server hosted`, median · p90 ms | committed hook | Stage 3 |
    | --- | --- | --- |
    | Shared PreToolUse | 258–309 · ~400 | **52–64** · ~65 |
    | Shared PostToolUse (Read, Bash) | 366–390 · ~470 | 406–435 · ~500 (unchanged: it still claims) |
    | Shared PostToolUse (Edit, Write) | 380–408 · ~570 | 403–423 · ~690 (the upload no longer adds, the claim still does) |
    | Shared UserPromptSubmit, Stop | 343–382 · ~455 | 356–420 · ~670 |
    | Any unshared hook | 63–73 | 38–39 (a less busy machine: `node -e 0` 44 ms then, 25 ms now) |

    | `session.mjs --config shared-hosted`, 3 runs | committed hook | Stage 3 |
    | --- | --- | --- |
    | Tap In hooks' time (s) | 8.1 [7.6–8.3] | **5.3** [4.8–6.4] |
    | PreToolUse, median per run (ms) | 271–331 | **77–78** |
    | PostToolUse, median per run (ms) | 398–441 | 307–395 |
    | Task time minus API time (s): what tools and hooks add | 2.5, 2.0, 2.5 | **0.6, −0.5, 0.7** |
    | Task time (s) | 25.2 [23.6–25.7] | 24.9 [21.6–25.1] |
    | API time (s) | 22.7 [21.0–23.7] | 24.3 [22.1–24.5] |

    - **Read:** hook time per task fell by about 2.8 s, and what tools and hooks add to the task fell from about 2.5 s to about 0.6 s.
    - **The task time barely moved** because API time varies by a few seconds between rounds (it rose 1.6 s here with the same model requests); the hooks' share is what Stage 3 changes.
    - **What's left in the hooks** is PostToolUse's, the prompt's and Stop's single round trip, which carries the claim: about 300–400 ms each. Stage 4 trims the database part of it.

### Stage 4: One database call per delivering event

- **Goal:** PostToolUse's round trip loses the two extra database calls (claiming answers, then notes): about 100 ms on hosted (event with claims 263 ms against 165 ms without).
- **Changes:**
  - a migration with one database function that records the step and leases answers and notes under one claim, with today's rules (at most 5 answers and 3 notes, the 60 s lease, a step for a session that isn't live returns "not live");
  - the Edge Function's `event` uses it when `deliver` is set;
  - `record_step`, `claim_answers` and `claim_steers` stay, for `listen` and the rest;
  - `docs/data-model.md`, and regenerated types if the browser's types change.
- **Verify:**
  - pgTAP tests of the new function against the existing claim tests' cases;
  - `supabase test db`, `npm run typecheck:functions`;
  - the bench's request timings on local.
  - Hosted "after" numbers come after the merge deploys it (Q3).

- **Done (Dec 12):**
  - **The migration:** `supabase/migrations/20261213020853_record_and_claim.sql` adds `record_and_claim`, which calls `record_step`, `claim_answers` and `claim_steers` unchanged, in one call.
    - It returns `{"live": false}`, or `{step, answers, steers}` plus `claim_id` when something was claimed.
    - A claim that fails is skipped with a database warning, so the step is kept and what's waiting comes at a later hook. Before, the step was its own call, so a claim's failure couldn't lose it.
    - It's for `service_role` only.
  - **The Edge Function:** `event` with `deliver` uses it, with the same reply shapes as before. Without `deliver`, it calls `record_step` as before. `listen` keeps the two claim calls.
  - **The rest:** `docs/data-model.md`, and `web/src/lib/database.types.ts` regenerated (only the new function added).
  - **Verify:**
    - `record_and_claim.test.sql`, 26 checks, failed first (no function), then passed with the rest (`supabase test db`: PASS);
    - `npm run typecheck`, and the Edge Functions' `deno check` (Deno 2.1.4 in Docker);
    - on the own stack, end to end:
      - through the function: a note was claimed under a claim id, not handed out again, acked by `ack`, and every step recorded; a stopped session got `{"live": false}`;
      - through the plugin's real hook: a PostToolUse printed the note for Claude in 79 ms, and the detached sender's ack marked it delivered.
  - **Locally,** the database calls take under a millisecond, so the bench can't show the saving (an event with claims takes 5 ms, against 3 ms without). The hosted saving, expected about 100 ms per PostToolUse, the prompt and Stop, comes after the merge deploys it (Q3).
  - **Not done:** `supabase db reset` on the own stack was refused by Claude Code's auto-mode check, so the updated function was applied there in place (`create or replace`), not by replaying migrations. CI's `supabase` job replays them all from scratch.

### Stage 5: Claude's extra work

- **Goal:** most turns make no Tap In calls, and the two instructions aren't repeated on every prompt.
- **Changes:**
  - **`KEEP_CONTEXT`:** asks Claude to call `set_context` only just before it asks the host a question or calls `ask_teammate` (where viewers see the context), and only when it changed. `set_context`'s description says the same.
  - **Once per share:** `DESCRIBE_COMMANDS` and `KEEP_CONTEXT` are sent with the first prompt after sharing starts, not on every prompt. They're sent again after a compaction, from SessionStart's `compact`, which can add context.
    - The share file remembers that they were sent.
    - `ask_teammate` already sends `DESCRIBE_COMMANDS` when it starts sharing.
  - **The Agree page** (`whatTapInDoes.ts`): its wording on when Tap In asks Claude to keep the context. Nothing new is sent, so `TERMS_VERSION` stays.
- **Verify:**
  - tests seen failing first:
    - the instructions come on the first shared prompt and not the second;
    - they come again after `compact`;
    - `KEEP_CONTEXT`'s new wording;
  - the Agree page's test;
  - a `session.mjs` round on local: `set_context` and ToolSearch calls should drop to 0 on this task (it asks no questions), and Bash descriptions shouldn't grow back.

- **Done (Dec 12):**
  - **`KEEP_CONTEXT`** (`share.mjs`): viewers see the context beside Claude's questions and briefs. Just before `AskUserQuestion` or `ask_teammate`, Claude calls `set_context` first, if the context changed since it last set it, and not at other times. `set_context`'s own description says the same.
  - **Once per share:**
    - the share file's `instructed` mark is set once Claude has the two instructions: by the first host prompt while shared (`markInstructed`), or by `ask_teammate`'s reply when it starts sharing;
    - later prompts send nothing for Claude, while the host's marker still shows on each;
    - a share started again is a new file, so Claude is told again;
    - after a compaction, SessionStart `compact` gives them again (`INSTRUCTIONS`) and now sends nothing. Its envelope was a no-op on the server, which makes no step for SessionStart.
  - **The Agree page:** `set_context`'s line says Claude updates it just before it asks a question or writes a brief, when something changed. Nothing new is sent or stored, so `TERMS_VERSION` stays.
  - **Verify:**
    - new tests, each failing first:
      - the first shared prompt has the instructions, the next doesn't;
      - a share started again tells Claude again;
      - `compact` gives them again while shared and nothing when not shared;
      - `ask_teammate` starting sharing marks the share;
      - `KEEP_CONTEXT`'s new wording;
    - two older tests follow the `compact` change;
    - plugin 439/439, web 407/407, typecheck, lint, `validate:plugin`.
  - **On the own stack** (`session.mjs --config shared-local --runs 3`; this task asks no questions):

    | | Stage 1 baseline (shared) | Stage 5 (shared, own stack) |
    | --- | --- | --- |
    | `set_context` calls | 1 in every run | **0** |
    | ToolSearch calls | 1 in every run | **0** |
    | Model requests | 5 [4–6] | 5 [5–5] |
    | Output tokens | 2,408 | **2,025** [2,016–2,025] |
    | Bash description (chars) | 132 | 117 (the instruction still reaches Claude) |
    | Tap In hooks' time (s) | 17 (stalls) | 1.4 |
    | Task time (s) | 32 (stalls) | 18 [18–19] |

  - **Still unproven:** that Claude calls `set_context` just before a question. `-p` has no `AskUserQuestion`, so Ali's real test in Stage 7 checks it.

### Stage 6 (only if needed): Claim every few seconds

- After Stages 3–5, re-run the bench. If PostToolUse's claim still adds up (for example, in quick runs of tool calls), PostToolUse claims at most every ~5 s per session. Stop and the host's prompts always claim.
- Ali decides from the numbers whether this stage happens.
- **Skipped (Ali, Dec 12):** after Stages 3–5, Tap In adds about 0.6 s per task on hosted, before Stage 4's saving lands with the merge. Notes keep arriving at the next hook.

### Stage 7: After numbers, a real test, the docs

- **Measure again:** the Stage 1 runs again, on local and hosted (Manual steps 1 and 2; hosted server numbers after the merge), with before-and-after tables here.
- **Ali's real test:** an interactive session, shared on hosted (Manual step 4). It also checks that detached senders survive interactively, not only in `-p`.
- **The docs:**
  - CLAUDE.md;
  - `docs/claude-code-integration.md`: the sender, detached children outliving tool hooks, and the measured costs;
  - `docs/data-model.md`;
  - the bench README.

- **Progress (Dec 12):**
  - **Docs:**
    - CLAUDE.md: the status line, the architecture (the sender), file changes, `DESCRIBE_COMMANDS` and `KEEP_CONTEXT` once per share, the ack, the layout (`send.mjs`, `scripts/bench/`, `record_and_claim`, `TAP_IN_SEND_LOG`) and the bench commands;
    - `docs/claude-code-integration.md`: detached children outlive tool hooks, the measured costs, the local stack's stalls, and PreToolUse's step from the sender;
    - `docs/data-model.md` (Stage 4);
    - the bench README: own stacks and `--hook`.
  - **Corrected:** the listener running in the background in stream-json `-p` was already in the integration doc ("streaming input"), so it's not a new finding.
  - **Hosted after Stage 5** (Ali's runs, Dec 12; Stage 4's server change not deployed yet):
    - `hooks.mjs`: shared PreToolUse 58–68 ms (p90 73–130); PostToolUse 367–411; UserPromptSubmit 332, Stop 334.
    - `session.mjs`, 3 runs:
      - `set_context` and ToolSearch: 0 in every run;
      - two runs: task 19.1 and 23.3 s, hooks 4.3 and 4.9 s, task minus API time 0.8 and 1.5 s, output tokens 2,006 and 2,317;
      - the third took 202 s: Claude ran `cat >> …`, which the bench doesn't allow, so its permission prompt went on the page (#16) and PermissionRequest waited the full 3 minutes. `-p` has no terminal to answer it in, so the run then declined it. It's a bench artifact, as designed; left out above.
  - **Ali's real interactive test** (Dec 12, hosted, the branch's plugin, a copy of the bench's fake project; hook times from Claude Code's debug log):
    - **The task unshared, then shared:** "little to no difference", and nothing failed. Unshared hooks took 40–60 ms; shared PreToolUse 66–86 ms, PostToolUse about 400 ms (Stage 4 not deployed yet), so the detached sender works interactively too.
    - **A note mid-task** reached Claude once and was acted on.
    - **A question:** Claude called ToolSearch, then `set_context`, then `AskUserQuestion`, as `KEEP_CONTEXT` now asks. The card showed the context, and an answer on the page reached Claude. `set_context` asked the host's permission first (by design since #100: no auto-allow).
    - **`rm -rf`,** before and after `/compact`: the approval cards showed Why and What it does, so Claude had the instructions again after the compaction. Answers on the page and in the terminal both worked.
    - **Follow-up:** Ali found the Why redundant ("the user asked to remove the whole temp folder") where it should say why the viewer is asked (it's hard to undo). That's #112, out of this ticket.
  - **Still to do after the merge:** hosted numbers for Stage 4's one-call claim (Manual steps 1 and 3).

### Pre-PR audit (Dec 12, `/let-go`)

- **Round 1:** every section passed.
  - **Checked:**
    - invariants: nothing new sent, the sender gets stdin only, `record_and_claim` server-only, print-then-ack;
    - gitleaks, with both checkouts mounted;
    - plugin 439/439 on Node 24 and 20, web 407/407, pgTAP 846;
    - the contract shapes, types, lint, typecheck, build, the Edge Functions' `deno check` and `validate:plugin`;
    - against the own stack.
  - **Fixed:** `send.mjs` started its detached sender without `windowsHide`. On Windows a detached child gets its own console window, so one could flash on every shared tool call. The spawn options are now `SENDER_SPAWN`, with `windowsHide: true`; a new test pins them and failed first (no export). Plugin 440/440 and typecheck pass.
  - **Ali's call:** whether "What Tap In does" should name the short-lived background sender, and so bump `TERMS_VERSION`. Nothing new is sent or stored; #43's detached stop-finisher isn't named either.
    - **Decided (Ali, Dec 12):** add the line, no `TERMS_VERSION` bump. It sits under "Always": "While you share, a hook can hand what it sends to a short-lived background copy of the same script, so Claude doesn’t wait for it: it sends only what the hook would have sent, then exits."
  - **Noted:** #43's stop-finisher (`session-end.mjs`) spawns without `windowsHide` too. That's from before this change and runs only at a launch or session end, so it's left for a follow-up.

- **Round 2:** every section passed again.
  - **Checked:**
    - plugin 440/440 on Node 26 and 20, web 407/407, pgTAP 846/846;
    - types identical, `deno check` clean, gitleaks clean;
    - on the own stack (`db reset` first): the hook bench, and a note end to end through the real `hook.sh` (printed once, acked by the sender, nothing on the next hook, `{"live": false}` after a stop).
  - **Nothing to fix.** The only open item is Ali's call above (the Agree page and `TERMS_VERSION`, which would also cover the `set_context` wording change).
  - **Accepted, not fixed:**
    - a tool call denied without a prompt still sends its PreToolUse step from the background;
    - if that step reaches the server after the turn's Stop, its row shows running until the host's next prompt closes it ("Didn't finish");
    - unlikely, since Stop comes at least one model round trip later.
- **No round 3:** round 2 fixed nothing.

### Architecture review (Dec 12, `/pr-architecture-review`)

Three Strong findings and one Worth exploring. Ali: do the Strong ones, and the other if it's worth it. All four done:

- **`pendingAck` was gone in all but name:** the ack now goes straight onto `detached`, which is only sent after the output is written, so print-then-ack holds.
- **`sendFromStdin` duplicated `readStdin`:** `hook.mjs --send` now reads its stdin as every event does (`readStdin(SEND_READ_MS)`), and `send.mjs` keeps only `sendAll(raw)`.
- **`INSTRUCTIONS` was a zero-argument function,** and `eventOutput` built the same text by hand: it's a `const` now, used in both places (`mcp.mjs` keeps its own join).
- **"One claim for both" was defined twice,** in SQL (`record_and_claim`) and in TypeScript (`claimDelivery`, for `listen`), with different failure rules.
  - **Done:** the still-unmerged migration now has `claim_delivery`, the lease alone, failed claims skipped. `record_and_claim` is `record_step` plus `claim_delivery`.
  - `listen` calls `claim_delivery` and `claimDelivery` is gone, so the idle listener makes one database call per look instead of two.
  - **One behaviour change:** `listen` skips a failed answers claim instead of returning a `500`.
- **Verify:**
  - the plugin tests were unchanged and passed, so behaviour held;
  - pgTAP: 6 new `claim_delivery` checks (32 in the file), failing first (no function), then passing after a `db reset` of the own stack;
  - the types regenerated (`claim_delivery` added), `deno check` clean;
  - end to end on the own stack:
    - `listen` handed out a waiting note, waited its 2 s when there was none, and returned `{"live": false}` after a stop;
    - the event claim and ack were as before;
    - through the real hook, a note reached Claude in 74 ms and the detached sender acked it.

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
