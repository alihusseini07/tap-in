# Plan — Decision brief page (phone-friendly, opened by link)

**Ticket:** [#9 Decision brief page (phone-friendly, opened by link)](https://github.com/alihusseini07/tap-in/issues/9) · **Milestone:** M3 · Decision hand-off · **Branch:** `feat/decision-brief-page`

> `/d/<token>` is still a placeholder. This issue builds the decision brief page: the one screen a designer, architect or lead opens on their phone to make one call. It shows, in the order `docs/plan.md` gives: the ask in one line and why it's for them; 2–3 options with a trade-off each and Claude's recommendation; what it affects and how hard it is to undo; only the context needed; folded evidence; a status line. No login beyond the link. The page reuses #13's connection layer, so the decision's status updates live (answered by someone else, sharing stopped). Answering is #10; the catch-up card is #20; Claude's reasoning from the transcript is #21; deadlines and their fallback are #19. #8 (`ask_teammate`, which writes the row) is being built in parallel, so this page reads the row through a tolerant parser and is checked against a seeded fake row, then against a real one once #8 lands.

## Success criteria

1. **From the issue:** a decision row renders at phone width (390 px) and can be read in under a minute. A seeded fake row is enough for review (Ali, Dec 9); once #8's branch is pushed with a working `ask_teammate`, a row it writes is checked too.
2. **The brief, in `docs/plan.md`'s order:**
   1. the ask (`question`), who it's for (`assignee`, `role`) and why them (`brief.why_you`);
   2. the options, each with its trade-off; Claude's pick marked "Claude recommends", with `recommendation_reason`. No options means a plain approve or reject: the recommendation and reason still show;
   3. what it affects (`brief.affects`, as code) and how hard it is to undo (`brief.undo`: "Easy to undo" / "Hard to undo");
   4. the context: goal, decisions so far with who made them, constraints (`brief.context`);
   5. evidence (`brief.evidence`), each item folded by its title, with line breaks kept;
   6. "Open the live session" for more (see 6 below);
   7. a status line (see 4 below).
3. **Missing or malformed fields drop out, they never break the page.** `brief` is display-only JSON that #8, #20 and #21 fill, so a pure `parseBrief(json)` keeps each field only if it has the documented type, and ignores unknown keys. A recommendation that matches no option label shows on its own line.
4. **The status line says where things stand:**
   - open, `blocking = false`: "Claude is continuing other work" plus "answer by 3:00 pm" when there's a `deadline` (in the viewer's time), or "the deadline has passed" after it;
   - open, `blocking = true`: "Claude is waiting on this";
   - `answered`: "Maya answered: <answer>" with the note; `provisional`: "No answer in time: going with Claude's pick for now"; `escalated`: "Passed to a backup"; `cancelled`: "Cancelled";
   - sharing stopped: "The host stopped sharing", and the brief stays readable on the page as last loaded.
   - Each updates live, without a refresh.
