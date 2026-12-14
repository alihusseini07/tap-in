# Tap In

Tap In is multiplayer for Claude Code: a team layer that lets the right teammate tap into a live Claude Code session. Built for the AXL hackathon (week of Dec 7, 2026; showcase Mon Dec 14). Status: what each finished issue added is in [`docs/status.md`](docs/status.md), one line per issue.

**Pitch:** pull the right person into your AI session for one decision, without making them read the whole thing or making the agent wait. And when they want the whole picture, they can join live.

## What we're building

**The base: `/collaborate`.** The host types `/collaborate` in their Claude Code session. Tap In starts sharing that session and prints a link. Anyone who opens the link sees what Claude is doing as it does it, and can steer it. Nothing leaves the laptop before `/collaborate`.

Two core features build on that base:

1. **Decision hand-off (main focus, ~2/3 of effort).** When a decision belongs to someone else (designer, architect, team lead), Claude (via the `ask_teammate` tool) or the host (via a slash command such as `/ask-teammate`) sends it to them as a short **decision brief**. They answer with one tap; Claude picks the answer up and keeps going. The session must not stall while they decide.
2. **Live session (core, kept lean).** Anyone with the link sees each concrete action live, while it's happening ("Reading `src/signup.tsx`", "Searching the web for …", "Editing `api/users.ts`"), not just status words like "Hullabalooing". They can steer it with a note, answer the host's permission prompts (#16), answer Claude's multiple-choice questions, and see who else is watching.

Primary use case for the demo: a developer building a feature with Claude Code hits a design or architecture decision; the right teammate gets a brief and answers; Claude continues.

Full plan, schedule and stretch goals: `docs/plan.md`.

## Architecture

- **Claude Code is the agent.** It runs on the host's laptop under the host's own Claude plan. We do not build an agent or call model APIs for the core features.
- **Tap In plugin (Claude Code plugin):**
  - **Local command hooks, one small Node script** (decided in #1): SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest (#16), PostToolUse, PostToolUseFailure, Stop, SessionEnd (#43); and a second Stop hook, `Listen`, that runs in the background (`asyncRewake`, #78).
    - For each event, the script reads the event on stdin, redacts secrets, adds transcript context, POSTs to a Supabase Edge Function, and prints the reply back to Claude Code.
    - **Requests whose reply nothing needs don't hold the hook (#107):** PreToolUse's step, a Write's or Edit's file change and the ack go to a detached `hook.mjs --send` (`scripts/send.mjs`), on its stdin (never its command line, where `ps` would show the session id).
      - The hook exits once the sender has them; the sender posts them in order.
      - Claude Code waits for every hook, and each request to the hosted function is a round trip of about 170–260 ms.
    - It fails open: if anything goes wrong, it prints nothing and exits 0.
    - Not HTTP hooks: they send the raw event, so we couldn't redact it, and they don't run on SessionStart.
  - **`/collaborate` slash command:** turns sharing on for this session and prints the link. **`/tap-in:stop-sharing`** turns it off and revokes every link (#4). An approved `ask_teammate` call also turns sharing on (#8, below).
    - **The UserPromptSubmit hook does the work.** It sees the host's `/tap-in:collaborate` or `/tap-in:stop-sharing` prompt before the skill runs. The skill only has Claude repeat the hook's result (#4, Stage 1).
    - **Sharing on is a local file per session:** `~/.claude/tap-in/sharing/<session_id>.json` (`TAP_IN_HOME` overrides it in tests). Without it, a hook makes no network call, except for the host's own `/tap-in:connect` (#59).
    - **While sharing,** every host prompt shows a short line, "● Tap In sharing · stop with /tap-in:stop-sharing", or a note or answer block instead, which already names Tap In (#80). Only `/tap-in:collaborate` shows the link, and run again while sharing, it shows it again.
    - **The links a host passes on go on their clipboard (#127, `clipboard.mjs`):** `/tap-in:collaborate`'s `/s/` link (each time it shows it), a brief's `/d/` link at its PostToolUse, and `/tap-in:connect`'s (#59). The block says "Copied to your clipboard.".
      - Not when the send reached the teammate the host named (#84): it's on their pages. With several briefs in a turn, the last one's stays (Ali, Dec 13).
      - Never headless (`CLAUDE_CODE_ENTRYPOINT=sdk-*`), never with `copy_links` set to `off` (`userConfig`; the Settings page is #128), and never under `node --test` without `TAP_IN_CLIPBOARD`.
      - Viewers gain nothing from it (a `pbpaste` asked for in a note): Claude's reply already carries the `/d/` link, and the `/s/` link opens only for those who may already watch (#71).
    - **A session stops sharing when it ends (#43):** the host quits (`/exit`, Ctrl+C, closing the terminal, a signal, the end of a `-p` run), clears it (`/clear`), or switches away with `/resume`. All of these fire SessionEnd with the ending conversation's id.
      - SessionEnd hooks share a 1.5 s budget a plugin can't raise, and Claude Code kills the hook's children if it's still running then. So the hook marks the share stop-pending and starts a fully detached `hook.mjs --finish-stop`, which stops every stop-pending share, then exits at once. It passes no session id on the command line, where `ps` would show it to other users.
      - The next launch (SessionStart `startup` or `resume`) retries stops left pending.
      - SessionEnd's output is discarded, so a `/clear` or interactive `/resume` leaves a note keyed by `CLAUDE_PID`: SessionStart `clear` shows it, or the next prompt after a resume. A quit leaves none.
    - **A resumed session stops sharing** too, in case Claude Code crashed while sharing (Ali, Dec 8). Claude Code doesn't show SessionStart messages on resume, so the next prompt says sharing stopped (a one-time note in `~/.claude/tap-in/notices/`).
  - **A small MCP server (`scripts/mcp.mjs`, server `tapin`, #8) exposing `ask_teammate(...)`,** which creates a decision and returns immediately. Plus a slash command (`/ask-teammate`, #11) so the host can send a decision by hand.
    - **It finds its session from a per-call file** that the PreToolUse hook writes (`~/.claude/tap-in/calls/<tool_use_id>.json`). The server's own `CLAUDE_CODE_SESSION_ID` goes stale after `/clear`, because the server keeps running (#8, Stage 1).
    - **If the session isn't shared, it starts sharing first** (Ali, Dec 9), through the same `startShare` as `/collaborate` (`scripts/share.mjs`). It does so only when the call file says the hook asked the host for this call (`may_start`). The hook fails open, so without that mark the server never starts sharing.
    - **The host's permission prompt is the consent.** The PreToolUse hook forces it (`ask`) when a call would start sharing, even in auto mode, or for every brief if the host chose that. `set_ask_prompt` switches between the two (`settings.json`); loosening it forces the prompt too.
    - **It says "Brief ready" only when the server confirms,** and the PostToolUse hook shows the host the brief link to pass on, in a blue block: "Brief ready for the designer", then "Send them this link: …" (#80).
    - **Nothing says a brief was sent to anyone (#88).** Tap In notifies nobody: the host passes the link on. The role is who Claude (or the host's words) suggests, shown only in the terminal; `role` is optional, and a brief with none is for "a teammate".
    - **The one exception is a brief sent to a teammate or a team (#84).** It's on their Tap In pages once the server confirms (`sent`), so the host's line and the tool's result say so. There's still no email or push.
      - Since #121, their browser can also notify them: an open Tap In tab shows a desktop notification (`useNotifier`), and the host's line and the consent prompt say so.
      - A brief with no recipient goes to nobody, but anyone already watching the session may get a notification (`hint_new_brief`), so the host's line and the prompt say so (Ali, Dec 13). When the brief starts sharing, nobody is watching yet, so those still say nobody is notified.
  - **`/ask-teammate` (#11)** is a host-only skill: Claude writes the brief for the current decision and sends it with `ask_teammate`, so #8's consent, redaction and links apply unchanged.
    - **The UserPromptSubmit hook keeps the command's turn and the host's words** locally (`~/.claude/tap-in/commands/<session_id>.json`, deleted at that turn's Stop). An `ask_teammate` call in that turn (same `prompt_id`) is marked `source = 'host'` and carries the words as the host's note. Claude can't set either.
    - **The note** is the host's text exactly as typed, redacted, cut to 280 characters (`prepareHostNote`), sent as `brief.host_note`, and shown in the decision panel as a speech bubble with "From <host>" above it (#50). A forced prompt says the note goes with the brief.
  - **`/tap-in:connect` (#59)** links this Claude Code to the host's Tap In account (`scripts/account.mjs`). It's the one command that calls the server before sharing.
    - **From the terminal:** the hook makes a device key and sends it with `link_start`; the server keeps only its SHA-256 hash.
      - The host's line, behind a blue bar (`NO_COLOR` leaves the colour out), shows the link on a line of its own, copied to the clipboard (Ali, Dec 10; `pbcopy`, `wl-copy`/`xclip`/`xsel` or `clip`, best effort; `TAP_IN_CLIPBOARD` replaces it in tests), and a code; they sign in on the page, check the code and approve.
    - **From the web:** the Settings page (`/account` until #117) gives a one-time code, and the host types `/tap-in:connect <code>` (`link_claim`). The host's line names the account and its email, since someone else's code would link the laptop to their account.
    - **The key** is kept in `~/.claude/tap-in/device.json` (0600) only once the server took it. `startShare` sends it with `start`, so the session records its host, and the sharing message names the account ("sharing this session as Ali").
    - **The link, code and email reach the host only** (`systemMessage`), never Claude's context. The prompt is never sent as a step, and while shared that turn's reply isn't sent either (`command_prompt_id`): a viewer who got the link could approve it as themselves.
  - **Sending to a teammate or a team (#84, `scripts/teammates.mjs`):** a linked host types `/tap-in:collaborate <who>` or `/tap-in:ask-teammate <who> <note>`, where `<who>` is a teammate's name or a team's name (Ali, Dec 11), never a role (#71, Ali, Dec 13: people the host didn't mean may have it).
    - **The lookup:** the UserPromptSubmit hook sends `teammates` with the device key only, and gets the account's teammates (`[{user_id, name, role, team_id, team}]`) and teams (`[{team_id, name, members}]`).
      - It matches the start of the host's words on the laptop: a whole name or team name (up to 4 words), else a unique first name.
      - Never a role (#71, Ali, Dec 13).
      - A team of one (only the host) can't be sent to.
    - **Where the recipient comes from:** only the host's prompt, kept in the command file (`to`), as #11 keeps the note. Claude's `ask_teammate` arguments can't set it, so a viewer's note can't get anything sent.
    - **What's sent:**
      - `start` or `ask` carries `team_id` and `to` (a person), or `team_id` alone (the whole team), plus `ask`'s device key;
      - the server checks the sender is on that team (and the person too), then adds a `sends` or `team_sends` row for the `/s/` or `/d/` link.
    - **Consent:** a brief sent this way asks the host only when any brief would: when it starts sharing, or every time if the host chose `always` (Ali, Dec 11). The prompt names the teammate ("Noor Khan, Designer (Design)") or the team ("Everyone on Design").
    - **Several matches: the pick question (Ali, Dec 11).**
      - **Asking:** the hook keeps the matches (up to 4) in the command file, and tells Claude to ask the host with `AskUserQuestion`, using exactly their labels.
      - **Terminal only:** PermissionRequest marks it as shown and never syncs it to the page (`pickShown`).
      - **Picking:** PostToolUse accepts only one of the labels, and only from a question the hook saw shown with no answers filled in (`takePick`). It then sets the brief's recipient, or for `/tap-in:collaborate` starts sharing and sends.
      - **The exception:** the matches' names and roles are in Claude's question, the only place a teammate's name reaches Claude's context.
    - **Teammates' names are untrusted:** apart from that question, they go only on the host's line and the consent prompt (`withHostLine`).
    - **When it falls through:**
      - `/tap-in:collaborate <words>` doesn't start sharing when it can't send: not linked, no match, or the lookup failed.
      - `/tap-in:ask-teammate <words>` keeps the old behaviour (all the words are the note), and says why when the host may have meant someone.
  - **Plugin commands and tools carry the plugin's name:**
    - commands: `/tap-in:collaborate`, `/tap-in:ask-teammate`, `/tap-in:connect` (#59).
      - In an interactive session, typing the plain name (`/collaborate`) and Tab picks it from the autocomplete; a shorter prefix can pick another skill (#11, Stage 1).
      - In `-p` runs, plain names aren't resolved as commands, so only the full name works (#2).
      - The skill sets `disable-model-invocation`, so Claude can't run it.
      - Claude can only start sharing through `ask_teammate`, after the host's prompt (#8).
    - tools: `mcp__plugin_tap-in_tapin__ask_teammate` and `mcp__plugin_tap-in_tapin__set_ask_prompt` (#8), and `mcp__plugin_tap-in_tapin__set_context` (#100, Stage 7).
    - tool: `mcp__plugin_tap-in_tapin__share_with` (#71).
  - **Settings and secrets** come from the plugin's `userConfig`. Mark secrets `sensitive`. Hooks read `CLAUDE_PLUGIN_OPTION_*` themselves and don't rely on defaults.
    - **`server_url` defaults to the hosted hook function** (#32). A default never reaches hooks (#1), so `share.mjs` repeats it as `DEFAULT_SERVER_URL`, and `server-url.test.mjs` keeps the two the same. `plugin.json`'s `network.hosts` names the host, for `validate` to list; it limits nothing.
    - **To use the local stack instead,** set the value with `--settings` (see "Commands"). A real value reaches hooks (`CLAUDE_PLUGIN_OPTION_SERVER_URL`) and the MCP server (`${user_config.server_url}`) alike. A shell-exported `CLAUDE_PLUGIN_OPTION_SERVER_URL` reaches only the hooks, because `.mcp.json` sets that variable itself.
    - **A linked host's Settings page can tighten them (#117, Ali, Dec 13):** no file contents, notes that wait, a prompt before every brief, Tap In's list kept on, more commands that ask. See "Claude Code settings from the Settings page" under Key behaviours.
    - **Stop sharing before switching servers.** A share file doesn't record its server. So a stop left pending is retried, at the next launch, against whichever server that launch uses. The wrong server replies too, so the share file is dropped and the right one never hears the stop. Its links then stay open until the 60-minute idle end (#43). Only the session id goes to the wrong server.
  - **Distributed** from a GitHub repo as a plugin marketplace. Hosts need Node.
    - **An update is a new `version` (#127, Stage 1):** with `version` set, only raising it is an update; with none, every commit to the repo would be, `web/`-only ones too. So every PR that changes `plugin/` raises `plugin.json`'s `version`, and CI's `plugin-validate` checks it (`scripts/check-plugin-version.mjs`).
    - **Auto-update is on by Tap In's own doing (#127, Ali, Dec 13, as Usage Pilot does):** at SessionStart `startup`, an installed copy (its scripts under `<config>/plugins/cache/tap-in/`) sets `autoUpdate: true` on the `tap-in` entry under `extraKnownMarketplaces` in Claude Code's `settings.json` (`auto-update.mjs`).
      - Once, only when it was never set, and it tells the host; never in a headless run, where nobody would see that. Local only; a host's own on or off stays.
- **Supabase:** Postgres (sessions, steps, decisions, steers), Edge Functions (receive hooks, return pending answers/steers), Realtime (push changes to every open browser).
  - **Hosted project** (#32): `tap-in`, ref `felvhjsudefownltvgub`, Canada (Central), free plan. Its function is `https://felvhjsudefownltvgub.supabase.co/functions/v1/hook`. Development and CI use the local stack. Deploying: "Deploying" below.
  - Only the Edge Function writes, with the secret key. The plugin never holds a Supabase key.
  - **The plugin sends no secret either,** with one exception. The function runs with `auth: 'none'`, and Claude's `session_id` is the proof of which session it is (Ali, Dec 8, #4). Keep that id out of anything viewers can read.
    - The exception (#59): a linked Claude Code sends its device key with `start` (and `link_start` / `link_claim` when linking), so the server knows whose session it is.
    - The key is redacted wherever else it shows up (a known value, like a `.env` value), and the guard keeps Claude out of its file.
  - **Links work without logging in; an account is optional** (Ali, Dec 10, #59; before, teammates never logged in). The page signs in anonymously and calls `join_session(token)`. Row-level security, which Realtime also applies, then shows only sessions joined through a live link. Both `/s/` and `/d/` links open the whole session.
    - #71: except a `/s/` link sent to a team or people by name, which opens only for them and the host, signed in ("A session sent to someone opens only for them", below).
    - **An account signs in with an email code** (Supabase Auth; hosted emails go through custom SMTP). The page moves the anonymous browser's joins to it with a one-time ticket (`begin_account_move`, then `finish_account_move`). Access still goes through `viewers` rows and live links, so stopping sharing cuts an account off too.
    - **A linked host's account joins its own session** through the `/s/` link when sharing starts (`start_sharing`'s `p_host_user`).
    - **Every account function refuses anonymous users** and users without a confirmed email (`is_account()`), since anyone with a link holds the `authenticated` role. Email confirmations are on, locally and hosted: otherwise an anonymous user could attach anyone's email without proving it.
  - Browsers write only through these functions (details: `docs/data-model.md`):
    - `answer_decision` and `send_steer`;
    - (#59) the account functions:
      - `approve_device_link`
      - `begin_account_move` (anonymous browsers too)
      - `create_device_code`
      - `finish_account_move`
      - `revoke_device`
      - `set_profile_name`
    - (#84) the team functions:
      - `accept_invitation`
      - `cancel_invitation`
      - `create_team`
      - `decline_invitation`
      - `delete_team`
      - `invite_to_team` (through the `invite` Edge Function, which also emails an address with no account)
      - `join_team`
      - `leave_team`
      - `remove_member`
      - `reset_team_invite`
      - `set_member_role`
      - `team_invite` (which makes a team's invite if it has none)
    - (#98) `agree_to_terms`.
    - (#71) `set_viewer_permissions`.
    - (#121) `set_notification_settings`.
    - (#117) `set_plugin_settings`.
- **Web app:** the live session (opened from the `/collaborate` link), with decisions in a panel beside it; a decision's `/d/` link opens that page with the panel on its decision (#50). Every page, with what it does and the issue that added it, is listed once, under `web/` in "Repo layout".
  - Since #60, the signed-in pages share a top bar (`SignedInNav`: Dashboard, Teams, Settings (#117; Account before), More with How to use Tap In and What Tap In does; a menu on phones).
  - **The dashboard's data (#60):** two account-only functions, `my_sessions()` (live sessions you joined or were sent) and `needs_me()` (open briefs waiting on you, never in your own sessions; `for_me` when sent to you by name).
    - Live only: a stop takes a session off at once.
    - Realtime on `sessions`, `decisions` and `steps` (RLS-filtered), #13's `session:<id>` stop topics, and a private Broadcast topic `inbox:<user id>` where triggers hint a send or a sent brief closing, which RLS can't carry; only that account may listen.
    - Each live session's presence is joined listening only, never tracked.
    - Details: `docs/data-model.md`.
  - **Hosted on Vercel at https://tap-in-live.vercel.app** (#32): a static Vite build of `web/`, deployed on every push to `main`, with a preview for every branch. Previews need a Vercel login; production is public.
  - `web/vercel.json` serves `index.html` for every path, so `/s/` and `/d/` links open and reload, and sends `Referrer-Policy: no-referrer`, since links carry their token in the path.
  - Vercel holds only `VITE_SUPABASE_URL` and the publishable key, never the secret key.

How hooks, answers and approvals work in detail, with the gotchas: `docs/claude-code-integration.md`.

## Key behaviours (don't break these)

- **Nothing is sent until sharing starts:** the host runs `/collaborate`, or approves an `ask_teammate` call that starts it (#8, Ali, Dec 9).
  - Before that, the hooks do nothing remote, except `/tap-in:connect` (#59), which the host types to link this Claude Code to their account; it sends only the device key, the platform (`macos`, `linux`, `windows`), and a code from the web, never session content.
  - And (#84) a linked host's `/tap-in:collaborate <words>` or `/tap-in:ask-teammate <words>`, which sends only the device key to fetch the teammates and teams to match the name, role or team against on the laptop.
  - A call that would start sharing makes Claude Code ask the host first, even in auto mode. The prompt says what sharing means.
  - The other exception: when a shared session ends (quit, `/clear`, `/resume`) or is resumed, its share is stopped on the server (session id only).
  - A shared session sends only a step per event, built on the laptop from an allowed list of fields (`stepFor` in `plugin/scripts/steps.mjs`, #5, #6):
    - a one-line summary ("Reading `src/signup.tsx`", "Running `npm test`", "Searching the code for `<pattern>`");
    - a count-only result ("3 lines", "Failed (exit 1)", a Write's or Edit's lines added and removed, "+24 −6" (#57), counted from its diff on the laptop), ids and the duration;
    - as `content`, the host's prompt, Bash output, a failed tool's error text (not Write's or Edit's, which can quote the file), and Claude's final reply for each turn (at Stop).
    - `/tap-in:collaborate` also sends the project's folder name. Its own turn's reply (Claude repeating the link) isn't sent.
    - **Starting sharing also sends the project's skills (#78, Ali, Dec 10):** the name and description of each skill in the project's `.claude/skills/` that Claude may invoke (`projectSkills` in `plugin/scripts/skills.mjs`), redacted and cut to 300 characters, at most 30, so viewers can pick one on the page.
      - Skills that set `disable-model-invocation` are never sent, and the host's personal skills and plugins' skills are never read.
      - A viewer's pick is a steer with `skill` set.
      - The hook checks it again against the project's skills before Claude sees it, and words it as that viewer's request, under #14's steer rule.
      - Tap In's commands and Claude Code's built-ins can't be sent from the page.
  - **File changes (#100, Ali, Dec 11): a Write's or Edit's diff and the whole file after it** (`fileChangeFor` in `plugin/scripts/files.mjs`), at PostToolUse, as its own `file` request, so a failed upload never loses the step or delivery. Since #107 the detached sender posts it, after the step is recorded (`record_file` needs the step row), so it never holds the hook up.
    - **Built from the event only:** Write's `content`, or Edit's `originalFile` with its `structuredPatch` applied and checked (#100, Stage 1 found it equals the disk; CRLF comes as LF). Never read again from disk.
    - **Redacted whole, every line kept** (`redactLines`): the old and new texts are each redacted as one text, and the hunks sent are rebuilt from them at the patch's positions, so the diff, the whole file and their line numbers agree. If redaction throws or can't keep the lines, nothing is sent.
    - **Never sent:**
      - secret-named files (`.env*`, `*.pem`, `*.key`, `id_rsa*` and the like, and anything under `.ssh/`, `.aws/`, `.gnupg/`, `.docker/`, `.kube/`),
      - gitignored files (`git check-ignore`; any file when git can't say),
      - files outside the project or reached through a symlink out of it,
      - anything under `~/.claude/tap-in`,
      - a change held for review (`staged`),
      - binary files,
      - a diff over 200,000 characters,
      - a file over 1,000,000 characters.
      - NotebookEdit sends counts only.
    - **Caps:** the whole file up to 200,000 characters or 5,000 lines; over that, the diff only (`too_big`).
    - **A brief's files** (`briefFiles`, Stage 4): the current text of up to 5 project files `ask_teammate`'s `affects` names, read from disk with the same rules, sent with `ask` as `files`.
    - **`share_files`** (`userConfig`): `off` sends counts only, for both. Hooks read `CLAUDE_PLUGIN_OPTION_SHARE_FILES`; `.mcp.json` passes it to the MCP server. The sharing message and `ask_teammate`'s consent prompt name file changes unless it's off.
    - **On the server,** `files` (pushed by Realtime, no text) and `file_texts` (fetched when a viewer opens a file), both read through `can_view_session`; `stop_sharing` deletes a session's `file_texts` (Ali, Dec 11). Details: `docs/data-model.md`.
  - **`ask_teammate` sends only its schema's fields** (`prepareAsk` in `plugin/scripts/brief.mjs`, #8). They're redacted the same way, then checked against the limits in `docs/data-model.md`; a brief over a limit is refused, not cut.
    - **The one addition is the host's note** from `/ask-teammate` (#11), taken from the hook's local command file, never from Claude's arguments: redacted the same way, then cut (not refused) to 280 characters.
  - **A permission prompt sends only its approval** (`approvalFor` in `plugin/scripts/gate.mjs`, #16): a question from the step's summary, why the host is asked, and for Bash:
    - **the whole command**, redacted, up to 2,000 characters, and what it does: Claude's own `description` of the command, redacted, on one line, up to 2,000 characters, shown as "What it does": the first 300, and a "…" that shows the rest (#80).
    - For Write and Edit only the path, never the text.
    - **Why it's asked (#112, Ali, Dec 13):** `why_you` is Tap In's own sentence (`whyAsked` in `gate.mjs`), shown first in the card's "Why" as "Why it’s asked", with "Hard to undo" for a listed command.
      - It names Tap In's hard-to-undo list and the match, else which of the host's settings asked: an `ask` rule (the event has no `permission_suggestions`) or the permission mode.
    - **And why (#105, Ali, Dec 12):** the description is redacted whole, then split at its last `Why:` (`splitWhy` in `text.mjs`): the part after it is `brief.why`, on one line, up to 500 characters, shown as "Why", first.
      - With no `Why:`, it's all "What it does", as before.
      - A step's summary never carries the why.
      - Approvals only (Ali, Dec 12): briefs and Claude's questions have no why, since their context already says it.
      - Since #112 it's shown under Tap In's reason, as "Claude says".
    - **So that description says something (#80):** while shared, Claude gets one sentence (`DESCRIBE_COMMANDS` in `share.mjs`, in `additionalContext`, never shown to the host): describe what each Bash command changes (naming what it deletes or overwrites) and whether that can be undone, then "Why:" and the reason, as a full sentence, left out when the only reason is that the host asked (#105; #112, Ali's real test and its wording spikes).
      - Once per share since #107: with the first host prompt while shared (the share file's `instructed` mark), and again after a compaction (SessionStart `compact`).
      - `ask_teammate` adds it when it starts sharing.
      - It has to come before the call: Claude writes the description before any hook sees it.
      - If redaction fails, it fails closed: a Bash prompt isn't posted (the prompt stays terminal-only), and another tool's card goes without event values, as a step does.
  - **The context Claude keeps (#100, Stage 7, Ali, Dec 12):** Claude's `set_context` tool keeps the task's goal, the decisions so far and the constraints, checked and redacted like a brief's (`prepareContext`), locally per session (`~/.claude/tap-in/context/<session_id>.json`, swept after a day).
    - It's sent only with Claude's questions (each card's `brief.context`) and with a brief that has no context of its own, never with approvals.
    - While shared, Claude is asked, once per share beside `DESCRIBE_COMMANDS`, to call it just before `AskUserQuestion` or `ask_teammate`, if the context changed, and not at other times (`KEEP_CONTEXT`, #107: called after every change, it cost a ToolSearch and a `set_context` call in every shared run).
    - Its step reads "Updating the context for viewers"; the context isn't in it.
    - `ask_teammate` also takes `does` (what saying yes does), for approve-or-reject briefs, shown as "What it does" like an approval's.
  - **A question Claude asks sends only its questions** (`questionsFor` in `plugin/scripts/question.mjs`, #17): each question, its header, and its options' labels and descriptions, redacted, and (#100, Stage 7) the context Claude keeps.
    - It fails closed (the question stays terminal-only) if redaction throws, a question or label is over the table's limits, or two labels match once redacted.
    - Answers go back to Claude in Claude's own words, mapped by position, never the page's text.
    - When the host answers in the terminal, only picks that are the options' labels are sent, never text the host typed.
  - **Every value taken from the event is redacted first** (`plugin/scripts/redact.mjs`, #6): known key shapes, private keys, `Bearer` and `Authorization`, URL credentials, secret-named assignments, and the values in the project's `.env` files and in secret-named environment variables become `[REDACTED]`.
    - The host's home folder becomes `~`.
    - The working folder isn't a secret (#118): `PWD` and `OLDPWD` are never hidden as secret-named environment variables (`FOLDER_VARIABLES`), though `pwd` makes other names secret (`DB_PWD`).
    - Redact the raw text, then cut it.
    - If redaction throws, the step goes without any event values (fail closed).
  - Path fields are relative to the project, or the file name only. Never file bodies outside a file change (#100, above): Read's file text, a failed Write's or Edit's error, or a Write or Edit of a file on the never-sent list. Never other tools' input or output, `<task-notification>` text, Claude's text between actions, or the transcript.
- **Only the host, in their own terminal, can start or stop sharing (#14).** Steers bring viewers' text to Claude, so four locks keep sharing in the host's hands, each pinned by tests:
  - Tap In's commands act only in the host's own prompt (UserPromptSubmit), never in a tool call, a reply or a `<task-notification>`.
    - The one follow-on (#84): after `/tap-in:collaborate <who>` matched several teammates, the host's own answer to the pick question starts sharing, at that question's PostToolUse.
    - It counts only from a question shown in the terminal with no answers filled in (PreToolUse clears the mark for each new call), and only if it's one of the matches;
  - every plugin skill sets `disable-model-invocation`;
  - the server needs Claude's session id, which browsers never see;
  - **the guard** (`plugin/scripts/guard.mjs`): every PreToolUse, shared or not, subagents included, denies a call that names `~/.claude/tap-in` (or `TAP_IN_HOME`) or the server URL, with a reason for Claude and a line for the host.
    - It checks Bash's whole command, the file tools' paths and WebFetch's URL; for Write and Edit only the path, never what they write.
    - Best effort; the other three don't depend on it.
    - While working on Tap In with the plugin loaded, Claude can't run a Bash command whose text names the folder or the hook URL, even one that only mentions it: a `curl` to the function (the hosted one, by default, since #32), `ls ~/.claude/tap-in`, a `grep` for the path, or a commit or PR message that quotes it (Ali chose "always on", Dec 9).
    - Use a session without the plugin for that.
  - **Widening a live session (#71):** the host's `/tap-in:collaborate <who>` or `anyone`, or Claude's `share_with` after the host's prompt.
    - `share_with`'s PreToolUse matches `who` on the laptop, keeps the match in its call file and forces `ask` every time, even in auto mode; the prompt is terminal-only (`NOT_SYNCED`), so a viewer can't approve it.
    - The MCP server sends only the call file's match, never Claude's arguments, and works only while shared: it never starts sharing.
- **Claude Code settings from the Settings page (#117, Ali, Dec 13).** A linked host sets, under "Claude Code settings" on `/settings`, the plugin settings that otherwise live under `/plugin` (`server_url` stays local only).
  - **The stricter wins, per setting:** file contents off if either says so (`filesOn`), notes wait if either says so (`wakesOn`), every brief asks if either says so (`askPromptFor`), and the hard-to-undo list is Claude Code's plus, from the account, Tap In's list and extra commands (`gatedPatterns`). The defaults add nothing.
  - **Where it comes from:** `plugin_settings` (one row per account, own-row RLS, written only by `set_plugin_settings`), read by the hook function's `start` with the device key's account and returned as `settings`. If that read fails, sharing doesn't start. Never copied onto `sessions`: viewers see only a matched extra command, on its approval card, as with `gated_commands`.
  - **On the laptop:** `startShare` keeps it with the share (`account`, checked by `accountSettingsFrom`), so it applies from the next share, and `/tap-in:collaborate` again reloads it. No fetch at SessionStart or per event (#107). The consent prompt before sharing uses Claude Code's settings only, which can only say more than is sent.
  - **The host's line** says what the page tightened ("From your Tap In settings: …", `accountLine`).
- **What viewers can do is the host's choice (#71, Ali, Dec 13).** Three switches on `/settings` (`/account` until #117): answer permission prompts, answer Claude's questions, send notes (skill requests too). Everything is on until the host turns something off.
  - **Account defaults, not per session:** `viewer_permissions` (one row per account), copied onto each of its sessions (`sessions.viewers_*`) by `start_sharing`, and onto live ones at once by a trigger. No plugin setting, so Claude can't loosen them.
  - **Enforced on the server:** `answer_decision` (approvals only), `answer_question` and `send_steer` refuse with `TI403`, except for the session's own host account (`viewer_may`). Decision briefs are always answerable.
  - **The page** reads the same columns (Realtime carries a change), says what's off, and drops those asks from its counts and banner; `start` returns them, so the host's line says only what viewers can do.
- **A session sent to someone opens only for them (#71, Ali, Dec 13).** Once its `/s/` link is in `sends` or `team_sends`, only those people, current members of those teams, and the host can use it (`link_open_to`).
  - **Everywhere at once:** `viewer_name` checks it, so RLS, Realtime, presence and the browser functions follow, and `join_session` refuses with `TI401`; a send pushes `access` on `session:<id>` and open pages join again to learn they're cut off.
  - **Adding and opening:** another send adds people; `open_link` (`/tap-in:collaborate anyone`) opens it to anyone until sharing stops. A brief's `/d/` link keeps today's rule (Ali, Dec 13).
- **Stopping sharing revokes every link** (`/s/` and `/d/`) and ends the session. Viewers can no longer read, steer or answer.
  - **It also deletes the session's file texts** (#100, Ali, Dec 11): whole files are a bigger thing to keep than steps. The `files` rows and the steps' counts stay, so a re-share shows those edits with counts only. The idle end deletes them too.
  - **Everything else is deleted 7 days after sharing stops** (#101, Ali, Dec 12): `delete_ended_sessions`, run daily by `pg_cron` (`delete-ended-sessions`, 04:00 UTC; the 7 days are only in that call).
    - It counts from the last stop (a re-share clears `ended_at`), deletes the session's row and every row in it by cascade, and never touches a live session.
    - Sharing the same Claude Code session again after that starts a new row.
    - Realtime sends the deletes id-only; the live page's filters drop other sessions' (#101, pinned by `realtime-check.mjs`).
  - If the server can't be reached, the stop is kept pending locally: nothing more is sent, and `/tap-in:stop-sharing` or the next launch of Claude Code retries it.
  - **A crash or `kill -9` runs no hook,** so the server ends a live session its host's plugin hasn't written to for 60 minutes (Ali, Dec 9, #43): `end_idle_sessions`, run by `pg_cron` every 5 minutes.
    - A teammate's answer or steer doesn't count as the host being there, so an idle host waiting on a brief loses its links after an hour.
    - Since #78, one that wakes Claude does start a turn on the host's laptop, and that turn's steps count: they show the host's Claude Code is still running.
  - The next event for a share the server ended gets `{"live": false}`, and the hook drops its share and tells the host. Answers and steers that came in meanwhile aren't lost: `claim_answers` and `claim_steers` need a live session, so they reach Claude once the host shares again, and the host's line says so; unless 7 days pass first, when they're deleted with the session (#101).
  - Revoking hides the session's update to `ended` from viewers' Realtime subscriptions, so open pages get no table event for a stop (#13). A trigger on `sessions` pushes `ended` on the Broadcast topic `session:<id>` instead.
  - That topic is public, so anyone can send `ended` on it. The page treats it only as a hint: it reloads its session row, and shows "The host stopped sharing" only if the row is gone (links revoked) or `ended`.
  - **Every start and stop is a `sharing` step (#79, Ali, Dec 10).** A share started again reuses its session row and keeps its steps, so `sessions.created_at` is only the first start.
    - `start_sharing` writes "The host started sharing" when it creates or revives a session; `stop_sharing` writes "The host stopped sharing" when it ends a live one, or "Sharing ended: no activity for an hour" for `end_idle_sessions` (`p_idle`).
    - The text is the server's, never the laptop's.
    - A page open at the stop never gets its stop step (access goes in the same transaction, pinned by `realtime-check.mjs`), so it ends with its own line, timed when it heard (`stoppedAt`); a later link shows the real one.
- **Viewers see each action while it's happening.**
  - **The file panel (#100):** a Write or Edit row's file name, a brief's attached file, or the Files button opens it on the left (the decision panel's width; both open from 1280 px, one at a time below; full screen on phones), with `?file=<path>` in the address (empty: the list).
    - #87: clicked again, Files closes it (Decisions closes its panel the same way).
    - Changes is a unified diff per edit, newest first; File is the whole file with the newest change's lines marked; both with syntax colours (Prism tokens rendered as React text, never HTML).
    - The text is fetched from `file_texts` when a file opens, never pushed by Realtime.
  - PreToolUse posts a running step ("Reading `src/signup.tsx`"); PostToolUse marks it done, with a short result; PostToolUseFailure marks it failed.
  - A denied or interrupted tool gets no event at all, not even Stop. So Stop, or the host's next prompt, closes the main agent's steps still running as "Didn't finish". The next prompt only closes earlier prompts' steps (by `prompt_id`): a prompt queued while a tool runs keeps that turn's `prompt_id` (#5).
  - Show the concrete action (file, URL, search, command), not spinner text.
  - **The live page (#13):** signs in anonymously (once per browser), joins with the link's token and the viewer's name, subscribes, then loads the rows, and loads again on every reconnect.
    - Rows merge by id; a finished step never goes back to running.
    - Summaries and content render as text, never HTML.
    - Claude's replies render a safe Markdown subset (#80, `Markdown.tsx`: `react-markdown` and `remark-gfm`, no `rehype-raw`): React elements only, raw HTML shown as its own text, links only if `http(s)` (new tab, no opener or referrer), and images as links, never `<img>`; a single line break shows as one, as in the terminal.
    - Host prompts and viewers' notes stay plain text.
  - **New asks get a banner (#80, Ali, Dec 11):** an approval, decision or question that arrives while the page is open shows in `AskBanner` above the note bar, at every width: "Answer" opens the panel on it, × dismisses it until the next ask. Nothing opens by itself or takes focus. Not on the first load, nor while the panel is open (`newAsk` in `brief.ts`, `useNewAsk`).
    - #87: two lines (the kind, when to answer by and how many more wait; then the question), and the whole banner opens the panel, with Answer centred in it.
  - **Who's watching (#15):** each page tracks `{ name }` under its user id on the private Realtime channel `presence:<session id>`. Two policies on `realtime.messages` (`can_view_session`) let only viewers with a live link join it.
    - Set a `presence` listener before `subscribe()`: without one, supabase-js joins with presence off and Realtime refuses the private channel.
    - A join is checked once and cached until the token changes, so the page leaves the channel when sharing stops.
    - Payloads come from other browsers: key by user id, cut names to 60 characters, render as text.
- **Answers and steers reach Claude only at a hook.**
  - They're returned as `additionalContext` from the main agent's next PostToolUse, PostToolUseFailure or Stop hook, or with the host's next prompt (#10). At Stop, the turn continues so Claude acts on it.
  - Never on a subagent's event (`agent_id` set): that context goes to the subagent, not the main agent (#10, Stage 1).
  - In practice that's within seconds, after the current step.
  - They can't interrupt Claude mid-step or mid-thought.
  - **Leased, printed, then acknowledged (#10, #14):** the server leases pending answers (`claim_answers`, at most 5) and steers (`claim_steers`, at most 3) under one claim id, each one statement, so parallel hooks can't take the same one.
    - The hook prints them, then acks once (`ack_answers`, `ack_steers`; since #107 the detached sender posts the ack, after the hook's output is written), and only then is `delivered_at` set.
    - On an event, the step and both claims are one database call (`record_and_claim`, #107).
    - One whose ack is lost comes again after 60 s, labelled as possibly seen already.
    - Nothing is lost; a rare duplicate is labelled.
    - Answers and steers share one text under Claude Code's 10,000 characters; long notes are cut and say so.
    - On a question's PostToolUse (#17), the line saying who answered it is cut first, so the answers and steers stay whole.
  - Claude is told an answer comes from a teammate through Tap In's page, not from the host, and to use it only for that decision.
  - **A steer is a named viewer's note, not the host's (#14, Ali, Dec 9).** Claude acts on it when it fits the host's task.
    - When it contradicts the host or changes their plan, Claude stops before that part and asks the host whether to follow it.
    - Viewers can't start, stop or change sharing.
    - The host sees a line per note.
    - Since #78 (Stage 7), those lines stand out in the terminal: a cyan-barred block per note or skill request ("▌ Noor · note to Claude from Tap In's live page", then the words in bold), and a magenta "Decision answered" block per teammate's answer (Q, A and their note), so the two can't be confused; `NO_COLOR` leaves the colours out.
    - Control characters are stripped from viewer text, and names stay on one line.
  - **Every Tap In message in the host's terminal is a block (#80, Ali, Dec 11):** `block` in `text.mjs`, a bar on every line and a bold heading in one colour per meaning (`TONE`):
    - green when sharing starts,
    - blue for something to do (a brief's link, `/tap-in:connect`),
    - cyan for a viewer (notes, an approval),
    - magenta for an answer (a decision, Claude's questions, with what was picked),
    - yellow when something needs a look (the server unreachable or ending a share, the guard),
    - light red when sharing stops.
    - The hook wraps lines itself, to the host's terminal width (read from `/dev/tty`, less 8; 100 if there's no terminal), so Claude Code doesn't wrap them without the bar.
    - Under each later prompt, a quieter marker: a green dot, "Tap In" in plain cyan, then "sharing · stop with /tap-in:stop-sharing".
    - Claude's copy of a message (`additionalContext`) stays plain words, and consent prompts stay plain: they show in Claude Code's permission dialog.
  - **Claude idle: the listener wakes it (#78, Ali, Dec 10).** While shared, every main-agent Stop also starts `hook.sh Listen` in the background (`asyncRewake`, `listen.mjs`).
    - **What it does:** it polls the Edge Function's `listen` (the same lease, no step, so polling never counts as the host being there, #43). On a claim it prints it with the same labels, acks it and exits 2, which wakes Claude.
    - **What the host sees:** a fixed line, "Tap In: the live page woke Claude" (a note or an answer can wake it). The woken turn's UserPromptSubmit then says who sent what.
    - **What the page sees:** a notice, "The live page woke Claude", with no text sent.
    - **One per session:** a lock with a token in `~/.claude/tap-in/listeners/`.
    - **When it ends:** it gives up when the host types, at SessionEnd (`/clear` leaves a running listener alive), when sharing stops, on `{"live": false}`, on SIGTERM (`/exit`), and after 55 minutes (under its 3600 s timeout).
    - **Never headless:** `-p` and the SDKs (`CLAUDE_CODE_ENTRYPOINT=sdk-*`) run `asyncRewake` hooks in line, so Stop would wait for it.
    - **Turning it off:** waking is on by default, and the host turns it off with the `wake_on_notes` setting (`off`). The sharing message and `ask_teammate`'s consent prompt say a note wakes Claude.
    - **When notes wait:** with waking off, headless, or after the listener's time, a note waits for the host's next prompt (telling the host is #18).
- **Asking a teammate is non-blocking by default.** `ask_teammate` returns at once, telling Claude not to make that decision itself and to continue with independent work.
- **Only hard-to-undo actions truly wait,** for the host's permission prompt. Hooks time out (command hooks default to 600 s; UserPromptSubmit 30 s), so every wait needs a limit, a fallback and a clear message.
- **Permission prompts are synced while shared (#16, Ali, Dec 9).** Every prompt the host gets also shows on the live page as an approval, and whoever answers first decides: a viewer's Approve or Deny, or the host's own answer in the terminal (Stage 1: the prompt is on screen while the PermissionRequest hook waits).
  - **Tap In's hard-to-undo list** (`gated_commands` in `userConfig`; empty means Tap In's list in `gate.mjs`, `none` none) makes PreToolUse ask (`ask`) for a matching Bash command, even in auto mode. The host's deny rules still win: no prompt shows.
  - **A viewer answers only what the host's settings asked about,** in the host's place: Approve is `allow`, with no permission rules added. The host's instructions to Claude still win (Claude follows them before it calls a tool; #14's steer rule covers a viewer's note asking otherwise). Deny is `deny`, naming the viewer, labelled as not from the host; its step closes as "Denied by …".
  - **The wait is 3 minutes,** inside PermissionRequest's 360 s timeout. Then, or if the server is unreachable or sharing stops, the hook answers nothing and the prompt stays with the host. A killed hook leaves the prompt too: nothing runs because of Tap In.
  - **The host's Yes** leaves the hook running: PostToolUse closes the card as answered in the terminal, sending how long the call ran, so a viewer's answer given after the call started gives way to the host's. **No or Esc** sends it SIGTERM: it closes the card itself.
  - PermissionRequest has no `tool_use_id`, so PreToolUse notes each shared call locally (`~/.claude/tap-in/prompts/`). Prompts come one at a time.
  - Tap In's own tools and ExitPlanMode stay terminal-only; AskUserQuestion is synced as Claude's question (#17, below). In `-p`, a forced `ask` is declined with no PermissionRequest.
  - An approval's answer goes back only through its waiting hook (`approval_result`), never `claim_answers`; past its deadline `answer_decision` refuses it.
- **Claude's questions are synced while shared (#17, Ali, Dec 10).** An `AskUserQuestion` call also shows on the live page, one card per question (`question` decisions), and whoever answers first decides: viewers on the page, or the host in the terminal.
  - **One exception (#84, Ali, Dec 11):** Tap In's own pick question ("Which teammate did you mean?") stays in the terminal, and only the host's answer picks a recipient.
  - **PermissionRequest, not PreToolUse** (#17, Stage 1): it fires with the question on screen, so the host can answer meanwhile; a PreToolUse wait would hide the question. The host's answer leaves the hook running; Esc sends it SIGTERM, and it closes the cards itself.
  - **All or none:** the hook answers (`allow` with `updatedInput.answers`) only once every card has a viewer's answer, since Claude Code drops questions an answer leaves out. A viewer picks one option, or one or more for multi-select; "Other" (typed text) stays in the terminal.
  - **The wait is 5 minutes** (Ali, Dec 10), inside PermissionRequest's 360 s timeout. Then, or if the server is unreachable or sharing stops, the hook answers nothing and the question is the host's.
  - **A viewer's answer is final, and labelled** (Ali, Dec 10): it answers the question in the host's place. PostToolUse tells Claude it came from the named viewers on Tap In's page, not the host, and the host gets a "Question answered" block with each question and what was picked (#80). If the host's answer is what Claude got, PostToolUse closes the cards as the host's.
  - Only the main agent asks: subagents don't have the tool, and `-p` doesn't offer it. Answers go back only through the waiting hook (`question_result`), never `claim_answers`; past the deadline `answer_question` refuses them.
- **Deadline fallback:** after the host's deadline, go with Claude's recommendation marked provisional (the reviewer can overturn it), or escalate.

## Rules

- Teammates never use anyone's Claude login or subscription. They only send text to our app; the host runs their own Claude Code with our plugin.
- **The Agree page is the plugin's consent (#98):** `web/src/lib/whatTapInDoes.ts` says everything the plugin does on the host's laptop and sends, and accounts agree to its `TERMS_VERSION`.
  - Update it whenever a hook, tool, setting, local file or "what's sent" rule changes, and raise `TERMS_VERSION` (with a line in `CHANGES`) when the change adds to what the plugin does or sends, so every account is asked again.
  - `whatTapInDoes.test.ts` fails when the plugin has a hook event, `userConfig` key, MCP tool, slash command or folder under `~/.claude/tap-in/` the page doesn't name.
  - Agreeing is informed consent, not a lock: the plugin is public.
- Privacy: sharing is off until the host runs `/collaborate` or approves an `ask_teammate` call that starts it, and the message says what's shared.
  - Redact secrets (keys, tokens, passwords, .env values) on the host's laptop before anything is sent (`redact.mjs`, #6).
  - Redaction is best effort, so the allowed list of fields stays the first line of defence.
  - File changes (#100) are the widest thing sent, so their never-sent list (secret-named, gitignored, outside the project) comes before redaction, and `share_files=off` turns them off.
  - A decision brief shows only what that decision needs; its link also opens the live session for more context (Ali, Dec 8).
- Demo and test data must be fake. No real client data, keys or tokens in commits, screenshots or recordings.
- Tests build fake keys at runtime (e.g. `'sk-ant-api03-' + 'x'.repeat(93) + 'AA'`), never as one literal. CI's secret scan has no allowlist, so a key-shaped literal anywhere fails the PR, and a real key pasted into a test is still caught (#31).
- The host's laptop must stay awake; only the host runs the agent.

## Working agreement (Ali)

- **Never commit or push without Ali's explicit go-ahead.** Ali makes most commits and pushes. When a chunk of work is ready, stop, summarise what changed, and suggest a commit message; don't run `git commit` or `git push` until Ali says so. The same goes for branches, PRs, tags and anything else on GitHub.
- **Work in stages, one GitHub issue at a time.** Work is tracked as issues on the "Tap In" GitHub Project (https://github.com/users/alihusseini07/projects/2), one milestone per schedule day.
  - Columns: Backlog → Ready → In progress → In review → Done.
  - Move an issue to In progress when starting it and In review when it's ready for Ali; only Ali moves it to Done.
  - Pick up only the issue Ali names, keep the change scoped to it, and stop at its "done when" line for Ali's review before starting the next one.
- **One branch and one PR per issue.** Branch off `main` as `<type>/<short-slug>`, where type is `spike`, `feat`, `fix`, `docs` or `chore` (e.g. `spike/hook-approach`, `feat/brief-page`); no issue number in the branch name (the PR's `Closes #<n>` links it); never commit to `main` directly. The PR body says `Closes #<n>` and includes the plan doc; Ali opens and merges PRs.
- **Plan first, in a plan doc.** Before coding an issue, agree on the approach and write a plan doc to `docs/plans/YYYY-MM-DD-<issue#>-<feature>.md`, starting from `docs/plans/TEMPLATE.md`. Keep it current: if a stage changes the plan, update the doc. The plan doc is committed with the work.
- **Add to this file and the status a line at a time, never by extending a sentence (#115).** Branches that each finish an issue change these files at the same time, and git merges whole lines.
  - When an issue is done, add its line at the end of `docs/status.md`, not to this file. That file merges with `merge=union` (`.gitattributes`), so both branches' lines are kept. Change an older line there in a change of its own: under union, two edits to the same line both stay.
  - Add to a list here as a new bullet, in its place in the list's order (the growing lists are sorted by name: a test file, a seed mode, an action, a path). Two branches' bullets then usually land in different places and merge cleanly; two added at the end of the same list conflict.
  - Keep each line under about 400 characters: split a long one into sub-bullets.
  - Merge `main` into the branch locally before merging its PR: GitHub's merge button reportedly ignores `merge=union`.
- **Review before every PR.** Before opening a PR, Ali runs `/pre-pr-audit` (mechanical checks; any failure is fixed first) and `/pr-architecture-review` (complexity the change doesn't need). Claude doesn't start either skill on its own; when an issue's work is ready, it suggests that Ali run them.
- If something outside the current issue needs doing, flag it (or draft a new issue) instead of quietly doing it.

## UI work: use the `clean-ui` skill

Any change someone will see in `web/` goes through the `clean-ui` skill (Ali, Dec 9, #50): a page, a component, styles, motion, or wording on screen.
- The skill is in this repo at `.claude/skills/clean-ui/`, copied from Ali's `alihusseini07/clean-ui`.
- It runs five other skills that must be installed in `~/.claude/skills/`: `tailwind-v4`, `baseline-ui`, `ux-heuristics`, `web-design-guidelines` and `accessibility`. If one is missing, it says which and stops; ask Ali before going on without it.
- They run in a fixed order: `tailwind-v4` for tokens, `baseline-ui` as the guardrail while building, then a review with `ux-heuristics`, `web-design-guidelines` and `accessibility`.
- Run it yourself at the right moments, without being asked.

**Which part, when:**

- **`/clean-ui theme`:** when the theme itself changes. That means adding or changing a token in `web/src/index.css` (a colour role, a radius, the type scale, a font), changing dark mode or the theme script in `index.html`, or adding a status colour. It isn't for styling one component: use the existing tokens for that.
- **`/clean-ui build <what>`:** when building or restyling something on the page. That means a new component or page, a new layout, a restyled section, or new motion.
  - It keeps the `baseline-ui` guardrail on while you write it.
  - Use semantic token classes only (`bg-surface`, `text-muted`, `border-border-input`), never palette classes (`slate-500`) or `dark:`.
  - If a colour is missing, add a token through `theme`.
- **`/clean-ui review <files or page>`:** on what was built, before reporting a stage, and once more across the whole change before the PR.
  - Check it rendered, not just the code: light and dark, desktop width, and phone width. Chrome won't shrink below about 500 px, so use a 390 × 844 same-origin iframe for phone width.
  - Give one combined list, most severe first, with where, which skill, why and the fix.
  - Show the findings to Ali and fix only the ones he picks; record the rest in the plan doc as follow-ups.
- **Small tweaks Ali dictates** (a colour, a line, a spacing): make them through tokens and check them in the browser. They don't need their own `build` or `review`; the stage's review covers them.
- **Not needed** for changes nobody sees: `web/src/lib/` logic, tests, types, or docs.

**Also, for UI work:**

- **Ali looks before the review (Ali, Dec 10).** Build the UI work as usual, then stop before `/clean-ui review`: show it (screenshots in light and dark, desktop and phone) and wait for Ali's input. Make his changes, then run the review, fix the findings he picks, and move on.
- **End every UI stage with a "see it yourself" walkthrough.** Give fresh seeded links (`node supabase/tests/seed-brief.mjs`), the window size, what to click and what it should show, and what isn't done yet.
- **Keep the house style (#50):**
  - rounded everywhere: `rounded-control` and `rounded-card`, with `rounded-full` only for pills, avatars and dots (inline code keeps a small `rounded-md`, or it would look like a pill; a multi-select tick box keeps `rounded-sm`, or it would look like a radio button, Ali, Dec 10, #17);
  - Pool, the one brand colour (#89, Ali, Dec 10), scattered across the app, quiet but visible: the Tee drop mark, the top bar's diagonal tint, filled primary buttons, field edges, the side panel's header, viewers' and the host's bubbles, the selected option, the open card's outline, light Pool on hover, selection and the focus ring (the `brand` tokens, `accent` and `border-input` in `index.css`).
    - A filled Pool button's (and a switch that's on) focus ring is the text colour, not Pool, so it shows (#87, `accentFill`).
    - Real links (not text buttons) use `text-brand-text`.
    - Status keeps its own colours: the Live pill stays green, and "Sharing stopped" is red (#80).
    - Claude's orange only for its own mark; the Settings page's Sign out is a button with a red accent (Ali, Dec 10, #59);
  - no filled boxes for structure: space and soft lines instead;
  - sentence case;
  - motion through `motion/react`, short and eased, and instant under reduced motion.

## Repo layout

- `.claude/skills/` — skills for working on this repo, not shipped to hosts (the plugin's skills are in `plugin/skills/`). The first two are copied unchanged from subkonshis (#34).
  - `pre-pr-audit/` — `/pre-pr-audit`: checks the branch against this file's rules and commands, and reports pass or fail per section.
  - `pr-architecture-review/` — `/pr-architecture-review`: up to 10 findings on complexity the change doesn't need.
  - `clean-ui/` — `/clean-ui theme | build <what> | review <files or page>`: the UI pass (see "UI work" above). Copied unchanged (`SKILL.md` and `README.md`) from Ali's `alihusseini07/clean-ui` (d663e69); change it there first, then copy it here (#50).
- `.github/workflows/ci.yml` — CI on every PR to `main` and push to `main` (#31); a PR runs only the jobs its changes can affect (#94); see "Commands".
- `.github/workflows/deploy-supabase.yml` — deploys migrations and Edge Functions to the hosted project on merge to `main`, then smoke-tests the function (#83); see "Deploying".
- `.claude-plugin/marketplace.json` — makes this repo a plugin marketplace (`tap-in`), pointing at `./plugin`.
- `.gitattributes` — `docs/status.md merge=union` (#115), so two branches' new status lines are both kept. Never `CLAUDE.md`: there, union would keep both versions of an edited line.
- `plugin/` — the Claude Code plugin hosts install. Plain JavaScript, no npm dependencies and no build step: installed plugins run as cloned. Hosts need Node 20+.
  - `.claude-plugin/plugin.json` — manifest: `userConfig` (`server_url`, defaulting to the hosted function since #32; `gated_commands`; `wake_on_notes`, #78; `share_files`, #100) and `network.hosts`.
    - #127: `version`, raised with every change to `plugin/`; and `copy_links` in `userConfig`.
  - `hooks/hooks.json` — the eight hooks, each running `scripts/hook.sh <Event>`.
    - PermissionRequest's `timeout` is 360 s, for its 3-minute wait for a permission prompt (#16) and 5-minute wait for Claude's question (#17).
    - SessionEnd has no `timeout`: a plugin's can't raise its 1.5 s budget.
    - Stop has a second entry, `Listen` (#78), with `asyncRewake`, `rewakeMessage`, `rewakeSummary` (equal to `steps.mjs`'s `WAKE_SUMMARY`, by a test) and a 3600 s timeout.
  - `scripts/hook.sh` — checks for Node (message at SessionStart only), then runs `hook.mjs`.
  - `scripts/hook.mjs` — the one hook script. Fails open.
  - `scripts/share.mjs` — local state and the server call, shared by `hook.mjs`, `mcp.mjs`, `steps.mjs`, `gate.mjs` and `question.mjs`:
    - share files, `startShare`, `settings.json` and `forWhom` (#8), `/ask-teammate`'s command files (#11), and `callFiles`, the one store for per-call files (ask_teammate's `calls/`, #8; #16's prompt notes in `prompts/`; #17's question files in `questions/`);
    - #59's device key (`device.json`), `postStatus` for a reply whose status matters, and (#100, Stage 7) the context Claude keeps (`readContext`, `writeContext`, in `context/`), `KEEP_CONTEXT` and `shareFiles`.
    - #71: `SHARE_TOOL`; `startShare`'s `open` and `limitedTo` (`audienceFrom`, `audienceLine`); the session's switches (`switchesFrom`, `viewersCan`).
    - #117: the Settings page's Claude Code settings: `accountSettingsFrom` (`start`'s `settings`, kept as the share's `account`), `accountOf`, the stricter-wins rules (`filesOn`, `wakesOn`, `askPromptFor`) behind `shareFiles`, `wakeOnNotes` and `askPrompt` (each given the session), and `accountLine`.
  - `scripts/account.mjs` — `/tap-in:connect` (#59): from the terminal (`link_start`) or with a code from the web (`link_claim`); the link, code and email go to the host's line only. The device key file itself is in `share.mjs` (`readDeviceKey`, `newDeviceKey`, `saveDeviceKey`).
  - `scripts/clipboard.mjs` — the host's clipboard (#127, moved from `account.mjs`): `copyToClipboard` (best effort; never headless, with `copy_links=off`, or under `node --test` without `TAP_IN_CLIPBOARD`) and `FOR_CLAUDE_COPIED`. Used by `account.mjs` and `hook.mjs`.
  - `scripts/session-end.mjs` — how a share stops (#4, #43): `stopShare` (local first, then the server), the detached `hook.mjs --finish-stop` that finishes pending stops, `sessionEnd`, and the one-time notices for the host. Imported by `hook.mjs`.
  - `scripts/auto-update.mjs` — `turnOnAutoUpdate` (#127): SessionStart's once-only `autoUpdate: true` for the `tap-in` marketplace in Claude Code's `settings.json`, and `AUTO_UPDATE_LINE`, the host's line. Imported by `hook.mjs`.
  - `scripts/steps.mjs` — `stepFor`: what each event sends while shared (#5, #6), and `textCleaner`, the same redaction for `ask_teammate`'s brief (#8); also the text helpers `str`, `cut` and `cutBlock`. Imported by `hook.mjs`, `mcp.mjs` and `answers.mjs`.
  - `.mcp.json` and `scripts/mcp.mjs` — the MCP server (#8): `ask_teammate`, `set_ask_prompt`, `set_context` (#100) and `share_with` (#71), hand-written JSON-RPC over stdio with no SDK. It's an entry script, like `hook.mjs`.
  - `scripts/brief.mjs` — the tools' schemas, `prepareAsk`, which checks and redacts a brief, and `prepareHostNote` for the host's note (#11): pure functions, used by `mcp.mjs` (and `HOST_NOTE_MAX` by `hook.mjs`) and tested directly (#8), as `steps.mjs` is for `hook.mjs`.
  - `scripts/answers.mjs` — `deliveryOutput`: words a claim's answers (#10) and viewers' steers (#14) for Claude (`additionalContext`, each labelled as not from the host) and the host. Imported by `hook.mjs`.
  - `scripts/guard.mjs` — `touchesTapIn` (#14): does a tool call name Tap In's local folder or its server? `hook.mjs` denies it at PreToolUse.
  - `scripts/gate.mjs` — synced permission prompts (#16): the hard-to-undo list (`gatedBy`), PreToolUse's call notes and forced `ask` (`findCall` finds a prompt's call, for #17 too), PermissionRequest's approval (`approvalFor`) and wait, and PostToolUse's close. Imported by `hook.mjs`.
  - `scripts/question.mjs` — Claude's questions from the page (#17): what's sent (`questionsFor`), PermissionRequest's cards and wait, mapping answers back (`answersFrom`, `hostPicks`), and PostToolUse's line for Claude and the host, or the close. Imported by `hook.mjs`.
  - `scripts/listen.mjs` — the idle listener (#78): `listen` (poll, print, ack, exit 2), the per-session lock (`endListener`) and the host's wake lines (`takeWakeLines`). Imported by `hook.mjs`.
  - `scripts/wait.mjs` — PermissionRequest's wait for the page (`waitForPage`): poll, step aside when sharing stops or the server is down, close on time-out; and `closeOnStop`, the close when the host's No or Esc ends the hook. Used by `gate.mjs` and `question.mjs`.
  - `scripts/send.mjs` — the detached sender (#107): `sendDetached` hands a hook's requests nobody waits for (PreToolUse's step, a file change, the ack) to `hook.mjs --send` on its stdin; `sendAll` posts them in order (`hook.mjs` reads its stdin, as for every event). Used by `hook.mjs`.
  - `scripts/skills.mjs` — the project's skills (#78): `projectSkills` (what `start` sends) and `allowedSkill` (the check before a skill request reaches Claude), read from `.claude/skills/*/SKILL.md` frontmatter. Used by `hook.mjs`, `mcp.mjs` and `answers.mjs`.
  - `scripts/text.mjs` — text helpers with no imports of their own (Node's aside: #80 reads the terminal's width), so any script can use them without an import cycle (#59):
    - `str`, `cut`, `cutBlock`, `lineCount` (#100: `steps.mjs` and `files.mjs`);
    - `viewerText` and `viewerName` (untrusted text made safe for the host's terminal: viewers' notes and names, and an account's name and email from the server);
    - `styled` (terminal colour; `NO_COLOR` leaves it out);
    - `block`, `TONE`, `bold` and `dim` (#80: the host's coloured blocks, wrapped with the bar on every line);
    - `splitWhy` (#105: a Bash description's "Why:", for `gate.mjs` and `steps.mjs`).
    - `headless` (#127, from `listen.mjs`: a `-p` or SDK run, for `listen.mjs` and `clipboard.mjs`).
    - `copiedLine` (#127: the "Copied to your clipboard." line under a copied link, for `account.mjs`, `share.mjs` and `hook.mjs`).
    - `steps.mjs` and `answers.mjs` re-export what they used to define.
  - `scripts/teammates.mjs` — sending to a teammate or a team (#84): `fetchTeammates` (the `teammates` lookup; `cleanTeammates`, `cleanTeams`), `matchTeammate` (names and teams, on the laptop; never roles, #71), `teammateLabel`, `collaborateRecipient` and `askRecipient` (the two commands' outcomes, with the host's line and Claude's), and the pick question's `pickShown` and `takePick`.
    - #71: `shareWithRecipient`, `share_with`'s match (anyone, one teammate or team by full name, or why not).
    - Imported by `hook.mjs` and `mcp.mjs`.
  - `scripts/redact.mjs` — the redactor (#6): `redact`, `knownValues`, `head`; and (#100) `redactLines`, a whole file with every line kept. Used by `steps.mjs` and `share.mjs`.
  - `scripts/files.mjs` — file changes (#100): `fileChangeFor` (a Write's or Edit's redacted diff and whole file), `briefFiles` (a brief's affected files), `secretFile`, `gitIgnored`, `projectFile`, `applyHunks`, `affectsPath`. Used by `hook.mjs` and `mcp.mjs`; `steps.mjs` gives it `fileCleaner`.
  - `skills/collaborate/` — `/collaborate`; `skills/stop-sharing/` — `/tap-in:stop-sharing`. Both only repeat the hook's result.
  - `skills/connect/` — `/tap-in:connect` (#59): only repeats the hook's result, never the link or code.
  - `skills/ask-teammate/` — `/ask-teammate` (#11): has Claude write the brief and call `ask_teammate`; `$ARGUMENTS` steers it and becomes the host's note.
  - `test/` — `node --test` tests. They pass their own `CLAUDE_PLUGIN_OPTION_SERVER_URL` (a fake local server), so they never reach the hosted project. `TAP_IN_COLUMNS` fixes the terminal width the host's blocks wrap to (#80). `TAP_IN_SEND_LOG` (#107) notes each detached sender started and done, so `test/senders.mjs` lets a test wait for the requests a hook left to it.
    - #127: `TAP_IN_CLIPBOARD` is a fake clipboard; without it, nothing is copied under `node --test`. `auto-update.test.mjs` uses a temp `CLAUDE_CONFIG_DIR`, and the hook only touches settings from an installed copy, so no test reaches the real `~/.claude`.
- `supabase/` — Supabase CLI project.
  - `config.toml` — local stack settings. Anonymous sign-ins are on (#3). #59: `site_url` is the dev server, 100 emails an hour, and the sign-in template; read the emails at Mailpit (`supabase status`). Never `supabase config push` it to the hosted project: its `site_url` and rate limits are the local stack's (#32). The hosted project's settings are made in the dashboard (see "Deploying").
  - `templates/invite.html` — the team invite email (#84), sent by the `invite` function to an address with no account. The hosted project's "Invite user" template is set to it by hand (see "Deploying").
  - `templates/sign_in.html` — the sign-in email (#59): a 6-digit code and a link. The hosted project's "Magic Link" and "Confirm signup" templates are set to it by hand (see "Deploying").
  - `migrations/` — the schema. Create a migration with `supabase migration new <name>`, never by hand.
  - `tests/database/` — pgTAP tests (`supabase test db`; the push's message checks skip where Realtime isn't running, as in CI), one file each (`<name>.test.sql`), in name order:
    - `access`: the access rules
    - `accounts`: accounts (#59)
    - `agreements`: agreeing to what Tap In does (#98)
    - `answers`: leasing and acknowledging answers (#10)
    - `approvals`: approvals (#16)
    - `collaborate`: starting and stopping sharing
    - `dashboard`: the dashboard's lists, its inbox hints and their policy (#60)
    - `decisions`: creating decisions (#8)
    - `devices`: linking Claude Code (#59)
    - `files`: file changes and a brief's files, their access and their deletion at a stop (#100)
    - `idle_sessions`: ending idle sessions (#43)
    - `notifications`: an account's notification switches, and the invite and new-brief inbox hints (#121)
    - `plugin_settings`: Claude Code settings from the Settings page, own row only, never on a session (#117)
    - `presence`: who can see and join presence (#15)
    - `questions`: Claude's questions (#17)
    - `record_and_claim`: recording a step and claiming in one call (#107: `record_and_claim`, `claim_delivery`)
    - `retention`: deleting ended sessions after 7 days (#101)
    - `session_ended`: the stop push
    - `sharing_steps`: the `sharing` steps written when sharing starts and stops (#79)
    - `skills`: the project's skills and skill requests (#78)
    - `steers`: leasing and acknowledging steers (#14)
    - `steps`: recording steps
    - `team_invitations`: invites (#84)
    - `team_only`: a session sent to someone opens only for them and the host; adding, opening, `link_status` (#71)
    - `team_sends`: sends (#84)
    - `teams`: teams (#84)
    - `viewer_permissions`: what viewers can do, copied onto sessions and enforced (#71)
    - `web_codes`: web codes (#59)
  - `tests/realtime-check.mjs` — checks that:
    - live updates reach only browsers with a live link;
    - stopping sharing pushes `ended` to open pages (#13) but never the stop step (#79);
    - only viewers can join a session's presence channel (#15);
    - deleting an ended session sends other pages id-only deletes, none through the live page's filters (#101);
    - a host's switch reaches an open page as an update to its session (#71);
    - a session sent to someone stops reaching anyone else, who hears `access` and can't join again or its presence (#71);
    - a new brief hints the accounts that joined its session but not its host, and a team invite hints the invitee (#121);
    - a send hints only its recipient's private `inbox:` topic and the dashboard's presence join doesn't count as watching (#60; two fake accounts made with the admin API).
  - `tests/seed-brief.mjs` — seeds a fake session on the local stack, with every kind of step and a decision, and prints its `/d/` link. Seeded sessions open with a start step (#79) (#9, #50), and their Write and Edit rows carry file changes (a file edited twice, a new file, a too-big file), with two files attached to the full decision's brief (#100). Its modes, in name order:
    - `answer "…" …` answers the newest live session's waiting questions as Noor, with the labels given or each one's first option (#17)
    - `approvals` seeds a session with a waiting permission prompt and one of each closed kind (#16)
    - `approve` or `reject "…"` answers the newest live session's waiting prompt as Noor (#16)
    - `approve-device` approves the newest pending `/tap-in:connect` link as the fake account `fake-host@example.com` "Ali (fake)" (#59)
    - `clean` deletes them, and the fake accounts
    - `dashboard` gives "Noor (fake)" a dashboard: a session of Ali's she joined with an open brief, one sent to her team with a brief sent to her by name, and her own, with "Sam (fake)" (`fake-sam@example.com`) on the team and roles (#60)
    - `demo` is `full` plus the permission prompts a real session would hit, ending on a waiting `git push`
    - `full` adds two more decisions to flip through
    - `invite` has "Ali (fake)" invite "Noor (fake)" to the fake team "Research (fake)", a new invite each run, for her desktop notification (#121)
    - `limit [prompts] [questions] [notes]` turns those viewer actions off on the newest live session, and the rest on (#71)
    - `minimal`, `plain`
    - `questions` seeds a session where Claude asked questions, two waiting and one of each closed kind (#17)
    - `sent` sends the newest live session and its decisions to Noor's "Sent to you" (#84)
    - `settings [files-off] [wake-off] [ask-always] [list] ["cmd, cmd"]` sets "Ali (fake)"'s Claude Code settings, as the Settings page does; other words are extra commands (#117)
    - `steer "…"` sends a note as the fake viewer Noor to the newest live session, seeded or a real one shared on the local stack (#14)
    - `step` posts a live step to the newest one
    - `stop` stops sharing the newest live session through `stop_sharing`, so open pages end with the stop line (#79)
    - `team` puts "Ali (fake)" and "Noor (fake)" (`fake-noor@example.com`) on the fake team "Design (fake)" and prints its invite link (#84)
    - `watch [project]` has two fake viewers and Ali (fake) watch a seeded session for 10 minutes, for the avatars and the Teammates panel (#60)
  - `tests/account-check.mjs` — signing in with real emailed codes on the local stack (read from Mailpit) keeps a browser's joins, on a second browser too, and a stop still cuts the account off (#59).
  - `tests/local.mjs` — what those scripts share: the local stack's keys (refusing anything but the local stack) and `must()`.
  - `tests/check-functions.sh` — `deno check` on every Edge Function, behind `npm run typecheck:functions` and CI's `edge-functions` job (#42).
  - `functions/hook/` — the Edge Function the plugin calls. It builds links from `TAP_IN_WEB_URL` (default `http://localhost:5173`; on the hosted project, a secret set to `https://tap-in-live.vercel.app`, #32). Its actions, in name order:
    - `ack` (#10) marks a claim's answers and steers delivered (`ack_answers`, `ack_steers`).
    - `ask` (#8) creates a decision and its `/d/` link through `create_decision`, and stores a brief's `files` through `record_brief_files` (#100).
    - `event` (#4) records steps through `record_step` (#5), replies `{"live": false}` when the session isn't live (#43), and with `deliver: true` also leases pending answers (`claim_answers`, #10) and steers (`claim_steers`, #14) under one claim id, all in one database call (`record_and_claim`, #107; the lease alone is `claim_delivery`, which `listen` uses too).
    - `file` (#100) stores a Write's or Edit's file change through `record_file`.
    - `gate` (#16) puts a permission prompt on the page (`create_approval`).
    - `gate_result` (#16) polls or closes it (`approval_result`).
    - `link_claim` (#59, with no session id).
    - `link_start` (#59, with no session id).
    - `listen` (#78) is the idle listener's lease, the same claims as `deliver` with no step, waiting up to `wait_s` (20 s) on the server.
    - `question` (#17) puts Claude's questions on the page (`create_questions`).
    - `question_result` (#17) polls or closes them (`question_result`).
    - `start` (#4) also takes a `device_key` (#59) and stores the project's skills (#78).
      - #71: `open` opens the link to anyone (`open_link`); the reply adds `limited_to` (who may open it, `link_audience`) and `viewers` (the session's switches).
      - #117: a linked host's reply adds `settings` (`plugin_settings`), read before sharing starts; a failed read stops the start.
    - `stop` (#4).
- `web/` — Vite + React + TypeScript, Tailwind v4, React Router, Motion (`motion/react`) for animation, `react-markdown` and `remark-gfm` for Claude's replies (#80), `prism-react-renderer` for the file panel's syntax colours (#100), Geist and Geist Mono (`@fontsource-variable`, self-hosted); tests with Vitest. Pages, in path order:
  - `/` (signed out, the homepage, #91; signed in, the dashboard, #60; from #84 until #60, signed in, Home: team invites (Join, Decline), then cards for what teammates sent you or your teams)
  - `/account` (redirects to `/settings`, with its query, hash and state, #117)
  - `/connect/<token>` (approve linking Claude Code, #59)
  - `/d/<token>` (the same page as `/s/<token>`, with the decision panel open on that decision; `?decision=<id>` keeps the open decision in the address) (#50)
  - `/how-to-use` (every command, its fields, and the live page, readable signed out, #60)
  - `/join/<token>` (a team's invite link, #84)
  - `/s/<token>` (live session, opened from the `/collaborate` link)
  - `/settings` (the account: its name and linked Claude Code, with the setup steps when none is linked, #59, #98; what viewers can do, #71; Claude Code settings, #117; teams; sign out. `/account` until #117)
    - #87: in categories, one at a time (`?section=`: Account, Claude Code, Live sessions, Teams, Notifications), from a list beside them (tabs on phones); a dot on Claude Code while an agreement waits.
  - `/sign-in` (sign in or sign up with an email code, then back to `?next=`, or for a new account's first sign-in to `/welcome`, #59, #98)
  - `/teams` (team tabs; each team's members with roles, Invite by email or link, pending invites, "Sent to this team", and the owner's Remove and Delete; #84)
  - `/welcome` (setting up Claude Code, #98)
  - `/what-tap-in-does` (the Agree page: everything the plugin does and sends, readable signed out, #98)
  - `vercel.json` — the Vercel deploy (#32): the install command (`cd .. && npm ci -w web`, which skips the root's Claude Code CLI), the rewrite to `index.html`, and the `Referrer-Policy` header.
  - `src/index.css` — the theme (#50): semantic colour tokens with light and dark values, mapped into Tailwind with `@theme inline` (`bg-surface`, `text-muted`, `border-border-input`…), two radii (`rounded-control`, `rounded-card`) and the type scale, with `text-display` for the homepage's headline and the `terminal` colours for its drawing of Claude Code (#91).
    - Components use only these, never palette classes or `dark:`, so a restyle is a token change.
    - `index.html` sets the theme before first paint; `src/lib/theme.ts` keeps it and the browser bar in step.
  - `src/lib/database.types.ts` — generated Supabase types (`npm run db:types`); don't edit by hand.
  - `src/lib/supabase.ts` — the browser's client (publishable key only), made on first use so tests and CI need no `VITE_` settings.
  - `src/lib/liveSession.ts` — `connectLiveSession`: sign in, join, subscribe, load (#13); keeps the decision a `/d/` link opens (#9), and when this page heard that sharing stopped (`stoppedAt`, #79). Plain functions, tested with a fake client. `useLiveSession.ts` wraps it for React.
  - `src/lib/account.ts` — accounts (#59): `sendCode` and `verifyCode` (with the move ticket that keeps a browser's joins), `currentAccount`, `setAccountName`, `signOut`, the account's devices (`listDevices`, `disconnectDevice`), the approve page's `deviceLinkInfo` and `approveDeviceLink`, `createDeviceCode`, and (#98) `agreedVersion` and `agreeToTerms`.
    - Plain functions, tested with a fake client.
    - `useAccount.ts` wraps it for React, with `useIdentityGeneration`, which makes the live page connect again when the browser's user changes under it.
  - `src/lib/presence.ts` — `connectPresence` (joins the session's private presence channel and tracks the viewer's name) and `othersFrom` (the other viewers, cleaned up) (#15). `usePresence.ts` wraps it; the page connects it only while live.
  - `src/lib/files.ts` — the file panel's logic (#100): `diffRows` (line numbers, gaps folded and expanded from the whole file), `addedLines`, `entriesFor`, `changedFiles`, `attachedPath`, `fileOfStep`, `hunksFrom`.
  - `src/lib/highlight.ts` — syntax colours (#100): `languageFor`, `highlightLines`, `tokenClass` (the theme's `syntax-*` tokens), through `prism-react-renderer`; imported only by the lazily loaded panel.
  - `src/lib/brief.ts` — reads a decision's `brief` and `options` JSON safely (a malformed field drops out), words its status line (#9), and orders decisions for the panel (`decisionOrder`, #50; `byAsked` keeps a call's questions in Claude's order, #17);
    - what each kind is called (`kindName`, #16, #17);
    - an approval's status and whether it still awaits an answer (`awaitingAnswer`, #16);
    - a question's status, from the rest of its call (#17);
    - `formatClock`, a time in the viewer's clock (deadlines, and #79's sharing lines);
    - an approval's `does` (#80) and (#105) `why`, and `firstPart`, their first 300 characters before a "…";
    - `newAsk`, an ask that just arrived (#80).
  - `src/lib/steps.ts` — how the page words and groups steps (#50): past tense once finished (`pastTense`), an icon per tool, and runs of finished reads and searches folded into one row (`groupMinorSteps`).
  - `src/lib/answer.ts` — `sendAnswer`: joins again with a name given at answer time, then `answer_decision`, or for Claude's question its picks through `answer_question` (#17); maps each error to a reason (#10).
  - `src/lib/steer.ts` — `sendSteer`: the note bar's send; joins again with a name given at send time, then `send_steer`; maps each error to a reason (#14). With `skill`, a request to run a project skill (#78).
  - `src/lib/skills.ts` — `skillsFrom` (the session's `skills`, read safely), `leadingCommand` (a note typed as `/name`) and `hostOnlyCommand` (a plugin's command, a built-in or a lone `/name`, which the note bar won't send) (#78).
  - `src/lib/timeline.ts` — merges rows by id, orders the timeline, and splits summaries into code spans.
  - `src/pages/SessionPage.tsx` — the live page: a full-width chat (host prompts and steers as bubbles on the right; Claude's replies and action rows on the left), the note bar (#14), and the decision panel beside it on desktop or full screen on phones (#50).
  - `src/pages/session/` — the live page's parts, in name order:
    - `AskBanner` and `useNewAsk` (a new ask's banner above the note bar, #80)
    - `Avatar` (initials)
    - `DecisionPanel` (flips through open decisions; one answered while it's open keeps its place, #17)
    - `DecisionsButton` (the top bar's)
    - entries: `StepItem` with `StepGroup`, `SharingLine` for when the host started or stopped sharing (#79), `DecisionItem`, `ClosedApproval` for a closed permission prompt or question that folds out in place (#16, #17), `SteerItem`
    - `FilePanel` (#100; the file panel: the files list, or a file's Changes and File views, loaded lazily with Prism)
    - `FilesButton` (#100)
    - `filesContext` (#100; rows and a brief's Touches open a file)
    - icons and helpers
    - `Markdown` (Claude's replies, #80)
    - `NameForm`
    - `NoteBar` (a note to Claude; asks a viewer with no name for one once they start a note, #14; the `/` button, or a typed `/`, lists the project's skills, and a typed `/command` that isn't one says only the host can run it, #78)
    - `questionCall.ts` (`useOtherQuestions`: the rest of a question's call, from the page's `DecisionsContext`, #17)
    - `TeamOnly` (#71; a session sent to people this browser isn't: sign in, or another account)
    - the `useAnnouncements` and `useStickToBottom` hooks
    - `useFileTexts` (#100; fetches `file_texts` on open)
    - `viewerCan.ts` (#71; `ViewerCanContext`, `useHostOnly`: an ask the host turned off, worded as the host's)
    - `ViewerMenu` (the top bar's; name, theme, and everyone else watching, with the `Watchers` avatars that open it, #15)
  - `src/pages/SignInPage.tsx` — `/sign-in` (#59; Ali, Dec 10, after a Mobbin look): a centred column (`auth/AuthFrame.tsx`) with the email, six code boxes (`auth/CodeBoxes.tsx`, paste and auto-submit), then a new account's name; `auth/next.ts` keeps `?next=` on this site.
  - `src/pages/AccountPage.tsx` is `/settings` (and `AccountRedirect`, `/account`'s redirect, #117), and `src/pages/ConnectPage.tsx` the approve page, which sends a signed-out visitor to `/sign-in` and back.
  - `src/lib/teams.ts` — teams (#84): `myTeams`, `createTeam`, `inviteLink` (copy or reset), `inviteInfo`, `joinTeam`, `leaveTeam`, `removeMember`, `deleteTeam`, `setMemberRole`, `inviteByEmail` (the `invite` function), `pendingInvites`, `cancelInvite`, `myInvitations`, `answerInvitation`.
  - `src/lib/sends.ts` — what was sent to a team (`teamSends`, `sentLine`; what was sent to you is the dashboard's, #60).
  - `src/lib/pluginSettings.ts` — Claude Code settings on the Settings page (#117): `myPluginSettings`, `setPluginSettings`, `parseCommands` and `commandsText` (the extra commands, checked as the server does), and `TAP_IN_LIST` (pinned to `gate.mjs`'s `DEFAULT_GATED` by a test).
  - `src/lib/permissions.ts` — what a viewer may do (#71): `viewerCan`, `mayAnswer`, `offLine`, and the account's `myViewerPermissions` and `setViewerPermissions`.
  - `src/lib/time.ts` — `timeAgo` and `timeLeft`. Plain functions, tested with a fake client.
  - `src/pages/TeamsPage.tsx` and `teams/` — `/teams` (#84; Ali, Dec 11, after a Mobbin look):
    - team tabs (`?team=<id>`, wrapping on phones) and "New team";
    - `TeamSection`: the open team's header, with Invite and the owner's Delete; its members with roles and a "…" menu each (`RowMenu`: Change role, Remove, Leave); pending invites; and "Sent to this team";
    - `InviteDialog`: an email and role, or the link to copy or reset.
    - Every change asks first.
  - `src/pages/JoinTeamPage.tsx` — `/join/<token>`: sign in if needed, then "Join <team>?".
  - `src/pages/home/SentToYou.tsx` — `SentCard`, a sent session or decision, for a team's "Sent to this team" (the home page's list became #60's dashboard).
  - `src/pages/home/AccountTeams.tsx` — the Settings page's Teams: full-width rows with Manage and Leave (#87; cards before).
  - `src/lib/whatTapInDoes.ts` — the Agree page's one source (#98): its sections, `TERMS_VERSION`, what changed per version (`CHANGES`), and what it names for each part of the plugin (`PINNED`), which `whatTapInDoes.test.ts` checks against the plugin's own files.
  - `src/lib/welcome.ts` — who is sent to `/welcome` after signing in (`isFirstSignIn`, `goesToWelcome`).
  - `src/lib/dashboard.ts` — the dashboard's data (#60):
    - `sessionsFrom` and `needsFrom` (rows read safely; briefs for you by name first);
    - `connectDashboard` (load at once and on every `SUBSCRIBED`; reload, gathered for 800 ms, on the inbox hint, changes to sessions and decisions, and each listed session's stop topic; a step moves "last active"; listen-only presence for up to 20 joined sessions; stop topics for up to 60).
    - `useDashboard.ts` wraps it, reloading when the tab comes back (`useOnVisible.ts`, also used by the dashboard's invites and teammates).
    - The inbox topic is shared through `src/lib/inbox.ts` (`listenInbox`, #121): supabase-js keeps one channel per topic, and subscribing it twice throws.
  - `src/lib/notifications.ts` — desktop notifications (#121), while a Tap In tab is open:
    - `candidates` and `newNotices` (what notifies, its words and link; the first load only records, a resend never notifies);
    - `connectNotifier` (the inbox hint, then `my_sessions`, `needs_me`, `my_invitations` and the switches), `withLeaderLock` (one tab leads, by Web Lock), and `myNotificationSettings` / `setNotificationSettings`.
    - `useNotifier.ts`, mounted once in `App`, shows them with the browser's `Notification` for an account that granted it; `askPermission` and `usePermission` for the settings.
  - `src/lib/useReveal.ts` — jump, focus and ring briefly: the Need you tile and How to use's fields.
  - `src/lib/teammates.ts` — your teammates once each across teams, with each team's role (`teammatesFrom`), who's watching which session (`watchingByUser`), `useTeammates`.
  - `src/lib/howToUse.ts` — How to use's one source (#60): sections and entries (what to type, its fields, commands to copy, made-up examples, notes), pinned to the plugin's commands and settings by `howToUse.test.ts`.
  - `src/pages/home/Dashboard.tsx` — the dashboard (#60): the Need you and Live sessions tiles (Need you outlined in amber while anything waits; it jumps to the list, focuses it and rings it), the rail (`Invitations.tsx`, Needs you, `Teammates.tsx`) split by a rule from the sessions (at most three cards to a row), and a skeleton while it loads.
    - #121: `NotifyNudge.tsx` above the tiles, "Get notified when something needs you" with Turn on and ×, until this browser is asked or it's dismissed.
  - `src/pages/SignedInNav.tsx` — the signed-in top bar (#60): Dashboard, Teams, Settings (#117) and More (How to use Tap In, What Tap In does), a Pool outline on hover and a Pool fill on the current page; one menu on phones with Sign out.
  - `src/pages/SignedInAware.tsx` — gives the public pages the signed-in bar once the account is known.
  - `src/pages/HowToUsePage.tsx` — `/how-to-use` (#60): a legend, an "On this page" list that marks the section you're reading, outlined fields that jump to what they mean, and Copy only on commands to run as they are.
    - #87: centred and wider, as Settings is.
  - `src/pages/agree/` — setting up Claude Code (#98): `Sections` (the Agree page's sections, folding, with Open all), `SetupSteps` (Agree, Install, Connect, Try it; shared by `/welcome` and `/settings`; `AgreeStep` is also the Settings page's notice). `src/pages/WelcomePage.tsx` and `src/pages/WhatTapInDoesPage.tsx` are the two pages.
  - `src/pages/landing/` — the homepage, signed out (#91):
    - `Landing` (the hero, filling the screen and drawn larger on big monitors, and the footer),
    - `DecisionLoop` (the looping picture: one view at a time, Sam's Claude Code or the teammate's brief, for a designer, an architect and a team lead; plays only on screen, still under reduced motion, hidden from screen readers with a sentence in its place),
    - `ClaudeCode` (Claude Code drawn, with Tap In's blocks in the plugin's colours) and `scene.ts` (the fake decisions, the loop's phases, and when each line of Claude Code shows).
  - `src/pages/home/` — the Settings page's parts (#59; the account page until #117):
    - `Account` (name, Claude Code, sign out; since #98 the Claude Code section shows the setup steps when none is linked, and a notice when a linked account hasn't agreed to this version),
      - #87: in categories (`settingsSections.ts`'s `SETTINGS_SECTIONS` and `settingsPath`; the list and its pulsing dot in `SectionList.tsx`), with the agree notice folded.
    - `Devices` (linked Claude Code, Disconnect after one confirm),
    - `ViewerPermissions` (#71: what viewers can do, three switches saved as they're flipped; #87: headed "Live sessions", and with no Claude Code linked, "Set up Claude Code" instead of the switches),
    - `NotificationSettings` (#121: "Desktop notifications", this browser's permission and the account's five switches),
    - `PluginSettings` (#117: "Claude Code settings", in the Claude Code category since #87, once a Claude Code is linked; switches saved as flipped, extra commands saved with a button),
    - `ConnectCode` (a web code, waiting for it to be used),
    - and `CommandBox` (a command with Copy, #98).
  - `src/pages/ui/` — what every page shares (#87):
    - `styles.ts`: the button, input, inline code and card classes (class strings, not components): `accentFill` (a Pool fill with a focus ring in the text colour), `barTint` (the top bar's tint, on the side panels' headers too) and `barItem` (a top bar button: the signed-in links, and the live page's Files and Decisions);
    - `Modal` (the browser's `<dialog>`, #84) and `ConfirmDialog` on it;
    - `Switch`.
  - `src/pages/brief/Digest.tsx` — a decision's brief for the panel (#9, #50): `DigestInfo` (why you, small; the status; the host's note as a speech bubble, #11; then context, what it affects, evidence); `DecisionControls.tsx` is the choice pinned under it (the options; with `answering` they're buttons and `AnswerForm.tsx` is the confirm step, #10).
  - `src/pages/connection.tsx` — the settings check and connection messages.
- `README.md` — what Tap In is, the link to what it does, and how to install it (#98).
- `docs/` — plan and reference docs.
- `scripts/bench/` — benchmarks of what Tap In adds to a session (#107), not shipped: `hooks.mjs` times each hook as Claude Code runs it (fake server, local stack or hosted), `session.mjs` runs a fixed task in a fake project (`fixture/`) with and without the plugin and reports time, model requests and tokens.
  - See its README; results go to `results/` (gitignored).
  - Hosted runs are the host's own, outside Claude Code: the guard blocks them here.
- `scripts/check-plugin-version.mjs` — fails when `plugin/` changed but `plugin.json`'s `version` isn't higher than the base ref's (#127; default `origin/main`; merge `main` in first). Its tests: `scripts/check-plugin-version.test.mjs`. CI's `plugin-validate` runs both on PRs.
- Root `package.json` — npm workspaces (`plugin`, `web`) and the commands below. One `.env` at the root (copy `.env.example`); Vite reads it. An optional `.env.hosted` (gitignored, like every `.env.*`) points the local web app at the hosted project with `--mode hosted` (#32).

## Commands

Run from the repo root. Development needs Node 22.22+, 24.15+ or 26+ (for Vitest, React Router and jsdom), the Supabase CLI, and Docker (for the local Supabase stack). Hosts only need Node 20+ for the plugin; its tests pass on Node 20 and 26.

```sh
npm install                  # install everything (workspaces), including the pinned Claude Code CLI (~400 MB)
npm test                     # plugin (node --test) + web (Vitest)
npm run typecheck            # plugin (tsc --checkJs) + web (tsc -b)
npm run typecheck:functions  # deno check on each Edge Function (needs Deno 2.1.4; Docker form below)
npm run lint                 # web (oxlint)
npm run build                # web production build to web/dist
npm run dev:web              # web dev server at http://localhost:5173
npm run validate:plugin      # claude plugin validate --strict, for the plugin and the marketplace

supabase start               # local Supabase stack (Docker); `supabase status` prints URLs and local keys
supabase functions serve     # Edge Functions at http://127.0.0.1:54321/functions/v1/<name>
supabase stop                # stop the local stack
supabase db reset            # rebuild the local database from migrations/
supabase test db             # pgTAP tests of the access rules (supabase/tests/database/)
node supabase/tests/realtime-check.mjs  # live updates reach only browsers with a live link; stops are pushed; only viewers join presence; a send hints only its recipient's inbox; a new brief and a team invite hint theirs (#121) (local; 4 anonymous sign-ins and 2 admin-made fake accounts per run)
node supabase/tests/account-check.mjs   # signing in with emailed codes keeps a browser's joins (local; reads Mailpit; 2 anonymous sign-ins and 2 emails per run)
node supabase/tests/seed-brief.mjs      # a fake session with decisions on the local stack; prints its /d/ link (also: minimal, plain, step, steer "…", demo, approvals, approve, reject, questions, answer, approve-device, team, sent, dashboard, invite, watch, limit, settings, stop, clean)
npm run db:types             # regenerate web/src/lib/database.types.ts from the local schema
node scripts/bench/hooks.mjs --server fake   # each hook's time (#107; also local, hosted)
node scripts/bench/session.mjs --runs 3      # a fixed task with and without Tap In: time, requests, tokens (#107; uses your Claude plan)

npm run dev -w web -- --mode hosted  # the local web app against the hosted project (needs .env.hosted)

claude --plugin-dir plugin   # run Claude Code with the plugin loaded from this folder (hosted server, the default)
claude --plugin-dir plugin --settings '{"pluginConfigs":{"tap-in@inline":{"options":{"server_url":"http://127.0.0.1:54321/functions/v1/hook"}}}}'
                             # the same, against the local stack (hooks and the MCP server)
```

For `-p` test runs, use the full `/tap-in:collaborate`. A `-p` run's share ends when the run does (SessionEnd, #43). Install it the way a host would: `/plugin marketplace add alihusseini07/tap-in`, then `/plugin install tap-in@tap-in`. A `--plugin-dir` plugin's id is `tap-in@inline`; an installed one's is `tap-in@tap-in`, so use that in `pluginConfigs` for an installed copy.

## Deploying (#32, #83)

Every deploy happens on merge to `main`:
- **The web app:** Vercel redeploys it on every push to `main`.
- **The database and the Edge Functions:** `.github/workflows/deploy-supabase.yml` deploys them (#83).
  - **When:** on pushes to `main` that touch `supabase/migrations/`, `supabase/functions/`, `supabase/config.toml` or the workflow itself; or by hand from the Actions tab ("Deploy Supabase" → Run workflow).
  - **Steps:**
    1. `supabase link`;
    2. `supabase db push --linked --include-all --yes`, migrations first;
    3. `supabase functions deploy --use-api`, every function, no Docker;
    4. a smoke test: `start` must return a `https://tap-in-live.vercel.app/s/` link, and `stop` must revoke it. `stop` always runs, so a failed check leaves no live link.
  - **Its token:** `SUPABASE_ACCESS_TOKEN`, an environment secret in the `production` environment, which only `main` can use.
    - It's a personal access token named "tap-in GitHub Deploy", limited to the `tap-in` project. It was made Dec 10 with a **30-day expiry (about Jan 9, 2027)**. After that, runs fail at `supabase link` until it's replaced.
    - **Permissions,** everything else No access:
      - Project settings: read;
      - Database: read and write;
      - Migrations: read and write;
      - Connection pooling: read;
      - API keys: read;
      - API key secrets: read;
      - Edge Functions: read and write.
    - `supabase link` needs both API-key rows: without the first it fails naming `api_gateway_keys_read`; without the second it's refused at `GET …/api-keys`, which returns key values.
    - **To replace it,** at https://supabase.com/dashboard/account/tokens (tokens can't be edited):
      1. make a new token with the same permissions;
      2. in your own terminal, with `SUPABASE_ACCESS_TOKEN` exported, check it with `link`, `db push --linked --include-all --dry-run` and `functions deploy --use-api`;
      3. update the environment secret;
      4. delete the old token.
  - **Limits:**
    - only one deploy runs at a time, and none is cancelled halfway;
    - it never runs on pull requests, never `config push`es, and never pushes `seed.sql`;
    - every run adds a function version, even with no code change, because Supabase bundles it;
    - each smoke test leaves one ended, fake `deploy-check` session, deleted 7 days later (#101).
  - **If a run fails,** GitHub emails whoever merged. Fix forward in a new PR, or deploy by hand with the steps below.

**By hand,** for a first deploy, a failed run, or a check (the same commands the workflow runs):

1. **Log the CLI in once:** `supabase login`, in a terminal of its own. It needs a TTY, so `! supabase login` inside Claude Code fails. Then `supabase link --project-ref felvhjsudefownltvgub` (no database password needed).
2. **Migrations:** `supabase db push --linked --include-all --dry-run`, then the same without `--dry-run`. Always pass `--linked`: the CLI warns that a bare `db push` will target the local database in its next major version. It never pushes `seed.sql`.
3. **The functions:** `supabase functions deploy --project-ref felvhjsudefownltvgub --use-api`. It reads `verify_jwt = false` from `config.toml`; `supabase functions list --project-ref felvhjsudefownltvgub` shows it.
4. **Its link base, once:** `supabase secrets set TAP_IN_WEB_URL=https://tap-in-live.vercel.app --project-ref felvhjsudefownltvgub`. It takes effect without a redeploy. The function gets `SUPABASE_URL` and `SUPABASE_SECRET_KEYS` from the platform.
5. **Check it:**
   - `supabase db query --linked "…"`: two presence policies and (#60) the inbox policy on `realtime.messages`; `end-idle-sessions` and (#101) `delete-ended-sessions` in `cron.job`; `sessions`, `steps`, `decisions`, `steers` and (#100) `files` in the `supabase_realtime` publication (never `file_texts`);
   - a `start` for a random UUID returns a `https://tap-in-live.vercel.app/s/…` link, and `stop` revokes it. Run it from a session without the plugin, because the guard blocks commands that name the hook URL.

**Settings made in the dashboards, not in code:**
- **Supabase:** anonymous sign-ins on; their rate limit 300 an hour per IP (the local stack's is 30); CAPTCHA off (the page sends no token); Realtime "Allow public access" on, for the `session:<id>` stop broadcast.
  - **#59, sign-in emails:**
    - "Confirm email" on (Authentication → Sign In / Providers → Email; Supabase's default). Off, an anonymous user could attach anyone's email without proving it. `is_account()` also wants a confirmed email;
    - custom SMTP (Authentication → Emails → SMTP Settings), since the built-in sender reaches only the organization's members, at 2 emails an hour;
    - URL Configuration: Site URL `https://tap-in-live.vercel.app`, Redirect URLs `https://tap-in-live.vercel.app/**` and `http://localhost:5173/**`;
    - the "Magic Link" and "Confirm signup" templates: subject `Your Tap In sign-in code`, body from `supabase/templates/sign_in.html`;
    - **#84, the "Invite user" template:** subject `You're invited to a team on Tap In`, body from `supabase/templates/invite.html`. The `invite` function sends it, through the same custom SMTP and its hourly limit;
    - Authentication → Providers → Email: "Email OTP Length" 6 and "Email OTP Expiration" 3600 s, as the local stack and the email's "works for one hour" assume (the page takes 6 to 10 digits).
- **Vercel** (project `tap-in`, Hobby): Root Directory `web`, with files outside it included (the lockfile is at the root); Vite preset; Node.js 24.x; `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for Production and Preview; Vercel Authentication on Standard Protection.
  - Vercel's Supabase integration stays off: it would copy the secret key into Vercel.
  - The production domain is `tap-in-live.vercel.app`; `tap-in-indol.vercel.app` redirects to it.

**CI** (`.github/workflows/ci.yml`) runs on every PR to `main` and every push to `main`. All jobs except `changes` and `actionlint` are required to merge by branch protection on `main` (#31; `edge-functions` since #42). The deploy workflow (`deploy-supabase.yml`, see "Deploying") isn't a check: it runs only after a merge, and `actionlint` lints it.

**A PR runs only the jobs its changes can affect (#94).** A first job, `changes`, lists the PR's files (`dorny/paths-filter`, pinned to a commit), and each job below has an `if:` on its answer.
- **Why `if:`, not a `paths:` filter:** a job skipped by `if:` still reports, and GitHub counts it as passing a required check. A workflow skipped by `paths:` never reports, so the required checks would wait forever.
- **Every job runs** (`actionlint` on PRs only, as before) on a push to `main`, on a PR that changes `ci.yml`, and if `changes` fails (fail open: the jobs use `!cancelled()`, not the implicit `success()`). `secret-scan` always runs.
- **Why a job skipped:** a skipped job shows "Skipped" (grey, not a green tick) and runs no steps, so `changes`'s run summary has a table: each job, whether it runs, and why (the file that matched, "`ci.yml` changed", a push, or "no matching changes").
- **Adding a job or a path it reads:** add a filter for it in `changes`, an output, and the `if:`. A path missing from a filter means a PR that breaks the job can skip it; the push to `main` still catches it after merge.
- A docs-only PR runs `changes` and `secret-scan` alone. Each job's paths are listed with it below.

- **`plugin-validate`:** `npm ci`, then `npm run validate:plugin` (no login needed). Runs for `plugin/`, `.claude-plugin/`, `package.json`, `package-lock.json`.
  - `--strict` matters: without it, a misspelled hook event or type passes, and that hook then never runs.
  - The Claude Code CLI is a root devDependency pinned to an exact version, so `npm run validate:plugin` uses the same `claude` locally and in CI, whatever version you have installed globally.
  - #127, PRs only: `node --test scripts/check-plugin-version.test.mjs`, then `scripts/check-plugin-version.mjs` against the fetched base branch, so a change to `plugin/` must raise `version`. It also runs for `scripts/check-plugin-version*`.
- **`secret-scan`:** gitleaks over the PR's (or push's) new commits, with the default rules and no allowlist. See Rules for fake keys in tests.
  - It skips merge commits, so a key added only while resolving a conflict isn't scanned. The full-history command below catches it.
  - GitHub's push protection let an all-`x` fake key through (#31), so don't count on it for keys like that.
- **`test`:** `npm ci`, then `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`, on Node 24. Runs for `plugin/`, `web/`, `package.json`, `package-lock.json`.
- **`plugin-node20`:** `npm test -w plugin` on Node 20, the minimum for hosts. Runs for `plugin/` and `package.json`.
- **`supabase`:** `supabase db start` (database only; applies `migrations/`; no Realtime service, so `session_ended.test.sql`'s message checks skip), then `supabase test db`, then `npm run db:types` must leave `web/src/lib/database.types.ts` unchanged. The Supabase CLI is pinned in `ci.yml` to the version the types were generated with (2.122.0).
  - Runs for `supabase/migrations/`, `supabase/tests/database/`, `supabase/config.toml`, `supabase/templates/` (named in `config.toml`), `supabase/seed.sql`, `web/src/lib/database.types.ts` and `package.json` (`db:types`).
- **`edge-functions`:** Deno 2.1.4, then `npm run typecheck:functions`, with no `npm ci` (#42). Runs for `supabase/functions/`, `supabase/tests/check-functions.sh` and `package.json`.
  - The edge runtime strips types without checking them, and `npm run typecheck` doesn't cover `supabase/functions/`, so this is the only type check the functions get.
  - It checks every `supabase/functions/*/index.ts` with that function's `deno.json`, so a new function is covered without changing CI.
  - Deno is pinned to the version inside the edge runtime the pinned Supabase CLI runs (`edge-runtime --version` in `edge-runtime:v1.77.8` prints `deno 2.1.4`). Move it with the CLI pin.
  - `--no-lock`: no `deno.lock` is written or committed, so the imports' ranges in `deno.json` resolve fresh, as on deploy (`supabase functions deploy`, see "Deploying"). A new upstream release can fail it with no code change; pin that import in `deno.json` if so.
- **`actionlint`:** lints the workflow files. PRs only, and only when `.github/workflows/` changed.

To check locally before pushing, run the commands above.
- The Realtime check (`node supabase/tests/realtime-check.mjs`) isn't in CI, since it needs the full stack, so run it locally when access rules or Realtime change.
- For the secret scan: `docker run --rm -v "$PWD":/repo zricethezav/gitleaks:v8.30.1 git /repo --log-opts="origin/main..HEAD"` (drop `--log-opts` to scan the full history, merge commits included).
- For the Edge Functions without Deno installed: `docker run --rm -v "$PWD":/repo:ro -w /repo denoland/deno:2.1.4 sh supabase/tests/check-functions.sh`.

## Docs

- `docs/status.md` — what each finished issue added, one line per issue, oldest first (#115); merged with `merge=union`.
- `docs/plan.md` — the product plan: Tovi's feedback, decision brief design, deadlock handling, schedule, stretch goals, use cases.
- `docs/claude-code-integration.md` — Claude Code hooks, plugins and question answering: what we rely on, with sources.
- `docs/data-model.md` — the Supabase tables, who can read and write them, the link flow, exactly-once delivery and Realtime notes.
- `docs/plans/` — one plan doc per issue (`YYYY-MM-DD-<issue#>-<feature>.md`, from `TEMPLATE.md`).
- `docs/explorations/` — research write-ups (`YYYY-MM-DD-<topic>.md`), not decisions: what the MicroMentor paper (Tovi's, CHI 2020) suggests for giving a teammate context; what an OpenRouter key could add, and typed model calls.

Keep the docs current: when a decision changes the plan, update `docs/plan.md` in the same change.
