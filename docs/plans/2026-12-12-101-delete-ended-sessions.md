# Plan — Delete ended sessions after 7 days

**Ticket:** [#101 Delete ended sessions after 7 days](https://github.com/alihusseini07/tap-in/issues/101) · **Milestone:** M6 · Dashboard + accounts · **Branch:** `feat/delete-ended-sessions`

> Nothing a shared session sends is ever deleted (#98, Stage 1): `stop_sharing` only revokes the links, so `sessions`, `steps`, `decisions`, `steers`, `links`, `viewers` and `files` rows stay on the hosted project with no end date. This adds a daily `pg_cron` job, like #43's `end_idle_sessions`, that deletes every session that stopped sharing more than **7 days** ago (Ali, Dec 12, answering the issue's "30 days, or shorter (7)?") and everything in it. The Agree page then says when data is deleted.

## Success criteria

1. A session that stopped sharing more than 7 days ago is gone from every table on the hosted project; a newer one, or a live one of any age, isn't.
2. The Agree page ("What Tap In does") says what was sent is deleted 7 days after sharing stops. `TERMS_VERSION` doesn't rise: deleting adds nothing to what the plugin does or sends.
3. A browser can't call the function; open pages on other sessions are unchanged when it runs.

## Approach

**One migration** (`supabase migration new delete_ended_sessions`):

- `delete_ended_sessions(p_after interval) returns integer`: one statement,
  `delete from public.sessions where status = 'ended' and ended_at < now() - p_after`, returning how many it deleted.
  - **Everything in it goes by cascade.** Every session-scoped table already hangs off `sessions` (or `links`, `steps`, `decisions`, `files`) with `on delete cascade`: `steps`, `decisions`, `steers`, `links`, `viewers`, `files`, `file_texts`, and #84's `sends` and `team_sends` (through `links`). One statement is one transaction.
  - **The clock is "since sharing last stopped".** `start_sharing` sets `ended_at = null` when a session is shared again (#79), so a session first shared long ago but stopped yesterday stays, and a re-shared one is live and never matches.
  - **Concurrent re-share is safe.** If `start_sharing` revives the row first, the delete waits on its lock, re-checks the row (`status` is now `live`) and skips it. If the delete goes first, `start_sharing`'s `insert … on conflict do nothing` waits, then inserts a fresh row. (One narrow gap: see Risks.)
  - **A guard** like `end_idle_sessions`'s: null or under 1 day is refused (`22023`), so a typo in the cron call can't wipe every ended session.
  - **Server only:** execute revoked from `public`, `anon`, `authenticated`; granted to `service_role` (docs/data-model.md, "Rules for later migrations").
- **The schedule:** `cron.schedule('delete-ended-sessions', '0 4 * * *', $$select public.delete_ended_sessions(interval '7 days')$$)`, daily at 04:00 UTC. The **7 days live only in this call**, and `docs/data-model.md` names them.
- **Indexes for the cascade.** Three cascades have no index to find their rows and would scan the whole table per deleted session: `steers` (only a partial index, `where delivered_at is null`), `sends.link_token` and `team_sends.link_token` (their unique keys lead with another column). Add `steers (session_id)`, `sends (link_token)` and `team_sends (link_token)`. Small now, cheap to add.
- `npm run db:types` afterwards (CI fails if the types drift; a new function appears in them).

**Re-sharing after that starts fresh** (the issue): once the row is gone, `start_sharing` for the same Claude session makes a new row, with a new "The host started sharing" step and none of the old ones. A hook event for a deleted session gets `{"live": false}`, as for one never shared (`record_step` finds no live row), so the plugin needs no change.

**What changes for answers and steers:** today, answers and steers that arrive after the server ended a share "aren't lost": they reach Claude once the host shares again (#43). After 7 days they're deleted with the session. CLAUDE.md and `docs/data-model.md` say so.

**Realtime: what pages hear.** The issue says no browser should hear the deletes. But Supabase doesn't apply RLS to `DELETE` events (`docs/data-model.md`, "Delete events skip RLS"; #59's finding): every subscriber gets them, carrying only the deleted row's primary key. So when the job runs, every open page (on other, live sessions) may get a burst of DELETEs for the deleted `sessions`, `steps`, `decisions`, `steers` and `files` rows. They grant nothing (an id), and the page already ignores deletes for ids it doesn't hold (`timeline.ts` `remove`; `liveSession.ts` acts on a `sessions` delete only for its own id). Stage 1 checks this for real on the local stack, including whether the page's `session_id=eq.…` filter drops them, and `realtime-check.mjs` asserts what's true: a page on another live session **may receive id-only deletes and its view is unchanged**, never "hears nothing". (`realtime-check.mjs` drops every DELETE today, line 108, so a "hears nothing" check would pass without testing anything; the new check counts them itself.)

**Stage 1 found the page's filters drop them** (local stack, two runs): deleting one ended session sent an unfiltered subscriber 8 id-only deletes, and a subscriber with the live page's filters (`session_id=eq.…`, `id=eq.…` for `sessions`) none. A delete carries only the row's id, so a `session_id` filter can't match it. So the issue's premise holds for the live page after all: it hears nothing of other sessions' deletes. The check asserts that deletes were sent (unfiltered), that they carry ids only and never another session's rows, and records the filtered count as a note (it's Realtime's behaviour, not ours).

**Alternatives not taken:**
- Deleting row by row in a loop with `for update skip locked`, as `end_idle_sessions` does. Not needed: a single `DELETE` re-checks its `where` on a row another transaction changed, so a revived session is skipped.
- Counting from `links.revoked_at` instead of `sessions.ended_at`. `ended_at` is already "when sharing last stopped".

## Stages

### Stage 1: the job, its tests, and the Realtime check ✅

Done (Dec 12). Migration `20261212203342_delete_ended_sessions.sql` as planned; `retention.test.sql` (32 tests) failed without it and passes with it (all 22 files, 820 tests). `realtime-check.mjs` adds a phase 4 that deletes its own session A through `delete_ended_sessions` (A's stop moved back a century, the job run with 99 years, so a dev database's own sessions are never touched): 48 checks pass, twice back to back. `npm run db:types` adds the function and is stable on a second run; `npm run typecheck`, `npm test` (plugin and web, 400 web tests), `npm run lint` pass. Deviation: the page's filters drop other sessions' deletes (above, "Stage 1 found…"), so the "open stopped pages lose their rows" risk is gone.

- Goal: ended sessions older than 7 days are deleted daily, with everything in them, and nothing else changes for open pages.
- Changes:
  - `supabase/migrations/<ts>_delete_ended_sessions.sql`: the function, its grants, the three indexes, the cron schedule.
  - `supabase/tests/database/retention.test.sql` (new pgTAP file).
  - `supabase/tests/realtime-check.mjs`: a page joined to live session A stays unchanged while the job deletes ended session B; count the DELETE events it gets (ids only), and check its rows for A are all still there.
  - `web/src/lib/database.types.ts` (regenerated).
- Verify: `supabase db reset`, `supabase test db`, `node supabase/tests/realtime-check.mjs` (twice, back to back), `npm run db:types` leaves no diff after a second run, `npm run typecheck`, `npm test`.

### Stage 2: what the page and the docs say ✅

Done (Dec 12). Ali looked at the screenshots (light, dark, desktop, 390 px), then `/clean-ui review` found three wording points, all fixed at Ali's pick: "keeps it" now says the 7 days start again at the next stop; the summary's "at once" became "as soon as it stops"; "7 days" uses a non-breaking space. `accessibility` found nothing (text only). Re-checked in both modes at 390 px (`scrollWidth` 390). `npm test -w web` (400) and `npm run lint` pass. The final wording:
- summary: "When you stop it, quit, or after an hour with no activity. What was sent is deleted 7 days later; the text of files as soon as it stops."
- item: "What was sent is kept on Tap In's server (Supabase, in Canada) until 7 days after sharing stops, then deleted. Once sharing stops, nobody can open it through a link. Sharing the same session again within those 7 days keeps it, and the 7 days start again when sharing next stops."


- Goal: the Agree page, CLAUDE.md and `docs/data-model.md` say data is deleted 7 days after sharing stops.
- Changes:
  - `web/src/lib/whatTapInDoes.ts`, two lines (no `TERMS_VERSION` rise, no `CHANGES` line):
    - line 193, the section's summary: "What was sent is kept, except the text of files." → "What was sent is deleted 7 days later; the text of files at once."
    - line 197: "…kept on Tap In's server (Supabase, in Canada), with no end date for now. Once sharing stops, nobody can open it through a link." → "…kept on Tap In's server (Supabase, in Canada) until 7 days after sharing stops, then deleted. Once sharing stops, nobody can open it through a link; sharing the same session again within those 7 days keeps it."
    - `whatTapInDoes.test.ts` doesn't pin either string (checked).
  - `docs/data-model.md`: the function in the server-only functions table; "Delete events skip RLS" (line 402, "Nothing deletes published rows yet") now names this job; the 7 days and where they're set; `stop_sharing`'s row says the rows go 7 days later.
  - `CLAUDE.md`: the status line (#101); "Stopping sharing revokes every link" gets a line on deletion after 7 days and on answers and steers left waiting; "Deploying → Check it" adds `delete-ended-sessions` to the `cron.job` check; the deploy limits line ("each smoke test leaves one ended, fake `deploy-check` session") says it's deleted 7 days later.
- Verify: `npm test`, `npm run typecheck`, `npm run lint`; open `/what-tap-in-does` on the dev server, light and dark, desktop and 390 px, and read the two lines in place. Under the `clean-ui` rule this is wording on screen: a small tweak checked in the browser, covered by Stage 2's look (screenshots for Ali before any review).

## Tests first

`supabase/tests/database/retention.test.sql`, written and seen failing (no function yet) before the migration:

1. A session ended 8 days ago is deleted, with its `steps`, `decisions`, `steers`, `links`, `viewers`, `files`, `file_texts`, `sends` and `team_sends`.
2. A session ended 6 days ago stays, with all its rows.
3. A live session created 60 days ago stays (whatever its age).
4. A session first shared 60 days ago, stopped yesterday, stays (`ended_at` is the last stop).
5. A session ended 8 days ago, then shared again (`start_sharing`): live, stays.
6. After deletion, `start_sharing` for the same Claude session makes a new row, with one "The host started sharing" step and none of the old ones.
7. The function returns how many sessions it deleted; running it twice deletes nothing the second time.
8. Null, `0` and `23 hours` are refused (`22023`).
9. `anon` and `authenticated` can't execute it.
10. The cron job exists: `cron.job` has `delete-ended-sessions`, daily, with `interval '7 days'`.

Realtime (`realtime-check.mjs`, Stage 1): described above.

## Manual steps for Ali

1. **Nothing before Stage 1.** The deploy workflow (#83) pushes the migration on merge to `main`.
2. **After merge, check the hosted project:** in a terminal without the plugin loaded,
   `supabase db query --linked "select jobname, schedule, command from cron.job"`
   Done when: `delete-ended-sessions` is listed with `0 4 * * *` and `interval '7 days'`.
3. **The first real run, after the ticket** (not needed for done; see Decisions): the oldest hosted sessions stopped Dec 8, so the first real deletion is the 04:00 UTC run on or after Dec 16. Then
   `supabase db query --linked "select count(*) from public.sessions where status = 'ended' and ended_at < now() - interval '7 days'"`
   Done when: `0`, and `select count(*) from public.sessions` is lower than before.

## Risks & assumptions

- **A narrow race with `start_sharing`.** It runs `insert … on conflict do nothing`, then `select … for update`. If the job's delete commits between those two statements, the select finds nothing and the link insert fails on a null `session_id`: the host's `/tap-in:collaborate` fails once (the plugin fails open; running it again works). Only for a session stopped more than 7 days ago and re-shared within that instant of the daily run. Left as is (Ali, Dec 12): re-creating `start_sharing` means copying the whole function into a new migration, for a once-a-day, millisecond window.
- ~~**Open stopped pages lose their rows.**~~ Not so (Stage 1): the page's filters drop deletes of steps, decisions, steers and files (they carry no `session_id`), so a tab left open on a stopped session keeps what it shows; only its own `sessions` row's delete (filtered on `id`) reaches it, and that sets "stopped", which it already is.
- **A burst of id-only DELETE events** reaches unfiltered subscribers once a day (above). They carry no content, and the live page's filtered subscription doesn't get them.
- Assumes `pg_cron` runs on the hosted project as it does for `end-idle-sessions` (#43, checked then).
- The deploy smoke test's fake `deploy-check` sessions are now deleted after 7 days too.

## Out of scope

- A host deleting a session themselves, on stop or from `/account` (the issue: needs a linked account and its own UI; a follow-up if wanted).
- Deleting accounts, teams, or `sends` whose links were revoked but whose session is still kept.

## Decisions (Ali, Dec 12)

- **7 days**, not 30. #101 is retitled "Delete ended sessions after 7 days", and its body says 7.
- **The `start_sharing` race stays a named risk** (above); `start_sharing` isn't changed.
- **Done** when the pgTAP tests and the Realtime check pass on the local stack and, after merge, the hosted `cron.job` lists `delete-ended-sessions` (manual step 2). Ali checks the hosted counts after the first real run, on or after Dec 16 (manual step 3); the ticket doesn't wait for it.

## Open questions

- None.

## Pre-PR audit

- **Round 1 (Dec 12):** passed every section. One fix: this doc's ticket line still said "after 30 days" (the issue is retitled). Left for Ali: a #101 line in `docs/plan.md` for the 7-day decision (optional), and a note in the PR body that `realtime-check.mjs` is now 436 lines (one more phase in an existing check). No round 2: round 1 fixed only this doc.
