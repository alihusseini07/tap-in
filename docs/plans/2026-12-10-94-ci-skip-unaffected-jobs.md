# Plan — skip CI jobs a PR's changes can't affect

**Ticket:** [#94 Skip CI jobs a PR's changes can't affect](https://github.com/alihusseini07/tap-in/issues/94) · **Milestone:** none · **Branch:** `chore/ci-skip-unaffected-jobs`

> Every PR runs all seven CI jobs, whatever it touches: #93 changed only wording and still spent about 1.5 minutes each on `supabase`, `plugin-node20` and `edge-functions`. This adds a first `changes` job that lists the PR's files and gates each job with `if:`, so a job a PR can't break is skipped. A skipped job still reports, and GitHub counts it as passing a required check, so branch protection and the job names stay as they are. Pushes to `main`, and any PR that changes `ci.yml`, still run everything.

## Success criteria

From the issue's "Done when" (1–5), plus two added here (6–7):

1. A docs-only PR runs only `changes` and `secret-scan` (and `actionlint` if workflows changed), shows the other required checks as skipped, and can merge.
2. A web-only PR skips `supabase`, `edge-functions` and `plugin-node20`.
3. A migration PR runs `supabase`, and a function PR runs `edge-functions`.
4. A PR touching `ci.yml` runs everything.
5. A push to `main` runs everything.
6. If `changes` itself fails, every job runs (fail open), so a broken filter can't let an untested PR merge.
7. The run's summary says, per job, whether it ran and why ("plugin/scripts/hook.mjs changed", "ci.yml changed", "push to main", or "skipped: no matching changes").

## Approach

**The same pattern as `axl-lab/subkonshis`'s `ci.yml`,** which ours was modelled on (#31). There, a `changes` job runs `dorny/paths-filter` and each job has `needs: changes` and an `if:` on its output. Two changes from it:

- **Fail open.** Subkonshis gates on `needs.changes.outputs.x == 'true'` alone. If `changes` fails or is cancelled, every dependent job is skipped, and skipped passes a required check. `changes` isn't required, so a broken filter would let a PR merge with nothing run. Here each gated job uses:

  ```yaml
  needs: changes
  if: ${{ !cancelled() && (needs.changes.result != 'success' || needs.changes.outputs.<job> == 'true') }}
  ```

  `!cancelled()` replaces the implicit `success()`, so a failed `changes` doesn't skip the job. A cancelled run (a newer push to the same PR) still stops.
- **One place decides.** The filters list each job's own paths; `ci.yml` isn't added to them (only `actionlint`'s `.github/workflows/**` happens to match it). A short script step after the filter works out each job's answer: `true` on a push (or any event that isn't `pull_request`), `true` when `.github/workflows/ci.yml` changed, otherwise the filter's result. It also writes the reason table to `$GITHUB_STEP_SUMMARY`. So this PR's own summary shows what each job *would* have done without the `ci.yml` rule, which is the closest we can get to checking the mapping before merge (see Stage 2).

**`dorny/paths-filter`, pinned to a commit** (`ceb8a2b8f2d89434be7ff52d3de7ec3738c5cc9d`, v4.0.3, Node 24). On `pull_request` it lists the PR's files through the API, so the `changes` job needs no checkout but needs `pull-requests: read` (the workflow has only `contents: read`; `secret-scan` already adds the same permission for the same reason). On `push` the filter step is skipped and everything runs. The other actions in `ci.yml` are pinned by major tag; this one is a third-party action that sees the PR, so it gets a SHA with the version in a comment.

**Why a job can't say for itself why it skipped:** a job skipped by `if:` runs no steps, so it writes no summary, and a dynamic `name:` would change the check name branch protection requires. So the reason lives in `changes`'s summary, and the skipped jobs show GitHub's own grey "Skipped" (not a green tick) in the checks list.

**Which paths run which job,** checked against what each job runs:

| Job | Runs when the PR changes | Why |
|---|---|---|
| `plugin-validate` | `plugin/**`, `.claude-plugin/**`, `package.json`, `package-lock.json` | validates `plugin/` and the marketplace; the pinned CLI comes from the root lockfile |
| `secret-scan` | always (not gated) | cheap, and a key can land in any file |
| `test` | `plugin/**`, `web/**`, `package.json`, `package-lock.json` | lint, typecheck, tests, build of both workspaces; root `typescript` and `@types/node` |
| `plugin-node20` | `plugin/**`, `package.json` | `npm test -w plugin` uses the root's workspaces; no `npm ci` |
| `supabase` | `supabase/migrations/**`, `supabase/tests/database/**`, `supabase/config.toml`, `supabase/templates/**`, `supabase/seed.sql`, `web/src/lib/database.types.ts`, `package.json` | `db start` reads `config.toml` (which names `templates/sign_in.html`) and applies migrations (and a seed, if one is added); `db:types` is a root script |
| `edge-functions` | `supabase/functions/**`, `supabase/tests/check-functions.sh`, `package.json` | `typecheck:functions` is a root script running that shell file |
| `actionlint` | `.github/workflows/**` | still PRs only; not required |

Nothing reads outside its own folder otherwise: the plugin's tests read only `plugin/`, and the web app's tests and config only `web/` (checked with grep). Docs, `CLAUDE.md`, `.claude/skills/` and `.vscode/` run nothing but `changes` and `secret-scan`. A change to `deploy-supabase.yml` runs `actionlint` only; the CLI and Deno pins live in `ci.yml`, so moving them runs everything.

**Pushes to `main`** run everything, as a safety net after merge. That also covers merge-order surprises (two PRs that each pass alone).

## Stages

### Stage 1: the `changes` job and the gates

- Goal: `ci.yml` skips what a PR can't affect, fails open, and says why.
- Changes: `.github/workflows/ci.yml`: a `changes` job (`pull-requests: read`, `timeout-minutes: 2`, the pinned filter on `pull_request` only, then the decide-and-summarise step); `needs: changes` and the fail-open `if:` on `plugin-validate`, `test`, `plugin-node20`, `supabase`, `edge-functions` and `actionlint` (which keeps its PR-only condition). `secret-scan` unchanged.
- Verify: `actionlint` locally (`docker run --rm -v "$PWD":/repo -w /repo rhysd/actionlint:1.7.12 -color`, which includes shellcheck on the `run:` blocks); run the decide step's script locally with fake filter outputs for each case (docs-only, web-only, migration, function, `ci.yml`, push, filter failed) and check its outputs and summary.
- **Done (Dec 10).**
  - `actionlint` 1.7.12 (shellcheck 0.11.0 in the image) exits 0 on both workflows.
  - The decide step's `run:` block, cut out of `ci.yml` by a scratch script and run as Actions does (`bash -e`, Ubuntu 24.04's bash 5.2, jq) against dorny-shaped fake outputs (`<filter>`, `<filter>_count`, `<filter>_files` as a JSON string), gives the expected six outputs and summary line in 11 cases: docs-only (all false), web-only, three web files ("and 2 more"), migration, function, plugin, `deploy-supabase.yml` only (just `actionlint`), `ci.yml` (all true, with each job's own match), push with `{}` (all true), a `|` in a file name (escaped in the table), and a malformed filter output (the step fails, so `changes` fails and every job runs).
  - The jobs' outputs use underscores (`plugin_validate`), the job names keep their hyphens.

### Stage 2: docs

- Goal: the docs say what CI now does.
- Changes: `ci.yml`'s header comment; `CLAUDE.md`'s "CI" section (which jobs run when, fail open, push to `main` runs all, and that `secret-scan` always runs); this plan's results.
- Verify: re-read against the finished `ci.yml`.
- **Done (Dec 10).** `ci.yml`'s header lists `changes` and says `secret-scan` is never skipped; `CLAUDE.md`'s "CI" section has a paragraph on what a PR runs (why `if:` and not `paths:`, fail open, the summary table, adding a job or path) and each job's paths, and the repo layout line mentions it. Re-read against `ci.yml`: every path list matches its filter. `actionlint` still exits 0.

Then Ali runs `/pre-pr-audit` and `/pr-architecture-review`, pushes and opens the PR. This PR changes `ci.yml`, so it runs every job (criterion 4), and its `changes` summary shows the "without the `ci.yml` rule" answer for a PR that touches only `ci.yml`, `CLAUDE.md` and `docs/`: "no matching changes" for the five required gated jobs, as for a docs-only PR, and a match for `actionlint` (whose `.github/workflows/**` includes `ci.yml`).

### Stage 3: check it on real PRs (after merge)

- Goal: criteria 1–3 and 5 on GitHub, which no PR carrying the new `ci.yml` can show.
- Changes: none kept. One throwaway draft PR, closed unmerged, built up a push at a time, checking the checks list and the summary after each:
  1. a line in a `docs/` file: only `changes` and `secret-scan` run; the rest show "Skipped"; the PR shows as mergeable (criterion 1);
  2. plus a comment in a `web/src/` file: `test` runs; `supabase`, `edge-functions`, `plugin-node20` and `plugin-validate` skip (criterion 2);
  3. plus a comment in a `supabase/tests/database/` test: `supabase` runs (criterion 3; a test file rather than a migration, so nothing deploy-shaped is ever on the branch);
  4. plus a comment in `supabase/functions/hook/index.ts`: `edge-functions` runs (criterion 3).
- Criterion 5: the merge's own push run on `main` runs every job.
- Verify: screenshots or `gh pr checks` output for each push, in the plan's results.

## Tests first

There's no test framework for workflows. Before writing the gates, Stage 1 writes the decide step's expected outputs for each case (above) and runs the script against them; the real proof is Stage 3 on GitHub.

## Manual steps for Ali

1. **Push the branch and open the PR** after Stage 2 and the two review skills. Done when: all seven jobs plus `changes` ran and passed, and `changes`'s summary lists every gated job as "runs: ci.yml changed".
2. **After merge, the Stage 3 throwaway PR**: Ali pushes it, or says go and Claude pushes it and opens it as a draft. Done when: each push's checks match Stage 3's list; then close it unmerged and delete its branch.

Branch protection doesn't change: the job names stay the same, and `changes` doesn't need to be required, since it fails open.

## Out of scope

- Caching or speeding up the jobs that do run (e.g. the Supabase CLI's Docker images).
- Path filters on `deploy-supabase.yml` (it already has them, #83).
- #58 (the local gitleaks command in worktrees).

## Decisions

- `dorny/paths-filter`, as in subkonshis, rather than our own `gh api …/pulls/<n>/files` script (Ali, Dec 10).
- Pinned by commit SHA, with the version in a comment, not by `@v4` (Ali, Dec 10).

## Open questions

- None.

## Pre-PR audit

- **Round 1 (Dec 10):** nothing blocking. Fixed a wording nit: `ci.yml`'s filter comment and this plan said `ci.yml` is in no job's paths, but `actionlint`'s `.github/workflows/**` matches it. Not run: `npm` tests, typecheck, lint and build (no npm code changed). Left for Stage 3: GitHub counting a skipped job as passing, and `dorny`'s real outputs.
- **Round 2 (Dec 10):** clean. It pointed out the branch tracked `origin/main` (it was fast-forwarded from it), so a bare `git push` could aim at `main`; the upstream was unset.
