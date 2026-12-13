# Tap In benchmarks (#107)

Scripts that measure what Tap In adds to a Claude Code session, in time and tokens. They're for developing Tap In, not shipped in the plugin. Plan and results: `docs/plans/2026-12-12-107-latency-and-tokens.md`.

All data is fake: a scratch `TAP_IN_HOME`, a fake project, and fake sessions whose shares are stopped when the run ends. Results (every sample, as JSON) go to `results/`, which is gitignored.

## `hooks.mjs`: each hook's time

```sh
node scripts/bench/hooks.mjs --server fake    # an instant in-process server: the script's own cost
node scripts/bench/hooks.mjs --server local   # the local stack (supabase start; supabase functions serve); --local-url for other ports
node scripts/bench/hooks.mjs --server hosted  # the hosted function (run it in your own terminal)
```

- **What it runs:** `plugin/scripts/hook.sh <Event>` the way Claude Code does, with fake events: a prompt, then Read, Bash, Edit and Write (Pre and Post), then Stop. 20 runs by default (`--runs`), unshared and then shared.
- **Also timed:**
  - `node -e 0`, alone and behind `sh`;
  - `hook.sh` with an empty event: Node plus every module `hook.mjs` imports;
  - for `local` and `hosted`, single requests from the bench itself: on a new connection each time (as a hook makes them), or on one kept alive, with a body the function refuses before any database call (`bad`), a step (`event`), and a step that also claims answers and notes (`event+deliver`).
- **Printed:** median, p90 and max, in ms.

## `session.mjs`: a fixed task, end to end

```sh
node scripts/bench/session.mjs --config none,unshared,shared-local --runs 3
node scripts/bench/session.mjs --config shared-hosted --runs 3   # in your own terminal
```

- **The task:** add `slugify` to the fake project in `fixture/`, with tests, run them, fix what fails.
- **How it runs:** the pinned CLI (`node_modules/.bin/claude`) in `-p` with stream-json input. A first message (`/tap-in:collaborate` when shared, else "Reply with just: ready"), then the task. Only the task's turn is counted.
- **Isolation:** your installed plugins are switched off for the run (`--settings`), so only this repo's copy of Tap In loads. Your own hooks and `CLAUDE.md` still apply, the same in every configuration.
- **Recorded per run:**
  - task time and API time;
  - each Tap In hook's time, from Claude Code's debug log;
  - model requests, and requests made only for Tap In (`set_context`, or ToolSearch loading it);
  - tool calls by name;
  - tokens: output; input split into cache read and cache creation;
  - Bash descriptions' length;
  - the warm-up turn's input tokens (tool definitions and system prompt);
  - cost, and whether the fake project's tests pass at the end.
- **Printed:** median [min–max] per configuration.
- **Cost:** each run is one small coding task on your Claude plan, about 40 US cents on Opus.

## Local stacks

Local timings are only worth reading with a stack of your own and memory to spare (#107). With several Supabase stacks in Docker's memory, the local edge runtime hit its CPU limits and hooks waited out their 3 s and 5 s timeouts. Another checkout sharing the same `tap-in` stack also reset its database mid-run.

To give a branch its own stack without changing a tracked file:
1. copy `supabase/` to a scratch folder;
2. give the copy's `config.toml` its own `project_id` and ports;
3. `supabase start -x studio,logflare,vector,imgproxy,mailpit,supavisor,storage-api` there, and `supabase functions serve`;
4. pass `--local-url http://127.0.0.1:<its port>/functions/v1/hook`.

`hooks.mjs --hook <path>/hook.sh` runs another copy of the hook (for example, the committed one, from `git archive HEAD plugin/scripts`) for before-and-after numbers.

## Why hosted runs are yours

While Tap In is loaded, its guard (#14) denies Claude any command that reaches the hosted function. So hosted runs happen in your own terminal. The scripts take the hosted URL from the plugin's own default (`share.mjs`).
