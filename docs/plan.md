# Tap In: plan

Multiplayer for Claude Code. AXL hackathon, week of Dec 7, 2026 · showcase Mon Dec 14 · updated Dec 8 after Tovi's feedback.

## Tovi's feedback (Dec 7)

- When a session is sent to a designer / team lead / architect: what do they see, and how do they get context?
- Find a good way to give them a digest of the context for the informed decision they're supposed to make. What should be summarized and highlighted for that person?
- How do you minimize the friction to understand the info and respond?
- What happens when Claude asks someone else and you're deadlocked waiting for a response?
- Focus on the first use case.
- Get input from other Labs people.

**What changed (decided Dec 8):** two core features, one shared foundation.

- **Decision hand-off (main focus, ~2/3 of effort):** Claude (or the host) sends one decision to the right teammate as a short brief they can act on in under a minute; the session doesn't stall while they answer.
- **Live session (core, kept lean, ~1/3):** teammates open the session to watch it live, steer, approve and answer Claude's questions. It's also where a reviewer lands from "open live session".
- Both sit on the same session log, hooks and answer channel, so the live session adds little on top.

**Also decided Dec 8 (Ali, during #1):**

- **`/collaborate` is the base, built first.**
  - The host types `/collaborate`; Tap In starts sharing the session and prints a link; anyone who opens it watches live and can steer.
  - Decision hand-off (still the main focus) builds on top. The host's command for it is `/ask-teammate` or similar, not `/ask-lead`.
- **The live view shows real actions as they happen.** For example "Reading `src/signup.tsx`", "Searching the web for 'OAuth PKCE'" or "Editing `api/users.ts`", not status words like "Hullabalooing". That way people can steer while Claude works, not after it's done.
- **Hooks are local command hooks running one Node script, not HTTP hooks** (#1 spike; details in `claude-code-integration.md`).

**Also decided Dec 8 (Ali, during #3):**

- **A decision link opens the whole session.** The brief still shows only what the decision needs, but the teammate can open the live session from it and steer the host's Claude for more context.
- **Teammates never log in.** (Changed Dec 10, #59: links still work with no login, and an account is optional; see below.) The page signs in anonymously and joins with the link's token; row-level security and Realtime then show only sessions joined through a live link. Revoking a link cuts off everyone who joined only through it, so stopping sharing revokes every link for the session.
- **Only our Edge Function writes to the database.** Browsers answer and steer through two narrow functions. A plugin password was too much for #3; #4 decided the plugin sends no secret (below).

**Also decided Dec 8 (Ali, during #4):**

- **The plugin sends no secret.** Claude's random `session_id` is the proof. Accepted risk: anyone who finds the function URL can create junk sessions, but can't reach anyone's session. (One exception since #59, Dec 10: a Claude Code linked to an account sends its device key when sharing starts, so the session records whose it is. `session_id` is still the proof of which session it is.)
- **The UserPromptSubmit hook starts and stops sharing.** It sees the host's `/tap-in:collaborate` before the skill runs. Claude can't trigger it, and no permission rules are needed.
- **`/tap-in:stop-sharing` stops sharing:** it revokes every link and ends the session.
- **While sharing, every prompt shows a one-line reminder:** "● Tap In sharing · stop with /tap-in:stop-sharing", or a viewer's note or a teammate's answer, which names Tap In. The link shows at `/collaborate`, and again if the host runs it while sharing (#80).
- **A shared session ends when the host quits Claude Code** (Ali, Dec 8; built in #43): `/exit`, closing the terminal, `/clear`, switching away with `/resume`, or the end of a `-p` run. A resumed session stops sharing too. The host runs `/collaborate` again to share it.
- **The server ends a session idle for 60 minutes** (Ali, Dec 9, #43), for a host whose Claude Code crashed or was killed and ran no hook. The trade-off: a host who waits on a brief for over an hour without using Claude Code loses its links too.
- **#4 stays on the local Supabase stack.** The hosted project came with #32 (Dec 10): Supabase project `tap-in` and the web app at https://tap-in-live.vercel.app. The plugin defaults to the hosted function; development and CI stay on the local stack.

**Also decided Dec 9 (Ali, during #8):**

- **`ask_teammate` starts sharing if the session isn't shared,** even after the host stopped it. `/collaborate` is the base the features build on, not a step the host must always take first.
  - **The host's permission prompt for the call is the consent.** Tap In forces that prompt when a call would start sharing, even in auto mode, which otherwise runs MCP tools without asking.
  - **The host chooses when Tap In asks:** only when a brief would start sharing (the default), or before every brief. For now they ask Claude to switch it (`set_ask_prompt`). Later, a web page could introduce Tap In and set this up.
  - The host is told what's shared, as with `/collaborate`.
- **Until Slack delivery (#23), the host passes the brief link on.** Claude repeats it, and Tap In shows it as a line under the call.
- **A brief can name the teammate (`assignee`):** "Brief ready for Maya (designer)". It's ready, not sent: Tap In sends it to nobody, and the host passes the link on (#88); since #121, people already watching may get a desktop notification. With no role or name, it's for "a teammate".

**Also decided Dec 9 (Ali, during #9):**

- **A `/d/` link asks for no name.** Reading costs no taps: it joins under the name the browser remembers from the live page, or as Guest. #10 asks for a name when the teammate answers.

**Also decided Dec 9 (Ali, during #10):**

- **Answers come back on the main agent's PostToolUse, PostToolUseFailure, Stop, and the host's next prompt.** At Stop the turn continues so Claude acts on the answer; #18 keeps only the wait when Claude is blocked. Never on a subagent's event: its context stays in the subagent.
- **Delivery is a lease, then an acknowledgement.** No answer is lost; if an ack goes missing, the answer comes again after 60 s, labelled.
- **Answering is tap, then confirm.** Answers are final, so a tap selects and "Send" records it, with an optional note and a name if the browser has none.
- **Viewer text is labelled.** Claude is told an answer comes from a teammate through Tap In's page, not from the host.

**Decided Dec 9 (Ali, during #14, steers):**

- **A steer is a named viewer's note, not the host's.**
  - Claude acts on a note that fits the host's task.
  - When a note contradicts what the host asked, or changes their plan, Claude stops before that part and asks the host whether to follow it.
  - The host sees a line for every note.
- **Only the host, in their own terminal, can start or stop sharing.**
  - A PreToolUse guard, always on, denies any tool call that names Tap In's local files or its server.
  - Tap In's commands act only in the host's own prompt, its skills can't be run by Claude, and the server needs Claude's session id.
- **Steers ride the answers' lease,** with one claim and one ack per hook. A note sent while Claude is idle waits for the host's next prompt; telling the host is #18.

**Decided Dec 10 (Ali, during #78, waking an idle Claude):**

- **A note or a teammate's answer wakes an idle Claude while shared,** through a background Stop listener (`asyncRewake`), on by default; the host can turn it off (`wake_on_notes`). Same labels and lease as before; no wake in `-p`. Before #78, a note sent while Claude was idle waited for the host's next prompt.
- **Viewers can ask Claude to run one of the project's own skills** (`.claude/skills/`, only those Claude may invoke) from a picker on the page. Their names and descriptions are sent, redacted, when sharing starts. Tap In's commands and Claude Code's built-ins stay host-only.
- **No per-viewer limit on wakes** for now, beyond Claude Code's own cap.

**Decided Dec 9 (Ali, during #16, permission prompts):**

- **Prompts are synced while shared.** Every permission prompt the host gets also shows on the live page, as an approval; whoever answers first decides, the host in the terminal or a viewer on the page.
- **A viewer answers only what the host's settings asked about,** in the host's place. Anything the settings deny never reaches a prompt, and the host's instructions to Claude still win.
- **Nobody in 3 minutes:** the prompt stays with the host.
- **Tap In's hard-to-undo list** (`git push`, `rm -rf`, migrations…) always prompts, even in auto mode; the host can change it in the plugin's settings.
- **Done (#71, Dec 13):** the host decides on their account page what viewers may do (answer permission prompts, answer Claude's questions, send notes), for every session they share; a session sent to a team or people by name opens only for them; the host lets more people in by command or through Claude's `share_with`. Plugin settings on the account page are #117.

**Also decided Dec 9 (Ali, during #50):**

- **One page, not two.** The live session is a full-width chat, and decision briefs open in a panel beside it. A `/d/` link opens that page with the panel on its decision. Details are under "The decision brief" and "The live session" below.
- **One quiet look, in light and dark:** rounded everywhere, Pool as the one brand colour, scattered quietly (the mark, a tinted top bar, primary buttons, people's bubbles, hover; #89), status colours only for status, Geist, and smooth motion. It's all from design tokens, so a later pass can restyle it.
- **Mobile is designed later.** For now the panel goes full screen on phones.

## Tovi's check-in notes (Dec 8)

- A dashboard of collaborators and sessions.
- Notifications for "my intervention is needed". #121: desktop notifications while a Tap In tab is open, for briefs that need you, sessions sent to you or your team, and team invites; Web Push (tabs closed) is a follow-up.
- A visually rich experience for someone coming in. #50 addresses this: the live chat with the decision panel, in light and dark.
- Managing multiple sessions.

Slack DM delivery (#23) covers part of the notifications point. The dashboard and multi-session management are their own milestone, not a stretch goal (Ali, Dec 9): **M6 · Dashboard + accounts** (#62), with optional accounts (#59), teams and sending a session or decision to someone by name (#84), the dashboard (#60) and managing several sessions (#61).

**The dashboard (Ali, Dec 12, #60):** signed in, `/` shows what needs you (open decision briefs, sent to you by name first; never permission prompts or Claude's questions, which close within minutes), your live sessions (live only: a stop takes one off at once) with who's watching now, and your teammates. It's live through Realtime, with a private per-account inbox hint for what row-level security can't carry. `/how-to-use` explains every command and its fields.

**Accounts (Ali, Dec 10, #59):**

- **Links still work with no login.** An account is optional: it's for being the same person across browsers and sessions (the dashboard, teams, asks sent by name). "Teammates never log in" is now "links work without logging in; accounts are optional".
- **Sign in with an email code** (Supabase Auth, no passwords). The email also has a link, but the code signs in the same tab, so the sessions that browser joined come along. Hosted sign-in emails go through custom SMTP: the built-in sender only reaches the Supabase organization's members, at 2 an hour.
- **Link Claude Code to the account,** like usage-pilot links a laptop to a profile, either way round. `/tap-in:connect` shows a link and a code to approve on the page. Or the page gives a code to type as `/tap-in:connect <code>`. Then the host's shared sessions are theirs: their name as the host, and their account can open them while their links are live.
- **Setting up Claude Code (Ali, Dec 10–11, #98):** a new account is walked through it at `/welcome`: read what the plugin does and agree, install it with the plain `claude plugin` commands, connect it with a one-time code, then try `/tap-in:collaborate`. Skip is always there, and `/settings` (`/account` until #117) finishes a skipped setup. The Agree page is public (`/what-tap-in-does`), its version is stored per account and asked again when it rises, and tests pin it to the plugin. Agreeing is informed consent, not a lock: the plugin is public on GitHub. No "Open in Claude Code" install button: Claude Code refuses plugin installs from links.
- **Team invites (#84) are links only,** with no invite emails.
- **Teams and sending by name (Ali, Dec 11, #84):**
  - **Matching:** a linked host's `/tap-in:collaborate <name>` and `/tap-in:ask-teammate <name> <note>` look up the host's teammates (the device key only) and match the name on the laptop, so nothing typed is sent for it.
  - **What's sent:** the existing `/s/` or `/d/` link, into the teammate's "Sent to you" list at `/`. A stop takes it away.
  - **Who names the recipient:** only the host's typed command, never Claude or a viewer. A named brief asks the host when any brief would (it starts sharing, or the host chose to be asked every time), and the prompt names the teammate.
  - **Invite links:** any member can reset a team's link, and the owner can remove members.
  - **Where teams live:** their own page, `/teams`.
- **After trying it (Ali, Dec 11, #84):**
  - **Roles:** a team is a group of people (a project's designer, lead dev, developers), each with a role, set by the member or the owner.
  - **Sending:** by name, by role ("designer") or to a whole team ("Everyone on Design", shown on the team's page and every member's home page).
  - **Several matches:** Claude asks the host which one, with a multiple-choice question that stays in the terminal. Only the host's answer picks.
  - **Invites by email,** reversing Dec 10's links-only: an address with no account gets Supabase's invite email, and an account sees the invite at `/`. Invites last 7 days.
  - **The owner** can delete a team.
  - **No extra prompt:** a named brief asks the host only when any brief would.
  - **The redesign:** `/teams` has team tabs and a members list after Mobbin's examples; Home is a grid of cards.

## The idea

A team layer for Claude Code. One person (the host) runs a Claude Code session on their laptop and types `/collaborate` to get a share link. When a decision belongs to someone else (designer, architect, team lead), it goes to them as a **decision brief**; they answer in one tap, and Claude picks the answer up. Anyone with the link can also join the **live session** to watch, steer, approve and answer Claude's questions.

Pitch: *"Pull the right person into your AI session for one decision, without making them read the whole thing or making the agent wait. And when they want the whole picture, they can join live."*

## The decision brief (what the reviewer sees)

Written by Claude at the moment it asks (it has the full context), checked against the session log.

1. **The ask, in one line, and why you:** "Approve the database design for sign-up (you own the data model)." When the host sent it with `/ask-teammate`, their own words sit under the ask, as one line marked as theirs: "From Sam: Maya, Jordan wants avatars soon" (#11; Tovi, Dec 9: let the host add context in their own words, MicroMentor's "asker's own words").
2. **Options (2–3):** one line of trade-off each, plus Claude's recommendation and why.
3. **What it affects:** areas/files touched; how hard it is to undo (easy / hard).
4. **Only the context needed:** the task's goal, decisions already made in the session (with who made them), constraints. Nothing else.
5. **Evidence, folded:** the relevant snippet (schema, diff, screenshot), written by Claude into the brief. Its reasoning comes with its recommendation; nothing is read from the transcript (Dec 9, #21 dropped).
6. **Respond:** tap an option, approve / reject, or add a note. "Open live session" for more: the brief's link opens the whole session.
7. **Status line:** "Claude is continuing other work; answer by 3:00 pm" or "Claude is waiting on this."

Friction rules: reaches them where they are (Slack DM or a link), readable on a phone in under a minute, no login beyond the link, one tap to answer, no need to read the transcript.

**How it's shown (Ali, Dec 9, #50).** There's no separate brief page. A brief opens in a **decision panel** beside the live session, a third of the width on desktop and full screen on phones. A decision's `/d/` link opens the live session with the panel on that decision.
- The panel reads top to bottom: who it's for, the ask, why you, the status line, the context, what it affects, the evidence, and then the choice. The choice is pinned at the bottom and can be folded, so it comes after what it depends on.
- The panel flips ("‹ 1 of 2 ›") through the decisions still open. An answered one opens on its own from its card in the chat.
- **A new ask doesn't open the panel by itself (Ali, Dec 11, #80).** It shows in a banner above the note bar, at every width: what it is, how many more wait, its time limit, and "Answer". An approval also says what the command does, in Claude's words.
- The look is quiet: no filled boxes, status colours only for status, and Pool, the brand colour, in small touches, the primary button included (#89).

## The live session (core, lean)

- **Must have:**
  - **Live timeline of concrete actions, shown while they happen:**
    - each tool call appears when it starts (PreToolUse) as a plain line: reading a file, searching, fetching a page, editing a file, running a command;
    - it's marked done, with a short result, when it finishes (PostToolUse);
    - plus the host's prompts and Claude's replies.
  - **Steer box:** a note reaches Claude after its current step, usually within seconds; if Claude is idle, it wakes it (#78).
  - **Limit:** Claude's own text shows up only once it's written. A stretch where Claude is thinking or writing without using tools shows nothing new live.
  - The rest: the host's permission prompts, answerable from the page while shared (#16), Claude's multiple-choice questions answerable from the page, presence (who's watching), decisions shown inline with who made them.
- **Layout (Ali, Dec 9, #50):**
  - a full-screen chat, like an AI chat app: the host's prompts and viewers' steers are bubbles on the right; Claude's replies and actions run from the left;
  - finished actions read in the past tense ("Read `api/users.ts`"), and runs of reads and searches fold into one row;
  - one rounded, smoothly animated look in light and dark, from design tokens.
- **The file panel (#100, Ali, Dec 11):** viewers open a changed file on the left of the chat and see what changed: a GitHub-style diff (removed lines red, added green) and the whole file, with syntax colours. The files a brief affects open the same way.
  - **This changed a core privacy rule:** until #100 file bodies never left the laptop. Now a shared session sends each Write's and Edit's redacted diff and whole file, and a brief its affected files, never for secret-named, gitignored or outside files. The host's `share_files` setting turns it off, and the text is deleted from the server when sharing stops.
  - **Next (#100, Stage 7, Ali, Dec 12):** every kind of ask gets the same help: "What it does" on approve-or-reject briefs as well as approvals, and the context (goal, decisions so far) on approvals and Claude's questions as well as briefs.
  - **A "why" beside "What it does" (#105, Ali, Dec 12):** an approval for a Bash command also says why Claude runs it now, in Claude's words (the end of its description of the command, after "Why:"). Briefs and Claude's questions get none: their context already says it (Ali, Dec 12, after a real session). It's Claude's claim, not checked.
  - **Why it's asked, first (#112, Ali, Dec 13):** an approval's "Why" leads with Tap In's reason (on its hard-to-undo list, or which of the host's settings asked), then Claude's why, so a viewer first sees why they're asked. Claude gives its why only when it's more than the host's request (Ali, after his real test).
  - **Later:** a side-by-side view; one combined diff per file across the session; opening files Claude only read, and changes made through Bash.
- **Later (stretch):** take over a step (#28), branching (#29), and replying to a specific step (#56: click an action to reference it in the note box), which also covers comments on steps.

## Avoiding deadlock while waiting

1. **Don't block by default.** `ask_teammate` returns at once: "Brief ready for Maya. Tap In sends it to nobody: the host passes the brief link on. Don't make this decision yourself; continue with work that doesn't depend on it." Her answer arrives later through the PostToolUse reply (`additionalContext`), the same path as steers.
2. **If nothing else can proceed:** Claude says so and stops. The Stop hook can wait a few minutes for an answer; otherwise the host is notified when it arrives and resumes.
3. **Deadline + fallback, set by the host:** after N minutes, go with Claude's recommendation marked *provisional, reviewer can overturn*, or escalate to a backup person.
4. **Only hard-to-undo actions truly wait** (e.g. running a migration), for the host's permission prompt. While shared, that prompt also shows on the page, and the host or a viewer answers it (#16, below). Tap In's hard-to-undo list always prompts, even in auto mode.

## Building the brief (cheap → rich)

- **Claude-written brief:** `ask_teammate(role, question, options, recommendation, context)`, an MCP tool bundled in the plugin. The host can trigger it with a slash command (`/ask-teammate`).
- **Dropped Dec 9 (Ali, ticket cleanup):**
  - the catch-up card (#20): on desktop the chat beside the panel already shows what Claude did and the earlier decisions; on phones, getting from the panel back to the chat is part of #55;
  - Claude's reasoning from the transcript (#21): Claude already writes it into the brief (`recommendation_reason`, `context`, `evidence`), and the transcript is never sent.
- **AI digest (#65), behind a spike (#73):** a separate model writes 3–4 lines on what led to the decision, from the brief and the recent step summaries. It's built only if the spike shows it adds something over Claude's own brief (Ali, Dec 9).
- **Stretch:** a catch-up for late joiners and the reviewer's questions answered by a separate model, without touching the session (#27; needs an API key: OpenRouter or a free Gemini key).

## Use cases

**Primary (build + demo): team input on a live build.** A developer's Claude session hits a design or architecture decision; the right teammate gets a brief and answers; Claude continues. High-stakes version: incident response, where the team lead and service owner steer the on-call engineer's agent and approve any restart or rollback.

"Where this could go" (pitch only):

- **Agent ops desk:** many unattended agents (overnight jobs, dependency upgrades, test fixes) report to one shared inbox of decision briefs; whoever is on duty answers and that agent continues.
- **Live audience mode:** one agent, a whole room. The audience joins by QR code and votes on Claude's questions (workshops, Foundry sessions, demo days).

## Labs input to gather (this week)

One round, on the working demo (#22; the mock-brief round, #12, merged into it Dec 9). Ask 3–5 Labs engineers/designers/leads:

- When did you last need a teammate's call mid-build? How did you ask, and how long did it take?
- Show a brief from the demo: can you decide from this in under a minute? What's missing, what's noise?
- Where would you want it: Slack DM, a link, email?
- As the asker: would you rather Claude wait, carry on, or go with its recommendation after a deadline?
- What would make you never use this?

## How it works

- **Claude Code is the agent** (host's own Claude plan, no API credits). We build only the team layer.
- **Plugin:**
  - **Hooks:** local command hooks that all run one small Node script.
    - For each event, the script redacts secrets on the laptop, POSTs to a Supabase Edge Function, and passes the reply back to Claude Code.
    - It fails open, so Tap In never blocks the session.
    - Each hook costs about 33 ms.
  - **Slash commands:** `/collaborate` (start sharing, print the link) and `/ask-teammate` (send a decision by hand).
  - **MCP server** for `ask_teammate`.
  - **Distributed** as a plugin marketplace from a GitHub repo. Hosts need Node.
  - What each hook does:
    - SessionStart: nothing, unless a shared session was resumed; then its share stops. A new launch retries stops left pending. Nothing is sent until `/collaborate`.
    - SessionEnd (#43): when the host quits, clears or switches away, stop the session's share (in a detached process: SessionEnd gets only 1.5 s).
    - UserPromptSubmit also runs `/tap-in:collaborate` and `/tap-in:stop-sharing`, keeps `/tap-in:ask-teammate`'s turn and the host's note locally (#11), and shows the reminder while sharing.
    - UserPromptSubmit: log host prompts.
    - PreToolUse: post "started: <action>" so viewers see it live; force a prompt for Tap In's hard-to-undo list (#16); notes each call for PermissionRequest.
    - PermissionRequest (#16): while shared, show the host's permission prompt on the page and wait up to 3 minutes for a viewer's answer; the host can answer in the terminal meanwhile.
    - PermissionRequest (#17): while shared, show Claude's multiple-choice questions (`AskUserQuestion`) on the page, one card per question, and answer them (`allow` with `updatedInput.answers`) once viewers have answered all of them, within 5 minutes (Ali, Dec 10); the host can answer in the terminal meanwhile.
    - PostToolUse: post "finished" with a short result; the reply returns answers and steers as `additionalContext`.
    - Stop: post Claude's reply; if answers or steers are queued, keep Claude working.
- **Supabase:** sessions, steps, decisions (brief, options, status, deadline, answer, who), steers; Realtime. Teammates sign in anonymously and join with the link's token. Tables, access rules and who uses what: `data-model.md` (#3).
- **Web app:** one live session page (from the `/collaborate` link), with decision briefs in a panel beside it that `/d/` links open (#50).
- **Notifications:** link first; Slack DM if time allows.
- **Stack (#2, Dec 8):**
  - **Plugin:** plain JavaScript with no npm dependencies and no build step, because installed plugins run as cloned. Hosts need Node 20+. The MCP server follows the same rule: a small hand-written stdio server, no SDK.
  - **Web:** Vite + React + TypeScript with Tailwind v4, a static app hosted on Vercel at https://tap-in-live.vercel.app (#32), deployed on every push to `main`.
  - **Supabase:** the CLI's local stack for development; Edge Functions in TypeScript (Deno). A hosted project (`tap-in`, #32) for real use. A merge to `main` deploys its migrations and functions by itself (`deploy-supabase.yml`, #83; `CLAUDE.md`, "Deploying").

Details: `claude-code-integration.md` (Claude Code) and `data-model.md` (Supabase).

## Rules / constraints

- Teammates never use anyone's Claude login; they only send text to our app.
- Privacy: nothing is shared until the host runs `/collaborate`; secrets are redacted before anything leaves the laptop. A brief shows only what that decision needs; its link also opens the live session for more context.
- The host's laptop must stay awake; only the host runs the agent.

## Schedule (4 days + weekend buffer)

Reordered Dec 8 so that `/collaborate` comes first. Reordered again Dec 9 (Ali): the live timeline (#13) first but lean, since the brief page reuses its connection layer; then decision hand-off (#8–#11); then the rest of the live session (#14–#17), reusing #10's answer channel. Epics: #47 (live session, M2) and #48 (decision hand-off, M3). Reworked Dec 9 (Ali, ticket cleanup): the catch-up card (#20) and transcript reasoning (#21) were dropped, an AI digest spike (#73) took their place, and the mock-brief feedback round (#12) merged into #22. Viewers type a name for now; a better way to identify them is to brainstorm later (named links, Slack identity, optional sign-in).

| Day | Goal | Feature |
| --- | --- | --- |
| Tue Dec 8 | Hook approach decided (#1, done). Scaffold, schema. `/collaborate` creates the session and prints the link; actions are posted as they start and finish: one-line summaries first (#5), then prompts, commands, Bash output, errors and Claude's replies, redacted on the laptop (#6). | Base |
| Wed Dec 9 | Live session page: actions appear live as they happen, steer box, presence; approvals and Claude's questions answerable from the page (same answer channel). ~~Mock brief to 2–3 Labs people~~ (merged into Friday's round). | Base |
| Thu Dec 10 | Decision hand-off: `ask_teammate`, brief page (phone-friendly), one-tap answer delivered back to Claude, `/ask-teammate`. | Hand-off |
| Fri Dec 11 | Non-blocking waiting (#18), deadline + provisional fallback (#19), the AI digest spike (#73; then #65 if it's worth it). Demo task picked and one Labs feedback round on the working demo (#22). | Hand-off |
| Sat–Sun Dec 12–13 (buffer) | Catch-up first. Then, in order: Slack DM delivery, polish, backup recording, pitch slides. Freeze features Sunday afternoon. | Polish |
| Mon Dec 14 | Showcase. | |

Rule for the buffer: it's for finishing and polishing what's planned, not for new features, so Monday's demo is rehearsed and stable.

## Stretch goals (in order)

1. **Role routing:** each teammate has a specialty; decisions go to the right person automatically (design → designer, data model → architect). Low–medium effort.
2. **Audience vote mode:** many people vote on Claude's questions from their phones; the most popular answer wins. Low effort once question cards work; rehearse before demoing live.
3. **AI catch-up for late joiners + reviewer Q&A (#27):** a separate model summarizes the session log and answers the reviewer's questions without touching the Claude session. Needs its own API key. The digest on the brief moved to M4 (#65, behind its spike #73).
4. **Take over a step (#28).** Medium effort: edited work must get back into Claude's context.
5. **Branching:** rewind to an earlier step and try another path. High effort; pitch-only this week.
6. **Reply to a specific step (#56):** click an action to reference it in a note to Claude; also covers comments on steps. Low–medium effort.
