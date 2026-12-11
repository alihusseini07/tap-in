# Plan — Show when the host starts and stops sharing in the live timeline

**Ticket:** [#79 Show when the host starts and stops sharing in the live timeline](https://github.com/alihusseini07/tap-in/issues/79) · **Milestone:** M2 · Live session · **Branch:** `feat/show-start-stop-sharing`

> In #32's phone test the live page didn't show that sharing had started: the host's `/tap-in:collaborate` prompt is never sent (#5), and a stop shows only as a line above the chat and a badge. This change records every start and stop as a `sharing` step in the database, so the timeline shows "The host started sharing" and "The host stopped sharing" where they happened, at their real time, re-shares included. A page that's open when sharing stops can't read the stop step (links revoked, #13), so it draws its own stop line, timed when it heard. Nothing new leaves the laptop: no plugin or Edge Function change.

## Success criteria

1. A host's `/collaborate` link shows "The host started sharing", with its time, as the first timeline entry.
2. After `/tap-in:stop-sharing`, the open page ends with "The host stopped sharing", timed when the page heard (when the note bar switches to "Sharing stopped", Ali, Dec 10). The line above the chat is gone; the "Sharing stopped" badge and the note bar's wording stay.
3. A re-share (stop, then `/collaborate` again) shows started, the steps, stopped, started again, each at its real time.
4. A page opened after the stop still shows "This link doesn't work" (unchanged).
5. Wording says "The host", never a name. Same house style as other timeline notices: a quiet centred line, sentence case, no filled box (#50).
6. Checked in light and dark, desktop and phone width (390 × 844 iframe), through `clean-ui build` and `review`.

## Scope change (Ali, Dec 10)

The issue asked for web only, with the start time from `sessions.created_at`. Planning found that `start_sharing` keeps one `sessions` row per Claude session id (`on conflict do nothing`, then revives `ended` → `live`), and `stop_sharing` keeps every step. So after a re-share, `created_at` is the first start, and nothing marks the stop and restart. Ali chose to fix it here with a migration ([comment on #79](https://github.com/alihusseini07/tap-in/issues/79#issuecomment-7600493797)). Still no plugin or Edge Function change, and `host_name` stays unset. Key finding: `reshare-reuses-session-finding`.

## Approach

**The record: a `sharing` step.** A new migration (`supabase migration new sharing_steps`):
- adds `'sharing'` to `steps.kind`'s check;
- redefines `start_sharing` to insert a step (`kind 'sharing'`, summary "The host started sharing", status null, as for prompts and notices) when it creates a session or revives an ended one, not when it reuses a live session's link;
- redefines `stop_sharing` to insert "The host stopped sharing" when it ends a live session, in the same transaction as the revoke (the 60-minute idle end calls it with `p_idle`, so its step says why);
- backfills one start step, at `created_at`, for each existing session, so sessions shared before the deploy still open with it.

The summaries are fixed server text, never from the laptop. `session_last_seen` (#43) reads steps' times, but the start step is no later than the new link, and the stop step lands on an ended session, so idle ending doesn't change. The plugin's closing of running steps (#5) ignores it: its status is null.

**The page.** A `sharing` step renders as a quiet centred line, like a notice, with its time in a `<time dateTime>` element, through `StepItem`. Times use the existing `formatDeadline` logic ("3:30 PM" today, "Thu 9:00 AM" another day), renamed to `formatClock` since it's no longer only for deadlines.

**The open page at a stop.** Its links are revoked, so it never receives the stop step. `liveSession.ts` sets `stoppedAt` once, when the status first becomes `stopped`, and `SessionPage` renders a stop line from it as the last `<li>`. A page loaded later through a new link sees the real stop step instead.

**Empty chat:** the start step is always there, so "Claude's actions will appear here as they happen." shows under it while there's nothing else. "This decision isn't available." stays above the chat.

**Stick to bottom:** `useStickToBottom` keys on `items.length`, which doesn't change when the client's stop line appears; it gets the count including that line.

**Screen readers:** `useAnnouncements` already says "The host stopped sharing." No second live region.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: record starts and stops (database)

- Goal: `start_sharing` and `stop_sharing` record `sharing` steps; existing sessions get a start step.
- Changes: the migration above; pgTAP tests in `supabase/tests/database/` (new `sharing_steps.test.sql`, and step counts in existing tests if a start step changes them); `npm run db:types`; `docs/data-model.md` (the `steps` kinds, what start and stop write).
- Verify: `supabase db reset`, `supabase test db`, `npm run db:types` then `npm run typecheck`; `node supabase/tests/realtime-check.mjs`, since a stop now writes a step just before the revoke.
- **Done (Dec 10).** Migration `20261210211808_sharing_steps.sql`; `sharing_steps.test.sql` (18 checks, failing before the migration); `supabase test db` 474/474; `realtime-check.mjs` 35/35, with a new check that an open page gets no stop step, so the "both lines" risk below doesn't happen; types regenerated (`stop_sharing` gains `p_idle?`); `npm run typecheck` and the Edge Function `deno check` pass; `docs/data-model.md` updated. Deviations:
  - The `sharing` steps' status is null, not `done`, like prompts and notices (nothing runs).
  - `stop_sharing` is replaced as `stop_sharing(text, boolean)` rather than overloaded, so the Edge Function's one-argument call stays unambiguous; `collaborate.test.sql`'s signature check and `steps.test.sql`'s order (now opening with the start step) changed with it.
  - Checked on an isolated local stack (`project_id` `tap-in-79`, ports 564xx, from a scratch copy of `config.toml`), because the shared `tap-in` stack holds `feat/accounts`' migrations and a reset would wipe them.

### Stage 2: the lines on the page

- Goal: the start step shows as the first line with its time; an open page ends with its own stop line when sharing stops; the line above the chat is gone.
- Changes: `formatDeadline` → `formatClock` (`web/src/lib/brief.ts`, callers, tests); `StepItem` renders `sharing` steps; `stoppedAt` in `LiveState` (`web/src/lib/liveSession.ts`); `SessionPage.tsx` renders the stop line last, drops `Message`'s stopped line, moves the empty hint, and feeds the stop line into `useStickToBottom`. Through `/clean-ui build`, one visual change at a time (start line, then stop line), with screenshots.
- Verify: tests first (below); `npm test`, `npm run typecheck`, `npm run lint`; a real `/tap-in:stop-sharing` and a re-share against the local stack; screenshots light and dark, desktop and 390 × 844.
- **Done (Dec 10).** `SharingLine` (`web/src/pages/session/SharingLine.tsx`): the text and a `<time>` between two hairlines (`bg-border`), `text-xs text-subtle`, as quiet as a notice but marking a boundary; read out as "… at 4:25 PM". `StepItem` renders `sharing` steps with it; `SessionPage` adds the open page's stop line last (`stoppedAt`), drops the stopped line above the chat, shows the empty hint under the start line (not once stopped), and counts the stop line for stick-to-bottom. `formatDeadline` is now `formatClock`. Six new tests failed first, then passed; web 211/211, `tsc -b` and `oxlint` clean.
  - Checked rendered on the isolated stack with a scratch driver that calls `start_sharing`, `record_step` and `stop_sharing` as the Edge Function would: the start line first; after a real `stop_sharing`, the open page ends with "The host stopped sharing" (badge and note bar unchanged); a re-share's new link shows started, steps, stopped, started. Light and dark at desktop width, dark at 390 × 844 (no sideways scroll).
  - Deviations: `SharingLine` uses `useNow(60_000)` for "today", since the lint rule refuses `Date.now()` in render; `DecisionLink.test.tsx`'s stopped test now finds the line in the timeline.
  - Seen, not changed (follow-up): on a re-share's new link, steps still `running` from before the stop keep spinning. That predates #79 (the server never closes them at a stop; the host's next prompt does), but the stop line now makes it visible.

### Stage 3: seed `stop`, review and docs

- Goal: an easy way to watch a stop, the whole change reviewed, docs current.
- Changes: `seed-brief.mjs` gains `stop` (calls `stop_sharing` for the newest live local session, so the links are revoked and open pages hear it), and seeded sessions get a start step; `/clean-ui review` on the live page (fix only what Ali picks; the rest goes under "Follow-ups" here); `CLAUDE.md` status line, layout notes (`seed-brief.mjs`'s `stop`, the `sharing` kind) and "Key behaviours" where they describe what a stop shows.
- Verify: `npm test`, `typecheck`, `lint`, `build`, `supabase test db`; a "see it yourself" walkthrough with fresh seeded links.
- **Done (Dec 10).** `seed-brief.mjs stop` stops the newest live session through `stop_sharing`; seeded sessions open with a start step 5 s before their first step. Checked with an open page each time: the stop line appears, the page sticks to the bottom; dark at 390 × 844 too. `CLAUDE.md`: status line, the "Every start and stop is a `sharing` step" key behaviour, layout and commands notes. Checks: web 211/211, plugin 306/306, `lint`, `typecheck`, `build`, `validate:plugin` all pass.
  - Deviation, caught while checking: backdating a seeded session's `created_at` to its start step made "the newest live session" (`step`, `steer`, `approve`, `answer`, `stop`) pick the wrong one, so only the start step is backdated.
- **`clean-ui review` (Dec 10),** rendered on seeded and driven sessions, light and dark, desktop and 390 × 844:
  - `ux-heuristics`: no issue in the new lines. Visibility of system status improves: the timeline now says when sharing began and ended, matching the badge and note bar. Score 9/10 for this change, the point off for the open question below (an idle end shows as the host's stop on an open page).
  - `web-design-guidelines`: no findings in `SharingLine.tsx` or the `SessionPage.tsx` change. Decorative hairlines are `aria-hidden`; time in `<time dateTime>` with `tabular-nums`; text wraps (`text-pretty`, `min-w-4` rules) with no sideways scroll at 390 px.
  - `accessibility`: `text-subtle` on `background` at 12 px is about 4.7:1 light and 6.5:1 dark (AA); read out as "The host started sharing at 4:25 PM" (the dot is hidden, " at " is screen-reader only); the stop is still announced once by `useAnnouncements`; motion is 200 ms opacity and y, off under reduced motion (`MotionConfig reducedMotion="user"`).
  - Nothing to fix. Follow-ups, all predating #79 and outside it:
    1. On a re-share's new link, steps left `running` at the earlier stop keep spinning (the server never closes them at a stop).
    2. After a stop, open question cards still say "Claude is waiting. Answer by …" with "Answer ›" (`DecisionItem` doesn't know the session stopped; the panel and note bar do).

## Tests first

- pgTAP: a first `start_sharing` writes one `sharing` step "The host started sharing"; reusing a live session's link writes none; `stop_sharing` on a live session writes "The host stopped sharing" and on an ended one writes nothing; a revive writes a second start step; `end_idle_sessions` writes a stop step; browsers can't insert a `sharing` step (only the server writes steps).
- `liveSession.test.ts`: `stoppedAt` is set once when the status first becomes `stopped` (the `ended` push's reload, a session `DELETE`, or a reload finding no row), and later loads don't move it.
- `SessionPage.test.tsx`: a `sharing` step renders its summary and a `<time>`; a stopped page's last entry is "The host stopped sharing" with a `<time>`; the old line above the chat is gone; the badge and the note bar's "Sharing stopped" stay (changes the existing "stopped sharing, an invalid link and an error each say so" test); with only the start step, the empty hint shows under it.
- `brief.test.ts`: the renamed `formatClock` keeps `formatDeadline`'s cases.

## Pre-PR audit

- **Round 1 (Dec 10): pass, four fixes.** On a `/d/` link whose decision is missing, the empty hint showed under "This decision isn't available." (a new test in `DecisionLink.test.tsx` failed first, then passed); a missing comma in `docs/data-model.md`; doubled wording in `CLAUDE.md`'s `tests/database/` line, and its `realtime-check.mjs` line now names the #79 check; this doc's Approach and Risks now match what was built. The database checks ran on the isolated `tap-in-79` stack. Left for Ali: the open question on an idle end's wording on an open page, and an optional note on #79's scope change in `docs/plan.md`.

## Architecture review

- **Dec 10, after merging main (#59):** one Strong finding, fixed: `Message` in `SessionPage.tsx` had shrunk to one line behind one condition, so it's inlined at its one call site. Cleared: a made-up timeline row for the open page's stop line (it would only move the special case, and break "rows come from the database"), and `stop_sharing`'s `p_idle` (two callers, two values).

## Manual steps for Ali

None before merge. On merge, #83's workflow deploys the migration to the hosted project (its backfill adds a start step to every hosted session).

## Out of scope

- Any plugin or Edge Function change; `host_name` stays unset (Ali, Dec 10).

## Risks and assumptions

- The backfill's start step for a session that was stopped and re-shared before the deploy is at `created_at` (its first start); earlier stops and restarts weren't recorded and can't be recovered.
- ~~A browser's Realtime may deliver the stop step's insert before the revoke hides it, so an open page shows two stop lines.~~ Ruled out in Stage 1: Realtime checks access after the commit, so an open page never gets it (`realtime-check.mjs` pins it).
- Times are in the viewer's clock and locale, like deadlines.

## Decisions

- **Stop line time** (Ali, Dec 10): the open page's stop line appears, and is timed, when the note bar switches to "Sharing stopped".
- **Re-share gap** (Ali, Dec 10): fixed here, with the migration (see "Scope change").
- **Seed `stop`** (Ali, Dec 10): added in Stage 3.
- **Idle end says why** (Ali, Dec 10): `stop_sharing` gains a reason argument, set only by `end_idle_sessions`, whose step says "Sharing ended: no activity for an hour". Stage 1 covers it in the migration and pgTAP tests.

## Open questions

- The open page can't tell an idle end from a host's stop: its row is unreadable after the revoke, and the `ended` push is only a hint. Its own line keeps the issue's "The host stopped sharing" unless Ali prefers the neutral "Sharing stopped" for every stop.
