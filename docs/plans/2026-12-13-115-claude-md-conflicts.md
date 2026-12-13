# Plan — Stop CLAUDE.md merge conflicts

**Ticket:** [#115 Stop CLAUDE.md merge conflicts: status in its own file, one item per line](https://github.com/alihusseini07/tap-in/issues/115) · **Milestone:** none · **Branch:** `chore/claude-md-conflicts`

> Almost every merge conflicts in `CLAUDE.md`, and only there, because the file keeps lists that only grow as single lines. The status is one 5,831-character line, and 53 more lines are over 400 characters. This change moves the status to `docs/status.md`, one line per issue, merged with `merge=union`. It splits `CLAUDE.md`'s long lines into one bullet per item and says in the working agreement how to add to them. The words stay the same: this is a reshape, not a rewrite.

## Success criteria

1. `CLAUDE.md` has no line over about 400 characters (counted in characters, not bytes: `—` and `−` are one each).
2. The status lives in `docs/status.md`, one line per issue, and `.gitattributes` has `docs/status.md merge=union`.
3. A test merge of two branches, each adding an issue's status line and a pgTAP bullet, goes through with no conflict, by `git merge` and by `git rebase`. It runs in a scratch clone of this repo.
4. Every fact is kept. A word-level check of the old file against the new `CLAUDE.md` plus `docs/status.md` finds nothing missing except list glue ("of", "and", ";"). The status's 32 clauses map one to one to the status file's lines (33: #80 and #84 were run together).
5. The working agreement says how to add to the status and to a list.
6. Each of the web app's pages is listed once in `CLAUDE.md`, with its path, what it does and its issue (added Dec 13, from the architecture review).

## What a scratch test already showed (Stage 0)

I tried the layouts in a throwaway repo under the scratchpad, with two branches each changing one list and the status file:

| Layout | `merge` | `rebase` |
|---|---|---|
| Status file appended at the end, `merge=union` | clean, both lines kept | clean |
| List bullets, both appended at the end of the list | **conflict** | **conflict** |
| List bullets in name order, inserted in different places (even next to each other) | clean | clean |
| List bullets in name order, both inserted in the same gap | conflict | conflict |

So one bullet per item isn't enough by itself: two branches that both add a bullet at the end of the pgTAP list still conflict. Two inserts merge cleanly only if they land in different places. Keeping the growing lists in a fixed order by name (test file, seed mode, action, path) gets that for most pairs of branches, and the same-gap case is rare. That changes the working-agreement wording from "add a bullet" to "add it in its place in the order" (Ali chose name order, Dec 13).

**GitHub and `merge=union`:** community reports say GitHub's PR merge ignores `.gitattributes` merge drivers ([discussion #9288](https://github.com/orgs/community/discussions/9288)), and I found no GitHub statement saying otherwise. Union works in local git. Your conflicts come up when you merge `main` into a branch locally (as in PR #114), so union resolves them there. After that, the PR contains `main` and GitHub has nothing to merge on that file. The working agreement will say to merge `main` into the branch locally before merging a PR. Checking GitHub itself would take pushed throwaway branches (optional manual step below).

## Approach

- **`docs/status.md`:** a title, a few lines on how to add to it, then one line per issue in the order they were finished, as today. Each line keeps its clause word for word, with its issue number in brackets at the end, as now. `CLAUDE.md`'s status clause runs #80 and #84 together; they become two lines.
- **`CLAUDE.md`'s status** becomes one sentence that never needs changing: "Status: what each finished issue added is in `docs/status.md`, one line per issue." A link, not an `@docs/status.md` import (Ali, Dec 13): the rest of `CLAUDE.md` already describes each feature, and the import would load about 1,500 more tokens each session. It can't say "built through #N", which every issue would change: the same conflict again.
- **`.gitattributes`:** `docs/status.md merge=union` only. Not `CLAUDE.md`: there, union would keep both versions of an edited line.
- **Long lists, one bullet per item, in name order** (Ali, Dec 13): sorted once by what keys each item (the test file, the seed mode, the action, the path), so two branches' new bullets usually land in different places. The lists: the pgTAP list, `realtime-check.mjs`, the seed modes, the hook function's actions, the browser write functions, the web app's pages, and the repo layout's longest entries. Each lead-in ("pgTAP tests of:") stays on the parent line.
- **Long prose lines (the rest of the 53; Ali chose all of them, Dec 13):** split at sentence or clause boundaries into sub-bullets, words unchanged, in the file's existing nested-bullet style.
- **Working agreement:** a bullet saying:
  - add a line at the end of `docs/status.md`; fix an older line in its own change, since under union two edits to the same line both stay;
  - add a bullet in its place in the list it belongs to, never extend a sentence;
  - merge `main` into the branch locally before merging the PR.
- **Repo layout and Docs** name `docs/status.md` and `.gitattributes`.
- **`/pre-pr-audit` stays as it is.** It doesn't read the status line (its "Context artifacts" check reads `CLAUDE.md` as a whole), and it's copied unchanged from subkonshis.
- **The check script** (`check-reshape.mjs`, kept in the scratchpad, not committed):
  - compares the word multiset of `git show main:CLAUDE.md` with the new `CLAUDE.md` plus `docs/status.md`, after stripping list markers and whitespace;
  - lists every line over 400 characters;
  - checks the status clauses map one to one.

  Each stage ends by running it.

Why not union on `CLAUDE.md`, or moving more lists to their own union files: the issue rules out the first, and the lists are edited as well as grown, so union would duplicate edited lines.

## Stages

### Stage 1: the status file

- Goal: the status lives in `docs/status.md` with union merges; `CLAUDE.md` line 3 is one sentence.
- Changes: `docs/status.md` (new), `.gitattributes` (new), `CLAUDE.md` (the status sentence, the working-agreement bullet, Repo layout and Docs entries).
- Verify:
  - the check script: 32 clauses mapped to 33 lines (#80 and #84 split), no words lost;
  - in a scratch clone, two branches each append a status line: `merge` and `rebase` are clean, both lines kept.
- **Done (Dec 13).**
  - The check script: no words missing; 33 status lines, in the old order, #80 and #84 split. The status clause count was 32, not the 34 this plan first said.
  - The scratch clone: two branches each appending a status line merged clean by `merge` and by `rebase`, both lines kept. The control, the same merge with `merge=text`, conflicted.
  - The working-agreement bullet already says lists are sorted by name; Stage 2 makes that true.

### Stage 2: the named lists

- Goal: every list the issue names is one bullet per item, in name order.
- Changes: `CLAUDE.md` only: the lists in Architecture (browser write functions, web pages, dashboard data) and Repo layout (pgTAP, `realtime-check.mjs`, seed modes, the hook function's actions, `web/`'s pages, `src/pages/session/`, `src/lib/dashboard.ts` and the other entries over 1,000 characters).
- Verify:
  - the check script;
  - the done-when merge: in a scratch clone of this branch, two branches each add a status line and a pgTAP bullet. Both `merge` and `rebase` must be clean.
- **Done (Dec 13).**
  - Split into one bullet per item: the browser write functions (grouped by issue, as before, each group's functions in name order), the web app's pages, the pgTAP list, `realtime-check.mjs`'s checks, the seed modes, the hook function's actions, `web/`'s pages, `src/pages/session/`'s parts, and the entries run together on the `src/lib/dashboard.ts` and `Dashboard.tsx` lines (each file now has its own bullet).
  - Sorted by name: pgTAP by test file, seed modes, hook actions, pages by path, the live page's parts, and each group of browser functions. `realtime-check.mjs`'s checks have no name to sort by, so they keep their order.
  - Small additions, to key the sorted lists: each pgTAP bullet starts with its test file's name, and `/d/<token>` says it's "the same page as `/s/<token>`", now that `/s/` comes after it.
  - Duplicates folded: the hook actions were listed once by name and again with what they do. Each is now one bullet.
  - The check script, against Stage 1: only list glue is missing ("of" ×19, "and" ×28, "that" ×3, "also" ×4, "since", "is"), plus the action names now named once. The additions are the test-file keys, issue numbers repeated per item, and the lead-ins ("in name order").
  - The done-when merge, in a scratch clone: two branches each adding a status line and a pgTAP bullet merge clean by `merge` and `rebase`, whether the bullets are far apart or in adjacent gaps. Two bullets in the same gap (both at the end) still conflict, as Stage 0 found.

### Stage 3: the long prose lines

- Goal: no line over about 400 characters.
- Changes: `CLAUDE.md` only, the remaining lines over 400 characters (mostly Key behaviours, Rules, the house style, Deploying), split into sub-bullets.
- Verify:
  - the check script: nothing over 400 characters, no words lost;
  - a read-through of the rendered Markdown, to check that the nesting still reads in order;
  - `npm test` (nothing reads `CLAUDE.md`, but `whatTapInDoes.test.ts` pins plugin facts, so a run costs little).
- **Done (Dec 13).**
  - 43 lines split. A script split each one at sentence ends (never at a dot inside code or brackets): the first sentence stays on the bullet, and each later sentence becomes a sub-bullet. Ten lines whose first sentence was still over 400 characters were split by hand at their own lists:
    - what's never sent;
    - Bash's part of an approval;
    - when `DESCRIBE_COMMANDS` is given;
    - the print and ack;
    - the block colours;
    - `share.mjs`, `text.mjs`, `brief.ts`, `landing/` and `home/`.
  - Where the split left another file's entry as a sub-bullet (`highlight.ts`, `AccountPage.tsx`, `sends.ts`, `time.ts`, `connection.tsx`), it's a sibling instead.
  - The paragraph under CI ("To check locally…") became a sentence and three bullets.
  - Two small rewordings:
    - "and for Bash **the whole command**" became "and for Bash:" with the command as a child;
    - the `DESCRIBE_COMMANDS` bullet now says what the sentence asks first, and when it's given second.
  - The check script, against Stage 2: no words missing or added, no line over 400 characters (the longest is exactly 400). `CLAUDE.md` went from 451 lines to 723.
  - Against `main` (the whole change): nothing missing beyond Stage 2's list glue.
  - `npm test`: plugin 440 passed, web 456 passed.
  - The done-when merge, run again on the final file: clean by `merge` and `rebase`; two bullets in the same gap still conflict.

### Stage 4: one list of pages (added Dec 13)

- Goal: the pages are listed once. The architecture review found two sorted lists of them (Architecture's Web app bullet and Repo layout's `web/`), already disagreeing. Ali chose to fix it in this issue rather than a new one, and #115's body now says so.
- Changes: `CLAUDE.md` only. `web/`'s list takes each page's path, what it does and its issue from both lists, plus the two it lacked (`/teams`, `/join/<token>`), checked against the routes in `web/src/App.tsx`. The Web app bullet keeps its lead (the live session, the decision panel, `/d/` links), the signed-in top bar and the dashboard's data, and says where the pages are listed.
- Verify: the check script (only facts that were listed twice may go); the 11 routes in `App.tsx`, apart from the catch-all, each have one bullet.
- **Done (Dec 13).**
  - The check script, against the audit commit: what's missing is the status file's how-to (the architecture review's first finding) and page facts that were listed twice. Additions: "until", "opened from the `/collaborate` link", and the pointer.
  - All 11 routes have a bullet. No line is over 400 characters.
  - `/`'s old Home (#84), shown signed in until the dashboard (#60), is kept as "from #84 until #60".

## Tests first

No code changes, so no unit tests. The check script and the scratch-clone merges are the tests, and they run before each stage is reported. The merge test was first seen failing in Stage 0 (end-appended bullets conflict).

## Manual steps for Ali

1. **Optional: check GitHub honours union.** Needed before trusting PR-page merges, not before any stage. After this change is on `main`, push two throwaway branches that each append a line to `docs/status.md`. Open a PR for each, merge the first, then look at the second: does GitHub say "This branch has conflicts"? Done when you know whether GitHub's merge button handles it. If it doesn't, the working agreement's "merge `main` in locally first" covers it. Delete both branches afterwards.
2. **Branches open when this merges** will conflict in `CLAUDE.md` once more. The only other branches in worktrees now are `docs/mobbin-exploration` and `spike/cut-latency-and-token-cost` (merged as #113). Done when: nothing to do unless you revive one.

## Out of scope

- Changing what `CLAUDE.md` says, or trimming it, apart from listing the pages once (Stage 4).
- Changing `/pre-pr-audit` or `/pr-architecture-review`.
- Long lines in other docs (`docs/plan.md`, `docs/data-model.md`, plan docs).

## Decisions (Dec 13)

1. Scope: every line over 400 characters, as the done-when line says (Stage 3 included).
2. List order: name order; the working agreement says to insert a bullet in its place.
3. The status is linked from `CLAUDE.md`, not imported.

## Pre-PR audit

- **Round 1 (Dec 13):** passes, with no blockers. Its own checks agree: no line over 400 characters, no words lost, union on `docs/status.md` only, and its own two-branch merge test was clean. It raised three nits, all fixed:
  - the #80 status line had its number mid-line; it's now at the end, as the file's how-to asks;
  - "GitHub's merge button ignores `merge=union`" became "reportedly ignores", in `CLAUDE.md` and `docs/status.md`: it rests on community reports, and Manual step 1 would check it;
  - entries for other files that were still run together under `TeamsPage.tsx` (`JoinTeamPage.tsx`, `SentToYou.tsx`, `AccountTeams.tsx`) and `whatTapInDoes.ts` (`welcome.ts`) each have their own bullet now. This was there before #115.
- **No round 2:** round 1's fixes were docs only, so a new round would re-check nothing new.

## Architecture review

- **Round 1 (Dec 13):** no Strong findings, two for Ali to judge. He took both:
  - **Worth exploring, acted on:** the union rule was written in full in both `docs/status.md` and `CLAUDE.md`'s working agreement. The status file now keeps only the line format and points to the working agreement, which already said everything (add at the end, union, change an older line on its own, merge `main` in locally).
  - **Speculative, acted on in this issue (Stage 4):** the pages are listed twice, as two sorted lists (Architecture's Web app bullet and Repo layout's `web/`), and they already disagree (`/teams`, `/join/<token>`). It changes what `CLAUDE.md` says, which the issue first ruled out. Ali chose to do it here rather than in a new issue, and #115's body was rewritten to include it.

