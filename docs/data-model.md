# Data model

The tables in Supabase that the plugin and the web app (the live session page, with its decision panel) share, plus who can read and write them. Built in #3; the schema is `supabase/migrations/20261208191018_init_schema.sql`, the plan is `docs/plans/2026-12-08-3-schema.md`.

## Who reads and writes

| Who | How they connect | Can read | Can write |
| --- | --- | --- | --- |
| **The server** (our Edge Function) | the Supabase secret key, kept in the function's environment | everything | everything (RLS doesn't apply) |
| **A teammate's browser** | the publishable key, signed in anonymously, then joined with a link | the sessions it joined through a live link: the session, its steps, decisions and steers | only through `answer_decision` and `send_steer` |
| **A signed-in account** (#59, optional) | the publishable key, signed in with an email code | the same as a teammate's browser: the sessions it joined through a live link, from any browser it signs in on; plus its own profile and its agreement (#98); its teams' members by name and role, its pending invites, and what teammates sent it or its teams (#84); its live sessions and the open briefs waiting on it (#60) | the same, plus its own name (`set_profile_name`), moving a browser's joins to it (`finish_account_move`), agreeing to "What Tap In does" (`agree_to_terms`, #98), and its teams (#84: `create_team`, `join_team`, `leave_team`, `reset_team_invite`, `remove_member`, `delete_team`, `set_member_role`, `invite_to_team` through the `invite` function, `cancel_invitation`, `accept_invitation`, `decline_invitation`) |
| **Anyone with just the publishable key** | not signed in (`anon` role) | nothing | nothing |

- **The plugin never holds a Supabase key.** It sends its events to the Edge Function (`supabase/functions/hook/`), which writes them.
- **The plugin needs no secret either** (Ali, Dec 8, #4). The function runs with `auth: 'none'`, and Claude's `session_id` is the proof:
  - it's random;
  - only the host's plugin has it;
  - browsers can never read it (`sessions.claude_session_id` is hidden by a column grant).
  - Accepted risk: anyone who finds the function URL can create junk sessions for made-up ids, but can't reach anyone's session. Keep the id out of anything viewers can read, such as a transcript path in `steps.detail` (#5, #21).
- **Browsers can't write to any table directly.** Every insert or update by a browser fails with a permission error (`42501`).

## How a teammate gets in (no login)

Realtime only shows a browser the rows its row-level security (RLS) allows, and RLS only knows the browser's Supabase user. So a link has to become a user that RLS can check:

1. The page signs the browser in anonymously: `supabase.auth.signInAnonymously()`. There's no form and nothing to type, and the browser gets its own user id.
2. The page calls `join_session(token, display_name)` with the token from its link. This records a row in `viewers`: this user may see this session.
3. RLS on every table checks for that row, and Realtime applies the same RLS, so the browser receives only what its link allows.

**Both kinds of link open the whole session** (Ali, Dec 8). The teammate decides with the session's context, can watch it live, and can steer the host's Claude for more context.

- **`/s/<token>`** opens the live session.
- **`/d/<token>`** opens one decision's brief. `join_session` returns that decision's id so the page knows which one to show.

**A session sent to someone opens only for them (#71, Ali, Dec 13).** Once a session's `/s/` link has a `sends` or `team_sends` row, only those people, the current members of those teams, and the host can use it (`link_open_to`), unless `links.open_to_anyone` is set.
- `viewer_name` checks it, so every RLS policy, Realtime, the presence policies and the browser functions follow: anyone else watching is cut off at once, and someone removed from the team too.
- `join_session` refuses anyone else with `TI401`, and `link_status(token)` says the same without writing anything.
- A send pushes `access` on `session:<id>` (public, a hint only): open pages call `join_session` again to tell a cut-off (`TI401`) from a stop (`P0002`).
- Another send adds people; `open_link` (the Edge Function's `start` with `open`) opens the link to anyone until sharing stops. A `/d/` link keeps the old rule.

**Revoking a link cuts off everyone who joined only through it.** Once the server sets `links.revoked_at`, nobody can join with that link. Everyone who joined only with it stops seeing the session at once, live updates included. Anyone who also joined through another live link keeps access. So **stopping sharing means revoking every link for the session** (#4).

**Anonymous sign-ins must be on:**

- **Locally:** `enable_anonymous_sign_ins = true` in `supabase/config.toml`. Restart the stack after changing it (`supabase stop`, then `supabase start`); `supabase db reset` doesn't reload auth settings.
- **Hosted project:** Authentication → Sign In / Providers → "Allow anonymous sign-ins".
- **Rate limit:** Supabase limits anonymous sign-ins per IP address (30 an hour locally; `[auth.rate_limit] anonymous_users`). It's 300 an hour on the hosted project (#32, Dec 10), since a room on one Wi-Fi network shares an IP.
- **CAPTCHA stays off** on the hosted project (Authentication → Attack Protection). The page sends no CAPTCHA token, so turning it on would break every link. Adding it is a web change (#32's plan, "Out of scope").

## Accounts (#59): optional, with an email code

Links still work with no account. An account only lets someone be the same person across browsers and sessions (the dashboard, #60; teams and asks by name, #84). Plan: `docs/plans/2026-12-10-59-accounts.md`; the page's side is `web/src/lib/account.ts`.

1. **The page sends an email** with Supabase Auth's `signInWithOtp`: a 6-digit code and a link (`supabase/templates/sign_in.html`, for both a new email's "confirm signup" and a known one's "magic link"). Before that, an anonymous browser calls `begin_account_move()` and keeps the one-time ticket it returns (10 minutes) in `localStorage`.
2. **The person types the code** (`verifyOtp`), in the same tab, so the browser that joined the sessions is the one that signs in. The link also works, on the device that opens it. A new email makes a new user; a known one signs in to its account.
3. **The page calls `finish_account_move(ticket)`.** It moves the anonymous user's `viewers` rows (and `decisions.answered_by_user`, `steers.author_user`) to the account. Access then follows the account to any browser it signs in on, through the same `viewers` rows and links: `can_view_session` doesn't change, and stopping sharing cuts an account off like anyone else.

- **Not in place** (#59, Stage 1): `updateUser({ email })` on an anonymous user keeps its id, but on the local stack it attached the email with no email and no proof, and an email with an account already fails (`email_exists`). So every sign-in is a new session for the account, and the joins are moved.
- **Every account function refuses anonymous users** (`is_account()`: the JWT's `is_anonymous` is false, and in `auth.users` the user isn't anonymous and has a confirmed email). Anyone with a link holds the `authenticated` role, so a grant alone isn't enough.
- **Email confirmations are on,** locally (`enable_confirmations`) and hosted ("Confirm email"). Off, an anonymous user could attach anyone's email with `updateUser` and stop being anonymous without proving it; the audit reproduced that on the local stack (#59, round 5). Signing in with an emailed code confirms the email itself.
- **The email** stays in `auth.users`: no other user can read it, and it's never a display name.
- **Local:** `supabase/config.toml` sets `site_url` to the dev server, 100 emails an hour, and the template; read the emails at Mailpit (`supabase status`: `MAILPIT_URL`). `node supabase/tests/account-check.mjs` checks the whole flow with real emails.
- **Hosted:** custom SMTP (the built-in sender reaches only the Supabase organization's members, at 2 emails an hour), the Site URL and redirect URLs, and both templates (`CLAUDE.md`, "Deploying").

### Linking Claude Code to an account (#59)

From the terminal, like `gh auth login`:

1. **The host types `/tap-in:connect`.** The plugin makes a device key (32 random bytes, base64url) and sends it with the Edge Function's `link_start`. The server stores only its SHA-256 hash, as a pending `device_links` row with a URL token and a short code (`XXXX-XXXX`), for 10 minutes (`start_device_link`). The plugin keeps the key in `~/.claude/tap-in/device.json` (0600) once the server took it. The host's terminal shows `<web>/connect/<token>` and the code; Claude never sees either.
2. **The host opens the link, signs in, checks the code and approves** (`device_link_info`, then `approve_device_link`): the key becomes one of the account's `devices`.
3. **Each `start` sends the key.** The function finds its account (`device_account`), and `start_sharing` records the session's host: `sessions.host_user`, `host_name` from the account's name, and a `viewers` row for the host's account on the `/s/` link. So the host's account gets in the way everyone does, and a stop cuts it off too. The plugin tells the host "sharing this session as <name>", so a laptop linked to the wrong account shows at once.

- Claude's `session_id` is still the proof of which session it is. The key only says whose it is, and is sent only with `start`, `link_start` and `link_claim`.
- An unknown, pending or disconnected key shares as before, with no host.
- Running `/tap-in:connect` again replaces the laptop's key: until the new link is approved, sessions aren't tied to the account.

**Or from the web** (Stage 5): the signed-in Settings page's "Connect Claude Code" makes a one-time code tied to the account (`create_device_code`, 10 minutes; a new one replaces the account's earlier one). The host types `/tap-in:connect <code>`. The plugin makes its key and sends it with the code (`link_claim`), and `claim_device_code` makes the key one of the code's account's `devices` and spends the code. The host's terminal names the account and its email, since a code someone else made would link the laptop to their account; Claude is told neither. The page polls the account's devices while the code is shown, and says when it's connected.

## Tables

All are in `public`, with RLS on. Timestamps are `timestamptz`. The migration has every check constraint. Types for the web app are in `web/src/lib/database.types.ts`; regenerate them with `npm run db:types`.

### `sessions`: one row per shared Claude Code session

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `claude_session_id` | the hooks' `session_id`; unique. **Hidden from browsers** by a column grant. |
| `title`, `host_name`, `project` | optional. `project` is the folder name only, never the full path. `host_name` is set from the host's account name when their Claude Code is linked (#59). |
| `host_user` | #59. The host's account, when their Claude Code is linked. **Hidden from browsers** by the column grant, like `claude_session_id`. |
| `status` | `live` or `ended` |
| `created_at`, `ended_at` | |
| `skills` | #78. The project's skills a viewer may ask Claude to run: `[{name, description}]`, at most 30, names unique and shaped like Claude Code's (`^[a-z0-9][a-z0-9-]{0,63}$`), descriptions up to 300 characters (`valid_skills`). Only the project's own `.claude/skills/` that Claude may invoke, sent by the plugin when sharing starts, redacted. `[]` by default. |
| `viewers_answer_prompts`, `viewers_answer_questions`, `viewers_send_notes` | #71. What viewers may do, from the host account's `viewer_permissions` (all `true` with no host or no row): copied by `start_sharing` and, for live sessions, by a trigger when the host changes them. Readable by viewers, so the page shows what's off and Realtime carries a change. |

### `viewer_permissions`: what viewers may do, per host account (#71)

One row per account (`user_id`, `answer_prompts`, `answer_questions`, `send_notes`, `updated_at`), written only by `set_viewer_permissions`; an account reads its own. No row means everything on. Deleted with the account.

### `notification_settings`: which desktop notifications an account gets (#121)

One row per account (`user_id`, `sessions_to_me`, `sessions_to_team`, `briefs_to_me`, `briefs_to_team`, `invites`, `updated_at`), written only by `set_notification_settings`; an account reads its own. Deleted with the account. Plan: `docs/plans/2026-12-13-121-notifications.md`.
- **No row means the defaults** (Ali, Dec 13): sent to you by name on, sent to your team off, team invites on. Briefs in sessions you joined count as "for you".
- **Read by the page, not the server:** while a Tap In tab is open, the page notifies from the inbox hint (Realtime, below) and filters by these switches. The browser's own notification permission stays per browser.

### `plugin_settings`: Claude Code settings, per host account (#117)

One row per account (`user_id`, `files_off`, `wake_off`, `ask_every_brief`, `gated_default`, `gated_extra text[]`, `updated_at`), written only by `set_plugin_settings`; an account reads its own. No row means nothing made stricter. The hook function's `start` reads a linked host's row with the secret key and returns it as `settings`; the plugin keeps it with the share, and the stricter of it and Claude Code's own setting wins. Never copied onto `sessions`, so viewers never read it; they see only a matched extra command, on its approval card, as with `gated_commands`. Deleted with the account.

Browsers must name the columns they want, for example `select('id, title, host_name, project, status, created_at, ended_at, skills')`. `select('*')` fails, because it includes the hidden column. The generated types still list `claude_session_id`, because they describe the table rather than the browser's view of it.

### `steps`: the live timeline

| Column | Notes |
| --- | --- |
| `id` | bigint identity; also the display order |
| `session_id` | |
| `kind` | `prompt` (host), `tool`, `reply` (Claude's final reply for a turn, from Stop, #6), `notice` (e.g. "A background task finished", for Claude Code's own `<task-notification>` prompts) or `sharing` (#79: "The host started sharing", "The host stopped sharing" or "Sharing ended: no activity for an hour", written by `start_sharing` and `stop_sharing` themselves, never from the laptop) |
| `tool_use_id` | unique per session. PreToolUse inserts a tool step as `running`; PostToolUse updates the same row. |
| `tool_name`, `agent_id` | `agent_id` is set inside subagents |
| `summary` | the plain line, e.g. "Reading `src/signup.tsx`", "Running `npm test`", or a prompt's or reply's first line (1–500 characters). Built and redacted on the laptop. |
| `detail` | a short result ("3 lines", "Failed (exit 1)", "Didn't finish", or a Write's or Edit's lines added and removed, "+24 −6", #57) |
| `content` | #6. The text, redacted on the laptop: the host's prompt, a Bash command's output, a failed tool's error text, or Claude's reply. Line breaks kept; up to 10,000 characters (the plugin sends at most 4,000, or 8,000 for a reply). Null for other steps. |
| `status` | `running`, `done` or `failed`, for tool steps. A step that never got its PostToolUse (denied or interrupted) is closed as `failed`, "Didn't finish". |
| `prompt_id` | Claude Code's id for the turn (#5). A random id, not a secret. |
| `started_at`, `finished_at`, `duration_ms` | |

### `files` and `file_texts`: a shared session's file changes (#100)

For each Write and Edit while shared, the plugin sends the redacted diff and the whole file after the change (`plugin/scripts/files.mjs`), unless the host set `share_files` to `off`. Two tables, so the text never rides on Realtime: `files` is published (open pages hear about each change live), `file_texts` isn't (the page fetches it when a viewer opens the file). Up to 200 KB a change would fit under Realtime's 1,024 KB Postgres Changes cap, but it would ride every viewer's stream whether they open it or not, and an oversized row loses its long fields. Plan: `docs/plans/2026-12-11-100-file-panel.md`.

| `files` column | Notes |
| --- | --- |
| `id` | bigint identity |
| `session_id` | |
| `step_id` | the Write or Edit step it came from; unique (a retried request updates the same row) |
| `decision_id` | Stage 4: or the brief it was attached to (exactly one of the two is set); unique with `path` |
| `path` | relative to the project, redacted on the laptop (1–500 characters) |
| `created` | a new file: every line added |
| `too_big` | over 200 KB or 5,000 lines: hunks only, no whole file |
| `created_at` | |

| `file_texts` column | Notes |
| --- | --- |
| `file_id` | the `files` row |
| `session_id` | kept here too, for the policy and for deleting at a stop |
| `hunks` | Null for a brief's file (nothing changed). Otherwise Claude Code's `structuredPatch` (`[{oldStart, oldLines, newStart, newLines, lines}]`, 3 lines of context, each line starting `" "`, `"+"`, `"-"` or `"\"`), every line rebuilt on the laptop from the redacted old and new texts, so the diff, the whole file and its line numbers agree. Null for a new file, or a Write whose patch didn't apply. Up to 300,000 characters as text (the plugin sends at most 200,000 as JSON). |
| `text` | the whole file after the change, redacted on the laptop, with the line endings Claude Code reports (`\n`). Up to 200,000 characters; null when `too_big`. |

- **What's never sent** (decided on the laptop): secret-named files (`.env*`, `*.pem`, `*.key`, `id_rsa*` and the like, and anything under `.ssh/`, `.aws/`, `.gnupg/`, `.docker/`, `.kube/`), gitignored files (and any file when `git check-ignore` can't say), files outside the project or reached through a symlink out of it, anything under `~/.claude/tap-in`, a change held for review (`staged`), binary files, a diff over 200,000 characters, and any file over 1,000,000 characters. NotebookEdit sends counts only.
- **A brief's files (Stage 4):** `ask_teammate` attaches the current text of up to 5 project files its `affects` names, read from disk on the laptop with the same rules (`briefFiles`), as `files` rows of the decision with text and no hunks.
- **Access:** readable like `steps` (`can_view_session`); written only by `record_file` and `record_brief_files`.
- **Deleted when sharing stops** (Ali, Dec 11): `stop_sharing` (and so the idle end, #43) deletes the session's `file_texts`. The `files` rows and the steps' counts stay, so a later re-share shows those edits with counts only. `file_texts` isn't published, so the deletes send no Realtime events.

### `decisions`: one row per decision brief, per permission prompt (#16), or per question Claude asks (#17)

| Column | Notes |
| --- | --- |
| `id` | uuid |
| `kind` | #16. `choice` (a decision brief, the default) or `approval` (a permission prompt the host got while sharing, shown on the page so a viewer can answer it; see "Approvals" below). #17: `question` (one of Claude's `AskUserQuestion` questions; see "Questions" below). |
| `session_id` | required. `ask_teammate` (#8) has to find its session when it creates the decision. |
| `tool_use_id` | the `ask_teammate` call's id, or for an approval the prompted call's id; unique. Null for a question. |
| `call_id`, `part` | #17, questions only (and required for them). The `AskUserQuestion` call's id, and the question's place in it (0–3). Unique together: a call has up to four questions. |
| `multi_select` | #17. Whether a question takes more than one option. False for the other kinds. |
| `source` | `claude` (`ask_teammate`) or `host` (`/ask-teammate`: an `ask_teammate` call in the host's command turn, marked by the plugin's hooks, #11) |
| `role`, `assignee` | who it's for ("designer", "Maya"), as Claude or the host's words suggest; both optional. Nobody is sent the brief (the host passes its link on), so the page doesn't show them (#88) |
| `question` | the ask, in one line |
| `options` | JSON array of `{label, tradeoff}`, at most 5. Every option needs a string `label` of 1–200 characters (the most `answer` holds), checked by `valid_options()`. Empty for a plain approve or reject. |
| `recommendation`, `recommendation_reason` | Claude's pick and why |
| `brief` | JSON object for the rest of the brief (shape below) |
| `blocking` | is Claude waiting on this? Drives the status line. |
| `status` | `open`, `answered`, `provisional`, `escalated` or `cancelled` |
| `deadline`, `fallback` | #19. `fallback` is `recommend` or `escalate`. |
| `answer`, `note` | an option's label, or `approve` / `reject`, plus an optional note. `approve` and `reject` are accepted even when there are options; there, `approve` means "go with Claude's recommendation". For a question, its picks joined with ", " (up to 1,100 characters). |
| `picks` | #17, questions only. The chosen labels, a viewer's or the host's, 1–5 of the question's options. Null when the host typed their own answer in the terminal, which is never stored. |
| `answered_by`, `answered_by_user`, `answered_at` | display name, browser user id, time |
| `delivered_at` | when the hook acknowledged returning the answer to Claude (#10); null means not yet |
| `claim_id`, `claimed_at` | #10. The claim that holds the answer for delivery, and when it was made; the lease runs 60 s. Cleared by `answer_decision`. |
| `closed_reason` | #16, approvals and (#17) questions. How one closed without a viewer's answer: `timeout` (nobody on the page answered in time; the prompt is the host's) or `terminal` (the host answered in their terminal: for an approval, `answered`/`approve` if the call ran, `cancelled` for a no or Esc; for a question, `answered` with the host's picks, or `cancelled` for Esc). Null otherwise. |

**`brief` shape** (display only; the page renders it):

```json
{
  "why_you": "You own the data model.",
  "affects": ["db/schema.sql", "api/users.ts"],
  "undo": "easy",
  "context": {
    "goal": "Add sign-up",
    "decisions_so_far": [{"what": "Use email and password", "by": "Ali"}],
    "constraints": ["Ship by Friday"]
  },
  "evidence": [{"title": "Proposed table", "body": "create table users (...)"}],
  "host_note": "designer: one page or a wizard? Kerry, mobile drop-off was bad last time."
}
```

`undo` is `easy` or `hard`. `does` (#80) is an approval's Bash command in Claude's words (see "Approvals" below), or (#100, Stage 7) a brief's "what saying yes does", which `ask_teammate` takes on any brief and asks for on approve-or-reject ones (up to 2,000 characters, refused, not cut, over that). `why` (#105) is why Claude runs an approval's Bash command now, from the end of Claude's description (see "Approvals" below), shown as "Why" above the rest; approvals only (Ali, Dec 12): `ask_teammate` has no `why`. It's distinct from `why_you` (why this person is asked). `context` (#100, Stage 7) is also the context Claude keeps with its `set_context` tool, attached to a brief that has none of its own and to each of Claude's questions (never to approvals); same shape and limits. `host_note` (#11) is the host's own words from `/ask-teammate`, not Claude's: the decision panel shows it as a speech bubble marked "From <host>" (#50). The issues that fill each field (#8, #20, #21) may add keys; record them here when they do. The decision panel (#9, #50) shows each field only if it has this type, and ignores unknown keys; a `context` written as plain text shows as a paragraph.

**What `ask_teammate` (#8) puts in a decision.** It sends only these fields, redacted on the laptop, and refuses a brief over these limits rather than cutting it (the table has no limits inside `brief`; the Edge Function refuses one over 40,000 characters of JSON):

- `question`: up to 500 characters;
- `role` and `assignee`: up to 100 each;
- `options`: up to 5, each a unique `label` (up to 200) and an optional `tradeoff` (up to 500);
- `recommendation`: one of the labels when there are options;
- `recommendation_reason`: up to 2,000;
- `brief.why_you`: up to 500;
- `brief.affects`: up to 20 items of 200;
- `brief.undo`;
- `brief.context.goal`: up to 500;
- `brief.context.decisions_so_far`: up to 10 items (`what` up to 300, `by` up to 100);
- `brief.context.constraints`: up to 10 items of 300;
- `brief.evidence`: up to 5 items (`title` up to 200, `body` up to 2,000);
- `brief.does`: up to 2,000 (#100, Stage 7).

Empty fields are left out.

**`/ask-teammate` (#11) adds two things,** taken from the plugin's hooks, never from Claude's arguments (an argument with either name is dropped like any field outside the schema):

- `source = 'host'` when the call is in the host's `/tap-in:ask-teammate` turn (same `prompt_id`);
- `brief.host_note`: the host's words after the command, exactly as typed (trimmed at the ends), redacted, then **cut** to 280 characters with `…`. Cut, not refused: it's the host's text, so Claude couldn't fix it. The host is told when they type a longer one.

**Approvals (#16).** While a session is shared, the plugin's PermissionRequest hook puts each permission prompt the host gets on the page as an `approval` (`create_approval`), and waits for a viewer's answer (`approval_result`), while the host can still answer it in their terminal.
- No options, so only `approve` and `reject` answer it; `blocking = true`; `deadline` is when the hook stops waiting (3 minutes). Past it, `answer_decision` refuses it, even if the hook died.
- `question` is "Run `<command>`?" or the step's summary; `brief` holds `why_you`, `undo` (`hard` for Tap In's list) and, for Bash, the whole command as one `evidence` item (up to 2,000 characters) and `does` (#80): Claude's own description of the command, on one line, up to 2,000 characters, which the panel shows as "What it does": the first 300 characters, then a "…" that shows the rest (Ali, Dec 11). Both are redacted on the laptop. While shared, Claude is asked once per share (#107) to make that description say what the command changes (naming what it deletes or overwrites) and whether that can be undone, then "Why:" and the reason as a full sentence, left out when the only reason is that the host asked (#112), so `why` is often absent. #105: the plugin redacts the whole description, then splits it at its last `Why:` (`splitWhy`): the part before is `does`, the part after is `why`, on one line, up to 500 characters, shown as "Why", first. With no `Why:`, it's all `does`, as before. #112: `why_you` is Tap In's own sentence (`whyAsked`): Tap In's hard-to-undo list and the match, else which of the host's settings asked (an `ask` rule, when the event has no `permission_suggestions`, or the permission mode). The panel shows it first in "Why", as "Why it’s asked" (with "Hard to undo" for `undo: "hard"`), then `why` as "Claude says"; approvals show no `why_you` line under the question and no Undo row.
- No `/d/` link: viewers see it through the session they joined.
- Its answer goes back only through the waiting hook, never through `claim_answers`.

**Questions (#17).** While a session is shared, the plugin's PermissionRequest hook puts each `AskUserQuestion` call on the page: one `question` per question, 1–4 per call (`create_questions`). It waits for viewers' answers (`question_result`), while the host can still answer in their terminal.
- `options` are the question's options, `{label, tradeoff}`, with Claude's description as the `tradeoff`; `brief.header` is its short header. All of it is redacted on the laptop.
- A viewer answers with `answer_question`: one option, or for `multi_select` one or more. `answer_decision` refuses a question.
- `blocking = true`; `deadline` is when the hook stops waiting (5 minutes, Ali, Dec 10). Past it, `answer_question` refuses it.
- No `/d/` link.
- **All or none:** the hook hands Claude every part's answer at once, only when every part has a viewer's answer. Claude Code drops questions left out of an answer, rather than asking the host (#17, Stage 1).
- Their answers go back only through the waiting hook, never through `claim_answers`.

### `steers`: notes from viewers to Claude

| Column | Notes |
| --- | --- |
| `id` | bigint identity |
| `session_id` | |
| `body` | 1–2,000 characters, trimmed; may be empty for a skill request (#78) |
| `skill` | #78. A project skill the viewer asked Claude to run, or null for a plain note. `send_steer` takes only one in the session's `skills`. |
| `author_name`, `author_user` | display name, browser user id |
| `created_at` | |
| `delivered_at` | when the hook acknowledged returning the steer to Claude (#14); null means not yet. While it's null, the page shows a clock and "waiting" beside the viewer's name (#87; it said "Sent to Claude" once set until then). |
| `claim_id`, `claimed_at` | #14. The claim that holds the steer for delivery, and when it was made; the lease runs 60 s. Shares its id with the answers claimed by the same event. |

### `profiles` and `account_moves`: accounts (#59)

- **`profiles`:** `user_id` (primary key), `display_name` (1–60 characters, trimmed), `created_at`, `updated_at`. An account reads only its own row; it's written only by `set_profile_name` and `finish_account_move`. The account's name is its name in every session it joins.
- **`account_moves`:** `ticket` (primary key; 128 random bits, 22 URL-safe characters), `anon_user`, `expires_at` (10 minutes). Server only: no browser can read it.

### `agreements`: agreeing to "What Tap In does" (#98)

- **Columns:** `user_id` (primary key), `terms_version` (a whole number, 1 or more), `agreed_at` (when the stored version was first agreed to). An account reads only its own row; it's written only by `agree_to_terms`.
- **Why a table of its own** (Ali, Dec 11), not columns on `profiles`: an account can skip naming itself, so it may have no `profiles` row.
- **The page's version** lives in the web app (`web/src/lib/whatTapInDoes.ts`). The pages compare it with this one and ask again when theirs is newer. The server doesn't know the page's version: the row is the account's own claim that it agreed. It's informed consent, not a lock: the plugin is public, and nothing here stops anyone installing it.

### `devices` and `device_links`: linked Claude Code (#59)

- **`devices`:** `id`, `user_id`, `key_hash` (the SHA-256, hex, of the plugin's device key; unique), `platform` (`macos`, `linux`, `windows` or `other`), `created_at`, `last_used_at` (set by each `start`), `revoked_at` (disconnected). An account reads its own rows, every column but `key_hash`.
- **`device_links`:** pending links, 10 minutes each, server only. Columns: `token` (in the approve page's URL; 128 random bits), `code` (`XXXX-XXXX` from 32 unambiguous characters), `key_hash`, `user_id`, `platform`, `created_at`, `expires_at`, `used_at`.
  - Exactly one of `key_hash` and `user_id` is set while pending (a check): from the terminal, the laptop's key hash (the account comes on approval); from the web (Stage 5), the account (the key comes when it's claimed).
  - Pending web codes are unique.
  - The approve page takes only terminal links.
  - Rows expired over a day ago are cleared by the next `start_device_link`.

### `teams`, `team_members`, `team_invites` and `sends`: teams, and sending by name (#84)

Server-only tables: browsers read and write them only through the functions below. Plan: `docs/plans/2026-12-11-84-teams.md`.

- **`teams`:** `id`, `name` (1–60 characters, trimmed), `owner_id`, `created_at`.
  - The owner can remove members (Ali, Dec 11). That's the creator, then, if they leave, the longest-standing member.
  - The last member leaving deletes the team.
  - An owner's auth user can't be deleted while they own a team. Accounts can't be deleted yet.
- **`team_members`:** `team_id`, `user_id`, `role`, `joined_at`.
  - `role` (#84, Stage 6, Ali, Dec 11) is free text, 1–40 characters or none ("Designer", "Lead dev"), one per member per team. It's set by the member or the team's owner (`set_member_role`), and hosts can send by it from Claude Code, as by name.
  - Members see each other by their account's name (`profiles.display_name`, null if they never named themselves), never by email.
- **`team_invites`:** `token` (128 random bits, 22 URL-safe characters), `team_id`, `created_by`, `created_at`, `revoked_at`.
  - Invites are by link only (Ali, Dec 10: no invite emails). A team has one live invite at a time, readable by any member.
  - A reset (any member) revokes it and makes another.
  - The token is stored plain, like `links.token`, so a member can copy it again.
- **`team_invitations`** (#84, Stage 6, Ali, Dec 11: invites by email, reversing Dec 10's links-only):
  - **Columns:** `id`, `team_id`, `email` (lowercased), `role`, `invited_by`, `created_at`, `expires_at` (7 days), `accepted_at`, `declined_at`, `revoked_at`. One pending invite per address per team.
  - **Who sees it:** any member invites (`invite_to_team`), and members see the team's pending invites with the address typed (`team_invitations_for`). Only the account whose **confirmed** email matches sees one (`my_invitations`), then joins with its role (`accept_invitation`) or declines.
  - **What isn't shown:** expired, accepted, declined and cancelled invites. `invite_to_team` never says whether the address has an account.
  - **Email** (Stage 7): the team page calls the Edge Function `invite` (`supabase/functions/invite/`) with the user's JWT and `{team_id, email, role?}`.
    - It runs `invite_to_team` as that user, then `auth.admin.inviteUserByEmail` with `redirectTo` `<web>/sign-in?next=/`, and the team's and inviter's names as the email's data.
    - An address with an account gets no email (Supabase refuses it); its home page shows the invite.
    - The reply is `{invitation_id}` either way, so it never says whether an address has an account. Errors: `401` not an account, `404` no such team, `400` a bad address or role (or your own), `409` already on the team.
    - The email is the "Invite user" template (`supabase/templates/invite.html`), set by hand on hosted.
- **`team_sends`** (#84, Stage 9b, Ali, Dec 11): `id`, `team_id`, `sender`, `link_token`, `created_at`, one row per team and link.
  - Sending to a whole team: members see it on the team's page (`team_sends_for`) and on their dashboard (#60: `my_sessions` and `needs_me`, with `team_name`; before, `sent_to_me`), but not the sender.
  - It goes with the team and with the link.
  - `send_to_team` (server) needs the sender on the team.
- **`sends`:** `id`, `recipient`, `sender`, `team_id`, `link_token`, `created_at`.
  - A session's `/s/` link or a decision's `/d/` link sent to a teammate. Sending the same link again moves it up the recipient's list.
  - Access is still the link's. Being sent a link gives no access by itself: the recipient joins through it like anyone (`join_session`).
  - `sent_to_me` shows only items whose link is live in a live session. So a stop, or the idle end (#43), takes them away.

### `links` and `viewers`: access (never readable by browsers, except a browser's own `viewers` rows)

- **`links`:**
  - columns: `token` (primary key; 128 random bits, 22 URL-safe characters, generated by the database), `session_id`, `decision_id` (set for a `/d/` link), `created_at`, `revoked_at`, `open_to_anyone` (#71: set by `open_link`; a sent `/s/` link then opens for anyone again);
  - a decision link must point at a decision in the same session.
- **`viewers`:**
  - columns: `session_id`, `user_id`, `link_token` (a link they joined with), `display_name`, `joined_at`;
  - one row per browser per link. A browser keeps access while any of its links is live, so a teammate who opened both the session link and a decision link keeps watching if either one is revoked;
  - joining again with a name sets it on all the browser's rows for that session; joining again without one keeps the earlier name.

## Functions browsers call

Each runs with the owner's rights and checks the caller itself.

| Function | Does | Errors |
| --- | --- | --- |
| `join_session(p_token, p_display_name)` | joins the link's session and returns `{session_id, decision_id, is_host}` (#71: `is_host`, the caller is the session's host account); a blank name is the account's name (#59), else the browser's earlier name in that session, else "Guest" | `28000` not signed in; `P0002` invalid or revoked link; `TI401` (#71) the link was sent to people the caller isn't |
| `answer_decision(p_decision_id, p_answer, p_note)` | records the answer, note and who answered, sets `status = 'answered'`, and clears `delivered_at` and any claim (#10) so the answer reaches Claude. Works while the decision is `open`, `provisional` (overturning Claude's fallback, #19) or `escalated` (the backup answering), and for an approval only before its deadline (#16). Not for a question (#17). | `P0002` no such decision, or not a viewer (the same error either way); `P0001` the decision is closed, or an approval has timed out; `22023` not an option, `approve` or `reject`, or a question; `23514` note over 2,000 characters; `TI403` (#71) an approval, and the host turned off answering permission prompts (never for the host's own account) |
| `answer_question(p_decision_id, p_picks, p_note)` | #17. Answers one of Claude's questions: records the picks (trimmed), `answer` (them joined with ", "), the note and who answered, and sets `status = 'answered'`. Only while it's `open` and before its deadline. | `P0002` no such question, or not a viewer; `P0001` closed, or timed out; `22023` not a question, no picks, more than one for a single-choice question, the same option twice, or a pick that isn't one of its options; `23514` note over 2,000 characters; `TI403` (#71) the host turned off answering Claude's questions |
| `send_steer(p_session_id, p_body, p_skill)` | posts a trimmed steer as the viewer; with `p_skill` (#78), a request to run that project skill, whose note may be empty | `P0002` not a viewer; `23514` empty (without a skill), missing or over 2,000 characters; `22023` a skill not in the session's `skills`; `TI403` (#71) the host turned off notes |
| `begin_account_move()` | #59. For an anonymous browser about to sign in: a one-time ticket (10 minutes) for moving its joins to the account. A new ticket replaces its earlier ones. | `28000` not signed in, or already an account |
| `finish_account_move(p_ticket)` | #59. As the account: spends the ticket, then moves its anonymous user's `viewers` rows (keeping the account's own), `answered_by_user` and `author_user` to the account. Gives the account a name from the browser's latest join if it had none (never "Guest"), then makes the account's name its name in every session. Returns `{moved, display_name}` (the name is null when the page should ask for one). | `28000` not an account; `P0002` unknown, used or expired ticket |
| `device_link_info(p_token)` | #59. For the approve page: a pending link's `code`, `platform` and `expires_at`. | `28000` not an account; `P0002` unknown, used or expired |
| `approve_device_link(p_token)` | #59. Links the pending key to the caller's account (a `devices` row) and spends the link. Returns `{device_id, platform}`. | `28000` not an account; `P0002` unknown, used or expired |
| `create_device_code()` | #59, Stage 5. A one-time code (10 minutes) for `/tap-in:connect <code>`, tied to the caller's account; replaces its earlier unused one. Returns `{code, expires_at}`. | `28000` not an account |
| `revoke_device(p_device_id)` | #59. Disconnects one of the caller's devices: its key stops working at once. | `28000` not an account; `P0002` not one of theirs |
| `agree_to_terms(p_version)` | #98. Records that the account agreed to that version of "What Tap In does". Keeps the highest version agreed (a stale tab can't lower it); `agreed_at` changes only when the version rises. Returns the stored `agreements` row. | `28000` not an account; `22023` no version, or below 1 |
| `create_team(p_name)` | #84. Makes a team: the caller is its owner and first member, and it gets an invite. Returns `{team_id, token}`. | `28000` not an account; `23514` blank or over 60 characters |
| `team_invite(p_team_id)` | #84. The team's live invite token, for any member to copy. | `28000`; `P0002` no such team, or not a member |
| `reset_team_invite(p_team_id)` | #84. Any member: revokes the live invite and returns a new token. | `28000`; `P0002` |
| `team_invite_info(p_token)` | #84. For the join page: `{team_id, team_name, owner_name, member_count, already_member}`. No member names before joining. | `28000`; `P0002` unknown or reset invite |
| `join_team(p_token)` | #84. Joins the invite's team, and returns its id. Joining again changes nothing. | `28000`; `P0002` unknown or reset invite |
| `leave_team(p_team_id)` | #84. Leaves a team. The last member leaving deletes it; the owner leaving passes ownership to the longest-standing member. | `28000`; `P0002` no such team, or not a member |
| `delete_team(p_team_id)` | #84 (Ali, Dec 11). The owner deletes the team, after a confirm on `/teams`: its members, invite link and email invites go with it; items already sent stay, with no team, until their links stop. | `28000`; `P0002` no such team, or not on it; `42501` not the owner |
| `remove_member(p_team_id, p_user_id)` | #84. The owner removes a member. | `28000`; `P0002` not on the team; `42501` not the owner; `22023` the owner themselves (leave instead) |
| `my_teams()` | #84. One row per member of each of the caller's teams: `team_id`, `team_name`, `team_created_at`, `user_id`, `display_name`, `role`, `joined_at`, `is_owner`, `is_me`. Names only, never emails. | `28000` |
| `set_member_role(p_team_id, p_user_id, p_role)` | #84. Sets a member's role (trimmed; blank clears it): the member's own, or anyone's for the owner. | `28000`; `P0002` no such member; `42501` someone else's, not the owner; `23514` over 40 characters |
| `invite_to_team(p_team_id, p_email, p_role)` | #84. Any member invites an address (lowercased), with an optional role; inviting it again while pending renews it. Returns the invite's id. | `28000`; `P0002` no such team; `22023` not an email, or your own; `23505` already on the team; `23514` a role over 40 |
| `team_invitations_for(p_team_id)` | #84. The team's pending invites, for its members: `invitation_id`, `email`, `role`, `invited_by_name`, `created_at`, `expires_at`. | `28000`; `P0002` |
| `cancel_invitation(p_invitation_id)` | #84. Any member cancels a pending invite. | `28000`; `P0002` |
| `my_invitations()` | #84. The caller's pending invites, to its confirmed email, for teams it isn't on: `invitation_id`, `team_id`, `team_name`, `role`, `invited_by_name`, `member_count`, `created_at`, `expires_at`. | `28000` |
| `accept_invitation(p_invitation_id)` / `decline_invitation(p_invitation_id)` | #84. Join with the invite's role (returns the team's id), or decline. Only the account the invite was sent to. | `28000`; `P0002` |
| `sent_to_me()` | #84. What teammates sent the caller, newest first: `send_id`, `kind` (`session` or `decision`), `token`, `session_id`, `decision_id`, `sender_name`, `project`, `question`, `team_name` (Stage 9b: set when it was sent to a whole team), `created_at`. Only links still live in a live session; one row per link, a send by name first; never the caller's own team sends. | `28000` |
| `my_sessions()` | #60. The dashboard's sessions: one row per **live** session the caller joined through a live link (its own hosted sessions included, #59) or was sent, by name or to one of its teams: `session_id`, `project`, `host_name`, `is_host` (`host_user` is the caller; the column itself stays hidden), `joined`, `token` and `link_kind` (`session` or `decision`: a live link to open it, the caller's own if it joined, else the one sent, an `/s/` before a `/d/`), `sender_name` and `team_name` (only for one sent and not yet opened), `started_at`, `last_active_at` (`session_last_seen`, the idle end's measure). Most recently active first. Nothing ended, no content. | `28000` not an account |
| `needs_me()` | #60. The dashboard's "Needs you": one row per **open decision brief** (`kind = 'choice'`, `status = 'open'`) in a live session the caller doesn't host, that was sent to it or its teams (live link), or is in a session it joined: `decision_id`, `session_id`, `question`, `project`, `host_name`, `token`, `link_kind`, `own_link` (the token is the brief's own `/d/` link; otherwise the page adds `?decision=<id>`), `sender_name` and `team_name` (only when sent and not opened through a link of the caller's own), `asked_at`. Oldest first. Never approvals or questions (Ali, Dec 12: they close within minutes and stay on the live page). | `28000` not an account |
| `team_sends_for(p_team_id)` | #84, Stage 9b. What was sent to the whole team, live only, newest first, for its members: `send_id`, `kind`, `token`, `sender_name`, `project`, `question`, `created_at`. | `28000`; `P0002` not on the team |
| `set_profile_name(p_name)` | #59. Sets the account's name (trimmed), and makes it the name on all its `viewers` rows. | `28000` not an account; `23514` blank or over 60 characters |
| `set_viewer_permissions(p_answer_prompts, p_answer_questions, p_send_notes)` | #71. Sets the account's three switches; the host's live sessions follow at once (a trigger). Returns the row. | `28000` not an account; `22023` a switch missing |
| `set_notification_settings(p_sessions_to_me, p_sessions_to_team, p_briefs_to_me, p_briefs_to_team, p_invites)` | #121. Sets the account's five notification switches. Returns the row. | `28000` not an account; `22023` a switch missing |
| `set_plugin_settings(p_files_off, p_wake_off, p_ask_every_brief, p_gated_default, p_gated_extra)` | #117. Sets the account's Claude Code settings; they reach a linked Claude Code at its next `start`. Extra commands are stored trimmed. Returns the row. | `28000` not an account; `22023` a setting missing, or extra commands over 20, over 80 characters, with a comma or control character, or repeated ignoring case |
| `link_status(p_token)` | #71. `ok`, `team-only` or `invalid`: may the caller use this link? Writes nothing, so the page can refuse before asking a name. | none |

## Server-only functions (#4, #5, #6, #8, #10, #14, #16, #17, #43, #100)

The Edge Function (or `pg_cron`) calls these with the secret key. Browsers can't: `execute` is revoked from `anon` and `authenticated`, and pgTAP checks it (`supabase/tests/database/collaborate.test.sql`, `steps.test.sql`, `decisions.test.sql`, `answers.test.sql`, `steers.test.sql`, `idle_sessions.test.sql`, `approvals.test.sql`, `questions.test.sql`, `files.test.sql`, `retention.test.sql`).

| Function | Does |
| --- | --- |
| `start_sharing(p_claude_session_id, p_project, p_skills, p_host_user)` | `/collaborate`. Returns `{session_id, token, reused}`. #71: also copies the host account's viewer switches onto the session (`sync_viewer_permissions`). `p_skills` (#78), when given, replaces the session's `skills`, also on a reused share; `22023` if `valid_skills` refuses it (the Edge Function then starts without it). #59: with `p_host_user` (the account behind the plugin's device key), it also sets `host_user` and `host_name` (the account's name) and adds a `viewers` row for the host's account on the `/s/` link, on all three paths below (migration `start_sharing_host`, which takes both). It locks the session row, so two calls at once can't make two links. **New session:** creates it, plus a session-wide link. **Live session with a live `/s/` link:** returns that link (`reused = true`), with no new rows. **Ended session:** makes it `live` again with a new link; the old links stay revoked. A new or revived session also gets a `sharing` step, "The host started sharing" (#79); a reused link gets none. `22023` for a blank id. |
| `open_link(p_token)` | #71. `/tap-in:collaborate anyone`: sets `open_to_anyone` on a live `/s/` link, which then opens for anyone until sharing stops. Returns true, or null for a `/d/` or revoked link. |
| `link_audience(p_token)` | #71. Who a `/s/` link is limited to, oldest send first: `{kind: 'team' | 'person', name}`; none when it's open to anyone or never sent. For the host's line only. |
| `record_step(p_claude_session_id, p_event, …, p_content)` | #5, #6. Records one hook event as a step, for a live session only; returns the step id or null. **UserPromptSubmit:** closes the main agent's running steps from earlier prompts, then adds a `prompt` (or `notice`) step, with the prompt in `content`. **PreToolUse:** adds a `running` step; a repeat or a late one changes nothing. **PostToolUse / PostToolUseFailure:** sets `done` or `failed` with the result, duration and `content`, even on a step closed as "Didn't finish", and adds the step if its PreToolUse was lost. **Stop:** closes the main agent's running steps; with `p_kind = 'reply'`, then adds Claude's reply after them. Subagent steps are never closed this way. `22023` when the event is missing what its step needs, or has the wrong kind. |
| `record_file(p_claude_session_id, p_tool_use_id, p_path, p_created, p_too_big, p_hunks, p_text)` | #100, the Edge Function's `file`. Stores a Write's or Edit's file change for its step (`files` and `file_texts`), or updates it when the same call is sent again. Returns the `files` id, or null when the session isn't live or has no Write, Edit or MultiEdit step for the call (nothing is stored). `22023` for neither text nor hunks, hunks that aren't a list of hunks (`valid_hunks`), or text with `p_too_big`; the tables' checks give `23514` (path, text and hunks lengths). |
| `record_brief_files(p_claude_session_id, p_decision_id, p_files)` | #100, Stage 4, the Edge Function's `ask`. Stores a brief's files (`p_files`: at most 5 `{path, text}`) as `files` rows of the decision, with their text, or updates them when the same call is sent again. Returns how many; 0 when the session isn't live. `22023` for a decision of another session or files that aren't such a list; the tables' checks give `23514`. |
| `start_device_link(p_key_hash, p_platform)` | #59, `link_start`. A pending link for the key's hash: returns `{token, code, expires_at}` (10 minutes). Clears links expired over a day ago. |
| `claim_device_code(p_code, p_key_hash, p_platform)` | #59, Stage 5, `link_claim`. Makes the key one of the pending web code's account's `devices` and spends the code (case and spaces ignored). Returns `{user_id, display_name, email}`, for the host's terminal only; no row for an unknown, used or expired code. `security definer`, to read the email. |
| `device_account(p_key_hash)` | #59, `start`. The account a key belongs to, if it's linked and not disconnected: `{user_id, display_name}`; sets `last_used_at`. |
| `account_teammates(p_user)` | #84, the Edge Function's `teammates`. The account's teammates across its teams, one row per teammate per team: `user_id`, `display_name`, `role`, `team_id`, `team_name`. Never the account itself; teammates with no name are left out, since they can't be matched by name. |
| `account_teams(p_user)` / `send_to_team(p_sender, p_team_id, p_link_token)` | #84, Stage 9b. The account's teams (`team_id`, `team_name`, `member_count`) for `teammates`; and a live link sent to a whole team (the sender must be on it), from `start` or `ask` with `team_id` and no `to`. |
| `send_to_teammate(p_sender, p_recipient, p_team_id, p_link_token)` | #84, `start` and `ask` with `to`. Sends a live link to a teammate: both must be on `p_team_id` at send time. Returns the send's id, or null if they don't share that team, the link isn't live, or it's the sender. Sending the same link again moves it to the top of their list. |
| `stop_sharing(p_claude_session_id, p_idle)` | `/tap-in:stop-sharing`, a session that ended (the host quit, cleared or switched away, #43) or was resumed, and `end_idle_sessions` (the only caller that sets `p_idle`). Revokes every live link of the session (`/s/` and `/d/`) and sets `status = 'ended'`. A live session it ends gets a `sharing` step (#79): "The host stopped sharing", or with `p_idle`, "Sharing ended: no activity for an hour". Open pages never receive it (their access goes in the same transaction), so they draw their own stop line; a later link to the shared-again session shows it. #100: it also deletes the session's `file_texts`. #101: the session and everything else in it are deleted 7 days later, by `delete_ended_sessions`. Returns how many links it revoked; `0` for an unknown or already stopped session. |
| `create_decision(p_claude_session_id, p_question, p_tool_use_id, p_source, p_role, p_assignee, p_options, p_recommendation, p_recommendation_reason, p_brief, p_blocking)` | #8, `ask_teammate`. Creates a decision and its `/d/` link in one call, for a **live** session only, and returns `{decision_id, token, reused}`; no row for an unknown or ended session (nothing is written). Everything after `p_question` has a default (`source` `claude`, no options, an empty brief, not blocking). **Idempotent on `p_tool_use_id`:** a repeat returns the same decision and its live `/d/` link (`reused = true`), or a new link if an earlier stop revoked it; a call id from another session gives `22023`. A null call id always makes a new decision; the plugin always sends one, including for the host's `/ask-teammate` (#11), which goes through `ask_teammate`. With options, a recommendation must be one of their labels (`22023`); the table's checks give `23514` (lengths, options' shape, brief not an object, unknown source). It takes a share lock on the session row, so a stop can't end the session between the check and the inserts. |
| `claim_answers(p_claude_session_id)` | #10. Leases the live session's `answered`, undelivered decisions of kind `choice` (approvals go back through their own hook, #16) that no claim holds (never claimed, or claimed over 60 s ago), at most 5 at a time, oldest answer first, under one new `claim_id`, and returns per decision: `claim_id`, `decision_id`, `question`, `answer`, `note`, `answered_by`, `recommendation`, `options` (the labels) and `repeat` (an earlier claim was never acknowledged). One statement that skips rows another claim has locked, so parallel hooks can't take the same answer. Nothing for an unknown or ended session. |
| `ack_answers(p_claude_session_id, p_claim_id)` | #10. Sets `delivered_at` on the session's answers that claim still holds; returns how many. An answer claimed again since belongs to the newer claim. Works after the session stopped. |
| `claim_steers(p_claude_session_id, p_claim_id)` | #14. Leases the live session's undelivered steers that no claim holds (never claimed, or claimed over 60 s ago), at most 3 at a time, oldest first, under the caller's `p_claim_id` (the Edge Function passes the same id it got from `claim_answers`, so one ack covers both). Returns per steer: `steer_id`, `body`, `author_name`, `created_at`, `repeat` and `skill` (#78). One statement that skips rows another claim has locked. Nothing for an unknown or ended session; `22023` for a null claim id. |
| `claim_delivery(p_claude_session_id)` | #107. The lease of answers and notes in one call: `claim_answers`, then `claim_steers` under the answers' claim id (or a new one), so one ack covers both. Returns `{answers, steers}` (each answer without its `claim_id`), plus `claim_id` when anything was claimed; nothing for a session that isn't live. A claim that fails is skipped, with a warning in the database log, and what's waiting comes at a later call. Used by `record_and_claim` and by the Edge Function's `listen`. |
| `record_and_claim(p_claude_session_id, p_event, …, p_content)` | #107, Stage 4. `record_step`, then `claim_delivery`, in one call and one transaction, for an event with `deliver`: one database round trip instead of three. Takes `record_step`'s parameters. Returns `{"live": false}` when the session isn't live; otherwise `{step}` merged with `claim_delivery`'s reply. `22023` as `record_step`. A failed claim never costs the step. `record_step`, `claim_answers` and `claim_steers` are unchanged. |
| `ack_steers(p_claude_session_id, p_claim_id)` | #14. Sets `delivered_at` on the session's steers that claim still holds; returns how many. Works after the session stopped. |
| `create_approval(p_claude_session_id, p_tool_use_id, p_question, p_brief, p_wait)` | #16. Puts a permission prompt on the page: an open, blocking `approval` with no options and `deadline = now() + p_wait`, for a **live** session only (no row otherwise, nothing written). Returns `{decision_id, reused}`. Idempotent on the call id (required); one from another session gives `22023`, as does a wait outside 10 seconds to 10 minutes. No link. Takes a share lock on the session row, like `create_decision`. |
| `approval_result(p_claude_session_id, p_tool_use_id, p_close, p_duration_ms)` | #16. Returns the live session's approval for that call: `status`, `answer`, `note`, `answered_by`, `closed_reason`; no row for an unknown call or a session that isn't live. `p_close` closes it first: `timeout` (still open: `cancelled`, `timeout`), `ran` (the host approved in the terminal: `answered`, `approve`, `terminal`) or `stopped` (the host said no or pressed Esc: `cancelled`, `terminal`); `ran` and `stopped` also apply after a time-out, and `ran` with `p_duration_ms` (how long the call ran) also applies over a viewer's answer given after the call started: the host's Yes came first, so that answer changed nothing; and `ran` overrides a viewer's deny whatever its timing, since a call that ran wasn't denied (#16, audit). Otherwise a close never overrides a viewer's answer, and each is one `UPDATE` that Postgres re-checks after a row lock, so a viewer's answer that commits first is returned and a later one is refused. Returning a viewer's answer sets `delivered_at`. `22023` for another `p_close`. |
| `create_questions(p_claude_session_id, p_call_id, p_questions, p_wait)` | #17. Puts one `AskUserQuestion` call on the page: an open, blocking `question` per question, with `call_id`, `part`, its options, `multi_select`, its `brief` and `deadline = now() + p_wait`, for a **live** session only (no rows otherwise, nothing written). `p_questions` is 1–4 objects `{question, options: [{label, tradeoff?}], multi_select?, brief?}`, with 2–5 options of different labels each. Returns `{decision_id, part, reused}` per question. Idempotent on the call id (required); one from another session gives `22023`, as do bad questions and a wait outside 10 seconds to 10 minutes; the table's checks give `23514` (lengths, a label over 200). No link. Takes a share lock on the session row. |
| `question_result(p_claude_session_id, p_call_id, p_close, p_picks)` | #17. Returns the live session's questions for that call, one row per part: `decision_id`, `part`, `status`, `answer`, `picks`, `note`, `answered_by`, `closed_reason`; no rows for an unknown call or a session that isn't live. `p_close` closes them first: `timeout` (the parts still open: `cancelled`, `timeout`), `terminal` (the host answered in the terminal and Claude got their answer: every part `answered`, `terminal`, viewers' answers included; `p_picks` is the host's labels per part, kept only where they're all the part's options) or `stopped` (the host pressed Esc: every undelivered part `cancelled`, `terminal`, viewers' answers included). A host's `terminal` close is never changed again. Once every part has a viewer's answer, they're all marked delivered. `22023` for another `p_close`. |
| `session_last_seen(p_session_id)` | #43. When the host's plugin last wrote anything for the session: the latest of the session's `created_at`, its links' `created_at` (a new link when it's shared again), its steps' `started_at` and `finished_at`, and its decisions' `created_at`. Worked out rather than stored, so no event writes the `sessions` row (that would send every viewer a Realtime update per step). A teammate's answer or steer doesn't count. |
| `end_idle_sessions(p_idle)` | #43. For a host who vanished without a SessionEnd hook (a crash, `kill -9`). Ends every `live` session whose `session_last_seen` is older than `p_idle`, through `stop_sharing` with `p_idle` (links revoked, `ended`, so the #13 trigger tells open pages; its step says why, #79). Each session is locked (`skip locked`) and checked again first, so an event arriving meanwhile keeps it live; running it twice is safe. Returns how many it ended; `22023` for an interval under a minute. **`pg_cron` runs it every 5 minutes with 60 minutes** (job `end-idle-sessions`, Ali, Dec 9), so a vanished host's links close within about 65 minutes. |
| `delete_ended_sessions(p_after)` | #101. Deletes every `ended` session whose `ended_at` (the last stop: a re-share clears it, #79) is older than `p_after`, and everything in it by cascade: `steps`, `decisions`, `steers`, `links`, `viewers`, `files`, `file_texts`, and through `links`, `sends` and `team_sends`. One statement: a session `start_sharing` revives meanwhile is re-checked and skipped. Sharing a deleted session again makes a new row. Answers and steers still waiting for a re-share (#43) go with it. Returns how many sessions it deleted; `22023` for null or under a day. **`pg_cron` runs it daily at 04:00 UTC with 7 days** (job `delete-ended-sessions`, Ali, Dec 12). The 7 days are set only in that call (migration `20261212203342_delete_ended_sessions.sql`). |
| `broadcast_session_ended()` | #13. A trigger, not called directly: when a session's status turns `ended`, sends `ended` on the public Broadcast topic `session:<id>` (see Realtime). |

**Ending a session needs no extra check in `send_steer` or `answer_decision`** (#3's carry-over). Stopping revokes every link, and both functions need a live link, so viewers can no longer steer or answer.

**The Edge Function's actions** (POST, JSON body):

- `start`: `{action, session_id, project, device_key?}` returns `{url, reused}`. The URL is `TAP_IN_WEB_URL` (default `http://localhost:5173`) plus `/s/<token>`. #59: with a linked `device_key`, the session records its host and the reply adds `linked: true` and `host_name` (the account's name, or null); an unknown or malformed key shares as before.
- `teammates` (#84): `{action, device_key}`, with no session id, returns `{linked: true, teammates: [{user_id, name, role, team_id, team}], teams: [{team_id, name, members}]}` through `device_account` and `account_teammates`, or `{linked: false, teammates: []}` for a key that isn't linked. The plugin matches the host's typed name against the list on the laptop, so nothing typed is sent. A missing or malformed key gets `400`.
- `start` and `ask` with `to` and `team_id` (#84): the teammate the host named and the team they were matched on. After the share or the decision is made, the function calls `send_to_teammate` with the device key's account as the sender. The reply adds `sent: true` or `false`. A failed send never undoes the share or the brief. `ask` takes `to` only with `source: "host"`, plus `device_key`. A malformed `to` or `team_id` gets `400`.
- `link_claim` (#59, Stage 5): `{action, code, device_key, platform?}`, with no session id, returns `{linked: true, host_name, email}` through `claim_device_code`, or `404 {"error": "unknown code"}` for an unknown, used or expired code. A malformed code, key or platform gets `400`.
- `link_start` (#59): `{action, device_key, platform?}`, with no session id, returns `{url, code, expires_at}` through `start_device_link`, where `url` is `TAP_IN_WEB_URL` plus `/connect/<token>`. Stores only the key's SHA-256. A malformed key or platform gets `400`.
- `stop`: `{action, session_id}` returns `{links_revoked}`.
- `event`: `{action, session_id, hook_event_name, tool_use_id?, tool_name?, kind?, summary?, result?, content?, agent_id?, prompt_id?, duration_ms?, deliver?}` returns `{}`. It records the step through `record_step` (#5, #6); SessionStart makes no step. `kind` is `prompt` or `notice` on UserPromptSubmit and `reply` on Stop. Events for a session that isn't live are ignored, and get `{"live": false}` (#43): the plugin then drops its share and tells the host, e.g. after `end_idle_sessions` ended it. An event missing what its step needs, or with the wrong kind, gets `400`. The plugin redacts every field before sending (#6).
  - **`deliver: true` (#10, #14)** on UserPromptSubmit, PostToolUse, PostToolUseFailure or Stop, without `agent_id`, also runs `claim_answers`, then `claim_steers` under the same claim id (the answers' id, or a new one), all in one database call with the step (`record_and_claim`, #107). It returns `{claim_id, answers: [{decision_id, question, answer, note, answered_by, recommendation, options, repeat}], steers: [{steer_id, body, author_name, created_at, repeat}]}`, or `{}` when both are empty. If a claim fails, the step is still recorded and that claim hands out nothing (its rows come at a later hook): before #107, a failing `claim_steers` still let the answers go out, and a failing `claim_answers` was a `500`. A subagent's event never claims: its context goes to the subagent, not the main agent (#10, Stage 1).
- `start`'s `skills` (#78): the project's skills viewers may pick, `[{name, description}]`, redacted on the laptop. A list the database refuses is dropped, and sharing starts without it.
- `file` (#100): `{action, session_id, tool_use_id, path, created, too_big, hunks, text}` returns `{file}` (the `files` id, or null when the session isn't live or has no step for the call) through `record_file`. The plugin sends it beside a Write's or Edit's PostToolUse step, as its own request, so a failed upload never loses the step; a slow one can hold the hook's reply up to the upload's 5 s cap. A missing or malformed field, `text` over 200,000 characters, `hunks` over 200,000 characters as JSON, or anything `record_file` refuses gets `400`. Redacted on the laptop.
- `listen` (#78): `{action, session_id, wait_s?}`. The plugin's idle listener: a Stop hook that runs in the background while Claude is idle and wakes it when something comes. It returns `{"live": false}` when the session isn't live; otherwise the same claim as an event's `deliver` (`claim_delivery`, one database call per look since #107), or `{}` when there's nothing. It records no step, so polling never moves `session_last_seen` (#43). With `wait_s` (0–20, default 0) it looks again every second until something comes or the time is up; anything else gets `400`.
- `ack` (#10, #14): `{action, session_id, claim_id}` returns `{delivered, steers_delivered}`, through `ack_answers` and `ack_steers`. The hook sends it after printing a claim's answers and steers.
- `ask` (#8): `{action, session_id, question, tool_use_id?, source?, role?, assignee?, options?, recommendation?, recommendation_reason?, brief?, blocking?}` returns `{url, decision_id, reused}`, where `url` is `TAP_IN_WEB_URL` plus `/d/<token>`. It records the decision through `create_decision`. A session that isn't live gets `409 {"error": "not live"}`: the plugin starts sharing first (Ali, Dec 9). #100: `files`, up to 5 `{path, text}` (paths up to 500 characters, text up to 200,000), is stored with the decision through `record_brief_files`; a store that fails is logged and never undoes the brief. A field that's present but empty, the wrong type or too long gets `400`, never a silent drop; so does a `brief` over 40,000 characters as JSON, and anything `create_decision` refuses (`22023`, `23514`). The plugin redacts every field before sending.
- `gate` (#16): `{action, session_id, tool_use_id, question, brief?, wait_s?}` returns `{decision_id, reused}` through `create_approval` (`wait_s` 10–600, default 180), or `{"live": false}` when the session isn't live. A bad field, a `brief` over 40,000 characters as JSON, or anything `create_approval` refuses gets `400`.
- `gate_result` (#16): `{action, session_id, tool_use_id, close?, duration_ms?}` (`duration_ms` with `ran`) returns `{status, answer, note, answered_by, closed_reason}` through `approval_result`; `{"live": false}` when the session isn't live; `404` for an unknown call. `close` is `timeout`, `ran` or `stopped`.
- `question` (#17): `{action, session_id, tool_use_id, questions, wait_s?}` returns `{decisions: [{decision_id, part, reused}]}` through `create_questions` (`wait_s` 10–600, default 300), or `{"live": false}` when the session isn't live. A bad field, more than four questions, over 80,000 characters as JSON (40,000 before #100, Stage 7: each question now carries the context Claude keeps), or anything `create_questions` refuses gets `400`.
- `question_result` (#17): `{action, session_id, tool_use_id, close?, picks?}` (`picks` with `terminal`) returns `{parts: [...]}` through `question_result`; `{"live": false}` when the session isn't live; `404` for an unknown call. `close` is `timeout`, `terminal` or `stopped`.
- `project` is cut down to the folder name.
- Bad input gets `400 {"error": "bad request"}`.
- Logs hold row ids, event names and counts only, never the token, Claude's session id, a device key or code, or content.

## Delivering answers: a lease, then an acknowledgement (#10)

Ali chose this on Dec 9 so that no answer is lost; a rare duplicate is labelled.

1. **The hook asks** for pending answers with `deliver: true` on an event whose context reaches Claude.
2. **`claim_answers` leases them**, at most 5 at a time, so the hook's text always fits under Claude Code's 10,000 characters (the rest come at the next hook). It's one `UPDATE … RETURNING` that skips rows another claim has locked. So two hooks at the same moment (parallel tool calls) can't take the same answer. Tested with two transactions: the second claim got nothing, at once.
3. **The hook prints them** as `additionalContext`, waits for the write, then sends `ack`. Only `ack_answers` sets `delivered_at`.
4. **A lost reply or ack** leaves the answer claimed but undelivered. After 60 s it's claimed again with `repeat = true`, and the hook tells Claude it may have had it already.

- `provisional` answers are left to #19.
- **Steers (#14) use the same lease,** under the same claim id (`claim_steers`, `ack_steers`), so one ack covers both. At most 3 steers a claim (up to 2,000 characters each), and the plugin fits answers and steers into one text under Claude Code's cap. The rest come at the next hook.

## Realtime

- **Watched tables:** `sessions`, `steps`, `decisions`, `steers` and (#100) `files` are in the `supabase_realtime` publication. `links`, `viewers` and `file_texts` are not.
- **What each browser receives:** every insert and update, filtered by the same RLS as reads. Join first, then subscribe; a later join or revoke takes effect on the same subscription.
- **Delete events skip RLS.** Supabase doesn't apply RLS to `DELETE` events, so every subscribed browser receives them, with or without a link (found by the #3 pre-PR audit).
  - They carry only the deleted row's primary key (`old = {"id": …}`), which grants nothing: both browser functions check the caller.
  - **Never set `replica identity full`** on these tables. That would put the whole old row into delete events, and send it to everyone.
  - **The daily deletion of ended sessions (#101)** deletes published rows. An unfiltered subscriber gets an id-only delete per row; the live page's subscription, filtered by `session_id` (`id` for `sessions`), gets none of another session's, since a delete carries no `session_id` (`realtime-check.mjs`, phase 4). The pages must still ignore delete events for ids they don't already hold, and the live page (#13) does.
- **Subscribe first, then load the rows, and reload on reconnect.** Don't rely on never missing an event.
  - Right after `supabase db reset`, the first subscriber to table changes received nothing (seen twice in #3), while every later subscriber was fine. It happened again in #13 with no reset: the first probe of the day got nothing at all.
  - The cause isn't known. Before a demo, open one throwaway subscription first, as `realtime-check.mjs` does.
- **The live page (#13)** subscribes with filters (`session_id=eq.<id>`, or `id=eq.<id>` on `sessions`); RLS still applies on top. It loads on every `SUBSCRIBED`, holds events that arrive during a load, and merges everything by id.
- **A stop reaches no table subscriber** (#13). `stop_sharing` revokes the links in the same transaction that sets `ended`, and Realtime checks RLS after the commit, so a viewer gets no event at all.
  - So the trigger `broadcast_session_ended` on `sessions` calls `realtime.send('{}', 'ended', 'session:<id>', false)` whenever a session's status turns `ended`, by any path.
  - The topic is public: no Realtime policies. Anyone who knows a session's id can hear that it ended (the payload is empty), and can also send `ended` on it. So the page only treats it as a hint: it reloads the session row, and only a missing row (links revoked) or `ended` means sharing stopped.
  - `realtime.send()` and `realtime.messages` are created by the Realtime service, not the database image. CI starts the database only, so there the trigger skips the send (it catches `undefined_function`; stopping still works) and pgTAP's message checks skip. `realtime-check.mjs` checks the push end to end.
- **The inbox hint (#60)** reaches the dashboard where RLS can't: a send to an account that hasn't joined the session (`sends` and `team_sends` are server-only and unpublished), and a sent brief that someone else answered.
  - Triggers (`hint_send` on `sends`, `hint_team_send` on `team_sends`, every member but the sender, and `hint_decision_closed` on `decisions` when a brief stops being `open`, to everyone its `/d/` link was sent to) call `notify_inbox`, which sends an empty `sent` Broadcast on the **private** topic `inbox:<user id>`. Without `realtime.send()` (CI) it does nothing, as #13's.
  - **Private, so only the account listens:** one policy on `realtime.messages`, "accounts receive their inbox hints", lets a signed-in, non-anonymous browser receive (`select`) Broadcast only on `inbox:<its own id>`. No `insert` policy: no browser can send on it. User ids aren't secret to teammates (`my_teams` returns them), so a public topic would show a teammate when someone is sent things.
  - **Two more hints (#121),** for desktop notifications: `hint_invitation` on `team_invitations` insert, to the account whose confirmed email it's for (none for an address with no account; inviting again updates the invite and hints nobody), and `hint_new_brief` on `decisions` insert of an open brief (`kind = 'choice'`), to every account that joined its live session through a live link, never the host's. Approvals and Claude's questions hint nobody. Both swallow their own errors, so a hint never breaks an invite or a brief.
  - The page treats it as a hint and reloads `my_sessions` and `needs_me`. It also reloads on `session:<id>` (#13) for each listed session, on changes to `sessions` and `decisions` (RLS-filtered), and when the tab comes back.
  - pgTAP (`dashboard.test.sql`, and #121's `notifications.test.sql`) checks the triggers and the policy; `realtime-check.mjs` checks the hint end to end.
- **Presence (#15)** uses Realtime Presence on a private channel, not a table.
  - **The topic is `presence:<session id>`,** separate from #13's channels. Each page tracks `{ name }` under its anonymous user id as the presence key, so one browser with several tabs counts once.
  - **Private, so only viewers get in.** Two policies on `realtime.messages` (migration `presence_access`) let a signed-in browser receive (`select`) and track (`insert`) presence on `presence:<uuid>` only when `can_view_session(<uuid>)` is true: the same rule as every table. Anyone else is refused at join, including a browser that knows the session id but has no live link. pgTAP (`presence.test.sql`) and `realtime-check.mjs` check it.
  - **Presence must be on when the channel joins.** Realtime checks presence policies only if the join asks for presence, which supabase-js does when a `presence` listener is set before `subscribe()`. Without one, it checks Broadcast policies only, and the join is refused.
  - **A join is checked once.** Realtime caches the result until the browser sends a new token. A browser already in the channel keeps it after its link is revoked (seen in `realtime-check.mjs`), until its next token refresh, when Realtime re-checks and closes it. So the page leaves the channel when sharing stops.
  - **The dashboard listens without tracking (#60):** it joins each live session's channel with a presence listener (needed to join) and never calls `track()`, so it sees who's watching without counting as a watcher (`realtime-check.mjs`).
  - **The payload is the browser's own:** the page keys and dedupes by user id, leaves itself out, cuts names to 60 characters and renders them as text. Names are self-chosen, as everywhere else.
  - `realtime.messages` comes from Realtime's own migrations. With the pinned CLI, a database-only start (`supabase db start`, as in CI) has it too, so pgTAP checks the policies there. The migration still creates them only if the table exists.

## Who uses what

| Issue | Uses |
| --- | --- |
| #4 `/collaborate` | `start_sharing` (a `sessions` row and a session `links` row, then the `/s/<token>` link) and `stop_sharing` (revokes every link, ends the session) |
| #5 log steps | `steps` through `record_step`: insert on PreToolUse, final state on PostToolUse or PostToolUseFailure by `tool_use_id`, stuck steps closed at Stop and the next prompt |
| #8 `ask_teammate` | `create_decision`, through the Edge Function's `ask` action: a `decisions` row (brief fields, `tool_use_id`) plus a decision `links` row for `/d/<token>`. Starts sharing first with `start_sharing` if the session isn't shared (Ali, Dec 9). |
| #9 brief (#50: the decision panel) | `join_session` with the decision token (its `decision_id` picks the decision the panel opens on), then #13's connection: Realtime and loads of the whole session, so the brief's status updates live. Reads `brief` and `options` tolerantly (`web/src/lib/brief.ts`). |
| #10 one-tap answer | `answer_decision` from the decision panel; `claim_answers` and `ack_answers` through the Edge Function's `event` (with `deliver`) and `ack` |
| #11 `/ask-teammate` | The same `ask` action as #8, with `source: "host"` and `brief.host_note`; no new table, column or function |
| #13 live page | `join_session` with the session token and the viewer's name; Realtime on `sessions`, `steps`, `decisions` and `steers`, and the `session:<id>` Broadcast topic for stops |
| #14 steer box | `send_steer` from the note bar; `claim_steers` and `ack_steers` through the Edge Function's `event` (with `deliver`) and `ack`, under the answers' claim id (a lease, then one ack, as #10) |
| #15 presence | Realtime Presence on the private channel `presence:<session id>`, guarded by two policies on `realtime.messages` (`can_view_session`); no table |
| #16 synced prompts | `create_approval` and `approval_result` through the Edge Function's `gate` and `gate_result`: an `approval` decision per prompt, answered from the decision panel with `answer_decision` |
| #19 deadlines | `deadline`, `fallback`, the `provisional` and `escalated` statuses, and overturning through `answer_decision` |
| #78 wake an idle Claude | the same claims through the Edge Function's `listen` (the plugin's idle listener) and `ack`; no step recorded |
| #84 teams and sending by name | the team tables through the browser functions above; `account_teammates` and `send_to_teammate` through the Edge Function's `teammates`, `start` and `ask` |
| #100 file panel | `files` and `file_texts` through `record_file` (the Edge Function's `file`) and `record_brief_files` (its `ask`); the page loads `files` with the session, hears new ones through Realtime, and fetches a file's `file_texts` when it's opened; `stop_sharing` deletes the texts |
| #60 dashboard | `my_sessions` and `needs_me`; Realtime on `sessions`, `decisions` and `steps` (unfiltered, RLS applies), the private `inbox:<user id>` hint, #13's `session:<id>` topics, and listen-only presence on each live session |
| #98 onboarding | `agreements` through `agree_to_terms` (the Agree step, on `/welcome` and `/settings`); `create_device_code` and `devices` (#59) for the Connect step |
| #117 Claude Code settings | `plugin_settings` through `set_plugin_settings` (the Settings page), read by the Edge Function's `start` for a linked host |
| #121 desktop notifications | `notification_settings` through `set_notification_settings` (the Settings page); `my_sessions`, `needs_me` and `my_invitations`, reloaded on the private `inbox:<user id>` hint, with #121's invite and new-brief hints |

Approvals (#16) are decisions of kind `approval`. Storage for question cards (#17) is decided when that issue is built (Ali, Dec 8).

## Testing

| Command | Checks |
| --- | --- |
| `supabase db reset` | the migrations apply to a fresh local database |
| `supabase test db` | the access rules: pgTAP tests in `supabase/tests/database/` |
| `node supabase/tests/account-check.mjs` | #59. Signing in with an emailed code keeps a browser's joins, on a second browser too, and a stop still cuts the account off. Local stack only; reads the codes from Mailpit; uses 2 anonymous sign-ins and 2 emails per run, and cleans up after itself. |
| `node supabase/tests/realtime-check.mjs` | live updates reach only browsers with a live link, and stopping sharing pushes `ended` to them (#13); a file change's `files` row reaches viewers, without text (#100); a send hints only the recipient's private inbox, and the dashboard's presence join doesn't count as watching (#60); a new brief hints the accounts that joined its session but not its host, and a team invite hints the invitee (#121). Local stack only; uses 4 anonymous sign-ins and 2 admin-made fake accounts per run, and cleans up after itself. |

All test data is fake.

## Hosted project

Project `tap-in`, ref `felvhjsudefownltvgub` (#32). Deploy steps, checks and dashboard settings: `CLAUDE.md`, "Deploying".

1. Turn on anonymous sign-ins and raise their rate limit (see above).
2. `supabase link --project-ref felvhjsudefownltvgub`, then `supabase db push --linked`.
3. Create migrations with `supabase migration new <name>`, never by hand. Another AXL repo (palladium) had two branches pick the same hand-written version.

On the hosted project, as checked in #32, all four match the local stack:
- **The presence policies, and (#60) the inbox policy:** their migrations skip them with only a notice if `realtime.messages` doesn't exist, so check that they're there.
- **The `pg_cron` jobs:** `end-idle-sessions` and (#101) `delete-ended-sessions`.
- **The Realtime publication.**
- **The grants.** The project was created with "Grant API access to new tables automatically" on. The first migration's `revoke` undoes that, so `anon` has nothing and `authenticated` only reads.

## Rules for later migrations

- **Supabase gives browsers full access to every new table and function by default.** A new table is readable and writable by `anon` and `authenticated` until a migration says otherwise. A new function is callable by both.
- So every migration that adds one must, as #3's does:
  - turn on row-level security for each new table;
  - `revoke all … from anon, authenticated`, then grant back only what browsers need;
  - `revoke execute … from public, anon` on each new function, and grant it to `authenticated` only if browsers call it;
  - add pgTAP tests showing a browser with no link can't read or write it.
- Never set `replica identity full` on a watched table (see Realtime above).