5. **Clear messages instead of a blank page:** an invalid or revoked link; a `/d/` URL opened with a session (`/s/`) token, which has no decision (sends the viewer to `/s/<token>`); a decision the page can't find; missing Supabase settings; anything else, with a retry. Same wording as the live page where it overlaps.
6. **"Open the live session" is `/s/<same token>`.** `join_session` accepts either kind of link and both open the whole session (`docs/data-model.md`), so no second token is needed. Checked in Chrome, not assumed.
7. **Everything renders as text, never HTML.** Backtick pairs in the question, options and reason become code spans (the live page's `Summary`). Evidence bodies are plain text in a `<pre>`.
8. **No answering yet.** Options are shown, not tappable; #10 makes them buttons and adds approve / reject / note.
9. **Checks pass:** `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` with no `VITE_` variables (as in CI). No migration and no plugin change, so `supabase test db` and `db:types` are unaffected; run them anyway in the last stage.

## Approach

- **Reuse `connectLiveSession` as it is, plus the decision id.** It already signs in once, joins, subscribes, loads, reloads on reconnect, merges by id, and hears "sharing stopped". It throws away `join_session`'s `decision_id` (`liveSession.ts:148`); the change is to keep it on `LiveState` (`decisionId: string | null`). The brief page picks `timeline.decisions.get(decisionId)` and `state.session`. The live page ignores the new field.
- **`web/src/lib/brief.ts`: `parseBrief(brief: Json)`**, a pure function with Vitest tests, returning `{ whyYou?, affects[], undo?, context: { goal?, decisionsSoFar[], constraints[] }, evidence[] }`. Strings are trimmed and empty ones dropped. Also `options(decision.options)` with the same rule (`{label, tradeoff?}`).
- **`web/src/pages/BriefPage.tsx`** plus small parts in `web/src/pages/brief/`: the brief sections and the status line. The brief itself takes a decision and a session as props, so the live page could show it inline later without change (not in this issue).
- **The name** (Ali, Dec 9). The brief page doesn't ask for a name first: it joins at once with the name this browser remembers from the live page (`tap-in:viewer-name`), or blank (`join_session` makes that "Guest", or keeps the browser's earlier name). Reading should cost no taps; #10 asks for a name when the teammate answers, if it's still Guest.
- **Shared bits move out of `SessionPage.tsx`:** the missing-settings check and the invalid-link / error messages, so both pages say the same thing. Small, and only what both use.
- **A fake-data seed script for checking,** `supabase/tests/seed-brief.mjs` (name to agree): with the local secret key, it creates a fake session, a decision with every brief field filled, and a `/d/` link, then prints the link. It writes rows directly, as #8's Edge Function action will. Committed (Ali, Dec 9): also useful for #12's mock brief and as a demo warm-up.

**Alternatives not taken:**

