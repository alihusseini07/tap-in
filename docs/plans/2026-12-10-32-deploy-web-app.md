# Plan — Deploy the web app and a hosted Supabase project

**Ticket:** [#32 Deploy the web app to Vercel so share links work from any device](https://github.com/alihusseini07/tap-in/issues/32) · **Milestone:** M2 · Live session · **Branch:** `chore/deploy-web-app`

> Every `/s/` and `/d/` link today points at `http://localhost:5173` and a local Supabase stack, so it only opens on the host's laptop. This puts the backend on a hosted Supabase project (migrations, the `hook` Edge Function, anonymous sign-ins, Realtime, `pg_cron`) and the web app on Vercel, then points the plugin at the hosted function. After that, a teammate can open a host's `/collaborate` link on their own phone, off the host's network, and refresh it.

## Success criteria

1. **From the issue:** a link from `/collaborate`, in an interactive session using the hosted project, opens on a phone that isn't on the host's network (mobile data). The phone sees steps arrive live, and refreshing the page works.
2. **Refresh and deep links:** `https://<vercel url>/s/<token>`, `/d/<token>` and `/d/<token>?decision=<id>` load the app on a hard refresh, not a 404. Static assets still load (the rewrite doesn't swallow `/assets/*`).
3. **Hosted backend matches local:**
   - every migration applied;
   - the presence policies exist on `realtime.messages`;
   - `cron.job` lists `end-idle-sessions` (`*/5 * * * *`);
   - the `supabase_realtime` publication has `sessions`, `steps`, `decisions` and `steers`;
   - anonymous sign-ins are on.
4. **The function answers on the hosted project:** a `start` for a random session id returns a `https://<vercel url>/s/<token>` link (not a 500), and `stop` revokes it.
5. **The plugin's default is the hosted function**, and hooks and the MCP server agree on it (no split between `plugin.json` and `share.mjs`). Local development can still point at the local stack, in a documented way.
6. **Only public values are committed or set in Vercel:** the project URL and the publishable key (`sb_publishable_…`). The secret key is never in Vercel, the repo or the plugin.
7. CI stays green, and `CLAUDE.md` has the deployed URL and the deploy steps.

## Approach

### Order: backend first, because it's the riskiest part

The function needs the Vercel URL (`TAP_IN_WEB_URL`), and Vercel needs the Supabase URL and key. To break the loop, the Supabase project goes up first and is checked with the local web app (`npm run dev:web` with a hosted `.env`) and the plugin pointed at it. Then Vercel goes up, and `TAP_IN_WEB_URL` is set last. The Vercel project's name decides its URL (`<name>.vercel.app`), so if Ali picks the name first, `TAP_IN_WEB_URL` can be set in Stage 1.

### Hosted Supabase (Stage 1)

- **Ali creates the project and logs the CLI in** (manual steps 1–3). Then, with Ali's OK, the commands below run from the repo (`supabase link` writes `supabase/.temp/`, already ignored by `supabase/.gitignore`):
  - `supabase link --project-ref <ref>`
  - `supabase db push` (migrations only: no `seed.sql`)
  - `supabase functions deploy hook` (reads `[functions.hook] verify_jwt = false` from `config.toml`; the plugin sends no JWT)
  - `supabase secrets set TAP_IN_WEB_URL=https://<vercel url>`
- **No `supabase config push`.** `config.toml` is the local stack's: its `site_url` is `127.0.0.1:3000` and its rate limits are local ones. Pushing it would overwrite the hosted project's auth settings. The two hosted settings we need are dashboard toggles for Ali instead (manual step 4):
  - anonymous sign-ins on;
  - the anonymous sign-in rate limit raised (`docs/data-model.md`: a showcase room shares one IP).
- **The function's secret key.** `@supabase/server` (1.10.0) reads `SUPABASE_SECRET_KEYS` (then `SUPABASE_SECRET_KEY`) for `supabaseAdmin`, and rejects legacy `service_role` JWTs. Hosted Edge Functions are given `SUPABASE_SECRET_KEYS` when the project has the new API keys, which new projects do. `supabase secrets set` refuses `SUPABASE_`-prefixed names, so if it's missing there's no quick fix. That's why the first check after deploying is a `start` POST that must return a link.
- **Checks after `db push`, rather than trusting it.** The presence migration skips its policies with only a notice when `realtime.messages` doesn't exist, and `pg_cron` might need enabling on a new project. So, in the SQL editor or with `supabase db` queries:
  - `select policyname from pg_policies where schemaname = 'realtime' and tablename = 'messages';` returns two policies;
  - `select jobname, schedule from cron.job;` lists `end-idle-sessions`;
  - `select tablename from pg_publication_tables where pubname = 'supabase_realtime';` lists the four tables.
- **Realtime "Allow public access" stays on** (Project Settings → Realtime): the `session:<id>` stop broadcast (#13) is a public channel. Presence is private and works through the policies (#15).

### The web app on Vercel (Stage 2)

- **`web/vercel.json`:** one SPA rewrite, `{ "source": "/(.*)", "destination": "/index.html" }`. Vercel checks the filesystem before rewrites, so `/assets/*` and `/favicon.svg` are still served as files. No framework change: it stays a static Vite build in `web/dist`.
- **Install without the root's Claude Code CLI.** The repo is an npm workspace. A plain root `npm ci` installs the pinned `@anthropic-ai/claude-code` (~400 MB), which the web build doesn't need. Vercel's project settings (manual step 5):
  - Root Directory: `web`, with "Include files outside the root directory" on (the lockfile is at the root);
  - Install Command: `cd .. && npm ci -w web`;
  - Build Command: default (`npm run build`, which is `tsc -b && vite build`);
  - Output: `dist`;
  - Node.js: 24.x (development needs 22.22+ or 24.15+, `CLAUDE.md`).

  Stage 2 checks this install and build locally first, in a fresh clone, before Ali sets it in Vercel.
- **Env vars** (Production and Preview): `VITE_SUPABASE_URL=https://<ref>.supabase.co` and `VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…`. `vite.config.ts`'s `envDir: '..'` doesn't matter on Vercel: Vite reads `VITE_` variables from the process environment too.
- **Preview deploys** come for free with the GitHub integration. They use the same hosted database. Every link the function prints points at production (`TAP_IN_WEB_URL`), so a preview only shows that branch's page if someone edits the link's host. Vercel's default Deployment Protection puts previews behind a Vercel login, and leaves production public, which is what we want.
- **The link token is in the path** (`/s/<token>`). Browsers' default `strict-origin-when-cross-origin` already sends only the origin to Supabase. `vercel.json` also sends `Referrer-Policy: no-referrer` on every page, so that holds whatever the browser's default (Ali, Dec 10).

### The plugin points at the hosted function (Stage 3)

- **The default lives in two places today:** `plugin.json`'s `userConfig.server_url.default` (reaches the MCP server through `.mcp.json`) and `DEFAULT_SERVER_URL` in `share.mjs` (what hooks use, since a userConfig default doesn't reach hooks: #1 finding). Both change to `https://<ref>.supabase.co/functions/v1/hook`, and a test pins that they match.
- **Local development** then needs a way back to the local stack for hooks and the MCP server alike. Stage 3 checks which works, and documents it in `CLAUDE.md`:
  - setting `server_url` through `/plugin` → Tap In → configure (the "settings prompt" question `docs/claude-code-integration.md` left open for #32);
  - or, if that doesn't reach hooks, a `TAP_IN_SERVER_URL` env override read first by `serverUrl()`, like `TAP_IN_HOME`. An env var exported in the shell reaches hooks and the MCP server alike.
- **`network.hosts`** in `plugin.json` gets the Supabase host, as `docs/claude-code-integration.md` asks, if `validate --strict` accepts it.
- **The guard** already handles a non-local server URL: it matches the host and path (`guard.mjs`'s `patterns`). A test adds a `https://<ref>.supabase.co/functions/v1/hook` case. While working on Tap In with the plugin loaded, Bash commands that name the hosted hook URL will be refused, as the local one is now.
- **Plugin tests** pass their own `CLAUDE_PLUGIN_OPTION_SERVER_URL` to a fake server (`hook.test.mjs`, `mcp.test.mjs`, `gate.test.mjs`), so none reaches the hosted project. Stage 3 checks that no test falls back to the default.
- **Hosted latency.** PreToolUse waits for its POST (3 s cap, fail open), so a cold start or a slow round trip slows every tool call while shared. Stage 3 times it in a real session. If it's slow, that's a finding for Ali, not a change here.

### Docs (Stage 4)

- `CLAUDE.md`: the status line; the deployed URL; a "Deploying" section with the order (`db push`, then `functions deploy hook`, then merge to `main` for Vercel) and the checks above; the local-development override.
- `docs/plan.md`, `docs/claude-code-integration.md` (settings prompt answered, `network.hosts`), `docs/data-model.md` (hosted rate limit, settings), `.env.example` (hosted values as placeholders).

**Deploy drift is out of scope, but flagged:** Vercel redeploys on every merge to `main`, but migrations and the function don't. Until that's automated, a merged migration or function change must be deployed by hand, or the deployed page and plugin break. `axl-lab/verusiq-backend` has the pattern for automating it: `.github/workflows/deploy-migrations.yml` runs `supabase db push --db-url` on pushes to `main`, using a connection-string secret instead of an account token. A follow-up issue would copy it, plus `functions deploy`. *(Done in #83: `.github/workflows/deploy-supabase.yml`.)*

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Hosted Supabase project

- **Goal:** the backend runs on the hosted project and matches the local stack.
- **Changes:** no code. Manual steps 1–4, then link, push, deploy and set the secret (who runs them: see the questions). Results go in this doc.
- **Verify:**
  - the three SQL checks above;
  - `start` with a random UUID returns a link, and `stop` revokes it. Run from a shell without the plugin, because the guard refuses commands that name the server URL;
  - the local web app (`dev:web` with a hosted `.env`) opens that link and shows the session;
  - `claude --plugin-dir plugin` pointed at the hosted function: `/tap-in:collaborate`, then a few steps arrive live in the local page;
  - the function's logs show no errors.

#### Stage 1 results (Dec 10)

- **Deployed:**
  - `supabase link --project-ref felvhjsudefownltvgub`. No database password was asked: the CLI logs in with a temporary role.
  - `supabase db push --linked`: all 11 migrations, no seed. A bare `db push` warns that the CLI's next major version targets the local database by default, so the deploy steps use `--linked`.
  - `supabase functions deploy hook --project-ref felvhjsudefownltvgub`: version 1, `ACTIVE`, `verify_jwt: false` (read from `config.toml`).
- **`TAP_IN_WEB_URL` not set yet (Ali, Dec 10).** `https://tap-in.vercel.app` is already taken by someone else's starter Next.js app, so the Vercel project will get another address. The secret is set in Stage 2, once the Vercel project exists. Until then, links point at `http://localhost:5173`.
- **Schema checks** (`supabase db query --linked`), all as on the local stack:
  - both presence policies exist on `realtime.messages`;
  - `cron.job` has `end-idle-sessions`, `*/5 * * * *`, active;
  - the `supabase_realtime` publication has `decisions`, `sessions`, `steers` and `steps`;
  - `schema_migrations` has 11 rows;
  - grants: `anon` has none, `authenticated` only reads, `service_role` has everything. So leaving "Grant API access to new tables automatically" on at creation changed nothing: the first migration's revoke applies.
- **The function's secret key works:**
  - `start` for a random session id returned a link (HTTP 200): 1.16 s cold, 0.25 s warm;
  - `start` again returned `reused: true`;
  - `stop` returned `links_revoked: 1`, and a later `event` got `{"live": false}`.
- **A real plugin run** (`claude --plugin-dir plugin -p`, stream-json input, `CLAUDE_PLUGIN_OPTION_SERVER_URL` set to the hosted function, an isolated `TAP_IN_HOME`):
  - `/tap-in:collaborate` shared the session, then a second prompt ran one Bash step;
  - the hosted `steps` table got the prompt, the Bash step (`done`, count-only result) and the reply;
  - SessionEnd stopped the share at the end of the run (session `ended`, no live links, local share file removed).
  - So a shell-exported `CLAUDE_PLUGIN_OPTION_SERVER_URL` reaches hooks in a `-p` run. Stage 3 still checks the MCP server and interactive sessions.
- **The page against the hosted project:** `npm run dev -w web -- --mode hosted --port 5174`, with a gitignored `.env.hosted` holding the hosted URL and publishable key only (taken from `supabase projects api-keys` and filtered, so the secret key was never printed).
  - A fake session's `/s/` link signed in anonymously, joined, and showed the prompt and a running step. It said "Connecting…" for about 2 s on first load.
  - A new step arrived live, without a reload (Realtime).
  - `stop` reached the open page: "The host stopped sharing", running steps marked "Still running when sharing stopped", the note bar disabled (#13's broadcast).
- **Not checked in Stage 1:**
  - Presence with two viewers: the policies are there, and Stage 3's phone test shows two viewers.
  - The function's logs in the dashboard: every response was as expected.
- **Leftover test data on the hosted project:** three ended, fake sessions (`smoke-test`, `hosted-check` and the plugin run's). Delete them before the demo if wanted.
- **Side observation, not from #32:** the plugin run's Bash summary showed `[REDACTED]/web/index.html` where `~/Documents/…` was expected. The redactor (#6) seems to treat the project path as a secret value, probably because a secret-named environment variable contains it. It errs on the safe side; worth a look separately.

### Stage 2: Web app on Vercel

- **Goal:** the static app is on a public URL, and refreshes and deep links work.
- **Changes:** `web/vercel.json` (the rewrite and the `Referrer-Policy` header). Then manual step 5 (import and settings) and `TAP_IN_WEB_URL` if it wasn't set in Stage 1.
- **Verify:**
  - locally, a fresh clone runs `cd .. && npm ci -w web` and the default build without the Claude Code CLI installed, and `vite preview` serves the build;
  - on Vercel: a hard refresh on `/s/<token>`, `/d/<token>` and `/d/<token>?decision=<id>` loads the page;
  - a made-up token shows the app's "link not found" state, not Vercel's 404;
  - `/assets/*` loads;
  - the bundle contains the publishable key only (search the built JS for `sb_secret_`);
  - the PR gets a preview deploy.

#### Stage 2 results (Dec 10)

- **Vercel project** (manual step 5, Ali): `tap-in` under "Ali Husseini's projects" (Hobby), from `alihusseini07/tap-in` `main`.
  - Root Directory `web`, preset Vite, install command `cd .. && npm ci -w web`, build and output left on their defaults.
  - `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` set for Production and Preview, marked sensitive.
  - The Supabase integration Vercel offers was skipped: it would copy the secret key and database URL into Vercel.
  - Vercel Authentication: Standard Protection (previews need a Vercel login; production is public).
- **Production domain: `https://tap-in-live.vercel.app`** (Ali, Dec 10).
  - Vercel first gave `tap-in-indol.vercel.app`, because `tap-in` is taken; it now redirects (307) to `tap-in-live`.
  - `tapin`, `tap-in-app`, `tapin-app`, `tapin-live` and `tap-in-dev` were taken too.
- **`TAP_IN_WEB_URL=https://tap-in-live.vercel.app`** set with `supabase secrets set`. It took effect without redeploying the function: a new `start` printed a `https://tap-in-live.vercel.app/s/…` link.
  - The function's secrets also list the built-in `SUPABASE_SECRET_KEYS` and `SUPABASE_PUBLISHABLE_KEYS`.
- **Install checked in a fresh clone of `main`:** `cd .. && npm ci -w web` didn't install `@anthropic-ai/claude-code`, and `npm run build` (`tsc -b && vite build`) passed.
- **The deployed bundle:**
  - the hosted project's URL and the publishable key are in it, and no local-stack URL;
  - the one `sb_secret_` in it is supabase-js's own prefix check (`startsWith("sb_secret_")`), with no key after it.
- **`web/vercel.json`:** the SPA rewrite, `Referrer-Policy: no-referrer` on every path, and the install command.
  - The install command is also in the file, so the setting lives in the repo. It's the same value as the dashboard's, and the file wins if they ever differ.
- **Before the promotion,** production (built from `main`) 404'd on `/s/<token>`, whether opened or refreshed, and sent no `Referrer-Policy`. For the phone test (Stage 3), Ali promoted the `edc852a` preview to production, so `tap-in-live` serves this branch's `vercel.json` until the next deploy from `main`.
- **The branch's preview** (`edc852a`, pushed Dec 10; Vercel status "success"):
  - it sits behind a Vercel login (`curl` gets a 302), so it was checked in Chrome, signed in;
  - `/s/<made-up>` and `/d/<made-up>?decision=<uuid>` return 200 and serve the app, and send `Referrer-Policy: no-referrer`;
  - `/favicon.svg` and the JS asset are served as files, not rewritten;
  - after "Join", a made-up link shows the app's "This link doesn't work. It may have been turned off.", not Vercel's 404.

### Stage 3: Plugin defaults to the hosted function

- **Goal:** an installed plugin talks to the hosted project with no setup, and local development still works.
- **Changes:**
  - `plugin/.claude-plugin/plugin.json`: `server_url` default and description, and `network.hosts`;
  - `plugin/scripts/share.mjs`: `DEFAULT_SERVER_URL`, and the override if needed;
  - tests: defaults match; the guard with a hosted URL; no test uses the default.
- **Verify:**
  - `npm test`, `npm run typecheck`, `npm run validate:plugin`;
  - a real interactive session with the hosted default: PreToolUse round-trip times;
  - the local override sends to the local stack.
  - **The issue's "done when":** Ali's phone on mobile data opens the `/collaborate` link, sees steps arrive live, and refreshes. It must be an interactive session, since a `-p` run's share ends when the run does (#43).

#### Stage 3 results (Dec 10, before the phone test)

- **Local development needs no new code: `--settings` with `pluginConfigs`.** This replaces the plan's `TAP_IN_SERVER_URL` fallback idea.
  - A `--plugin-dir` plugin's id is `tap-in@inline` (the `-p` init event's `plugins[].source`).
  - So the local stack is `claude --plugin-dir plugin --settings '{"pluginConfigs":{"tap-in@inline":{"options":{"server_url":"http://127.0.0.1:54321/functions/v1/hook"}}}}'`.
  - Checked against a fake server on port 54999: the hooks' `start`, `event`s and `stop`, and the MCP server's `ask` all went to it. One setting moves both, because a real value reaches hooks as `CLAUDE_PLUGIN_OPTION_SERVER_URL` and the MCP server through `${user_config.server_url}`.
  - A shell-exported `CLAUDE_PLUGIN_OPTION_SERVER_URL` reaches hooks too (Stage 1), but not the MCP server, whose `.mcp.json` sets that variable itself. So it isn't the documented route.
- **Changes:**
  - `share.mjs`'s `DEFAULT_SERVER_URL` and `plugin.json`'s `server_url` default are now `https://felvhjsudefownltvgub.supabase.co/functions/v1/hook`; the setting's description says it's Tap In's hosted server;
  - `plugin.json` has `network.hosts: ["felvhjsudefownltvgub.supabase.co"]`. The CLI describes the field as "Shown only: it is not checked, allows no host and limits nothing"; `validate --strict` now lists the host as declared.
- **Tests:**
  - new `plugin/test/server-url.test.mjs`: the hooks' default equals the manifest's; it's the hosted hook over https; its host is in `network.hosts`; a set value wins;
  - `guard.test.mjs`'s hosted case now also checks uppercase, WebFetch, and that the same project's `/rest/v1/` and a `/functions/v1/hooks` path aren't blocked;
  - two failed before the change, as expected.
- **Results:**
  - `npm test -w plugin`: 251 pass;
  - `npm run typecheck` clean;
  - `npm run validate:plugin` passes. Its two "plugin directory" problems (no icon; no README or license) were there before #32.
  - The hosted project gained no sessions from the test run: every test passes its own server URL.
- **The hosted default, with no setting** (`-p`, isolated `TAP_IN_HOME`):
  - `/tap-in:collaborate` printed a `https://tap-in-live.vercel.app/s/…` link;
  - the prompt, three Bash steps (done) and the reply reached the hosted database.
- **Latency:** 10 warm `event` round trips from Toronto took 0.15 s minimum, 0.21 s median and 0.40 s maximum; the Stage 1 cold start took 1.16 s. Both are well inside the hooks' 3 s cap (6 s for start and stop).
- **Still to do:** the issue's "done when", Ali's phone on mobile data in an interactive session. Production still serves `main`, which 404s on `/s/<token>` until `web/vercel.json` is on production; see the Stage 3 report for how.
- **Phone test (Ali, Dec 10).** First, Ali promoted the `edc852a` preview to production, so `tap-in-live` serves `web/vercel.json` before the merge. Then an interactive `claude --plugin-dir plugin` in auto mode, with the phone on 5G and Wi-Fi off:
  - **The issue's "done when" passes:** the `/collaborate` link (`https://tap-in-live.vercel.app/s/…`) opened on the phone, the host's prompt, each step and Claude's reply arrived live, and reloading the page worked.
  - **Who's watching works:** the laptop's browser and the phone each showed the other.
  - **`/tap-in:stop-sharing` reached the phone.**
  - **The `/collaborate` prompt itself isn't on the page.** That's by design since #5: "The host's `/tap-in:collaborate` and `/tap-in:stop-sharing` prompts aren't logged as steps." It isn't a deploy problem.
  - **Two notes (phone and desktop) stayed "Waiting for Claude's next step".** Both were sent after Claude's last reply, so Claude was idle. The host's next prompt was `/tap-in:stop-sharing`, which ends the session instead of delivering them. The hosted `steers` table shows both, never claimed. That's the documented idle case (CLAUDE.md: "A steer sent while Claude is idle waits for the host's next prompt"; telling the host is #18), so notes haven't yet been shown reaching Claude on the hosted project. Ali kept #32 as is and opened #78, high priority, next after #32: notes and skills from the live page wake an idle Claude, through an `asyncRewake` hook, with #14's and #16's guardrails.
  - **No permission prompt showed,** because auto mode asked for nothing, so #16's synced prompts weren't exercised.
- **Retest (Ali, Dec 10), all passed:**
  - **A note sent from the phone during `sleep 30`** reached Claude after that step. Claude's reply answered it ("For the note from "Ali (Phone)": `docs/plans` has 22 files").
  - **A note sent while Claude was idle** reached Claude with the host's next prompt (`hi`), with the terminal line "Tap In: Ali (Phone) sent Claude a note: …".
  - **`rm -r` in auto mode** made Claude Code ask (Tap In's hard-to-undo list). The same prompt showed on the phone; Approve there ran the command.
  - **Hosted database:** both notes have `delivered_at` set; the approval is `answered`, `approve`, by "Ali (Phone)".
  - Ali's polish notes from the test went to #80 (Markdown in replies, quieter terminal lines, a richer approval card, and the panel opening for new asks). Showing when sharing starts and stops is #79.
- **Not checked:** whether enabling the plugin from the marketplace asks for `server_url` (`docs/claude-code-integration.md`'s open question). It needs a real interactive install; with a default set, the host can leave it as it is either way.

### Stage 4: Docs

- **Goal:** anyone can redeploy from `CLAUDE.md` alone.
- **Changes:** the docs listed above.
- **Verify:** follow the deploy section once against the hosted project (a no-op `db push` and a `functions deploy`); `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.

#### Stage 4 results (Dec 10)

- **`CLAUDE.md`:**
  - the status line;
  - Architecture: the hosted project, the Vercel app, `vercel.json`, the `server_url` default and how to use the local stack;
  - the guard note (the hosted URL);
  - Repo layout: `plugin.json`, `test/`, `config.toml` (never `config push`), `TAP_IN_WEB_URL`, `web/vercel.json`, `.env.hosted`;
  - Commands: `--mode hosted`, and the `--settings` line for the local stack;
  - a new **"Deploying"** section: login and link, `db push --linked`, `functions deploy`, the secret, the checks, and every dashboard setting in Supabase and Vercel;
  - the idle steer line points at #78.
- **`docs/plan.md`:** the hosted project and app; deploys by hand until automated.
- **`docs/claude-code-integration.md`:** the settings-prompt note; the `tap-in@inline` id and the `--settings` finding; `network.hosts` done.
- **`docs/data-model.md`:** the hosted rate limit (300), CAPTCHA off, the hosted project's steps and what was checked.
- **`.env.example`:** the `.env.hosted` option.
- **Verified by following "Deploying" once:**
  - `db push --linked --dry-run`: "Remote database is up to date";
  - `functions deploy hook`: "No change found", now v2, `verify_jwt` false;
  - `start` printed a `https://tap-in-live.vercel.app/s/…` link, and `stop` revoked it;
  - `npm run lint`, `npm run typecheck`, `npm test` (251 plugin, 176 web), `npm run build` and `npm run validate:plugin` all pass.

#### Pre-PR audit

- **Round 1:** everything passes, including gitleaks over the branch's commits (both checkouts mounted). Two optional items:
  - the `CLAUDE.md` status line still said "(#4, local stack only)": fixed;
  - no issue yet for automating migration and function deploys: left for Ali, since creating an issue is his call.
- **Round 2:** every gate passes, including the plugin tests on Node 20 (Docker `node:20`), gitleaks over the branch's commits, and production serving the rewrite and the header. Items:
  - plan-doc nits (Stage 2's "so far" heading, a stale "before the merge" line, and a commit count that grows with each audit commit): fixed;
  - **switching servers with a stop pending:** a share file doesn't record its server, and `stopShare` drops the file on any reply. So a stop left pending in a hosted session and retried from a local-stack launch (or the reverse) never reaches the right server; its links stay open until the 60-minute idle end. Only the session id goes to the wrong server. Documented in `CLAUDE.md` ("Stop sharing before switching servers"). The code fix, storing the server in the share file, is left for Ali: it changes the stop path, which isn't worth risking this close to the showcase;
  - `origin/main` moved (#76, `af8e548`): it merges cleanly. Rebasing or merging is Ali's call;
  - the deploy-automation issue: still Ali's call.
- **Round 3:** all gates pass, including the plugin tests on Node 20 again, and the "stop sharing before switching servers" claim checked against the code. Nothing left to fix; the loop stops here. Still Ali's calls: updating the branch from `main` (#76), the deploy-automation issue, and the code fix for switching servers.

## Tests first

- **Plugin (Stage 3, written first and seen failing):**
  - `plugin.json`'s `server_url` default equals `share.mjs`'s `DEFAULT_SERVER_URL`;
  - the guard refuses `curl https://<ref>.supabase.co/functions/v1/hook` and allows `…/rest/v1/steps`;
  - the override, if one is added, wins over `CLAUDE_PLUGIN_OPTION_SERVER_URL`'s absence.
- **Deploy (Stages 1–2):** there's no automated test for a deploy, so the manual checks under each stage are the proof, with their results recorded here.

## Manual steps for Ali

Steps 1–4 can be done in one go before Stage 1. Step 5 is before Stage 2.

1. ~~**Create the Supabase project.**~~ Done (Dec 10): `tap-in`, ref `felvhjsudefownltvgub` (`https://felvhjsudefownltvgub.supabase.co`), Canada (Central), Postgres 17, free (nano). GitHub integration left unconnected; Data API on; automatic API grants and automatic RLS left on (the first migration revokes and re-grants itself). Original instructions: https://supabase.com/dashboard/new.
   - Name `tap-in`; the region closest to Toronto (`ca-central-1` if offered, else `us-east-1`); free plan.
   - Save the database password in your password manager.
   - Done when the project's dashboard opens. Share the project ref, the part of the URL after `/project/`.
2. ~~**Log the CLI in.**~~ Done (Dec 10). `! supabase login` fails inside Claude Code ("Cannot use automatic login flow inside non-TTY environments"), so run `supabase login` in a separate terminal; this session's CLI then picks up the token. `supabase projects list` shows `tap-in` as `ACTIVE_HEALTHY` in `ca-central-1`.
3. ~~**Pick the Vercel project name.**~~ Done: `tap-in` (Dec 10). But `https://tap-in.vercel.app` is taken by someone else's app (checked Dec 10), so Vercel will give the project another address; Stage 2 uses whatever it gets.
4. ~~**In the Supabase dashboard.**~~ Done (Dec 10): anonymous sign-ins on, their rate limit 300 an hour, CAPTCHA off, new-style publishable and secret keys present, Realtime public access on. Original steps:
   - **Authentication → Sign In / Providers → "Allow anonymous sign-ins"** → on → Save. Done when the toggle stays on after a reload.
   - **Authentication → Rate Limits → "Anonymous sign-ins"** → raise from 30 an hour to 300 → Save. Done when it shows 300.
   - **Project Settings → API Keys:** confirm there's a publishable key (`sb_publishable_…`) and a secret key (`sb_secret_…`). Done when both show. Paste only the publishable key here when Stage 2 needs it; never the secret one.
   - **Project Settings → Realtime:** leave "Allow public access" on.
5. ~~**Import the repo into Vercel.**~~ Done (Dec 10); see Stage 2 results. Original steps: https://vercel.com/new → Import `alihusseini07/tap-in`.
   - Project Name: the name from step 3.
   - Framework Preset: Vite.
   - Root Directory: `web`.
   - Build and Output Settings → Install Command (override on): `cd .. && npm ci -w web`. Leave Build Command and Output Directory at their defaults (`npm run build`, `dist`).
   - Environment Variables, for Production and Preview: `VITE_SUPABASE_URL` = `https://<ref>.supabase.co`, and `VITE_SUPABASE_PUBLISHABLE_KEY` = the `sb_publishable_…` key.
   - Deploy.
   - Then Settings → Build and Deployment → Node.js Version → 24.x, and check that "Include files outside the root directory in the Build Step" is on.
   - Done when the production URL opens the app's home page.

## Out of scope

- **Automating migration and function deploys on merge** (the deploy-drift note above): done in #83.
- A custom domain.
- **CAPTCHA on anonymous sign-ins** (Supabase's suggestion against bots creating users). It needs a widget on the page and a `captchaToken` on `signInAnonymously`, so it's a web change, not a toggle. A possible follow-up after the showcase (Cloudflare Turnstile can run invisibly). Until then, the 300-an-hour per-IP limit caps it, and an anonymous user sees nothing without a live link.
- A staging Supabase project; previews share the one hosted database.
- Running `realtime-check.mjs` or pgTAP against the hosted project: both refuse anything but the local stack, and the stage checks cover what they'd prove.

## Open questions

- ~~Plugin default: hosted or local?~~ **Hosted** (Ali, Dec 10). Local development uses the documented override (Stage 3).
- ~~Who runs `supabase link`, `db push`, `functions deploy` and `secrets set`?~~ **Claude**, after Ali's `supabase login`, showing each command and running it on Ali's OK (Dec 10).
- ~~`Referrer-Policy: no-referrer` in `vercel.json`?~~ **Add it** (Ali, Dec 10).
- ~~Vercel project name?~~ **`tap-in`** (Ali, Dec 10), but `tap-in.vercel.app` is taken, so `TAP_IN_WEB_URL` waits for the Vercel project's real address and is set in Stage 2 (Ali, Dec 10).
