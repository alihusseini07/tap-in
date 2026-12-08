---
name: pr-architecture-review
description: Review a pull request's diff against the base branch, with the whole repo as context, for complexity the change doesn't need - shallow modules, one-adapter seams, logic the repo already has - and report up to 10 findings, Strong first, then Worth exploring, then Speculative. Run it by hand before pushing, or on an open PR.
disable-model-invocation: true
---

# PR architecture review

One question, asked of one pull request: **does this change add complexity the codebase doesn't
need, or miss a simpler shape that already exists here?** Bugs, security and style belong to
other reviewers; leave them alone.

Adapted from `improve-codebase-architecture` and `codebase-design` in
[mattpocock/skills](https://github.com/mattpocock/skills) (MIT): the same vocabulary, deletion
test and strength rating, scoped to a PR diff and written as PR comments instead of an
interactive report.

Version marker for this file: `<!-- pr-architecture-review v1 -->`. It goes in the summary
comment so a later run can find its own earlier summary. Bump it when this file changes; match
earlier summaries on the `<!-- pr-architecture-review` prefix so a bump doesn't hide them.

## Vocabulary

Use these words exactly; don't drift into "component", "service" or "boundary".

- **Module**: anything with an interface and an implementation - a function, class, file or slice.
- **Interface**: everything a caller must know to use it: signature, invariants, ordering, error
  modes, configuration.
- **Deep** module: a lot of behaviour behind a small interface. **Shallow**: an interface nearly
  as large as what it hides.
- **Seam**: where a module's interface lives; where behaviour can change without editing callers.
  **Adapter**: something that fills a seam. One adapter means a hypothetical seam; two means a
  real one.
- **Locality**: change and knowledge concentrate in one place. **Leverage**: more behaviour per
  unit of interface learned.
- **Deletion test**: imagine deleting the module. If its complexity reappears across callers, it
  earns its keep. If it vanishes, or just moves, it was a pass-through.

## 1. Scope

- The subject is what the PR adds or changes, against `BASE=$(git merge-base origin/<base> HEAD)`,
  where `<base>` is the PR's base branch (usually `main`; fetch it first). The rest of the repo is
  context, never the subject.
  - **Before pushing** (the default when run by hand): `git diff "$BASE"` (the files on disk) and
    `git diff --cached "$BASE"` (the index, which differs only for a partly staged path), plus the
    untracked files from `git ls-files --others --exclude-standard`. That is what's about to be
    committed and pushed. `...HEAD` would see committed work only.
  - **Reviewing a PR as pushed** (asked to review or post on the PR itself): `gh pr diff`. It is
    what GitHub has, so it catches a teammate's commits you haven't pulled and leaves out commits
    you haven't pushed; `git diff "$BASE" HEAD` gets both wrong. If `git status --short` or
    `git log origin/<branch>..` shows local work, say in the summary that it wasn't reviewed (if
    `origin/<branch>` doesn't exist, say you couldn't tell). The rest of the repo (§2, §3) still
    comes from your local copy: if `git log ..origin/<branch>` shows commits you haven't pulled,
    check each module you cite against the PR branch (`git show origin/<branch>:<path>`).
- Separately, check whether the branch already has a PR (`gh pr view`). That, not whether you've
  pushed, decides whether §5 applies and whether there is anywhere to post (§6). A PR often exists
  while you prepare its next round of changes.
- Pre-existing code is in scope only when the PR duplicates it, extends a shallow shape of it, or
  makes it worse.

## 2. Read first

Read whichever of these the repo has; skip the ones it doesn't:

- The agent instruction files (`CLAUDE.md`, `AGENTS.md` or similar), at the root and in each
  changed directory: the product invariants, conventions and any anti-patterns list. Many things
  that look like duplication or indirection are deliberate, and these files say so.
- A glossary or domain-language doc. Name modules with its words.
- Decision records (`docs/adr/`, a decisions log, or similar): decisions not to re-litigate.
  Surface a conflict only when the friction is real, and say which decision it contradicts.