- **A brief-only connection that loads just the session and its one decision.** Less data, but a second copy of the sign-in / join / subscribe / reload logic that #13 took three stages to get right. A session's steps are small; reuse wins for now.
- **Typing `brief` with a TypeScript cast instead of parsing it.** One malformed field from Claude (a string where a list was expected) would crash the page.
- **Rendering Markdown in evidence or the reason.** New dependency; plain text with line breaks kept, as on the live page (#24 can revisit).

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Data: the parser, the decision id, and a seeded brief joined live

- **Goal:** `/d/<token>` joins with a real link on the local stack and shows the decision's raw fields, updating live; the brief JSON is parsed safely.
- **Changes:**
  - `liveSession.ts`: `decisionId` on `LiveState`; `liveSession.test.ts` covers it (and `null` for a session token);
  - `brief.ts` and `brief.test.ts` (tests first): full brief, every field missing, wrong types, extra keys, empty strings, options without trade-offs, a recommendation matching no option;
  - the seed script;
  - `BriefPage.tsx`: connects and shows the question, status and parsed fields plainly; the invalid-link, session-token, not-found, stopped and error states;
  - `App.test.tsx`: the `/d/` placeholder test becomes a missing-settings test, as `/s/`'s is.
- **Verify:** `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`. Local stack, `npm run dev:web`, Chrome: the seeded `/d/` link shows the decision; answering it with `answer_decision` from a second browser user (or the SQL editor) updates the page live; stopping sharing shows "The host stopped sharing"; `/s/<the /d/ token>` opens the live session; a made-up token shows the invalid-link message.

**Stage 1 results (Dec 9).** Done.

- **Built as planned:** `decisionId` on `LiveState` (set right after the join); `web/src/lib/brief.ts` (`parseBrief`, `parseOptions`, `recommendedIndex`) with 16 tests, written and seen failing first; `supabase/tests/seed-brief.mjs` (`full`, `minimal`, `plain`, `clean`); a bare `BriefPage.tsx`.
- **Small calls made:**
  - option labels are kept exactly (not trimmed), since `answer_decision` needs the answer to match one (#10); trade-offs and other text are trimmed;
  - evidence bodies keep their indentation; only blank lines at the ends go. Evidence with no title is titled "Evidence"; one with no body drops out;
  - a `context` written as plain text is kept as `context.text`, so a string from #8 still shows;
  - the recommendation matches an option ignoring case and outer spaces;
  - the shared bits moved to `web/src/pages/connection.tsx`: `WithSupabase` (the settings check), `ConnectionMessage` (connecting, link doesn't work, error) and `NAME_KEY`. The live page uses them too, with no change in what it shows.
- **In Chrome against the local stack** (seeded fake data):
  - the full brief loads and every field parses;
  - a second fake browser answered with `answer_decision`: "answered … by Fake Reviewer" appeared without a refresh;
  - `stop_sharing` on the seeded session: "The host stopped sharing." within 2 seconds, with the brief still readable as last loaded;
  - `/s/<a /d/ token>` opens the live session (so "Open the live session" needs no second token); a session link opened at `/d/` lands on the live page; a made-up token says the link doesn't work; the `minimal` brief loads with every brief section empty;
  - the brief page joined under the name the browser remembered from the live page, with no form; no console errors.
- **Checks:** web tests 64 (brief 16, connection 15, live page 16, timeline 12, app 3, format 2), plugin 79, lint, typecheck, build.
- **#8:** not pushed yet when Stage 1 finished; the parser follows `docs/data-model.md`.

### Stage 2: The brief at phone width

- **Goal:** the page Ali would hand a teammate: every section in `docs/plan.md`'s order, the status line, readable in under a minute on a phone.
- **Changes:** the brief sections and status line in `web/src/pages/brief/`, the "Open the live session" link; `BriefPage.test.tsx` with a mocked `useLiveSession`, as `SessionPage.test.tsx` does: each section shows, a missing section is left out, every status and the stopped state, a `<script>` question renders as text.
- **Verify:** the tests; Chrome at 390 × 844 with the seeded brief (screenshots for Ali), plus a minimal brief (question and two options only) and a plain approve/reject one; a long question, long labels and long file paths wrap without sideways scrolling.

**Stage 2 results (Dec 9).** Done.

- **Built:** `web/src/pages/brief/Brief.tsx` (the brief, from plain props: decision, session, stopped, live link) and `BriefPage.tsx` using it. In `brief.ts`: `decisionStatus` (the status line), `formatDeadline`, and `forWhom` / `answerLabel`, which moved there from the live page's `DecisionItem` so both pages word them the same.
- **Small calls made:**
  - **the question is the page's heading,** with code spans; `Layout`'s `title` now takes any React content, not only a string;
  - **the status line sits right under the ask and "why you",** not last: where things stand ("Claude is waiting on this") is read first. Everything else follows `docs/plan.md`'s order;
  - the status line has four tones: amber (Claude waiting), blue (open, Claude carrying on), green (answered or provisional), grey (escalated or cancelled). It re-checks the deadline every 30 seconds, so "Answer by 1:22 PM" turns into "has passed" on its own;
  - an answered decision marks the chosen option "The answer", next to "Claude recommends" when they're the same; the note shows in the status line;
  - a recommendation that matches no option (or a plain approve/reject) shows as its own "Claude recommends: Approve" box with the reason;
  - evidence uses the live page's `Folded`, closed by default.
- **Tests:** `BriefPage.test.tsx`, 15 tests (joining and its messages, every section, missing and malformed fields, no options, an unmatched recommendation, text not HTML, every status, stopped); 9 more in `brief.test.ts` for the status line and the moved helpers.
- **In Chrome, at 390 × 844** (each brief in a 390 × 844 frame, since the Chrome window wouldn't shrink below its minimum width):
  - the full brief is about 1.5 screens tall; the ask, who it's for, why them, the status line and both options fit on the first screen. No sideways scrolling (`scrollWidth` = 390);
  - the plain approve/reject brief fits on one screen;
  - a stress row (a 150-character question with a long unbroken identifier and `<script>` in it, a long option label, a 120-character file path, a plain-text context, an untitled evidence item) wraps without sideways scrolling, and the `<script>` text shows as text;
  - answering from a second fake browser while the page was open turned the status line green ("Fake Reviewer answered: …" with the note) and marked the option, with no refresh.
  - Screenshots: shared with Ali in the run's report, not committed.
- **Checks:** web tests 88, plugin 79, lint, typecheck, build.
- **#8's contract (its plan doc, pushed as `feat/ask-teammate`, at its Stage 1):** `ask_teammate` writes the documented shape: `why_you`, `affects`, `undo`, `context` as the object, `evidence`; the recommendation must be one of the labels when there are options; evidence bodies are capped (about 2,000 characters, 5 items, settled in its Stage 3). The parser needs no change. The tool doesn't work end to end yet, so a real row is still to check.

### Stage 3: Docs and the full check

- **Goal:** ready for Ali's `/pre-pr-audit` and `/pr-architecture-review`.
- **Changes:** `docs/data-model.md` (the brief page row in "Who uses what", any `brief` keys #8 settled on), `CLAUDE.md` (status line, repo layout: `brief.ts`, `pages/brief/`, the seed script), `docs/plan.md` if a decision changed it; this doc's results.
- **Verify:** everything in CI's `test` job, `npm run validate:plugin`, `supabase test db`, `npm run db:types` unchanged, gitleaks over the branch. If #8 has merged by then: rebase, create a decision with `ask_teammate` in a real session, open its link at phone width.

**Stage 3 results (Dec 9).** Done.

- **Docs:** `CLAUDE.md` (status line; repo layout: `brief.ts`, `pages/brief/Brief.tsx`, `pages/connection.tsx`, `seed-brief.mjs`; the seed command), `docs/data-model.md` (the brief page's row in "Who uses what"; how the page treats `brief` fields), `docs/plan.md` (Dec 9: the brief page asks for no name).
- **Checks:** lint, typecheck, tests (web 88, plugin 79), build; `validate:plugin` passes; `supabase test db` 186 pass; `db:types` leaves the types unchanged; gitleaks over the branch's 3 commits finds no leaks.
  - **Gitleaks in a worktree:** CLAUDE.md's command scans 0 commits here, because a worktree's `.git` points into the main checkout, which the container can't see. Mounting both folders at their real paths works: `docker run --rm -v "$PWD":"$PWD" -v <main checkout>:<main checkout> -w "$PWD" zricethezav/gitleaks:v8.30.1 git "$PWD" --log-opts="origin/main..HEAD"`.
- **#8:** `feat/ask-teammate` is still at its Stage 1 (no working tool yet), so the check of a real `ask_teammate` row is left for when it lands. Its documented contract matches the parser (see Stage 2).

**Pre-PR audit, round 1 (Dec 9):** nothing blocking; every section passes. The web tests also pass under `TZ=UTC`, `Pacific/Auckland` and `Pacific/Kiritimati` (the deadline wording depends on time zone).

- Fixed: `BriefPage.test.tsx`'s `option()` helper also found the "Decided so far" item, so it's now `listItem()`.
- Ali's call: CLAUDE.md's gitleaks command scans 0 commits in a worktree and still says "no leaks found" (see Stage 3); a small issue of its own.
- Not acted on: `data?: any` in a JSDoc comment in `seed-brief.mjs`, copied from `realtime-check.mjs` (neither file is linted or type-checked).

**Pre-PR audit, round 2 (Dec 9):** nothing blocking. It also joined a seeded `/d/` token as an anonymous browser and read the decision under row-level security.

- Fixed: if sharing stopped before the decision loaded, the page said "This decision isn't available."; it now says "The host stopped sharing." (test added, seen failing first).
- Fixed: `brief.ts` declared its own decision type; it now picks the fields from `timeline.ts`'s `Decision`.
- Fixed: the screenshot paths above pointed at this laptop's scratch folder; removed.
- Still Ali's call: the gitleaks command in a worktree (round 1).

**Pre-PR audit, round 3 (Dec 9):** clean; nothing to fix in the code. It joined a seeded `/d/` token as an anonymous browser, read the row under row-level security, and ran `parseBrief` / `parseOptions` / `decisionStatus` on it: every field kept. Final counts: web tests 89, plugin 79, pgTAP 186; gitleaks finds no leaks in the branch's 6 commits.

- **#8 moved to its Stage 2** (`21faf76`: `create_decision` and the Edge Function's `ask` action). The `brief` contract is unchanged; it adds a 40,000-character cap on `brief` as JSON (long evidence scrolls inside its fold). Creating a real row through it needs #8's migration on the local stack, which #8's worktree shares, so the real-row check waits for #8 to land.
- **Merge order:** #8 also edits `docs/data-model.md`'s "Who uses what" table, on the row above #9's. Whichever merges second fixes a small conflict there.
- Still Ali's call: the gitleaks command in a worktree (round 1).

**Architecture review (Dec 9, `/pr-architecture-review`, run by Ali):** two findings, both done.

- **Strong:** `seed-brief.mjs` copied `realtime-check.mjs`'s `localKeys()` and `must()`, including the local-stack-only check. Both now import them from `supabase/tests/local.mjs`. Both scripts were run after the change: the seed works and rejects an unknown option; the Realtime check passes 21 of 21.
- **Worth exploring:** the live page's `DecisionItem` worded decision states separately from the brief's `decisionStatus`. It now uses `decisionStatus`, so both pages read the same, and #19's deadline wording changes in one place. The live page's open decision now says "Claude is continuing other work." (or "Claude is waiting on this." when blocking) instead of "Waiting for an answer"; its test was updated first and seen failing.
- Checks: lint, typecheck, build; web tests 89, plugin 79.


## Tests first

- `brief.test.ts`: the parser cases above, written and seen failing before `brief.ts`.
- `liveSession.test.ts`: `decisionId` is set from `join_session` for a `/d/` token and `null` for an `/s/` one.
- `BriefPage.test.tsx` (Stage 2): sections, statuses, stopped, text-only rendering.
- Manual: Chrome at phone width against the local stack, with the seeded brief.

## Manual steps for Ali

1. **Read the seeded brief on your phone's width, timed:** open the `/d/` link the seed script prints in Chrome's device mode (iPhone 14, 390 × 844), or on your phone if it can reach your laptop. Needed at the end of Stage 2. Done when: you could make the call in under a minute, or you've said what slowed you down.
2. **Keep pushing #8's branch after each commit** (Ali, Dec 9). Each stage starts by fetching it and matching the parser to its `brief` keys. Nothing to do beyond the pushes.

## Out of scope

- Answering: tapping an option, approve / reject, a note, asking for a name at answer time (#10).
- The catch-up card (#20) and Claude's reasoning from the transcript (#21). They'll arrive as more `brief` keys or evidence items, which this page already shows if they fit the documented shape.
- Deadlines and their fallback (#19); this page only shows a deadline if the row has one.
- Showing the full brief inline on the live page, or linking a live-page decision to its brief (the live page has no `/d/` token). The brief component takes props so either can come later.
- Slack DM delivery, Markdown rendering (#24), presence (#15).

## Decisions (Ali, Dec 9, Stage 0)

1. **Name:** the brief shows straight away, joined under the remembered name or as Guest; #10 asks for a name at answer time.
2. **#8's `brief` contract:** most likely the full documented shape, but #8's scope grew, so it isn't final. Ali pushes #8's branch after every commit. Check `git fetch` for it at the start of each stage and before each report, read its `brief` keys, and match the parser to them; note any difference here and in `docs/data-model.md`.
3. **Seed script:** committed (fake data only).
4. **Done-when:** a seeded fake row is enough for review. Once #8's branch is pushed with a working `ask_teammate`, check a row it writes too.

## Open questions

- None yet.
