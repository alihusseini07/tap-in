# Plan — Desktop notifications for sessions, briefs and team invites

**Ticket:** [#121 Notify teammates when a session or brief is sent to them](https://github.com/alihusseini07/tap-in/issues/121) · **Milestone:** none · **Branch:** `feat/notifications`

> Tap In notifies nobody today (#88). A session or brief sent to you, or to your team, only shows on your dashboard (#84, #60), so you find out only if you happen to look. #121 adds desktop notifications. The issue first said email, but Ali changed that at planning (Dec 13): **a system notification on your desktop, as Gmail and Uber do, for live sessions, decisions and team invites.**
>
> **The first version works while a Tap In tab is open,** even in the background, like Gmail. It needs no new server parts beyond two more inbox hints, and nothing new leaves the browser. **Web Push,** which works with every tab closed, is a later step (Ali, Dec 13: "tab open first, push later").
>
> The switches go on `/account`, in their own section. #117, which Ali is building in parallel, renames that page to `/settings`, and the section moves with it.

## Success criteria

1. **The issue's "done when":** Ali sends Noor a brief by name. Noor, with a Tap In tab open, gets a desktop notification, and clicking it opens the brief. She can turn those notifications off on `/account` (`/settings` once #117 lands).
2. **What notifies, each behind its own switch:**
   - a live session sent to you by name, or to your team;
   - a brief that needs you: what the dashboard's "Needs you" lists. That's an open brief sent to you or your team, or a new brief in a session you joined. Not permission prompts or Claude's questions (Ali, Dec 13).
   - a team invite to your email.
3. **Defaults (Ali, Dec 13):** sent to you by name on, sent to your team off. Briefs in sessions you joined count as "for you". Team invites on.
4. **Never twice for the same thing:** a resend moves the item up the dashboard but notifies nobody again. Notifications don't repeat across tabs, or after a reload.
5. **Nothing for your own doing:** a session you host, a brief in your own session, or a session you already joined yourself.
6. **Unchanged:** a host who names nobody still passes the link on themselves, and the wording keeps saying so. The terminal's wording changes only for briefs and sessions sent to someone (Ali, Dec 13).

## Approach

**The signal is already there.** #60's dashboard listens on a private Broadcast topic, `inbox:<user id>`. Triggers send an empty `sent` hint there when something is sent to the account (`hint_send`, `hint_team_send`) or a sent brief closes. Only that account may listen. The dashboard treats the hint as "reload": it fetches `my_sessions()` and `needs_me()` again.

**Two gaps on the server, both new triggers that call the existing `notify_inbox`:**
- **A team invite** (`team_invitations` insert): hint the account whose confirmed email matches, if there is one. An address with no account has nobody to hint; they get #84's invite email as today.
- **A new brief in a session you joined** (`decisions` insert, `kind = 'choice'`): hint every account with a `viewers` row on a live link of that session, except the host's.
  - The dashboard already hears this through Realtime on `decisions`. A hint means the notifier needs only the inbox topic, on any page, and doesn't need a `decisions` subscription of its own.

**The notifier, in the browser** (`web/src/lib/notifications.ts`, plain functions tested with a fake client like `dashboard.ts`; a `useNotifier` hook mounted once in `App` for a signed-in account):
- **One tab does it.** It takes a Web Lock (`navigator.locks.request('tap-in-notifier')`), so only one open Tap In tab listens and notifies. When that tab closes, another takes over. Each notification also carries a `tag` (the item's key), so a duplicate replaces rather than stacks.
- **What's new:** on each hint, it fetches `my_sessions()`, `needs_me()` and `my_invitations()`. It compares them with the keys it has already seen, stored per account in `localStorage`: `session:<id>`, `brief:<decision id>`, `invite:<id>`.
  - The first load only records what's there, so you aren't notified about everything at once.
  - A resend keeps its key, so it never notifies again.
- **Which ones:** sessions only when sent (`sender_name` set) and not hosted; briefs as `needs_me` gives them, with `team_name` deciding "to your team"; invites. Then the switches filter them.
- **The text** (shown by the OS as plain text; names cut to one line):
  - "Noor Khan sent you a brief": the question, cut, and the project.
  - "Ali shared a live session with you": the project.
  - "Ali sent Design a brief" or "… a live session".
  - "Ali invited you to Design".
- **A click** focuses the tab and opens the item. That's `/s/<token>`, or `/d/<token>`, or `?decision=<id>` when `needs_me` says the link isn't the brief's own. Invites open `/`, where the invite waits.
- **Not while you're looking:** no notification while a Tap In tab has focus. The dashboard updates live there anyway, as Gmail behaves.
- **Permission:** browsers allow the permission prompt only after a click. So the settings section has a "Turn on" button, and says what to do if the browser blocked it.

**The switches** are a server row per account, like #71's `viewer_permissions`: `notification_settings` with `sessions_to_me`, `sessions_to_team`, `briefs_to_me`, `briefs_to_team`, `invites`. No row means the defaults.
- Written only by `set_notification_settings`, account-only (`is_account()`); an account reads its own row.
- On the server, not `localStorage`, so every browser of yours follows the same choices, and Web Push can read them later.
- The browser's own permission stays per browser.

**Why not email:** Ali's call (Dec 13). Email would also have needed SMTP secrets on the function (Auth's custom SMTP sends only Auth's templates) and its own rate limits.

**Why not Web Push now:** it needs VAPID keys as secrets, a service worker, a subscriptions table, and an Edge Function that sends. The text would go through Google's, Apple's or Mozilla's push service, which raises `TERMS_VERSION`. Too much before the showcase. It builds on this plan's switches and texts.

**Reused from elsewhere in the company:** axl-exchange's email outbox (`backend/src/email/outbox.ts`, Eda Nur Yilmaz) uses a unique constraint as the never-twice guard. It doesn't apply now that there's no email, but it's the pattern for Web Push's send queue.

**"What Tap In does":** nothing new leaves the laptop or the browser, so this branch doesn't raise `TERMS_VERSION` (6 when planned; #117 made it 7 on `main`), and there's no version clash with #117. Its "no email or other notification goes out" sentence changes wording only.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: the server — switches and two more hints

- Goal: the database knows each account's switches, and hints an account's inbox for team invites and for new briefs in sessions it joined.
- Changes:
  - a migration (`supabase migration new notifications`):
    - `notification_settings` (RLS: an account reads its own), `my_notification_settings()` (the row or the defaults) and `set_notification_settings(...)`;
    - `hint_invitation` on `team_invitations` insert, and `hint_new_brief` on `decisions` insert;
    - every trigger swallows its own errors (through `notify_inbox`), so a hint can never break an invite or a brief.
  - `docs/data-model.md`: the table, the functions and the two hints.
  - `npm run db:types`.
- Verify:
  - a new pgTAP file, `notifications.test.sql`: defaults with no row; an account sets and reads only its own row; anonymous users and unconfirmed emails refused (`28000`); the triggers fire without error where Realtime is absent, as in CI.
  - `realtime-check.mjs` gains two checks: an invite hints only the invitee's inbox, and a new brief hints a joined account but not the host or an anonymous viewer.
  - `supabase test db` and the Realtime check pass locally.
- **Done (Dec 13).**
  - **Results:** on this branch's own local stack (`tap-in-121`, run from a scratch copy of `supabase/`, so #117's worktree keeps the shared `tap-in` stack), `supabase test db` passes 1012 tests in 27 files. `notifications.test.sql` has 30, all failing before the migration and none skipped after. `realtime-check.mjs` passes 74 checks; its two new hint checks fail with the triggers disabled.
  - **Deviation:** there's no `my_notification_settings()`. The page reads its own row directly (RLS: an account reads its own), as `myViewerPermissions` does, and uses the defaults when there is none.

### Stage 2: the notifier

- Goal: with permission already granted in the browser, a send, a brief or an invite shows a desktop notification, and a click opens it.
- Changes:
  - `web/src/lib/notifications.ts`: `newNotices(seen, candidates, settings, first)` with `candidates(lists)` (pure: keys, filters, texts, links), `connectNotifier(client, …)` (lock, inbox subscription, load on `SUBSCRIBED` and on each hint, gathered like the dashboard's 800 ms), and the seen-key store.
  - `useNotifier.ts`, mounted in `App` for a signed-in account.
  - `seed-brief.mjs` gets an `invite` mode: invite Noor's fake email to "Design (fake)". `sent` and `dashboard` already cover sessions and briefs.
- Verify:
  - Vitest:
    - first load notifies nothing;
    - a new send notifies once, a resend never;
    - hosted, joined and closed items are skipped;
    - the team and by-name switches;
    - texts are cut and kept to one line;
    - the click link for each kind;
    - with the lock held elsewhere, nothing subscribes.
  - In Chrome, signed in as Noor (fake) on the local stack with notifications allowed: `seed-brief.mjs sent`, a new brief via `seed-brief.mjs`, and `invite` each notify once; a click opens the right page; two tabs give one notification; a reload gives none.
- **Done (Dec 13).**
  - **Results:** Vitest 517 passed in 42 files (25 new in `notifications.test.ts`); lint and typecheck clean.
  - **In Chrome,** on this branch's own dev server (port 5181, against `tap-in-121`), signed in as Noor (fake). `Notification` was replaced by a recorder with permission granted, so no OS permission was needed; the real OS notification is in the walkthrough.
    - The first load showed nothing.
    - `invite`, `minimal` then `sent` showed exactly three: "Ali (fake) invited you to Research (fake)", "Ali (fake) shared a live session with you" and "Ali (fake) sent you a brief".
    - Running `sent` again showed nothing.
    - A click opened the brief's `/d/` link and closed the notification.
    - A new brief in the session she'd joined showed "Sam needs a decision", in the leading tab only; the second tab waited on the lock.
  - **Deviations:**
    - **The inbox is shared** (`web/src/lib/inbox.ts`, `listenInbox`). supabase-js returns the open channel for a topic already in use and throws on a second `subscribe()`, so the dashboard and the notifier couldn't each open `inbox:<id>`. The dashboard now uses it too.
    - **What's been seen is kept in memory,** not `localStorage`. The first load of each leading tab only records, so a reload or a handoff can't repeat anything; nothing needs to persist.
    - **It notifies even while a Tap In tab has focus.** A focused tab isn't always the leader, and one showing another page wouldn't show the new item. That's Ali's call at the Stage 3 pause.
    - **Seed:** `invite` makes the second fake team "Research (fake)", cancels the pending invite and makes a new one each run.
    - **Fails safe:** `useNotifier` catches its own failures, so a client without auth (`DecisionLink.test.tsx`'s mock) still renders.

### Stage 3: the settings section (UI)

- Goal: Noor turns notifications on in the browser, and turns each kind on or off.
- Changes:
  - `web/src/pages/home/NotificationSettings.tsx` on `/account`, under "What viewers can do":
    - **Permission state:** "Turn on desktop notifications" (asks the browser); "On in this browser"; "Blocked: allow notifications for this site in your browser's settings"; or "This browser can't show notifications".
    - **The five switches,** saved as they're flipped, as `ViewerPermissions.tsx` does.
  - `web/src/lib/notifications.ts` gains `myNotificationSettings` and `setNotificationSettings`.
  - Through `/clean-ui build`. Ali looks (screenshots in light and dark, desktop and phone) before `/clean-ui review`.
- Verify:
  - Vitest for the section: loading, failure and retry, a flip saving, each permission state.
  - The done-when, end to end on the local stack: Ali (fake) sends Noor (fake) a brief by name, she's notified, the click opens it; she turns "Briefs for you" off and the next one stays quiet.
- **Built (Dec 13), waiting for Ali's look before `/clean-ui review`.**
  - **What's there:** `NotificationSettings.tsx` on `/account`, under "What viewers can do".
    - The browser's permission comes first, one state at a time: "Turn on desktop notifications" (the one filled button); "On in this browser" with "Send a test notification"; "Blocked in this browser" with how to allow it; or "This browser can't show desktop notifications".
    - Then five switches, reusing `ViewerPermissions.tsx`'s `Switch` (now exported), ordered by how often they're asked about: briefs for you, sessions sent to you, team invites, then the two team ones.
  - **Results:** Vitest 527 passed in 43 files, 10 of them new for the section; lint and typecheck clean. Rendered in light and dark at desktop width and at 390 × 844, with no sideways scroll.
  - **Ali's check (Dec 13):** the test notification and a real `invite` notification both reached his desktop. At first nothing showed: a test tab from Stage 2, with the fake `Notification` recorder in it, still held the leader lock and caught every notification. Closing every `localhost:5181` tab fixed it.
    - The risk it shows: the lock's holder gets every notification, and nothing checks that it can show them. Real tabs can, but Web Push should not repeat the design.
    - Browser checks need fresh tabs.
  - **Ali's calls (Dec 13):**
    - Notify even while a Tap In tab has focus, as built.
    - Add a one-time dashboard nudge (`NotifyNudge.tsx`): a quiet outlined line above the tiles, with a bell, "Get a desktop notification when something needs you, while a Tap In tab is open", Turn on and ×.
      - It shows only while this browser hasn't been asked; × hides it for good (`localStorage`).
      - After Turn on, it says they're on and links to the account page's switches.
  - **Ali (Dec 13):** shorten the nudge, to "Get notified when something needs you." On a phone it was five lines beside the button; now it's two.
  - **`/clean-ui review` (Dec 13):** `ux-heuristics`, `web-design-guidelines` and `accessibility`, checked rendered in light and dark, at desktop width and at 390 px. Ali picked all four findings, all fixed:
    1. **Focus was lost after Turn on** (accessibility, WCAG 2.4.3, severity 2, seen rendered). Focus now moves to "On in this browser" or "Blocked in this browser" on `/account`, and to "Choose what notifies you" or × in the nudge.
    2. **Blocking from the nudge made it vanish without a word** (ux-heuristics, severity 2). It now says "Blocked. You can allow them later in your browser's settings for this site." until dismissed.
    3. **No feedback while the browser asked** (ux-heuristics, severity 1). The button now reads "Waiting for your browser…", in both places.
    4. **The unblock help was Chrome-only** (ux-heuristics, severity 1). It now says "your browser's settings for this site (in Chrome, the icon left of the address)". A curly apostrophe now matches the page's straight ones (web-design-guidelines, nit).
  - **After the fixes:** Vitest 535 passed in 44 files. `NotifyNudge.test.tsx` (6) is new, and the section gained 2 tests and a focus check; lint and typecheck clean. Re-checked rendered in both themes.
- **Stage 3 done (Dec 13).**
  - **Deviation:** a "Send a test notification" button, so Ali can check macOS lets Chrome show notifications (manual step 1) without seeding anything.

### Stage 4: the wording, the Agree page and the docs

- Goal: nothing still says Tap In notifies nobody when it now can.
- Changes:
  - **Plugin**, for briefs and sessions sent to a teammate or team only:
    - `hook.mjs`'s consent prompt and brief line (now "shows on their Tap In pages", 486, 495, 524);
    - `mcp.mjs`'s result (177), `brief.mjs`'s `ask_teammate` description and `share.mjs`'s comment.
    - These now say the brief shows on their Tap In pages, and their browser can notify them.
    - A brief or share with no recipient keeps "Nobody is notified: you pass the link on".
    - The plugin tests that pin these lines change with them.
  - `web/src/lib/whatTapInDoes.ts` (line 182): no `TERMS_VERSION` bump, since nothing new is sent. `howToUse.ts`: a line on turning notifications on.
  - CLAUDE.md, as new bullets (#115):
    - the #88 and #84 bullets ("There's still no email or push");
    - the `notification_settings` and `set_notification_settings` additions;
    - the test file and the seed mode in name order;
    - `docs/status.md`'s line.
- Verify: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run validate:plugin`; `whatTapInDoes.test.ts` and `howToUse.test.ts` pass.

- **Done (Dec 13).**
  - **Plugin:** a brief or session sent to a teammate or team the host named now says "…, and their browser can notify them". This covers the consent prompts, the host's lines, `mcp.mjs`'s results and `share_with`'s. `ask_teammate`'s description says Tap In notifies nobody unless the host named a teammate or team. Briefs with no recipient keep "Nobody is notified: you pass it on".
  - **Docs:**
    - "What Tap In does": only its "notifies nobody" item, and `TERMS_VERSION` isn't raised, since nothing new is sent (it's 7 after merging #117).
    - How to use gains a "Desktop notifications" entry.
    - CLAUDE.md as new bullets (#115), plus `docs/plan.md`'s notifications line and `docs/status.md`'s line.
  - **Results:** plugin 464 passed (Node 26), web 535 passed, typecheck, lint, build and `validate:plugin` clean.

Then Ali runs `/pre-pr-audit` and `/pr-architecture-review` before the PR.

**Merged `main` (#117, Dec 13).**
- The section sits on `/settings`, under Claude Code's settings (Ali: for now), using #117's shared `Switch.tsx`; the nudge links to `/settings`.
- Types were regenerated with both migrations.
- Plugin 481, web 553, pgTAP 1037 and Realtime 74 all pass.

**Pre-PR audit, round 1 (Dec 13).** All gates passed (lint, typecheck, tests, build, `validate:plugin`, pgTAP, Realtime, types, gitleaks).
- **Fixed:**
  - the regex in `notifications.ts` and its test held literal zero-width and bidi characters (the Write tool's known problem); they're now `\u` escapes, and the lint-disable gives its reason;
  - `docs/status.md` said `/account`; it's `/settings`;
  - this plan said `TERMS_VERSION` stays 6 (it's 7 on `main`), named `newNotifications`, and still asked about the nudge.
- **Ali's call:** "Nobody is notified" for a brief with no recipient. Item 1's "briefs that need you" includes a new brief in a session you joined, so watchers who turned notifications on are notified.
- **Ali's call, decided (Dec 13): reword.**
  - A brief with no recipient in a session that's already shared now says "It goes to nobody: you pass it on. Anyone watching may get a notification." That covers the always-ask prompt and the "Brief ready" block.
  - Where the brief starts sharing, nobody is watching yet, so the prompt and block keep "Nobody is notified".
  - `ask_teammate`'s description and result say Tap In "sends it to nobody", the Agree page says so for a new brief, and CLAUDE.md gains a sub-bullet. No `TERMS_VERSION` bump: nothing new leaves the laptop.
  - "Goes to", not "sent to": `NOT_SENT_TO` in `hook.test.mjs` keeps briefs from claiming they were sent (#88).
  - Plugin 481, web 553, lint and typecheck clean.
- **Not acted on:** `notifications.test.ts` is 433 lines, a test file just over the ~400 guideline.

**Pre-PR audit, round 2 (Dec 13).** All gates passed; nothing blocking.
- **Fixed:**
  - `hint_new_brief` now skips a viewer a sent link no longer opens for (#71's `link_open_to`). They got an empty hint and could read nothing, but it's cleaner. `notifications.test.sql` gains 2 tests (32), the new one failing before the fix; pgTAP 1039 passes.
  - Wording leftovers:
    - `/tap-in:collaborate <who>`'s "Sent to" block now says their browser can notify them;
    - the `ask-teammate` skill and `mcp.mjs`'s comment say "sends it to nobody";
    - `share_with`'s result lost a double "and";
    - `docs/plan.md`'s two quotes and this plan's "Tests first" name are corrected.
  - **Status order:** `docs/status.md`'s #121 line moved after #117's (the union merge had put it above).
- **Results:** plugin 481, web 553, Realtime 74.

**Pre-PR audit, round 3 (Dec 13).** All gates passed; nothing blocking.
- **Fixed:** CLAUDE.md's `realtime-check.mjs` command comment now names #121's checks.
- **No round 4:** round 3 fixed only a doc comment.
- **Still open:**
  - #121's issue body still says email;
  - the Web Push follow-up issue isn't drafted.

**`/pr-architecture-review` (Dec 13).** Two Strong findings, two Worth exploring. Ali: fix the Strong ones, and the others if worth it.
- **Fixed:**
  - the notifier read `my_invitations` itself; it now uses `teams.ts`'s `myInvitations`, and `InviteItem` is a `Pick` of its `Invitation`;
  - `usePermission` had its own `visibilitychange` listener; it now uses `useOnVisible`.
  - Web 553 passed; typecheck and lint clean.
- **Not done:**
  - a shared gather-then-load helper for `connectDashboard` and `connectNotifier`, which might not shrink the code;
  - a `useSavedSwitches` hook for the settings sections, which touches #71's `ViewerPermissions` and may not fit #117's `PluginSettings`.
  - Both change other issues' code for little gain, so they're follow-ups if wanted.


## Tests first

- pgTAP (Stage 1) and the two Realtime checks, seen failing before the migration.
- `notifications.test.ts` (Stage 2): the pure `candidates` and `newNotices` cases, seen failing before the code.
- The section's tests (Stage 3).
- The done-when itself, in a real browser: no test can show a system notification.

## Manual steps for Ali

1. **Let Chrome show notifications on macOS** (needed from Stage 2's check): System Settings → Notifications → Google Chrome → Allow notifications on; style "Alerts" or "Banners". Turn Focus / Do Not Disturb off. Done when: a test notification shows. For example, run `new Notification('test')` in the console of a page that has notification permission.
2. **Allow notifications for the site** (Stage 2): on `http://localhost:5173`, click the icon left of the address → Site settings → Notifications → Allow. After Stage 3, the "Turn on" button does this. Done when: `Notification.permission` is `"granted"` in that tab's console.
3. **After merge, on hosted:** the same two steps for `https://tap-in-live.vercel.app`. There are no secrets or dashboard settings: the migration deploys with the merge (#83).

## Out of scope

- **Web Push** (notifications with every tab closed): a follow-up issue. It reuses this plan's switches and texts, and needs:
  - VAPID keys,
  - a service worker,
  - `push_subscriptions`,
  - a sender Edge Function with a never-twice queue (the axl-exchange outbox pattern),
  - a `TERMS_VERSION` bump.
- **Email** (Ali, Dec 13: not wanted).
- Notifications for permission prompts and Claude's questions (Ali, Dec 13).
- The `/account` → `/settings` rename and the top bar's label: #117's.
- A sound or a badge count on the tab's favicon.

## Open questions

- **The issue still says email:** should I update #121's body on GitHub to say desktop notifications, with Web Push as the follow-up?
- ~~**A dashboard nudge**~~: built (Ali, Dec 13: yes), `NotifyNudge.tsx`.
- **Web Push:** draft its follow-up issue now, or after this one is in review?
