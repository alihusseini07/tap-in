# Plan — Presence: who's watching

**Ticket:** [#15 Presence: who's watching](https://github.com/alihusseini07/tap-in/issues/15) · **Milestone:** M2 · Live session · **Branch:** `feat/whos-watching`

> The live page shows everyone else watching the session right now, as small initial avatars next to your own in the top bar, updating as people join and leave. It uses Supabase Realtime Presence on its own private channel, so only browsers that joined through a live link can see or appear in it. No table, no plugin change. A `/d/` link opens the same page, so presence shows there too.

## Success criteria

1. The live page shows everyone currently viewing, updating as people join and leave (the issue's "Done when").
2. The other viewers show as small initial avatars beside your own (`session/ViewerMenu.tsx`), in the same style, with "+N" past a few, their names on hover and listed in your avatar menu.
3. The same on `/d/` links. A viewer there who hasn't given a name shows as "Guest", and as their name once they give one while answering (no reconnect).
4. Only browsers joined through a live link can see who's watching or appear in the list: not anyone who merely knows the session's id, and not after sharing stops.
5. One person with several tabs open counts once. You never see yourself in the others.

## Approach

**Realtime Presence, not a table** (already the plan in `docs/data-model.md`, "Presence (#15)"). Presence is built for "who's here now": each browser tracks itself on a channel, and Realtime tells everyone when someone joins or leaves, including when a tab closes or drops off. A `viewers`-style table would need heartbeats and cleanup for the same thing.

**A private channel with its own topic, `presence:<session id>`** (Ali, Dec 9).
- #13's `session:<id>` Broadcast topic is public. Presence on a public topic would let anyone who knows a session's id (an ex-viewer, say) see the names of everyone watching, and add fake watchers.
- A private channel is checked against row-level security on `realtime.messages` ("Realtime Authorization"): a migration adds policies that let a signed-in browser receive and send presence on `presence:<id>` only when `can_view_session(<id>)` is true, the same rule as every table.
- Its own topic, so #13's `live:` and `session:` channels aren't touched.
- The alternative, a public channel, needs no migration, but leaks names and allows spoofed watchers. Fallback only if Stage 1 shows the private one can't be made to work in CI and locally.

**The unknowns, proved first in Stage 1:**
- **CI:** `realtime.messages` is created by the Realtime service, which CI's database-only start doesn't run (as #13 found for `realtime.send`). A policy on a missing table fails at migration time, so the migration must skip cleanly there.
- **Local rebuild:** that guard mustn't also skip on the local stack after a rebuild (if migrations ran before Realtime made its table). If it does, presence would silently not work locally, and public versus private goes back to Ali.
- **After a stop:** channel policies are probably checked at join, not continuously, so a browser already in the channel may keep seeing presence after the links are revoked. Test it; the page leaves the channel on `stopped` in any case.
- **The policy's shape** comes from Supabase's Realtime Authorization docs, not memory: `select` and `insert` on `realtime.messages`, `extension = 'presence'`, `realtime.topic()`, and `private: true` on the client.

**What each browser sends:** `{ name }`, tracked under its anonymous user id as the presence key.
- The payload is the browser's own, so the page trusts nothing in it: entries are keyed and deduplicated by user id (several tabs count once), your own id is left out, names are cut to 60 characters (as `join_session` does), a malformed entry is dropped, and names render as text.
- Names are self-chosen, as everywhere else on the page (viewers type a name, `docs/plan.md`); presence doesn't make them more trustworthy.

**On the page:**
- `web/src/lib/presence.ts`: `connectPresence(client, sessionId, name, onChange)` joins the channel, tracks, and reports the other viewers. Plain functions with a fake client in tests, like `liveSession.ts`. `usePresence` wraps it for React.
- It's its own connection, started once the session has loaded (it needs the session id), so `liveSession.ts` doesn't change.
- A name change re-tracks on the open channel: the name given while answering from a `/d/` link (#10) doesn't reconnect the page.
- On `stopped`, the page leaves the channel and hides the avatars.
- `session/Watchers.tsx`: the avatar stack, through `clean-ui build`. The avatar style moves into one shared piece used by `ViewerMenu` too.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Spike: private presence channel and its access rules

- Goal: prove a private presence channel works and is closed to outsiders, locally and in CI's database-only start, before building on it.
- Changes:
  - A migration (`supabase migration new presence_access`): policies on `realtime.messages` for `select` and `insert`, presence only, topic `presence:<uuid>`, allowed when `public.can_view_session(<uuid>)`. A topic that isn't a valid uuid allows nothing, without an error. Guarded so it does nothing where `realtime.messages` doesn't exist. Ideally no new `public` function, so `npm run db:types` has nothing new.
  - `supabase/tests/realtime-check.mjs`: presence checks, reusing its four sign-ins. Two joined browsers see each other; a signed-in browser that hasn't joined can't join the channel (or sees nobody); after a stop, a fresh join is refused, and what an open channel still gets is recorded.
  - `docs/data-model.md`: the Presence line becomes the real rule (Realtime section, and "Who uses what").
- Verify:
  - On a second local stack of this worktree's own (Ali, Dec 9), so the #14 worktree's stack isn't touched: the CLI run with `--workdir` on a scratch copy of `supabase/` with its own `project_id` and ports, so the committed `config.toml` doesn't change. There: `supabase db reset` (the local rebuild must not skip the policies), then `node supabase/tests/realtime-check.mjs` and the web app pointed at it.
  - CI's path: `supabase db start` on the same scratch copy (database only, as CI runs it), to see the guard skip cleanly.
  - Unused stacks are stopped afterwards; stopping any stack I didn't start is asked first.
  - `supabase test db` still passes; `npm run db:types` leaves the types unchanged.
- **Done (Dec 9).** Results:
  - **It works.** On this worktree's own stack (`tap-in-15`, ports 553xx), after `supabase db reset`, `realtime-check.mjs` passes all 34 checks (19 before, plus 15 presence checks). Two viewers (session link and decision link) join and see each other's names, and see one leave. A browser with no link, another session's viewer, a junk topic and a private join of `session:<id>` are refused. After a revoke and after a stop, a fresh join is refused.
  - **An open channel keeps its access after a revoke,** as Supabase's docs say: Maya's channel still saw Priya's updates after her link was revoked. Realtime re-checks only when the browser sends a new token. So the page must leave the channel on `stopped` (planned for Stage 2), and a viewer whose link alone was revoked while the session stays live keeps seeing presence until their next token refresh (at most the JWT's lifetime, an hour). Recorded in `docs/data-model.md`.
  - **The policies survive a fresh local rebuild:** `supabase db reset` creates both.
  - **CI's path:** on a third throwaway stack (`tap-in-15ci`, 563xx), `supabase db start` (database only) *does* have `realtime.messages`, `realtime.topic()` and `realtime.send()` with the pinned CLI 2.122.0, so the policies are created there too, not skipped. The guard stays as a safety net.
  - `supabase test db` passes on both stacks (8 files, 287 tests). `supabase gen types` from this stack matches `database.types.ts` (no new `public` objects).
- **Deviations:**
  - **Presence has to be on at join.** The first runs were refused even for viewers. Realtime's join code (v2.147.1, `realtime_channel.ex`) checks presence policies only when the join asks for presence, which supabase-js does only when a `presence` listener is set before `subscribe()`. Otherwise it checks Broadcast policies only, and refuses. The page sets a `sync` listener anyway; it's noted in the migration, the data model and the check script.
  - **The policies also require the message's topic to be the joined topic** (`realtime.messages.topic = realtime.topic()`), so a policy can never match messages on other topics. Realtime's own check writes and reads messages on the joined topic, so joins are unaffected.
  - **A pgTAP test was added** (`supabase/tests/database/presence.test.sql`, 19 tests), since CI's database-only start has the table and can check the policies: receive and track as a viewer; no broadcast; no other topic; no other session; a junk topic allows nothing without a cast error; no link, a revoked link only, and after a stop: nothing. Seen failing first on the topic check against the earlier policies.

### Stage 2: Presence on the page (logic, no UI)

- Goal: the page knows who else is watching, live.
- Changes: `web/src/lib/presence.ts` (`connectPresence`, and `othersFrom(state, me)` to turn Realtime's presence state into a clean, sorted list) and `usePresence.ts`, with Vitest tests on a fake client. `SessionPage.tsx` calls `usePresence` once joined, with the viewer's name (`answeredAs ?? name`, blank as "Guest"), and stops on `stopped`. Nothing drawn yet beyond a temporary count, if that helps the check.
- Verify: tests first (dedupe by user, self left out, malformed entries dropped, long names cut, re-track on a name change, leaves on stop, untracks on unmount); `npm test`, `npm run typecheck`, `npm run lint`. By hand: two browser profiles on one seeded link, each sees the other join and leave.
- **Done (Dec 9).** Results:
  - `web/src/lib/presence.ts`: `othersFrom` (Realtime's presence state to a clean list: me left out, one entry per user with their latest tab's name, malformed payloads dropped, names trimmed and cut to 60, blank as "Guest", sorted by name) and `connectPresence` (joins `presence:<id>` private, keyed by the user id, with the `sync` listener set before subscribing; tracks `{ name }` on every `SUBSCRIBED`, so again after a reconnect; `setName` re-tracks on the open channel; `stop` leaves). `usePresence.ts` wraps it; `SessionPage.tsx` calls it with the session id only while `live` (so it leaves on `stopped`) and the name it joined or answered under.
  - Tests first, seen failing (no module): 16 in `presence.test.ts`, plus one page test that presence follows `live` and the joined name and leaves on `stopped`. `npm test` passes (web 150, plugin 184), `npm run typecheck` and `npm run lint` are clean.
  - By hand, on this worktree's stack with the dev server on port 5175, Chrome as one viewer and a Node script as another: the page appears to the other viewer under its name; a second tab in the same browser shows as the same person (2 tabs), and closing it leaves 1; when the host stops sharing, the page leaves at once.
- **Deviations:**
  - Nothing is drawn yet, not even a temporary count: the page test and the second viewer's log covered the check, so Stage 3 starts from a clean page.
  - `connectPresence` swallows a failure to connect (presence is extra; the page works without it). Found when `SessionPage.test.tsx`'s bare fake client threw an unhandled rejection; the page tests now stub `usePresence`.
  - `npm run dev:web -- --port 5175` doesn't pass the port to Vite (the outer `npm run` takes it); `npm run dev -w web -- --port 5175 --strictPort` does.

### Stage 3: The avatars (UI, through `clean-ui`)

- Goal: what the issue describes, in the house style.
- Changes, through `/clean-ui build watchers in the top bar`, one change at a time with light and dark screenshots for Ali:
  1. `session/Watchers.tsx`: the other viewers as small overlapping initial avatars left of your own, up to 3 on desktop and 1 on phones (Ali, Dec 9), then "+N"; each name on hover (and for screen readers, "Also watching: …"). A soft fade in and out through `motion/react`, instant under reduced motion. A join or leave isn't announced aloud (noise).
  2. `ViewerMenu`: an "Also watching" list under "Watching as", so names are reachable by tap on phones.
  3. The avatar look in one shared component, so the two can't drift.
- Verify: `/clean-ui review` on the rendered page (light and dark, desktop, and a 390 × 844 same-origin iframe), findings to Ali; tests for the "+N" cut-off; the "see it yourself" walkthrough with two browser profiles (one tab in each is one viewer; two tabs in one profile are the same viewer and count once).

- **Done (Dec 9), built with Ali step by step.** Results:
  - **Step 1, the avatars** (`session/Watchers.tsx`, `session/Avatar.tsx`): up to 3 other viewers beside your avatar, then "+N"; on phones 1, with "+N" as a badge on its corner. Names on hover. Fade in and out, instant under reduced motion. The avatar look is one component, used by your own avatar too (step 3 of the plan, done here).
  - **Phone top bar** (Ali's calls while rendering at 390 px): the watchers wouldn't fit beside Decisions, so on phones the logo is just its dot, your avatar is "⋯", Live is just its green dot, and Decisions is just its count (a check when none are open). The project name has room again as a result.
  - **Step 2, the menu**: "Also watching" lists everyone else, with avatars, under "Watching as". It scrolls when long and truncates long names.
  - Checked rendered in light and dark, at desktop width and in a 390 × 844 same-origin iframe, with four fake viewers (Node scripts) and a session whose decisions are all closed. No sideways scroll at 390 px.
  - Tests: 3 page tests (the avatars and their names, the menu's list, nobody else watching). `npm test` (web 153), `npm run typecheck`, `npm run lint` pass.
- **`/clean-ui review`** (`ux-heuristics`, `web-design-guidelines`, `accessibility`; about 8/10 before fixes). Ali picked these, all fixed:
  1. The dot-only logo was on every page at phone width (home, name form, messages); now only the live session asks for it (`TopBar`'s `compact`).
  2. Tapping the watcher avatar did nothing on phones; the avatars are now one button that opens your menu (they live inside `ViewerMenu`, so a tap on them isn't a click outside).
  3. Phone tap areas grow to 44 px (logo, Decisions, avatars, "⋯") through an invisible `::after`, with no change in look.
  4. With no open decisions, the phone Decisions button showed a bare "0"; now a check.
  5. Screen readers heard two lists named "Also watching"; the bar's avatars are now a button named "Also watching: <names>".
  6. The menu's open animation now honours reduced motion (from #50).
- **Kept by Ali's design (follow-up if it confuses people):** on phones, Live is only a green pulsing dot; its "Live" tooltip doesn't show on touch (screen readers hear it). The "+N" badge's text is 10 px, under the 12 px type scale.

### Wrap-up

- `CLAUDE.md` status line and repo layout (new files), `docs/plan.md` if anything changed, this doc's follow-ups. Then a `clean-ui review` across the whole change, and Ali runs `/pre-pr-audit` and `/pr-architecture-review`.
- **Done (Dec 9).** `CLAUDE.md`: the status line, a "Who's watching (#15)" key behaviour (the private channel, the presence listener before `subscribe()`, leaving on stop, untrusted payloads), and the repo layout and commands (`presence.ts`, `usePresence.ts`, `Watchers`, `Avatar`, the pgTAP and Realtime checks). `docs/plan.md` needed no change (presence was already in it; no decision changed). The whole change's UI is Stage 3's, so Stage 3's `clean-ui review` is the review across the whole change. Ali asked for the `/pre-pr-audit` loop as part of `/let-go`.

## Tests first

- **Stage 1:** the `realtime-check.mjs` presence checks, run before the migration. With no policy every private join is refused, so the joined viewers' checks fail first; the migration makes them pass, while the outsider and after-stop checks stay refused.
- **Stage 2:** Vitest on `presence.ts` with a fake channel, written and seen failing first: the cases listed under Stage 2.
- **Stage 3:** Vitest for the "+N" cut-off and the names list; the rest is checked in the browser.

## Manual steps for Ali

1. **Local stacks:** this worktree gets its own Supabase stack (Ali, Dec 9), so the #14 worktree's stack and data stay as they are. Nothing to do; I'll ask before stopping any stack I didn't start.
2. **Two browser profiles** (or Chrome plus a private window) for the Stage 2 and 3 checks: two tabs in one profile are one anonymous user and count once, by design.
3. **Hosted project (when #32 deploys):** nothing to switch on: Realtime Authorization works with the policies the migration adds. Confirm under Project Settings → Realtime that "Allow public access" doesn't need changing (it only matters if we wanted to block public channels, which #13 uses).

## Overlap with #14 (done in parallel)

- `web/src/pages/SessionPage.tsx`: #14 changes the note bar at the bottom; this changes the top bar's end slot and adds a hook call. Small, separate hunks.
- `CLAUDE.md` (status line, layout) and `docs/data-model.md` (#14: steers; this: Realtime and "Who uses what"): likely merge conflicts in the status line; whichever merges second rebases.
- Migrations: both may add one; timestamps keep them ordered, no shared objects.
- Dev server and stack: this worktree runs its own Supabase stack and its dev server on another port, and the walkthrough links say which.

## Out of scope

- The host's presence (the host is in Claude Code, not on the page); showing the host as "watching" when they open their own link is just them being a viewer.
- Who is typing, what each viewer is looking at, read receipts.
- Trusted identity for names (`docs/plan.md`: brainstorm later).
- Telling Claude or the host in the terminal who's watching.

## Decisions (Ali, Dec 9)

- A private channel, with a migration, not a public one.
- Up to 3 other viewers' avatars on desktop, then "+N". On phones 1, with the rest as a small "+N" badge on its bottom-right corner (changed from 2 in Stage 3: at 390 px, 2 avatars beside the Decisions button pushed the Live pill under it).
- On phones (under 640 px), the top bar's "Tap In" word gives way to just its dot (Stage 3): even one avatar didn't fit beside Decisions, since the bar had only about 25 px spare before #15. The word stays the link's name for screen readers, and the link's tap area is 44 px. Only the live session's bar does this (`TopBar`'s `compact`, from the review); other pages keep the word.
- Also on phones (Stage 3): your own avatar becomes a "⋯" button that opens the same menu (who you're watching as, everyone else watching, change name, light or dark), so the bar's avatars are the other viewers'; tapping those opens the menu too. The Live pill becomes just its green dot ("Live" stays for screen readers and on hover). The Decisions button shows just its count in its outline (a check when none are open, from the review; its label still says "Decisions, N need you").
- After sharing stops, the page leaves the channel and hides the avatars.
- Stage 1 runs on a separate local stack for this worktree; stopping any stack I didn't start is asked first.

## Open questions

- None yet.

## Pre-PR audit

- **Round 1 (Dec 9):** everything passed (invariants, tests, contract, hygiene, scope, diff), apart from three stale lines in this doc's Decisions section (the logo on every page, "0" on Decisions, the 24 px logo target), now matching the review fixes. Also fixed a double-quoted class string in `Layout.tsx`. Noted, no action: an open presence channel keeps access after a single link's revoke until the token refreshes (documented); `SessionPage.test.tsx` grew to 452 lines; the "+N" badge's 10 px text (Ali's choice).
- **Round 2 (Dec 9):** every section passes; nothing to fix, so the loop stops. Left for Ali: older lines from #13 (`CLAUDE.md`'s `tests/database/` and CI `supabase` bullets, `docs/data-model.md`, `session_ended.test.sql`'s header, and this migration's comment) say a database-only start has no `realtime.send()`, so the stop push's message checks skip in CI; Stage 1 found that start does have it with CLI 2.122.0, but CI's own run wasn't checked. Noted: if Realtime ever refused a live page's join, supabase-js would keep retrying with backoff (no path does that today).

## Architecture review

- **`/pr-architecture-review` (Dec 9):** one Strong finding, fixed: `ViewerMenu` picked its phone look with `useMediaQuery('(min-width: 640px)')` while the rest of the bar uses Tailwind's `sm:`/`max-sm:` classes. It now renders both your initials (`max-sm:hidden`) and "⋯" (`sm:hidden`) with one class string, so the breakpoint lives only in Tailwind there. Checked rendered: desktop shows the initials, phones "⋯", the phone tap area is still 44 px. One Worth exploring finding, left as is: `Watchers` uses the same hook, but it also slices how many avatars show and which "+N" form, so classes would mean rendering both "+N" forms and might not be smaller.

