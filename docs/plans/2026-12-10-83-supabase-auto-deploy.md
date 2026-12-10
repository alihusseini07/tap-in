# Plan — Deploy Supabase automatically on merge to main

**Ticket:** [#83 Deploy Supabase migrations and the hook function automatically on merge to main](https://github.com/alihusseini07/tap-in/issues/83) · **Milestone:** M5 · Polish + demo · **Branch:** `chore/supabase-auto-deploy`

> Since #32, Vercel redeploys the web app on every push to `main`, but the hosted Supabase project (`tap-in`, `felvhjsudefownltvgub`) only changes when someone runs `CLAUDE.md`'s "Deploying" steps by hand. #17 merged on Dec 10 without them, and its questions failed open on the hosted stack until they were deployed by hand. The plugin now defaults to the hosted server, so a forgotten deploy breaks the demo silently. This adds a GitHub Actions workflow that pushes new migrations and redeploys the Edge Functions whenever a merge to `main` touches them, then smoke-tests the function.

## Success criteria

1. **From the issue:** a merged change under `supabase/` deploys itself. The workflow's run shows the migrations applied, the function deployed and the smoke test passing. Afterwards, `supabase db push --linked --dry-run` locally says "Remote database is up to date".
2. It runs only for pushes to `main` that touch `supabase/migrations/`, `supabase/functions/`, `supabase/config.toml` or the workflow itself, or when started by hand. It never runs on pull requests, so the token is never exposed to PR code.
3. Two deploys never run at once, and a deploy is never cancelled halfway.
4. It never pushes `config.toml`'s settings or `seed.sql` to the hosted project.
5. A failed step fails the run, so GitHub emails the person who merged.
6. `CLAUDE.md` describes what the workflow does and how to deploy by hand when needed. The "automating is a follow-up" notes are gone.
7. CI stays green, including `actionlint` on the new file.

## Approach

### The workflow: `.github/workflows/deploy-supabase.yml`

```yaml
on:
  push:
    branches: [main]
    paths:
      - supabase/migrations/**
      - supabase/functions/**
      - supabase/config.toml        # [functions.hook] verify_jwt is read on deploy
      - .github/workflows/deploy-supabase.yml
  workflow_dispatch:                 # redeploy by hand from the Actions tab
concurrency: { group: deploy-supabase, cancel-in-progress: false }
permissions: { contents: read }
```

One job, `deploy` (`timeout-minutes: 15`):

1. **Get the code and the CLI:** `actions/checkout@v7`, then `supabase/setup-cli@v3` pinned to **2.122.0**, the same as `ci.yml`, so the CLI that tests the migrations is the one that deploys them.
2. **Link:** `supabase link --project-ref felvhjsudefownltvgub`, with `SUPABASE_ACCESS_TOKEN` from the secret. No database password is needed: #32 found that the CLI logs in with a temporary role.
3. **Migrations:** `supabase db push --linked --include-all --yes`. They go first, because a new function can depend on them (#17's did).
   - **`--include-all`:** without it, a branch whose migration is dated before one already on the hosted project would fail, if branches merge out of date order. `verusiq-backend`'s workflow hit exactly this.
   - **No `--include-seed`:** `seed.sql` is local only.
4. **Functions:** `supabase functions deploy --project-ref felvhjsudefownltvgub --use-api`.
   - With no name, it deploys every function in `supabase/functions/`, so a new function is covered without editing the workflow. Today that's just `hook`.
   - `--use-api` bundles server-side, so the runner needs no Docker. Stage 1 checks this gives the same result as today's deploy.
5. **Smoke test:** a `start` for a random session id must return a link starting with `https://tap-in-live.vercel.app/s/`, and `stop` must return `links_revoked: 1`. Otherwise the step fails.
   - This catches a broken function, a missing secret key on the platform, or a wrong `TAP_IN_WEB_URL`.
   - It leaves one ended, fake `deploy-check` session per deploy, as the manual checks in #32 did.

**Never `supabase config push`** (CLAUDE.md, #32): `config.toml` holds the local stack's settings.

### The secret

`SUPABASE_ACCESS_TOKEN`, a personal access token made only for this.
- `verusiq-backend` uses a database URL (`db push --db-url`) to avoid an account token, but `functions deploy` needs the token anyway, so one secret covers both.
- **It lives in a GitHub environment called `production`** that only `main` can deploy to (Ali, Dec 10), not as a plain repository secret. Then only jobs running on `main` can read it, even if a later workflow change ran something on a branch. The job declares `environment: production`.

### Alternatives considered

- **Supabase's GitHub integration** ("deploy to production" on merge). It may apply `config.toml`, which would overwrite the hosted project's auth settings with the local ones (#32). No.
- **Starting after CI passes on `main`** (`workflow_run`). That trigger has no `paths` filter, so the workflow would have to work out which files changed itself. And a change only reaches `main` through a PR whose required checks already passed (branch protection, #31). So a plain `push` with `paths` is enough.
- **A database URL secret plus a token:** two secrets instead of one, for no gain, since the token is needed anyway.

### Docs (Stage 2)

- **`CLAUDE.md`:**
  - **"Deploying"** opens with "the workflow does this on merge". The manual steps stay as the fallback: a first deploy, or a failed run.
  - **The CI section** lists `deploy-supabase.yml` (not a PR check, not required).
  - **Repo layout:** the workflow's line.
  - **The status line:** a #83 clause.
- **`docs/plan.md`:** the Supabase line says deploys are automatic.
- **#32's plan doc:** "Deploy drift is out of scope" and its "Out of scope" line point at #83 as done.
- **`docs/data-model.md`:** no change. Its hosted section already points to "Deploying".

## Stages

### Stage 1: The workflow, checked locally

- **Goal:** the workflow file is written, lints clean, and every command in it has been run as written against the hosted project.
- **Changes:** `.github/workflows/deploy-supabase.yml` (new).
- **Verify:**
  - `actionlint` (Docker `rhysd/actionlint:1.7.12`, the version CI uses) on the new file, including shellcheck on the `run:` blocks;
  - run each step's command exactly as written, from this machine, against the hosted project:
    - `link`;
    - `db push --linked --include-all --yes`: nothing to push, so "Remote database is up to date";
    - `functions deploy --use-api`: confirm the deployed version still answers like today's, e.g. `question_result` returns 404 "no such question" and `start`/`stop` work;
    - the smoke-test script, unchanged;
  - make sure the token is never printed: the CLI reads it from the environment, and the script echoes no headers.

#### Stage 1 results (Dec 10)

- **`.github/workflows/deploy-supabase.yml`** as planned, with `environment: production`. `PROJECT_REF` and `WEB_URL` are workflow-level `env`.
- **`actionlint`** 1.7.12 (Docker, the version CI pins), with shellcheck 0.11.0 in the image, so the `run:` blocks were checked too: 0 errors in both workflows.
- **Each command as written, from this machine** (CLI 2.122.0, logged in; the workflow gets the same access through `SUPABASE_ACCESS_TOKEN`):
  - `supabase link --project-ref felvhjsudefownltvgub`: linked;
  - `supabase db push --linked --include-all --yes`: "Remote database is up to date";
  - `supabase functions deploy --project-ref felvhjsudefownltvgub --use-api`: it uploaded `index.ts` and `deno.json` and deployed `hook` as **v4**, ACTIVE, `verify_jwt` false. Bundling on Supabase's side counts as a new version even with no code change, so every run will add one; that's harmless. v4 still has #17's actions: `question_result` for an unknown call on a live session returns 404 "no such question";
  - **the smoke step**, taken from the file with only the UUID source swapped (`uuidgen` on macOS), run three ways:
    - against the real function, it passes;
    - with a wrong `WEB_URL`, it fails with "start didn't return a … link: {"reused":false}";
    - with an unreachable project, it fails with "… link: no reply".
    - The link is never printed.
- **Deviation, found by the failure-path test:** as first written, a failed `start` check exited before `stop`. That left the fake session **live**, with an open link, until the 60-minute idle end. The test's own leftover was stopped by hand, and 0 live sessions remain. The step now always runs `stop` before judging either reply. All three paths were re-run after the fix, with 0 live sessions after each.

### Stage 2: Docs

- **Goal:** `CLAUDE.md` and the plan docs describe deploys as automatic, with the manual fallback.
- **Changes:** the docs listed above.
- **Verify:** `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` (nothing in them should change), and a read-through of "Deploying".

#### Stage 2 results (Dec 10)

- **`CLAUDE.md`:**
  - **"Deploying" (#32, #83)** opens with what deploys by itself: Vercel for the web app, and the workflow for the database and functions. It covers when the workflow runs, its four steps, the token in the `production` environment, its limits, and what to do when a run fails. The manual steps stay as the fallback, now matching the workflow's commands (`--include-all`; `functions deploy --use-api` for every function);
  - the CI section says the deploy workflow isn't a check;
  - the repo layout has the workflow's line;
  - the status line has a #83 clause.
- **`docs/plan.md`:** the Supabase line says deploys are automatic.
- **#32's plan doc:** its deploy-drift note and "Out of scope" line point at #83 as done.
- **`docs/data-model.md`:** unchanged, as planned. It points to "Deploying".
- **Checks:** `npm run lint` and `npm run typecheck` pass, `npm test` passes (269 plugin, 189 web) and `npm run build` passes; nothing in them changed. No "follow-up" wording about automating deploys is left in `CLAUDE.md` or `docs/`.

#### Manual steps done (Ali, Dec 10)

- **The token:** "tap-in GitHub Deploy", 30 days (expires about Jan 9, 2027), resource access the `tap-in` project only.
  - It ended up with **seven permissions**:
    - Project settings: read;
    - Database: read and write;
    - Migrations: read and write;
    - Connection pooling: read;
    - API keys: read;
    - API key secrets: read;
    - Edge Functions: read and write.
  - **Deviation:** the plan expected the CLI to need project, database, migration and function access only. It took three tokens (tokens can't be edited):
    1. **Without "API keys":** `supabase link` failed with "Missing required permission(s): api_gateway_keys_read".
    2. **With "API keys: read" alone:** it was refused at `GET /v1/projects/<ref>/api-keys` ("Your account does not have the necessary privileges"), found with `--debug`. That endpoint returns key values, which Supabase files under "API key secrets".
    3. **With both:** link passed.
  - "API key secrets" lets the token read the project's secret key. That adds little, since the token already has database read and write, and only `main` can use it.
  - The old tokens were deleted.
- **Checked in Ali's own terminal** with the final token, using the workflow's commands:
  - `supabase link`: "Finished supabase link";
  - `db push --linked --include-all --dry-run`: up to date;
  - `functions deploy --use-api`: "Deployed Functions".
- **GitHub:** the `production` environment exists, limited to the branch `main`, with the `SUPABASE_ACCESS_TOKEN` secret. Checked by name with `gh api …/environments/production/deployment-branch-policies` and `…/secrets`.
- `CLAUDE.md` "Deploying" now lists the seven permissions, the expiry, and how to replace the token.

#### Pre-PR audit

- **Round 1:** passes, with nothing to fix:
  - gitleaks over the 3 commits;
  - `actionlint` with shellcheck, `-verbose` showing both workflows linted;
  - `lint`, `typecheck`, `test` (269 plugin, 189 web), `build` and `validate:plugin`.
  - The deploy commands weren't re-run against the hosted project; Stage 1 did that.
  - One blocker before the merge, which is Ali's manual step: the repo has no `production` environment yet (`gh api …/environments` returns 0). Without it, the merge's first run would have GitHub create `production` itself, with no `main` rule and no secret, so it would fail at `link`.

### Stage 3: First real run (after the merge)

- **Goal:** the issue's "done when", on GitHub.
- **Changes:** none, unless the run finds something.
- **Verify:**
  - merging this PR changes the workflow file, which is in its own `paths`, so the merge itself starts the first run;
  - the run shows link, push ("up to date"), deploy and smoke test passing;
  - then one `workflow_dispatch` run from the Actions tab;
  - locally, `supabase db push --linked --dry-run` says "Remote database is up to date";
  - results recorded here. If a run fails, a fix goes in a follow-up PR.

#### Stage 3 results (Dec 10)

- **Where it went:** #85 merged Stages 1–2 as `769f42b`, as "Part of #83" rather than "Closes", so the issue stayed open until this check (Ali, Dec 10). These results land in a docs-only PR, which closes #83 and starts no deploy. They're also on #83 as a comment.
- **Run [48616022839](https://github.com/alihusseini07/tap-in/actions/runs/48616022839),** a `push` to `main` from the merge, started because the workflow file is in its own `paths`: success, in 25 s.
  - Link: "Finished supabase link." The `production` environment's token works from Actions.
  - Push: "Remote database is up to date." There were no new migrations; #17's was deployed by hand on Dec 10.
  - Deploy: "Deployed Functions on project felvhjsudefownltvgub: hook".
  - Smoke test: "start returned a https://tap-in-live.vercel.app/s/ link, and stop revoked it."
- **Run [48616172255](https://github.com/alihusseini07/tap-in/actions/runs/48616172255),** a `workflow_dispatch` from `main`: success, with the same four lines.
- **The logs' `::error::…` text** is only the setup action's and the smoke step's scripts being echoed, not errors that happened. Search a log for the real lines above.
- **Checked afterwards from a laptop:**
  - `supabase db push --linked --dry-run`: "Remote database is up to date";
  - `hook` is ACTIVE at v7, with versions added by Ali's token check and both runs (the `--use-api` key finding);
  - 0 live sessions on the hosted project;
  - 10 ended `deploy-check` sessions in all, from #32's checks, Stage 1 and the two runs.
- **The issue's "done when" is met,** except that no run has yet applied a real new migration. The next PR with one (#78 or #18, likely) will be the first. If it fails, `CLAUDE.md` "Deploying" has the manual fallback.

## Tests first

There's no unit test for a workflow. The proof is:
- `actionlint`, locally and in CI;
- each command run as written against the hosted project (Stage 1);
- the first real run on `main` (Stage 3).

The smoke-test step is itself the deploy's test.

## Manual steps for Ali

Before the merge (Stage 3), in one go:

1. **Create the token:** https://supabase.com/dashboard/account/tokens → **Generate new token** → name `tap-in GitHub deploy` → choose an expiry if offered (after the showcase is fine) → **Generate** → copy it. You won't see it again.
   - Done when the token shows in the list.
2. **Add it to GitHub as an environment secret:**
   1. https://github.com/alihusseini07/tap-in/settings/environments → **New environment** → name `production` → **Configure environment**.
   2. Under **Deployment branches and tags**, choose **Selected branches and tags** → **Add deployment branch or tag rule** → `main` → **Add rule**.
   3. Under **Environment secrets** → **Add environment secret** → name `SUPABASE_ACCESS_TOKEN`, value the token → **Add secret**.
   - Done when the `production` environment lists the `main` rule and the secret by name (GitHub never shows its value again).

Never paste the token into this chat.

## Out of scope

- **Deploying on pull requests, or preview databases per branch:** Supabase branching is a paid feature, and previews already share the one hosted database (#32).
- **Rolling back a bad migration automatically.** A failed run stops before the function deploy. Fixing forward is a new migration.
- **Cleaning up the `deploy-check` sessions** the smoke test leaves.

## Open questions

- ~~Where does `SUPABASE_ACCESS_TOKEN` live?~~ **In a `production` environment limited to `main`** (Ali, Dec 10). The job declares `environment: production`; manual step 2 uses the environment route.
- ~~Keep the smoke test?~~ **Keep it** (Ali, Dec 10), with one ended, fake `deploy-check` session per deploy.