- Any scoped rule or convention file that applies to the changed paths.

## 3. Look for, in the diff

- A **shallow module**: a wrapper or helper whose interface is about as large as its body; a
  function that only forwards its arguments.
- A **one-adapter seam**: an interface, base class, factory, strategy, registry or config knob with
  a single user or a single value.
- **Logic the repo already has** under another name. Cite the existing module's interface and
  confirm it carries the same invariants: error mode, trust boundary, fail-closed behaviour,
  sensitive-data handling. A near-match that differs in any of them is **not** a finding.
- **One concept spread** across several modules or predicates the PR touches, where one deep
  module would give locality.
- **Tests that reach past the interface** to internals, so they'd break on a refactor that keeps
  behaviour.

Apply the deletion test to every candidate before rating it.

## 4. Rate every candidate

Rate each candidate **Strong**, **Worth exploring** or **Speculative**. A finding is Strong only
when all four hold:

1. The simpler shape is concrete: you can say what replaces what.
2. It is no larger in code than what it replaces.
3. It preserves behaviour, including every invariant the repo's instruction files name.
4. You can name the files it touches.

- **Worth exploring**: the deletion test says it is a finding, but one of the four is uncertain
  (the shape is likely but not pinned down, or it might grow the code, or an invariant needs
  checking first). Say which one is uncertain.
- **Speculative**: a smell in what the PR adds that a reviewer should look at, where you can name
  the problem but not yet a simpler shape for it.

Below Speculative is not a finding: a hunch you can't point at in the diff, or anything the
deletion test clears. Drop it.

These are never a finding, at any rating: a "simplification" that weakens a trust or security
boundary, a data-handling rule, a fail-closed check or an audit write; a rename or style
preference; a refactor of code the PR doesn't touch or duplicate.

**"No findings" is a normal, correct result.** Producing a finding to have something to say is a
defect, at every rating.

## 5. Don't repeat

If the branch has a PR, in either scope from §1, read its existing comments and review threads
(`gh pr view --comments`, and the review comments via
`gh api repos/{owner}/{repo}/pulls/{number}/comments`). Skip anything already raised by a person,
another review bot or an earlier run of this review (a summary starting with
`<!-- pr-architecture-review`, at any version). With no PR, skip this section.

## 6. Output

At most **10** findings, in rating order: every Strong finding first, then Worth exploring, then
Speculative, the most important first within each rating. Stop at 10. Ten is a ceiling, not a
target: report only what you found.

**One block per finding**, anchored on a line the §1 diff changes. For a reuse finding, anchor on
the new, duplicating code and name the existing module in the body:

```
**Architecture (<rating>): <one-line problem>**
`<path>:<line>`

<What is shallow or duplicated, in two or three sentences, with file paths.>

**Simpler shape:** <what replaces what, concretely; for Speculative, what to look into instead.>
**Deletion test:** <why deleting or merging it concentrates complexity rather than moving it; omit
for Speculative.>
<For Worth exploring: **Unsure:** <which of the four Strong conditions, and why.>>
```

**One summary**:

```
<!-- pr-architecture-review v1 -->
### Architecture review

<Either "No findings." or the findings under a heading per rating (Strong, Worth exploring,
Speculative; omit an empty one), one line each.>

<If an earlier summary with this marker, at any version, exists: "Supersedes the architecture
review above.">

Strong findings are worth acting on; the others are for the reviewer to judge. Never blocks the
merge.
```

By default, print the findings and the summary. Post them to the PR only when asked to: the
summary with `gh pr comment`, each finding as an inline review comment through the GitHub API on
its anchored line. With no PR, there is nowhere to post, so print. GitHub refuses an inline
comment on a line the PR didn't change: post a finding inline only if its line is in `gh pr diff`,
and put any other finding (say, on local work not yet pushed) in the summary instead. Never
approve, request changes, push, or edit code.
