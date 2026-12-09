# Plan — CI: type-check the Edge Functions with `deno check`

**Ticket:** [#42 CI: type-check the Edge Functions with `deno check`](https://github.com/alihusseini07/tap-in/issues/42) · **Milestone:** none · **Branch:** `chore/edge-function-type-check-ci`

> Nothing type-checks `supabase/functions/` today. `npm run typecheck` covers only the plugin and the web app, and the edge runtime strips types without checking them. So a type error in the hook function only shows up when the function runs, or not at all (found during #4 Stage 2). This change adds a CI job, `edge-functions`, that installs Deno 2.1.4 (the version the local edge runtime reports) and runs `deno check` on each function's `index.ts` with that function's `deno.json`. The same command is added to the root `package.json` and to CLAUDE.md, with a Docker form for developers without Deno.

## Success criteria

From the issue's "Done when":

1. A PR that adds a type error to `supabase/functions/hook/index.ts` fails CI.
2. `main` passes.

Also:

3. The check writes nothing into the repo (no `deno.lock`, no `node_modules`).
4. CLAUDE.md's Commands and CI sections list the new command and job, and the `ci.yml` header lists the job.

## What was checked before planning (Dec 9)

- **The runtime's Deno version.** The Supabase CLI here and in CI is 2.122.0, which runs `public.ecr.aws/supabase/edge-runtime:v1.77.8`. Inside that image, `edge-runtime --version` prints `deno 2.1.4`. So CI pins Deno to exactly 2.1.4, not just 2.1.x.
- **The command works, using `denoland/deno:2.1.4` in Docker** (Deno isn't installed on this laptop):

  ```sh
  deno check --no-lock --config supabase/functions/hook/deno.json supabase/functions/hook/index.ts
  ```

  - On `main` (c137a52): passes, exit 0. It downloads the `jsr:` and `npm:` imports from `deno.json` into Deno's cache, not into the repo.
  - With `const broken: number = "not a number";` appended: exit 1, `TS2322 Type 'string' is not assignable to type 'number'`, with the line number.
  - Against the real worktree, mounted read-only, with the root `package.json` and `node_modules` present: still passes. So the npm workspace doesn't change how Deno resolves the imports, and the check writes nothing.
  - **Without `--no-lock`,** Deno writes `supabase/functions/hook/deno.lock`. A lockfile beside `deno.json` could change what the edge runtime resolves on deploy, so the check doesn't write one (Decisions, 2).
  - `--config` is needed: run from the repo root, Deno doesn't find the function's `deno.json` on its own.
- **`denoland/setup-deno`:** latest is v2.0.5 (Jul 2026), runs on Node 24. Inputs: `deno-version` (a semver version) and `cache` (default off, keyed on `deno.lock` files, so it's left off here).
- **Branch protection on `main`** already requires `plugin-validate`, `secret-scan`, `test`, `plugin-node20` and `supabase`. A new job runs but isn't required until it's added there (manual step 4).
- **subkonshis's `ci.yml`** (the model for ours, #31) has no Deno or functions step, so there's nothing to copy.
- **Company cards:** none of the matched cards fit; no other repo type-checks Supabase Edge Functions in CI.

## Approach

**A new parallel job, `edge-functions`, in `.github/workflows/ci.yml`:**

1. `actions/checkout@v7`.
2. `denoland/setup-deno@v2` with `deno-version: 2.1.4`. A comment ties the pin to the edge runtime that Supabase CLI 2.122.0 runs (the `supabase` job's pin). When that CLI pin moves, check `edge-runtime --version` and move this one with it.
3. `npm run typecheck:functions`. Node is preinstalled on `ubuntu-latest`, and the script needs no packages, so no `npm ci`.

**A root npm script, `typecheck:functions`,** so CI and developers run the same thing. It runs `supabase/tests/check-functions.sh` (since the architecture review, below; before that the loop was inline in `package.json`):

```sh
for f in supabase/functions/*/index.ts; do
  deno check --no-lock --config "$(dirname "$f")/deno.json" "$f"
done
```

- It loops over every function, so a new one (#8's plan added none; later issues may) is checked without touching CI.
- It's **not** part of `npm run typecheck`: the `test` job and most developer machines have no Deno.

**Why a separate job rather than a step in `supabase`:** it runs in parallel with nothing to wait on (`supabase db start` takes most of that job's time), and a red `edge-functions` says what broke. The cost is one manual step: adding it to the required checks. A step in `supabase` would be required at once, with no manual step. Decided: a separate job (Decisions, 1).

**Docs:**

- **CLAUDE.md "Commands":** `npm run typecheck:functions` (needs Deno 2.1.4), and a Docker form for developers without Deno, like the gitleaks line:

  ```sh
  docker run --rm -v "$PWD":/repo:ro -w /repo denoland/deno:2.1.4 sh supabase/tests/check-functions.sh
  ```

- **CLAUDE.md "CI":** an `edge-functions` bullet, and the "all except `actionlint` become required" sentence updated.
- **`ci.yml` header comment:** the new job in the list.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: The job, the script and the docs

- Goal: CI type-checks every Edge Function, and developers can run the same check.
- Changes:
  - `.github/workflows/ci.yml`: the `edge-functions` job and the header comment.
  - `package.json`: the `typecheck:functions` script.
  - `CLAUDE.md`: Commands and CI sections.
  - This plan doc: results.
- Verify:
  - The Docker form passes on this branch, and `git status` shows no new files afterwards.
  - On a scratch copy with a type error added to `hook/index.ts`, the Docker form exits 1 with the TS error.
  - actionlint 1.7.12 passes locally (`docker run --rm -v "$PWD":/repo -w /repo rhysd/actionlint:1.7.12 -color`), so the new job and its `run:` line are linted (with shellcheck).
  - `npm run lint`, `npm run typecheck` and `npm test` still pass.
- **Done (Dec 9, under /let-go). Results:**
  - **The Docker form on this branch:** passes (exit 0). The worktree was mounted read-only, and `git status` showed only the three edited files afterwards.
  - **What CI runs:** `npm run typecheck:functions` was run in `node:24` with the Deno 2.1.4 binary from `denoland/deno:2.1.4` on `PATH`, against a scratch copy:
    - clean: exit 0;
    - with a type error added to `hook/index.ts`: exit 1, `TS2322` at line 240;
    - with a second, fake function `aaa/` that has a type error (and `hook/` clean): exit 1 on `aaa/index.ts`. So a new function is picked up and a failure in any function stops the run;
    - no `deno.lock` was written in any case.
  - **actionlint 1.7.12:** passes, exit 0.
  - **The usual checks:** `npm run lint`, `npm run typecheck` and `npm test` pass (plugin 144/144, web 102/102).
  - **Deviation:** none. One detail: CLAUDE.md's CI intro now says the jobs "are required" rather than "become required once branch protection is set", because #31's protection is in place. `edge-functions` is required only after manual step 4.

### Stage 2: Prove it on GitHub

- Goal: the "Done when", shown on a real PR.
- Changes: none in the repo. Ali's manual steps 1–4.
- Verify: `edge-functions` is green on the PR, red on a throwaway type-error commit, green again after it's reverted, and required on `main`.
- **Done (Dec 9, by Claude at Ali's request):** steps 2–4 on PR #64. Step 1 was the pre-PR audit (clean, below); Ali runs `/pr-architecture-review`.
  - **Step 2:** all 7 checks were green on c6e69a5. `edge-functions` took 10 s; the slowest job, `supabase`, took 1 m 18 s.
  - **Step 3:** on 319ec23 (the type error), `edge-functions` failed with `error: TS2322 [ERROR]: Type 'string' is not assignable to type 'number'.` at `hook/index.ts:240:7`, exit code 1. On the revert, 6cc3091, it passed again; the tree matches 5211956.
  - **Step 4:** `edge-functions` was added through the API (`PATCH …/branches/main/protection/required_status_checks`, `app_id` 15368, the same as the other five). It now shows as required on the PR.

### Pre-PR audit

- **Round 1 (Dec 9): clean.** Every section passes: invariants, tests (plugin 144/144, web 102/102), type and lint gates, actionlint, gitleaks over both commits, and the check run on the branch and on an injected type error.
  - One note: CLAUDE.md says `edge-functions` is required, which is true only after manual step 4. No change, since step 4 is done before merge.

### Architecture review

- **One finding, Worth exploring, done (Ali, Dec 9):** the `deno check` loop was written out twice, once in `package.json`'s `typecheck:functions` and once, identically, in CLAUDE.md's Docker form. The Docker image has no Node, so it couldn't call the npm script.
  - **The change:** the loop moved to `supabase/tests/check-functions.sh`, next to the other check scripts. It uses `set -e` and changes to the repo root first, so it works from any folder. Both the npm script and the Docker form now run `sh supabase/tests/check-functions.sh`. CI is unchanged, since it already goes through the npm script. CLAUDE.md's repo layout lists the script.
  - **Verified:**
    - shellcheck passes.
    - The Docker form passes on the branch and writes nothing.
    - In `node:24` with Deno 2.1.4, the npm script exits 0 when clean, 1 on a type error in `hook/`, and 1 on a second, broken function `aaa/`.
    - Run from `web/`, it still passes.
    - No `deno.lock` was written.
  - **Proved again on GitHub with the script (Ali asked, Dec 9):**
    - All 7 checks were green on 3c94298.
    - On 1b7b1db (the same throwaway type error), `edge-functions` ran `sh supabase/tests/check-functions.sh` and failed with `TS2322` at `hook/index.ts:240:7`, exit code 1.
    - On the revert, 5e7f116, all 7 passed again; the tree matches 3c94298.

## Tests first

No unit tests: this is CI config. The proof is the check itself, seen failing on an injected type error (locally in Stage 1, on GitHub in Stage 2) and passing on clean code.

## Manual steps for Ali

All in Stage 2. Each push needs your go-ahead; I can run the commands if you say so.

1. **Run `/pre-pr-audit` and `/pr-architecture-review`** on this branch, per the working agreement. Fix any audit failure first.
   Done when: the audit has no FAIL, and the review's findings are dealt with.
2. **Push this branch and open its PR.**
   ```sh
   git push -u origin chore/edge-function-type-check-ci
   gh pr create --base main --title "CI: type-check the Edge Functions with deno check" --body-file <PR body>
   ```
   Done when: the PR's Checks tab shows `edge-functions` green alongside the other six.
3. **Throwaway type-error commit on the PR, then revert it:**
   ```sh
   printf '\nconst broken: number = "not a number";\nconsole.log(broken);\n' >> supabase/functions/hook/index.ts
   git commit -am "test: type error for the #42 CI check (revert before merge)"
   git push
   # wait for edge-functions to go red, then:
   git revert --no-edit HEAD && git push
   ```
   Done when: `edge-functions` is red on the first push, with `TS2322` in its log, and green again after the revert. (Both commits stay in the PR's history unless you squash-merge.)
4. **Make `edge-functions` required:** https://github.com/alihusseini07/tap-in/settings/branches → the `main` rule → **Edit** → under **Require status checks to pass before merging**, search for and add `edge-functions` → **Save changes**.
   Done when: the PR shows "Required" next to `edge-functions`.

## Out of scope

- Linting or formatting the functions (`deno lint`, `deno fmt`).
- Running the function in CI (that needs the full stack).
- Committing a `deno.lock` or pinning the imports to exact versions (Decisions, 2).
- Moving the Supabase CLI or edge runtime to a newer version.

## Risks and assumptions

- **Unpinned imports can turn `main` red with no code change.** `deno.json` uses ranges (`@supabase/functions-js@^2`, `@supabase/server@^1`), and `--no-lock` resolves them fresh on every run. A release with stricter types would fail `edge-functions` (and block merges, once required). The edge runtime resolves the same ranges on deploy, so a red check here is probably a real problem in a deployed function too. If it happens, pin the version in `deno.json` in a separate fix.
- **The Deno pin is manual.** Nothing fails if the Supabase CLI pin moves and this one doesn't; the comment in `ci.yml` is the only reminder.
- **The npm script assumes a POSIX shell** (`for … done`). npm runs scripts with `sh` on macOS and Linux, which is all this repo supports.
- **Type-checking reaches the network** (jsr.io, registry.npmjs.org). If either is down, the job fails; rerun it.

## Decisions (Ali, Dec 9)

1. **A separate `edge-functions` job,** not a step in `supabase`: parallel, a clear failure, and one manual step (4) to make it required.
2. **`--no-lock`:** no `deno.lock` is committed. The check resolves the same ranges a deploy does. Committing a lockfile would change what the edge runtime deploys, so it would be its own issue.

## Open questions

- None.
