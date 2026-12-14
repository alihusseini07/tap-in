# Tap In

Multiplayer for Claude Code. Pull the right teammate into your Claude Code session for one decision, without making them read the whole thing or making Claude wait. When they want the whole picture, they can watch it live and steer it.

- **Share a session:** type `/tap-in:collaborate` in Claude Code. Tap In prints a link; anyone with it sees each action as it happens and can send Claude a note.
- **Ask for one decision:** Claude (or you, with `/tap-in:ask-teammate`) writes a short decision brief. Pass its link on; the teammate answers with one tap, and Claude picks the answer up and keeps going.

Teammates only open links: they need no account and no Claude Code.

## What it does, before you install it

The plugin runs a small local script on Claude Code's events, and sends nothing until you share (except `/tap-in:connect`, which links it to an account). **Read exactly what it does on your laptop, what it sends while you share, and what someone with your link can do: https://tap-in-live.vercel.app/what-tap-in-does**

## Install

Hosts need Claude Code and Node 20 or later. In a terminal:

```sh
claude plugin marketplace add alihusseini07/tap-in && claude plugin install tap-in@tap-in
```

Then start Claude Code (or a new session) and type `/tap-in:collaborate` to share it. To stop, type `/tap-in:stop-sharing`.

**Updates.** The first time it runs, Tap In turns on auto-update for its plugin source in Claude Code's settings (unless you already chose), so new versions arrive by themselves: Claude Code fetches them during a session and loads them the next time it starts. Turn it off in `/plugin` → Marketplaces → `tap-in`. To update by hand (a copy older than version 0.2.0 needs this once):

```sh
claude plugin marketplace update tap-in && claude plugin update tap-in@tap-in
```

Every command, what to type after it, and what teammates can do on the live page: https://tap-in-live.vercel.app/how-to-use

**Optional: an account.** Sign up at https://tap-in-live.vercel.app/welcome to have the sessions you share show your name. It walks you through agreeing, installing and connecting: the page gives you a code to type as `/tap-in:connect <code>`.

To remove it: `/plugin uninstall tap-in@tap-in`, then delete `~/.claude/tap-in/`.

## Working on Tap In

`CLAUDE.md` has the architecture, the rules, and every command (local Supabase stack, tests, deploys). Plans for each issue are in `docs/plans/`.
