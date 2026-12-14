# Status

What each finished issue added, one line per issue, in the order they were finished. `CLAUDE.md` links here.

When an issue is done, add its line at the end, in the same form: what it added, then its issue number in brackets. How and why (it merges with `merge=union`): `CLAUDE.md`, "Working agreement" (#115).

## Done

- Repo scaffolded (#2).
- Supabase schema and access rules in place (#3).
- `/collaborate` starts and stops sharing (#4).
- Prompts and tool steps are logged live (#5).
- Secrets are redacted on the laptop, and prompts, commands, Bash output, errors and Claude's replies are sent redacted (#6).
- The live session page shows each step as it happens, with decisions and steers inline, and hears when sharing stops (#13).
- Claude's `ask_teammate` tool sends a decision brief and returns at once, starting sharing first if the host approves (#8).
- A decision's brief shows live with no name form (#9).
- A teammate answers it from the brief (tap, then confirm), and Claude gets the answer at its next hook (#10).
- The web app has one clean, rounded look in light and dark, with the live session as a full-width chat and decisions in a panel beside it that `/d/` links open (#50).
- The host's `/ask-teammate` has Claude send a brief for the current decision, with the host's own words on it as a note (#11).
- A shared session ends when the host quits Claude Code, and the server ends one idle for 60 minutes (#43).
- A viewer's note from the live page reaches Claude at its next hook, labelled as theirs, and only the host can start or stop sharing (#14).
- The live page shows who else is watching, through Realtime Presence on a private channel only viewers can join (#15).
- Write and Edit steps send their lines added and removed, counts only, so the page shows "+24 −6" (#57).
- While shared, every permission prompt the host gets also shows on the live page, where a viewer or the host answers it, and Tap In's hard-to-undo commands always prompt (#16).
- While shared, Claude's multiple-choice questions (`AskUserQuestion`) also show on the live page, a card per question, where viewers answer them, single or multi-select, or the host answers in the terminal (#17).
- The web app is live at https://tap-in-live.vercel.app on a hosted Supabase project, and the plugin uses it by default, so links open on any device (#32).
- A merge to `main` that touches `supabase/` deploys it to the hosted project by itself (#83).
- While shared, a viewer's note or a teammate's answer wakes an idle Claude through a background Stop listener, and the host can turn that off, and viewers can ask Claude to run the project's own skills from a picker (#78).
- Optional accounts sign in with an email code and keep the sessions a browser joined, and `/tap-in:connect` links the host's Claude Code to their account (from the terminal, or with a code from the web), so the sessions they share are theirs (#59).
- A brief is worded as ready for the host to pass on, never as sent to someone, since Tap In notifies nobody (#88).
- The live timeline shows each time the host started and stopped sharing, with the time, as steps the server writes itself (#79).
- The web app has its brand: Pool, one brand colour across both themes, the Tee drop mark and "tap in" wordmark, a favicon and a touch icon (#89).
- A new account is walked through setting up Claude Code at `/welcome` (agree to what Tap In does, install, connect, try it), a skipped setup is finished on `/account`, each account's agreement to a version of the public "What Tap In does" page is stored, and tests fail when the plugin gains something that page doesn't name (#98).
- Polish from the phone test: Claude's replies render as safe Markdown, Tap In's lines in the host's terminal are coloured blocks with a quiet marker under each prompt, a gated command's approval says what it does in Claude's words, and a new ask shows in a banner above the note bar (#80).
- Accounts make teams (members with roles; invites by link or email; the owner removes members or deletes the team), and a linked host's `/tap-in:collaborate <who>` or `/tap-in:ask-teammate <who>` sends the live session or the decision to a teammate by name or role, or to a whole team, where it shows on their home page at `/` (and the team's page) until sharing stops; when several match, Claude asks the host which one, in the terminal only (#84).
- While shared, each Write and Edit also sends its redacted diff and the whole file after it (never for secret-named, gitignored or outside files), a brief sends the project files it affects, and a viewer opens them in a file panel on the left of the live page, with syntax colours; the host's `share_files` setting turns it off, and the text is deleted when sharing stops (#100).
- An approval for a Bash command shows "Why" Claude runs it, above "What it does", from the end of Claude's own description of the command (#105).
- Signed out, `/` is the homepage: what Tap In is, Sign up, and a looping picture of a decision going from Claude Code to the right teammate and back (#91).
- The server deletes a session, and everything sent in it, 7 days after sharing stops (#101).
- A shared session no longer waits on step posts, file uploads or acks (a detached sender), records a step and claims answers and notes in one database call, and gives Claude Tap In's instructions once per share, with `set_context` called only before a question or brief (#107; numbers in its plan doc).
- Signed in, `/` is the dashboard: a Need you tile, the open briefs waiting on you (sent to you by name first, "For you"), your live sessions ("needs you" or "needs input", who's watching) and your teammates (team pills, who's watching where), kept live through Realtime and a private per-account inbox hint; signed-in pages share a top bar (Dashboard, Teams, Account, More); the live page's avatar menu, signed in, leads to the dashboard, your teams and your account; and `/how-to-use` explains every command, its fields and the live page (#60).
- The host chooses on `/account` what viewers may do (answer prompts or questions, send notes), enforced on the server; a session sent to a team or people by name (never a role) opens only for them; more people get in by command or by asking Claude (`share_with`); How to use covers uninstalling (#71).
- An approval card's "Why" leads with why it's asked: Tap In's hard-to-undo list ("Hard to undo") or which of the host's settings asked (a rule, or the permission mode), then what Claude says, which Claude gives only when it's more than the host's request (#112).
- The redactor no longer hides the working folder (`PWD`) as a secret, so absolute project paths show in steps and cards; `DB_PWD`-style secrets are still hidden (#118).
- A linked host sets Claude Code settings on the account page, now `/settings` (`/account` redirects): no file contents, notes that wait, a prompt before every brief, commands that always ask. The plugin gets them with `start`, and the stricter of them and `/plugin` wins. "What Tap In does" (version 7) ends with what Tap In doesn't do (#117).
- Desktop notifications while a Tap In tab is open: a brief that needs you, a session sent to you or your team, a team invite; switches on `/settings` (sent to your teams off at first) and a dashboard nudge; one tab notifies, never twice (#121).
- A polish pass on the web app: shared UI in `pages/ui/`, visible focus on Pool buttons, an even top bar tint; sign-in says why you're there; Settings in categories beside a sticky list; the live page's note bar says why Send is off, viewers' notes are quieter, and the ask banner is two lines (#87).
- Hosts get plugin updates: `plugin.json`'s version goes up with every change to `plugin/` (CI checks it), and an installed copy turns on auto-update for its marketplace once, as Usage Pilot does. `/tap-in:collaborate`'s link and a brief's link go on the host's clipboard (`copy_links` turns it off). "What Tap In does" is version 8 (#127).
