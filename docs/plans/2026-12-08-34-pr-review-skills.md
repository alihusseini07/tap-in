# Plan — Add the pre-PR audit and PR architecture review skills

**Ticket:** [#34 Add pre-PR audit and PR architecture review skills from subkonshis](https://github.com/alihusseini07/tap-in/issues/34) · **Milestone:** M0 · Setup · **Branch:** `chore/add-pr-review-skills`

> Tap In should run the same checks before every PR as subkonshis does. The pre-PR audit catches mechanical problems: invariants, tests, lint and type checks, docs, and diff hygiene. The architecture review catches complexity a change doesn't need. Both skills are generic: they get the rules and the gate commands from the repo's own `CLAUDE.md` and CI config, so they're copied in unchanged. `CLAUDE.md` then says when to run them.

## Success criteria

1. **Copied unchanged:**
   - `.claude/skills/pre-pr-audit/SKILL.md` and `.claude/skills/pr-architecture-review/SKILL.md` are byte-identical to subkonshis `origin/main`. That is the version added in axl-lab/subkonshis#65, `d8468485`.
   - The MIT credit line in `pr-architecture-review` stays as it is.
2. **Both skills show up** in a fresh Claude Code session in this repo, as `/pre-pr-audit` and `/pr-architecture-review`.
3. **`/pre-pr-audit` runs on this branch** and reports pass or fail for each section.
4. **CLAUDE.md mentions both:**
   - under "Working agreement": Ali runs them before opening a PR;
   - under "Repo layout": `.claude/skills/`.
5. **`.gitignore`** ignores `.claude/settings.local.json`.

## Approach

**Source.** Take each file from subkonshis `origin/main` (`git show origin/main:<path>`), not from the working tree.
- The local subkonshis checkout is on `feat/firm-logo-upload`. Its copies of these two files currently match `origin/main`, but that could change.
- After copying, `diff` each file against `origin/main` to prove nothing changed.

**Why subkonshis and not palladium.** Palladium also has both skills, but its copies are written for palladium: they name `AGENTS.md`, `backend/engine/` and `.cursor/rules/`. They also use the older `origin/main...HEAD` diff, which misses uncommitted work. The subkonshis versions are the generic rewrite.

**How the skills behave here:**
- **`pre-pr-audit`:**
  - `context: fork`: it runs in a separate subagent that doesn't see the conversation.
  - Claude can invoke it on its own.
  - It reads `CLAUDE.md` and the CI config for the invariants and gate commands. Tap In has no CI config yet (that's #31), so until then the gates are the `CLAUDE.md` commands: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run validate:plugin`.
  - Its §7 checks for whatever the repo requires per PR, which here means the plan doc.
- **`pr-architecture-review`:**
  - It sets `disable-model-invocation: true`, so Claude can't run it; only a person typing the command can.
  - By default it prints its findings. It posts to the PR only when asked.

**Two folders named `skills`.** `.claude/skills/` holds skills for people working on this repo. They aren't shipped to hosts. The plugin's skills live in `plugin/skills/`, and only that folder is installed with Tap In. "Repo layout" in `CLAUDE.md` says so.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Copy the skills and update CLAUDE.md

- **Goal:** both skills are in the repo unchanged, they load in a fresh session, and `CLAUDE.md` says when to run them.
- **Changes:**
  - `.claude/skills/pre-pr-audit/SKILL.md` and `.claude/skills/pr-architecture-review/SKILL.md`, copied from subkonshis `origin/main`.
  - **`CLAUDE.md`:**
    - **"Working agreement":** a bullet saying Ali runs `/pre-pr-audit` and `/pr-architecture-review` before opening a PR. Claude doesn't start either on its own.
    - **"Repo layout":** a `.claude/skills/` entry naming the two skills. It notes that they're for working on this repo, unlike the shipped `plugin/skills/`.
  - **`.gitignore`:** add `.claude/settings.local.json`, so per-user Claude Code settings are never committed. Agreed with Ali, Dec 8.
- **Verify:**
  - `diff` of each file against `git -C ../subkonshis show origin/main:<path>` prints nothing.
  - **A fresh `claude -p` session started in this worktree:**
    - the skills list includes both skills;
    - plain `/pre-pr-audit` in `-p` resolves as a command. This is checked, not assumed: the #2 finding about plain names not resolving in `-p` was for a namespaced plugin skill, not a project skill.
  - Ali's interactive check (manual step 1).

**Stage 1 results (Dec 8):** done.

- **Copied unchanged:**
  - Both files were taken from subkonshis `origin/main` (`46c1a7d4`). Since #65 (`d8468485`), no commit has touched them.
  - `diff` against `origin/main` prints nothing for either file.
  - The MIT credit line is in place.
- **The skills load in a fresh session.** The init message of a new `claude -p` run started in this worktree lists both `pre-pr-audit` and `pr-architecture-review`, under `slash_commands` and under `skills`.
  - They're listed by their plain names. Unlike the plugin's `/tap-in:collaborate` (#2), they have no namespace, so the plain `/pre-pr-audit` is what gets registered.
- **`.gitignore`:** `git check-ignore` confirms `.claude/settings.local.json` is ignored.
- **`CLAUDE.md`:**
  - a "Review before every PR" bullet under "Working agreement";
  - a `.claude/skills/` entry under "Repo layout".
- **Deviation: no `-p` run of `/pre-pr-audit`.** The plan had one, to check that the plain name works in `-p`. It was dropped because Ali runs both skills (decision 1), and a `-p` run would have run the whole audit. The init message's `slash_commands` list shows the plain name is registered instead. Ali's own run in Stage 2 is the real test.

### Stage 2: Run both skills on this branch

- **Goal:** the issue's "Done when": `/pre-pr-audit` runs on this branch and reports pass or fail for each section. Ali also runs `/pr-architecture-review` as a smoke test.
- **Changes:** none planned. Anything the audit fails gets fixed here, with the stage results written in this doc.
- **Verify:**
  - **Ali runs `/pre-pr-audit`** on the branch (manual step 2), with the Stage 1 changes and this plan doc in the working tree. Every section (§1–§9) should get a line in the report.
    - **N/A expected:** §3 (client and backend contract) and §5 (dependencies).
    - **"Exercised" (§9)** for a skills-and-docs change means checking that the skills load. No Supabase stack or dev server.
  - **Gates the audit runs:** `npm test`, `npm run typecheck` and `npm run lint` should pass unchanged, since no code changes. `node_modules` is already installed in this worktree.
  - **Ali runs `/pr-architecture-review`** once as a smoke test (manual step 2). Expected result: "No findings."

**Stage 2 results (Dec 8):** done. Both skills were run on the branch with Stage 1 committed (`9b61d95`).

- **Interactive check (manual step 1):** done. Typing `/pr` or `/pre` in a session shows both skills in the autocomplete.
- **`/pre-pr-audit`:** nothing blocks the PR. It reported on every section:
  - **PASS:** product invariants, tests, type and lint hygiene, file size and scope, context artifacts, and diff sanity.
  - **N/A:** the client↔backend contract and dependencies.
  - **Gates:**
    - `npm test`: plugin 13/13, web 3/3.
    - `npm run typecheck`, `npm run lint` and `npm run build`: clean.
    - `npm run validate:plugin`: passes. It warns that `plugin.json` has no `author`; that was there before this branch.
    - With no CI config yet (#31), the `CLAUDE.md` commands were the gates, as expected.
  - **Context artifacts:** both skill files are byte-identical to subkonshis. The audit's one item to finish was this results section, which is now written.
- **`/pr-architecture-review`:** no findings. The branch has no PR yet, so the review printed its result rather than posting it.
- **No fixes were needed.** The only change in this stage is this results section.
- **Added to this PR: the missing `author` in `plugin.json`.**
  - It was outside #34, but Ali chose to fix it here rather than open an issue for one line.
  - `plugin.json` now has `"author": { "name": "Ali Husseini" }`, the same value as the marketplace `owner`, with no email.
  - `npm run validate:plugin` no longer shows the warning.

## Tests first

No code, so no unit tests. The proof is:
- the byte-for-byte `diff` against subkonshis;
- the skills listing in a fresh session;
- the audit's own report.

## Manual steps for Ali

1. **Interactive check:** in this worktree, run `claude`, type `/pre`, then `/pr-arch`. Needed for Stage 1 sign-off.
   Done when: the autocomplete shows `/pre-pr-audit` and `/pr-architecture-review`, both marked as project skills.
2. **Run both skills:** in a session on this branch, type `/pre-pr-audit`, then `/pr-architecture-review`. Paste both reports back. Needed for Stage 2.
   Done when: the audit has a line for each section, and the architecture review prints its summary ("No findings." expected).

## Out of scope

- **Editing the skills for Tap In.** The issue says to copy them unchanged.
- **CI (#31).** Once it exists, the audit picks up its gates automatically.
- **Running the architecture review automatically on PRs.** Palladium does this with an Automation; that would be a separate issue.

## Decisions (Ali, Dec 8)

1. **Ali runs both skills.**
   - Claude doesn't start `/pre-pr-audit` or `/pr-architecture-review` on its own; `CLAUDE.md` says so.
   - `pr-architecture-review` already can't be started by Claude.
   - `pre-pr-audit` is copied unchanged, so its description still invites Claude to use it. The `CLAUDE.md` rule is what keeps Claude from running it.
2. **Stage 2 smoke-tests both skills,** not just the audit.
3. **`.claude/settings.local.json` goes in `.gitignore`** in this change.

## Open questions

- None.
