# Plan — Redact secrets on the host's laptop, then turn on content and replies

**Ticket:** [#6 Redact secrets on the host's laptop before anything is sent](https://github.com/alihusseini07/tap-in/issues/6) · **Milestone:** M1 · Session log · **Branch:** `feat/redact-secrets`

> After #5, a shared session sends one-line summaries only. No prompt text, raw commands, Grep patterns or tool output goes out, because nothing redacts it yet. Claude's free text (Bash and subagent descriptions, WebSearch queries, Glob patterns, Skill names) goes out as written. This issue adds a redactor to the plugin: one plain-JS module with no dependencies that runs on the laptop. It replaces keys, tokens, passwords and `.env` values with `[REDACTED]`. Then it turns on the content #5 held back (Ali, Dec 8): prompt text, raw Bash commands, Grep patterns, Bash output and a failed tool's error text. It also sends Claude's final reply for each turn, as a `reply` row in the timeline (Ali, Dec 8). Everything goes through the redactor, including the free text already sent. Read file bodies, Grep matches and WebFetch pages stay local. Redacted content gets its own column, `steps.content`, so `detail` stays the short result.

## Success criteria

1. **From the issue:** a fake key in a tool's output arrives in the database as `[REDACTED]`. A real session runs `cat` on a fake `.env` in a scratch project, and the step's `content` holds `[REDACTED]` where the key was. Tests use fake values only, built at runtime.
2. **Patterns covered** (the issue's list, plus forms common in tool output):
   - **Private key blocks:** `BEGIN … PRIVATE KEY` through `END …`, or to the end of the text if there's no END line.
   - **Known key prefixes:** Anthropic, OpenAI, GitHub (classic and fine-grained), Slack, AWS access key ids, Google API keys, Stripe, Supabase secret keys, npm, and JWTs (which also covers Supabase's legacy keys).
   - **Auth headers:** `Bearer …`, `Basic …`, and `Authorization: …`; passwords in `curl -u user:pass` and `mysql -p<pass>` (pre-PR audit).
   - **Secret-named assignments:** `NAME=value`, `export NAME=value`, YAML `name: value`, JSON `"name": "value"` and CLI flags `--password value` / `--token=value`, where the name looks like a key, token, secret, password or credential. Numbers, booleans and `null` are left alone, so `"input_tokens": 12` stays.
   - **URL credentials:** `scheme://user:pass@host`, and secret-named query parameters (`token`, `key`, `sig`, `X-Amz-Signature`, …).
   - **Known values** (Ali, Dec 8):
     - every value in the project's `.env` files, wherever it appears;
     - the values of secret-named environment variables in the hook's environment (e.g. `GITHUB_TOKEN`);
     - values under 8 characters are skipped (`PORT=3000`, `DEBUG=true`).
3. **Content now sent, always redacted first** (Ali, Dec 8):

   | Event | Field | What |
   | --- | --- | --- |
   | Host prompt | `summary` | the prompt's text on one line, cut to 200 characters |
   | Host prompt | `content` | the whole prompt, cut to 4,000 characters |
   | Bash (PreToolUse) | `summary` | "Running `<command>`", cut to 200; "Running: `<description>`" when there's no command |
   | Grep (PreToolUse) | `summary` | "Searching the code for `<pattern>` in `<path>`" |
   | Bash (PostToolUse) | `content` | stdout, then stderr, cut to 4,000 characters |
   | Any tool (PostToolUseFailure) | `content` | the error text, cut to 4,000 characters; `detail` stays "Failed (exit N)" |
   | Claude's reply (Stop) | `summary` | the reply's first non-empty line, cut to 200 characters |
   | Claude's reply (Stop) | `content` | Stop's `last_assistant_message` as written (Markdown kept), cut to 8,000 characters |
   | Free text (Bash and subagent descriptions, WebSearch queries, Glob patterns, Skill names) | `summary` | as in #5, now redacted |

   - **Still never sent:**
     - Read file bodies, Grep matching lines and WebFetch pages and URLs (the host only, as now);
     - what Write and Edit write (`content`, `old_string`, `new_string`);
     - other tools' output (MCP tools included);
     - Claude's text between actions within a turn (it's only in the transcript, #21), and `transcript_path`;
     - the text of `<task-notification>` prompts;
     - absolute paths.
   - **The allowed-field list stays.** Redaction is a second layer: a field still stays local until `stepFor` chooses to send it.
4. **Redact before cutting.** Each field is redacted as raw text, newlines and all, and only then flattened and cut. Otherwise a cut could split a key so its pattern no longer matches, and its start would leak.
   - Long output is capped first: the first 16 KB, minus any final partial line, so no secret is split.
   - A private key block cut off by that cap is redacted to the end of the text.
5. **Fail closed.** If redaction throws, the event's step is still sent, with no content and the tool's generic summary (`Using \`Bash\``). The host's session is unaffected (fail open, as before).
6. **Ids untouched:** `session_id`, `tool_use_id`, `prompt_id` and `agent_id` are never redacted. There's no generic "long random string" rule, which would mangle ids, git SHAs and hashes.
7. **Fast:** no regex can backtrack badly. A unit test runs every pattern over 16 KB of adversarial input in well under 100 ms. PreToolUse still blocks the tool while it runs.
8. **Server:**
   - a migration adds `steps.content` (≤ 10,000 characters; the plugin sends ≤ 4,000);
   - `record_step` takes `p_content` and stores it on prompt steps and on finished tool steps;
   - at Stop, after closing the main agent's running steps, `record_step` adds a `reply` row when it's given one. A Stop with no reply text (a turn that ended on a tool) adds nothing, as now;
   - the Edge Function accepts `content`, and `kind: "reply"` on Stop only;
   - pgTAP covers both, and browsers still can't call `record_step` (`42501`);
   - viewers read `content` through the same live-link rule as the rest of `steps`.
9. **Unchanged from #4 and #5:**
   - nothing is sent before `/collaborate`;
   - fail open, every hook well inside its timeout;
   - the Edge Function logs ids and event names only;
   - `/tap-in:collaborate` and `/tap-in:stop-sharing` prompts aren't logged, and neither are their replies (Claude repeating the link). After `/tap-in:stop-sharing` nothing is sent anyway. For `/tap-in:collaborate`, the share file also stores that prompt's `prompt_id`, and a Stop with the same `prompt_id` sends no reply.
10. **CI stays green:**
    - plugin tests on Node 20 and 24;
    - `supabase test db`;
    - `npm run db:types` with no diff;
    - `validate:plugin --strict`;
    - gitleaks, also over the uncommitted working tree before handing over. No key-shaped literal in code, tests or docs, this plan included.

## Approach

### On the laptop: `plugin/scripts/redact.mjs`

One module, no dependencies, Node 20+. It exports:

- `redact(text, knownValues)`: returns the text with each match replaced by `[REDACTED]`. The label stays (`OPENAI_API_KEY=[REDACTED]`, `Bearer [REDACTED]`, `https://[REDACTED]@db.example.com`) so viewers can still follow what happened.
- `knownValues(cwd, env)`: collects the literal values to redact, once per hook run.
  - It reads `.env` and `.env.*` in the project folder (`projectDir`, as in #5). It skips `.example`, `.sample` and `.template` files, files over 64 KB, and values under 8 characters.
  - It adds secret-named environment variables.
  - Longest values are replaced first. If reading fails, the patterns still apply.

Order inside `redact` (as built):

1. private key blocks;
2. known values;
3. `Authorization` and `Cookie` headers (their whole value);
4. key prefixes and JWTs;
5. `Bearer` and `Basic`;
6. URL credentials, then `curl -u` and `mysql -p` passwords;
7. secret-named assignments (`=`, `:`, then `--flag value`).

`[REDACTED]` matches none of these, so running it twice changes nothing.

`steps.mjs` gets one helper, `clean(text, max)`, which redacts the raw text and then cuts it. Every value that comes from the event goes through `clean`. `cut` is used directly only on fixed text. `stepFor` takes the redactor as an optional last argument (defaulting to the real one), so a unit test can pass one that throws to check fail closed.

`hook.mjs` also redacts the project folder name it sends with `/tap-in:collaborate`.

### On the server: one column and one parameter

- `supabase migration new step_content`:
  - `alter table steps add column content text check (char_length(content) <= 10000)`;
  - `record_step` is dropped and recreated with `p_content text default null`. Adding a parameter makes a new overload, so the old one goes. Its revoke and grant are repeated.
  - Prompt steps store `content`. PostToolUse and PostToolUseFailure set it, including on the upsert that finishes a step closed as "Didn't finish".
  - **Stop with `p_kind = 'reply'`:** closes running steps as now, then inserts a `reply` row (`summary`, `content`, `prompt_id`, `agent_id` null). Without `p_kind` it stays as now. Any other kind is `22023`.
- `steps` already grants `select` on the whole table to `authenticated`, behind row-level security. So viewers with a live link see `content`, and nobody else does. Realtime carries it the same way.
- Edge Function: `p_content: shortString(body, "content", 10000)`; `kind` may be `reply`, but only on Stop (`prompt` and `notice` only on UserPromptSubmit), else 400. Header comment updated.
- `npm run db:types`.

### Alternatives considered

- **Reuse `detail` for the output:** no migration, but the page couldn't show "Failed (exit 1)" apart from the output. Ali chose a new column.
- **Send every tool's output** (Read bodies, Grep matches, WebFetch pages): far more exposure. Ali chose Bash output and error text only.
- **Patterns only, no known values:** misses secrets in formats nobody wrote a pattern for. Ali chose both.
- **A generic high-entropy rule:** catches more, but it redacts git SHAs, hashes and ids, and a viewer can't tell what was hidden. Left out (see Risks).
- **Company cards (recycle check):**
  - `viq_llm_diarization`'s `backend/app/core/redact.py` strips URL credentials. We borrow the idea; it's Python, so no code.
  - `subkonshis`' and `palladium`'s redaction layers are model and Presidio PII tagging, so they don't fit a hook with no dependencies. Their lessons apply: fail closed, and log ids and counts only.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: The redactor (no wiring)

Done. `plugin/scripts/redact.mjs` exports `redact`, `knownValues`, `isSecretName` and `head` (the 16 KB cap, cut back to a line break or space, or nothing if there's none). 13 unit tests pass on Node 26 and Node 20 (in Docker), and the slowest adversarial input takes about 3 ms. Small additions to the plan:

- `Authorization`, `Proxy-Authorization`, `Cookie` and `Set-Cookie` hide their whole value, spaces and all, so `Authorization: Bearer …` becomes `Authorization: [REDACTED]`.
- Also covered: GitLab and Hugging Face tokens, and Slack webhook URLs.
- From `.env`, a value that isn't secret-named is skipped if it's a plain word (`NODE_ENV=development`) or a bare address (`SITE_URL=http://localhost:5173`); otherwise every value of 8 characters or more is hidden. Without this, words like "development" would be hidden everywhere.
- Values that are references, not secrets (`$TOKEN`, `${TOKEN}`, `{{ secret }}`), numbers, booleans and `null` are left alone.

- **Goal:** `redact.mjs` correct and fast on its own. This is the risky part, so it comes first.
- **Changes:**
  - `plugin/test/redact.test.mjs`, written first and seen failing:
    - each pattern family, with fakes built at runtime (`'sk-ant-api03-' + 'x'.repeat(93) + 'AA'` and the like);
    - labels kept;
    - private key block with and without END;
    - `.env` files, including skipped `.example` files and short values;
    - secret-named environment variables;
    - near misses left alone: `"input_tokens": 12`, `author=…`, git SHAs, UUIDs, `tool_use_id`s;
    - running it twice changes nothing;
    - timing on adversarial input.
  - `plugin/scripts/redact.mjs`.
- **Verify:**
  - `npm test -w plugin` on Node 24 and Node 20;
  - `npm run typecheck`;
  - gitleaks over the working tree.

### Stage 2: Database and Edge Function

Done. Migration `20261209013819_step_content.sql` adds `steps.content` and recreates `record_step` with `p_content` (the #5 signature is dropped, and pgTAP checks it's gone). `steps.test.sql` now has 56 tests, all passing (173 in all). They cover content on each path, Stop with and without a reply, the reply's place after the turn's steps, wrong kinds (`22023`), and a reply after stopping (ignored). A `curl` run through the served function recorded a prompt, a Bash step with output, a failure with its error text and a reply, each with its `content`. `Stop` with `kind: "prompt"` and `UserPromptSubmit` with `kind: "reply"` both got `400`. `db:types` adds `content` and `p_content`.

- **Goal:** the server stores `content` and replies, tested with hand-written requests.
- **Changes:**
  - `supabase/tests/database/steps.test.sql`, written first: `content` on a prompt, on PostToolUse, on PostToolUseFailure and on the upsert after "Didn't finish"; a Stop with a reply closes running steps and then adds the `reply` row after them; a Stop without one adds nothing; a reply on an ended session is ignored; a wrong kind is `22023`; grants on the new signature.
  - `supabase migration new step_content`.
  - `supabase/functions/hook/index.ts`.
  - `npm run db:types`.
- **Verify:**
  - `supabase db reset`, then `supabase test db`;
  - `curl` the function through start, a prompt, PreToolUse, PostToolUse, a failure and a Stop with a reply, all with fake content, then check the rows with `psql`;
  - `npm run typecheck`.

### Stage 3: Plugin sends redacted content

Done. `stepFor` passes every value from the event through one `clean` step: the first 16 KB, redacted, then cut. If the redactor throws, the step is rebuilt with every event value dropped. Known values load once per event, the first time they're needed. 75 plugin tests pass on Node 26 and on Node 20 (in Docker, 29 s). 12 of the new or changed hook tests fail against the committed script, the canary test among them: #5 sent Claude's free text as written. `typecheck` and `validate:plugin --strict` pass. Details the plan didn't fix:

- **Bash summary:** the command, flattened onto one line and cut to 180 characters inside the backticks ("Running `npm test -- --watch=false`"); Claude's description only when there's no command.
- **Grep summary:** "Searching the code for `<pattern>` in `<path>`", or either part alone.
- **Reply summary:** the first non-empty line without a Markdown heading, list or quote mark. If redaction failed, "Claude replied" with no content.
- **Bash content:** stdout, then stderr on the next line, trimmed. Nothing when both are empty.
- **`/tap-in:collaborate` message:** "Prompts, commands, command output and Claude's replies are shared, with secrets redacted." Replies were added to the wording agreed before replies joined the scope. The skill now tells Claude to repeat what's shared.
- **The fail-closed test** is a unit test in `hook.test.mjs` that imports `stepFor` and passes a redactor that throws. Each step keeps its kind and gets its fallback summary ("Running a command", "Host sent a prompt"), with no content.

- **Goal:** the hook sends the content in the table above, replies included, redacted.
- **Changes:**
  - `plugin/test/hook.test.mjs`, written first and seen failing against the committed script (`TAP_IN_HOOK_UNDER_TEST`):
    - **Canary test:** one fake secret, built at runtime, planted in every input field: prompt, command, description, query, Glob and Grep patterns, Skill name, stdout, stderr, error, Read body, Write content, Edit strings, WebFetch URL, reply, a `.env` file in the fake project and an environment variable. No request body may contain it.
    - **Content tests:** the prompt's text, the command, the Grep pattern, Bash output, error text and Claude's reply arrive, with secrets as `[REDACTED]`.
    - **Replies:** a Stop with an empty `last_assistant_message` sends no reply; the Stop after `/tap-in:collaborate` or `/tap-in:stop-sharing` sends no reply.
    - **Privacy test, reworked:** what still stays local (list in criterion 3) is still banned.
    - **Fail closed:** a redactor that throws gives a step with no content.
  - `plugin/scripts/steps.mjs`: `clean()`, the new fields, the Stop reply, and the header comment (no more "until #6").
  - `plugin/scripts/hook.mjs`: `knownValues` loaded once per shared event; the project name redacted; the header comment. `/tap-in:collaborate`'s message says what's shared (Ali, Dec 8): "Prompts, commands and command output are shared, with secrets redacted." A hook test checks it.
- **Verify:**
  - `npm test -w plugin` on Node 24 and Node 20;
  - `npm run typecheck`;
  - `npm run validate:plugin`.

### Stage 4: End to end, then docs

Done. The session was a real interactive one: pinned CLI 2.1.337, `--plugin-dir plugin`, the local stack, `--allowedTools Bash,Read`, driven through a pseudo-terminal from Python. It ran in a scratch folder holding a `.env` with generated fake values, with a fake `FAKE_SERVICE_TOKEN` in the environment. The steps were `/tap-in:collaborate`, then one prompt with three Bash steps and a reply, then `/tap-in:stop-sharing`. `steps` held, in order:

| Kind | Summary | Status | Detail | Content |
| --- | --- | --- | --- | --- |
| prompt | This is a test with fake values only. Do exactly these three steps, … | | | the prompt, with its three fake keys as `[REDACTED]` |
| tool | Running `/bin/cat .env` | done | | `OPENAI_API_KEY=[REDACTED]` / `WEBHOOK_ID=[REDACTED]` / `PORT=3000` |
| tool | Running `echo "Authorization: [REDACTED]"` | done | | `Authorization: [REDACTED]` |
| tool | Running `ls missing-[REDACTED]` | failed | Failed (exit 1) | `Exit code 1` / `ls: missing-[REDACTED]: No such file or directory` |
| reply | All three commands ran, and the `ls` failed as you expected; here is the fake token: [REDACTED]. | | | the same |

- **Searched for each of the 7 fake values** (full and first 16 characters) across every column: none found; `[REDACTED]` appears 14 times.
  - `WEBHOOK_ID`'s value has no known shape, so only the `.env` lookup caught it.
- The `/tap-in:collaborate` turn left no reply row.
- No row holds an absolute path, and the function's log holds no content.
- Stopping ended the session with no live links.
- **First run:** `cat` is aliased to `bat` in this shell, so `cat .env` failed (exit 127) and printed nothing. Every row was still redacted. The rerun used `/bin/cat`.

**Local CI set, all pass:**
- lint, typecheck and build;
- tests: plugin 75 on Node 26 and Node 20, web 3;
- `supabase test db` (173) on a used database and after `supabase db reset`;
- `db:types` with no diff;
- `validate:plugin`;
- the Realtime check (18);
- gitleaks over the branch's commits and over the working tree (`plugin`, `docs`, `supabase`, `CLAUDE.md`).

**Docs updated:** CLAUDE.md (status, key behaviours, privacy rule, layout), `docs/data-model.md`, `docs/claude-code-integration.md` and the `docs/plan.md` schedule line.

- **Goal:** the issue's "done when" on a real session; docs current.
- **Verify:**
  - Local stack (`supabase start`, `supabase functions serve`), then `claude --plugin-dir plugin` with the pinned CLI, interactive as in #5.
  - A scratch project in the scratchpad, never committed, holds a `.env` with a fake key generated by a script, plus a fake key in an environment variable.
  - Run `/tap-in:collaborate`, then a prompt that includes a fake token, runs `cat .env`, runs a command that prints a fake `Bearer` header, runs a failing command whose error holds a fake key, and asks Claude to repeat one fake key in its reply.
  - In `steps`, check that:
    - the prompt, command, output and `reply` rows hold `[REDACTED]`;
    - the `reply` row comes after the turn's tool steps;
    - no fake key appears in any column (`psql` search for each one);
    - Read bodies are absent, and the `/tap-in:collaborate` turn has no reply row.
  - Then the full local CI set: lint, typecheck, test, build, `supabase test db`, `db:types` with no diff, `validate:plugin`, the Realtime check, and gitleaks over the commits and the working tree.
- **Docs:**
  - **CLAUDE.md:**
    - the status line;
    - the key behaviours: "Until redaction lands (#6) …" becomes what is sent, redacted, and what still stays local;
    - the Privacy rule;
    - the repo layout (`redact.mjs`, `redact.test.mjs`).
  - **`docs/data-model.md`:** `steps.content`, `detail` (no more "later the prompt or the reply"), `kind = reply`, the `event` body and `record_step`.
  - **`docs/claude-code-integration.md`:** the hooks table (Stop posts the reply), and "Running `npm test`" without the #6 caveat.
  - **`docs/plan.md`:** the schedule line.
  - **`docs/plans/2026-12-08-5-log-steps.md`:** untouched. It's #5's record.

### Pre-PR audit, round 1

- **A failed Write or Edit's error text could quote the file's text.** The pinned CLI's Edit error includes the `old_string`. Such tools' error text now stays local; other failed tools still send theirs, as Ali chose. Tested.
- **Absolute paths in commands, output, prompts and replies carried the username.** The host's home folder now becomes `~` before redaction. Only a whole path part matches, so `/Users/ali` leaves `/Users/alice` alone. Tested.
- **Redaction gaps:** a bare `Basic <base64>` (listed in criterion 2 but not built), and passwords in `curl -u user:pass` and `mysql -p<pass>`. All three are now redacted, with near misses (`mkdir -p`, `docker run -p 8080:80`, "Basic understanding") left alone. Tested, timing included.
- **Stale lines:** the integration doc said PostToolUseFailure's error text isn't sent, and so did `failureResult`'s comment. The CLAUDE.md layout missed `isSecretName`. This plan's "Order inside `redact`" didn't match the code. All fixed.
- **Not acted on:** re-running `/tap-in:collaborate` while already sharing and with the server down doesn't update the stored prompt id. That turn's reply, Claude repeating the link, could then be sent. Harmless.

### Pre-PR audit, round 2

- **A `.env` value holding the home folder was sent as `~/…`.** The home folder became `~` before redaction, so the known-values pass no longer matched. Redaction now runs first, then `~`. Tested.
- **Ali's call:** `plugin/test/hook.test.mjs` is now about 1,000 lines (it was 762, already over the ~400 guideline). Mention it in the PR, or split it later.

### Architecture review

Three findings, all acted on (Ali, Dec 8):

- **`rawContent` dispatched on the event name a second time.** Each branch had one caller in `buildStep`. The prompt and reply are now read where `buildStep` already knows the event; a small `toolContent` keeps the Bash-output and error-text logic.
- **`isSecretName` was exported only for a test.** It's internal again, and its cases are now tested through `redact()` (`NAME=value`).
- **The step kind was checked in two places.** The Edge Function checked which kind fits which event, and so did `record_step`. Only `record_step` checks it now. It also refuses a kind on tool events (new, pgTAP-tested), which the Edge Function used to reject, so behaviour is unchanged. The function's `22023` still becomes `400`.

## Tests first

- **Plugin unit tests** (`redact.test.mjs`), before `redact.mjs`: patterns, known values, near misses, idempotence, timing.
- **pgTAP** (`steps.test.sql`), before the migration: `content` on each path, and grants.
- **Plugin hook tests** (`hook.test.mjs`), seen failing against the committed script: the canary test, content, the reworked privacy test, and fail closed.
- **Edge Function:** no unit tests yet (`deno check` in CI is #42). Covered by Stage 2's `curl` run and Stage 4's real session.

## Manual steps for Ali

1. **Commit this plan doc on `feat/redact-secrets`** and say go. Needed before Stage 1.
2. **Docker Desktop running.** Needed before Stage 2. Done when `docker info` works. I'll run `supabase start` and `supabase functions serve` myself.
3. **Optional:** update #6's issue body so it says it also turns on prompt text, commands, Grep patterns, Bash output and error text (the #5 plan flagged this). Suggested line under **Do:** "Then send prompt text, raw Bash commands, Grep patterns, Bash output, error text and Claude's final reply for each turn, all redacted (Ali, Dec 8)."

## Out of scope

- **Claude's text between actions** within a turn. Hooks never receive it; only the transcript has it (#21).
- **Read file bodies, Grep matches, WebFetch pages and other tools' output.** Ali chose Bash output only (Dec 8).
- **The page that shows `content`:** #13.
- **Transcript context:** #21. It will reuse `redact()`.
- **A host setting to add their own patterns or values.** Easy later through `userConfig`.

## Risks and assumptions

- **Redaction is best effort.** A secret with no known prefix, no secret-sounding label nearby, and no copy in `.env` or the environment gets through. For example, a password typed into a prompt as plain text. Sending prompts at all is the host's choice once they run `/collaborate`. The reminder on each prompt says sharing is on.
- **False positives:** a long `.env` value that also appears in normal text (say an 8-character project name) is redacted everywhere. That's harmless, and the 8-character floor keeps it rare.
- **Known values cover the project folder's `.env` files only.** Not parent folders, and not monorepo packages below the project folder. Secrets there still get the pattern rules.
- **Prompts and commands now go to the server.** That's the point of the issue, but it's a real change in what viewers see, so `/tap-in:collaborate`'s message says so (Stage 3, Ali, Dec 8).
- **Only each turn's final reply is shown.** Stop's `last_assistant_message` is the last message of the turn. A turn interrupted with Esc gets no Stop, so no reply.
- **A reply could be logged twice** if Stop fires twice for one turn (a Stop hook that keeps Claude working, #10 or #18). Not possible yet; revisit then.
- **Output is cut to the first 4,000 characters.** For long test runs the tail matters more, but the first part is simpler and the full output never leaves anyway. Easy to change.

## Open questions

- None yet.

Answered:

- **Claude's final reply for each turn is in #6** (Ali, Dec 8), as a `reply` row in the timeline, shown as a reply rather than an action.
- **`/tap-in:collaborate`'s message says what's shared** (Ali, Dec 8). Added to Stage 3.
