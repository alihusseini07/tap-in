---
name: pre-pr-audit
description: Run the pre-PR audit on the branch diff before opening a pull request - the repo's invariants, tests, contracts, lint/type gates, context docs and diff hygiene - and report pass/fail per section. Use when finishing a feature/fix, preparing a PR, or asked to "audit" or "review my changes" before push.
context: fork
agent: general-purpose
background: false
---

# Pre-PR audit

Run this against your branch diff **before** opening a PR. The audit catches
mechanical issues so human reviewers can focus on architecture and intent.

> Runs in a **forked subagent** (`context: fork`, `general-purpose`) that reads the
> diff + repo conventions and runs the gate commands, then reports back. It does
> **not** see the main conversation, so it works purely off the branch's changes
> (committed, uncommitted and untracked — see "How to run") and the repo's
> instruction files. The one part it can't do is an interactive UI
> walk-through (§9); a human does that when the change touches a UI.

This skill is a process, not a checklist of its own: every section below is
checked **as the repo defines it**. Before starting, read the repo's agent
instruction files (`CLAUDE.md`, `AGENTS.md` or similar, at the root and in each
changed directory) and its CI config. They supply the invariants, the gate
commands and the conventions each section refers to. Where the repo says nothing
on a point, apply the generic check written here.

## How to run

```bash
git fetch origin
BASE=$(git merge-base origin/main HEAD)   # or whatever the base branch is
git diff "$BASE"                          # base vs the files on disk
git diff --cached "$BASE"                 # base vs the index (what `git commit` ships)
git ls-files --others --exclude-standard  # untracked files — read each one too
git status --short                        # what is not yet committed
```

The tests, lint and smoke run (§2, §4, §9) see the **working tree**, so the
diff-based checks (§1, §8 especially) must see it too. Otherwise an uncommitted
secret, debug line or fixture passes the audit and ships on the next commit.
"The diff" below means both diffs above plus the untracked files. Don't use
`origin/main...HEAD`: it covers committed work only.

The two diffs only differ for a partly staged path (`MM`, `AM`, …), and
then neither is enough alone. `git diff "$BASE"` shows the files on disk, so it
misses a staged change that has since been edited away on disk. A plain
`git commit` would still ship that staged change. `git diff --cached "$BASE"`
shows the index, so it misses unstaged edits that `git add` or `commit -a`
would ship. Run every diff-based check against both.

The audit assumes everything in the working tree gets committed. If
`git status --short` shows anything, list those paths under "Uncommitted
changes" in the report, as they were audited. Flag separately any partly
staged path: what ships depends on how it's committed, so tell the user to
stage it fully (or restore it) and re-run. Scratch files you never mean
to commit are audited too. Delete them or list them in `.git/info/exclude`
(local only, so it adds nothing to the PR) rather than waving the finding
through. Keep `.gitignore` for patterns the whole team should ignore.
Committing anything other than what was audited means running the audit again.

Walk through every section below, against the diff. Don't skim — the whole
point of this skill is that the mechanical checks happen *here*, not in a
lead's review queue.

## 1. Product invariants (instant-block)

Every hard rule the instruction files state is an invariant: if the diff breaks
one, **fix before opening the PR**. Whatever the repo lists, always check:

- [ ] No secret (API key, token, password, signing key, server-side/service key)
      in the diff or reaching a client bundle; only keys meant to be public are
      exposed to the browser.
- [ ] Auth/authorization not weakened: protected routes stay protected, and new
      routes check the caller (and their access to the resource) before doing work.
- [ ] Logs don't carry secrets, user content or personal data; they follow the
      repo's logging rules (ids and counts, not content).
- [ ] Sensitive data doesn't cross a boundary the repo forbids (e.g. to a third
      party or a model provider) and isn't persisted where it shouldn't be;
      temp files are cleaned up.

## 2. Tests

- [ ] Bug fix? There is a regression test that fails on the base branch and
      passes on this one.
- [ ] New route, command or entry point? A test drives it end to end through its
      public interface, including its auth failure cases (unauthenticated,
      wrong tenant/owner) where it has auth.
- [ ] Tests pass locally, using the repo's test commands for every part the
      diff touches.

## 3. Client ↔ backend contract

If the diff touches a client's data layer or a backend route:

- [ ] Client calls go through the repo's API helper/client module — no
      hand-rolled `fetch` (or equivalent) to the backend inside a component.
- [ ] Request/response shapes match between the client and the backend's
      schema.

## 4. Type and lint hygiene

- [ ] The repo's lint, format and type-check commands are clean for every
      language the diff touches (and whatever CI runs on those paths).
- [ ] No new escape hatches (`any`, `# type: ignore`, `eslint-disable`,
      `noqa`, …) without an inline justification.
- [ ] Shared types live where the repo keeps them; no parallel local copy of a
      type that already exists.
- [ ] Public functions have type annotations, where the language has them.

## 5. Dependencies

- [ ] New dependencies are justified and land in the right group (runtime vs
      dev vs optional extra); the lockfile is updated in the same diff.
- [ ] Heavy or optional imports stay out of hot paths the repo keeps light.

## 6. File size / scope

- [ ] No new file over ~400 lines without a clear reason in the PR description.
- [ ] Files the repo already flags as too large didn't grow further — prefer
      extracting over adding.
- [ ] The diff stays on the PR's topic; unrelated changes go in their own PR.

## 7. Context artifacts

This is where most PRs get sent back. Check honestly:

- [ ] Instruction files (`CLAUDE.md` / `AGENTS.md` / scoped rules) updated if
      architecture, conventions or invariants changed, or a new invariant was
      discovered.
- [ ] Skills or commands updated if a repeatable workflow changed.
- [ ] Whatever the repo requires per PR is present: a plan doc, a changelog
      entry, docs, an eval score — as its instruction files say.

## 8. Diff sanity

- [ ] No commented-out code in the diff.
- [ ] No `console.log` / `print` / `dbg!` / debug-level logging left from debugging.
- [ ] No `.env`, `.DS_Store`, `*.log`, build output or real data samples in the diff.
- [ ] No real-user personal data anywhere in fixtures or tests — use fake data.

## 9. Exercise the change

Run the repo's smoke test or dev command (as its instructions list them) and
exercise the changed path: call the new route, run the new command, load the
changed page. For a UI change, note in the report that a human still needs to
click through the affected flow.

## Output of this skill

When run, produce a short bulleted report:

```
PRE-PR AUDIT — <branch>

Uncommitted changes: none (or the paths from `git status --short`, all audited;
                     flag any partly staged path)
Product invariants: PASS
Tests: PASS (N new tests, all green)
Client↔backend contract: PASS (or N/A)
Type/lint hygiene: PASS
Dependencies: PASS (or N/A)
File size/scope: PASS
Context artifacts: 1 issue — plan doc not in the diff
Diff sanity: PASS
Exercised: <what was run and what it showed; UI walk-through left for a human>

Action items before opening PR:
  1. Add the plan doc for this change.
```

If any product invariant fails, the PR is blocked — fix and re-run the audit.
