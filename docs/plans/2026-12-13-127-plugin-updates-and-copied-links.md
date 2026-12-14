# Plan: hosts get plugin updates, and Tap In copies the links they pass on

**Ticket:** [#127 Hosts get plugin updates, and Tap In copies the links they pass on](https://github.com/alihusseini07/tap-in/issues/127) · **Milestone:** none · **Branch:** `feat/auto-update-plugin-improvements`

> Hosts keep running the plugin they installed. `plugin.json` has said `"version": "0.1.0"` since #1, so a merge to `main` is never an update. Auto-update is also off for a marketplace added from GitHub. This change makes every change to `plugin/` an update, and has the plugin turn auto-update on for its own marketplace, once, at SessionStart, as Usage Pilot does for itself (Ali, Dec 13). The install steps keep a short way to update by hand. Separately, `/tap-in:collaborate`'s `/s/` link and a brief's `/d/` link go on the host's clipboard, as `/tap-in:connect`'s already does (#59). A first, short spike checks with real installs what counts as an update, before we pick how.

## Success criteria

1. Ali installs Tap In from the marketplace with auto-update on, a PR that changes `plugin/` is merged, and the installed copy then has the change without a reinstall. The spike says exactly when: at the next launch, or the launch after (see Stage 1).
2. `/tap-in:collaborate` and a "Brief ready" block put their link on the clipboard and say "Copied to your clipboard.".
3. A PR that changes `plugin/` without making it an update fails CI (option (a) only).
4. An installed Tap In turns auto-update on for the `tap-in` marketplace by itself at the next launch, unless the host already chose on or off, and tells the host once.
5. The install steps (README, How to use, Setup on `/welcome` and `/settings`) say that Tap In keeps itself up to date, how to turn that off, and how to update by hand.
6. "What Tap In does" names the new clipboard copies and the auto-update change, at `TERMS_VERSION` 8.

## What we know before the spike

From the plugin docs (create-marketplace, host-marketplace, loading, manifest reference, CLI reference). The spike checks each of these, since docs and behaviour have differed before (#1, #43):

- **An update is a new computed version.** "Users get a new copy only when the plugin's computed version differs from the one they have."
  - The version comes from `plugin.json`'s `version` first, then the marketplace entry's `version` (ours has none), then the source.
  - With `version` set, "users stay on their cached copy until the string changes". That's Ali's Dec 13 finding.
  - With no version, a git source uses the commit SHA, cut to 12 characters. For a relative path in a git marketplace (ours: `./plugin`), the docs say "the commit SHA of the installed directory". It's unclear whether that's the repo's latest commit or the last commit to touch `plugin/`. If it's the repo's, every web-only or docs-only merge would also be an update.
- **Auto-update is off by default** for any marketplace that isn't Anthropic's or added from claude.ai. A host turns it on in `/plugin` → Marketplaces → `tap-in`, or with `"autoUpdate": true` on the marketplace's `extraKnownMarketplaces` entry in a settings file. `marketplace.json` has no field for it, so a marketplace can't turn it on by itself.
  - **But a plugin can, from its own code.** Usage Pilot does: on setup, `_turn_on_auto_update` in its `usage/pilot.py` sets `"autoUpdate": true` on its own entry under `extraKnownMarketplaces` in `~/.claude/settings.json`, only when `autoUpdate` isn't set at all, so a person's own true or false stays. That's why Ali never turned it on.
  - On this laptop, `~/.claude/settings.json`'s `extraKnownMarketplaces` has `usage-pilot` with `autoUpdate: true` and `tap-in` (`{"source": "github", "repo": "alihusseini07/tap-in"}`) with none. `~/.claude/plugins/known_marketplaces.json` matches: `autoUpdate: true` on `usage-pilot`, nothing on `tap-in`.
- **When it happens:** in an interactive session, after the first message, Claude Code waits a random delay of up to 10 minutes. It then refreshes those marketplaces and updates their plugins on disk. The host sees "Plugin updated: tap-in · Run /reload-plugins to apply". The new copy loads at `/reload-plugins` or the next launch.
  - So the "done when" line's "at his next launch" is more likely "the launch after the session that downloaded it".
  - Auto-update in `-p` runs isn't documented.
- **By hand:** `claude plugin marketplace update tap-in`, then `claude plugin update tap-in@tap-in`. The latter prints "already at the latest version" when the computed version didn't change.
- **`claude plugin tag`** makes an annotated `tap-in--v<version>` tag, after checking that `plugin.json` and the marketplace entry agree.
- **Installed copies** go to `~/.claude/plugins/cache/tap-in/tap-in/<version>/`. Ali's is `0.1.0` today, installed from `f236fcb`.

## Approach

### Updates: option (a), unless the spike says otherwise

**(a) Raise `version` on every change to `plugin/`, enforced by CI.** Recommended, because:
- hosts and Ali can tell what they're running (`/plugin` shows it), and a bug report can name a version;
- it doesn't depend on how the docs' "commit SHA of the installed directory" behaves for a subfolder;
- web-only and docs-only merges never ping hosts with "Plugin updated".

What it costs:
- every plugin PR raises a number;
- two branches open at once can both raise `0.1.0` to `0.2.0`. They then conflict on that line, and the merge's fix must raise it again. The CI check against `origin/main` catches a PR that didn't, but only when the PR is up to date with `main`. Ali already merges `main` into a branch before merging it (#115), which closes that gap.

**The CI step** goes in `plugin-validate`, PR-only:
- it fetches `origin/main` (the checkout is shallow);
- if the PR's diff against it touches `plugin/`, `plugin.json`'s `version` must be higher than `main`'s (compared as semver, in a small Node script with a test, not shell string comparison);
- on a push to `main` it doesn't run, since the PR already checked.

**(b) Remove `version`.** Simpler: nothing to remember and no CI step. Its cost depends on the spike: hosts can't tell what they run, and if the SHA is the repo's, every merge is an update.

Either way, `claude plugin tag` stays optional (the issue says "can"). Tags need a push, and pushes are Ali's.

### Turning auto-update on for hosts (Ali, Dec 13: as Usage Pilot does)

- **At SessionStart (`startup` only), the hook turns auto-update on for its marketplace,** once:
  - **where:** the `tap-in` entry under `extraKnownMarketplaces` in the user's Claude Code settings (`$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`);
  - **only when** `autoUpdate` isn't set there, and isn't set on `tap-in` in `plugins/known_marketplaces.json` either (in case the `/plugin` toggle writes there: the spike checks). A host's own on or off always stays;
  - **only for an installed copy:** the hook runs from `plugins/cache/tap-in/` (`CLAUDE_PLUGIN_ROOT`), and the entry already exists. A `--plugin-dir` run (`tap-in@inline`, working on Tap In) never touches it. It never creates an entry or touches another marketplace's;
  - **safely:** it reads and parses the file, gives up on anything unexpected (no file, bad JSON, the entry not an object), and writes the whole file back atomically (a temp file in the same folder, then rename), keeping its mode;
  - **local only:** no network call, so "nothing is sent until sharing starts" holds. It fails open, like every hook step.
- **The host is told once,** in SessionStart's `systemMessage`, a quiet block: "Tap In turned on auto-update for its plugin, so you get fixes without reinstalling. Turn it off in /plugin → Marketplaces → tap-in." Once set, the hook never acts again, so no marker file is needed.
- **New code only reaches hosts with an update,** so hosts on `0.1.0` (Ali included) update by hand once. From then on it's automatic.
- **The install steps** (README's Install, How to use's "Install the plugin" in `howToUse.ts`, Setup's Install step in `SetupSteps.tsx` on `/welcome` and `/settings`) get one line: Tap In turns on auto-update for itself at the next launch; to update by hand, `claude plugin marketplace update tap-in`, then `claude plugin update tap-in@tap-in`.
- **How to use gets an "Update the plugin" entry** beside "Remove it", with the two commands to copy, and how to turn auto-update off.

### Clipboard

- **A shared helper.** `copyToClipboard` and `clipboardCommands` move from `account.mjs` to a new `scripts/clipboard.mjs`.
  - It refuses in headless runs, using `listen.mjs`'s `CLAUDE_CODE_ENTRYPOINT=sdk-*` check. That check moves to `text.mjs` (no imports) as `headless()`, so `listen.mjs` and `clipboard.mjs` share it.
  - `TAP_IN_CLIPBOARD` stays the tests' hook.
- **Copied at the call sites,** never inside `sharingMessage` (which the brief's block also uses):

| Where | What's copied | Notes |
|---|---|---|
| `/tap-in:collaborate`, sharing starts | the `/s/` link | |
| `/tap-in:collaborate` again while sharing | the `/s/` link | it shows the link again |
| `/tap-in:collaborate` while sharing, server unreachable | the `/s/` link (`share.url`) | it's still the live link |
| `/tap-in:collaborate anyone` | the `/s/` link | it's now open to anyone |
| `/tap-in:collaborate <who>`, sent to them | nothing | already on their pages (the issue's rule for briefs, applied here too) |
| `/tap-in:collaborate <who>`, the send failed | the `/s/` link | the host has to pass it on |
| "Brief ready" (Claude's `ask_teammate` or `/tap-in:ask-teammate`) | the `/d/` link | |
| a brief that also started sharing | the `/d/` link only | "Copied" goes on the brief's block, not the sharing block |
| a brief sent to a named teammate or team | nothing | already in their list (#84) |
| a brief that couldn't be sent to the named teammate | the `/d/` link | the host has to pass it on |
| `/tap-in:connect` | its link, as today | now skipped in headless runs too |

- **A setting, `copy_links` (`userConfig`, Ali, Dec 13).** Empty keeps copying on; `off` turns it off, as `wake_on_notes` and `share_files` do. Hooks read `CLAUDE_PLUGIN_OPTION_COPY_LINKS` themselves (a default never reaches hooks, #1). It covers `/tap-in:connect`'s copy too, so one switch stops Tap In touching the clipboard.
  - The Settings page (#117) doesn't carry it yet: a follow-up ticket (#128) adds it there.
- **What the host sees.** The block gains "Copied to your clipboard." on its own line under the link, dim, as `/tap-in:connect`'s does.
- **What Claude is told.** For `/tap-in:collaborate`, Claude's copy adds the line `/tap-in:connect` adds ("The link is also in the host's clipboard"), so Claude doesn't tell the host to copy it.
  - A brief's PostToolUse prints only the host's line today. It stays that way: adding context there costs tokens on every brief.
- **Viewers and `pbpaste` (the issue's question), settled from the code:** copying adds no exposure.
  - **The `/d/` link is already in Claude's replies.** `ask_teammate`'s result tells Claude to give the host the brief link (`mcp.mjs`, "Give the host this brief link to pass on"). Claude's reply is sent to viewers at Stop.
  - **The `/s/` link is the session viewers are already on.** `/tap-in:collaborate`'s own reply isn't sent (`command_prompt_id`). But `sharingMessage().claude` puts the link in Claude's context, so a viewer could ask Claude for it today.
  - **A session sent only to a team (#71).** Its viewers are, by definition, the people allowed in, so the `/s/` link opens for nobody new.
  - **The `/d/` link there.** It opens the whole session to anyone (accepted in #71). A viewer could already read it in Claude's reply, so the clipboard changes nothing.
  - **Unlike `/tap-in:connect`'s link,** which ties the laptop to whoever approves it, so `redact.mjs` hides it.
  - **A stale link** on the clipboard after a stop is revoked.
  - **Stage 3 checks the `/d/` reasoning in a real session:** does Claude's reply actually carry it?
- **Tests must never touch the real clipboard.** The hook tests run `hook.mjs` without `TAP_IN_CLIPBOARD`, so after this change `npm test` would `pbcopy` over Ali's clipboard.
  - The plugin tests' shared spawn environment gets a `TAP_IN_CLIPBOARD` pointing to a fake by default.
  - CI's Linux has none of `wl-copy`, `xclip`, `xsel`, so it only fails quietly there.

### Wording and consent

- **`whatTapInDoes.ts`:** the clipboard line (now "`/tap-in:connect` also copies…") names the three links. The "never your clipboard (it only puts `/tap-in:connect`'s link there)" line names them too.
- **`whatTapInDoes.ts`, auto-update:** a line under what the plugin does on the laptop: at a launch, it turns on auto-update for Tap In's marketplace in Claude Code's settings, once, only if you never set it, and says so; turn it off in `/plugin`. The settings list (line 243 today: "Settings, under `/plugin`…") names `copy_links` and the auto-update switch.
  - The "It doesn't look beyond Claude Code" line stays true (it's Claude Code's own settings), but names this one change.
- **`TERMS_VERSION` becomes 8,** with `CHANGES[8]` lines: the plugin copies more links to the clipboard (with `copy_links` to turn it off), and it turns on auto-update for its own marketplace once. Both are doing more on the laptop.
- **How to use:** `/tap-in:collaborate`'s and `/tap-in:ask-teammate`'s entries get a note that the link is copied.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: spike, what counts as an update

- **Goal:** answer the issue's three questions with real installs, without touching Ali's own `tap-in@tap-in` install or `main`.
- **Changes:**
  - **A scratch config dir** (`CLAUDE_CONFIG_DIR` in the scratchpad). First check that it really isolates plugins: `claude plugin list` there shows none, and Ali's `~/.claude/plugins/installed_plugins.json` is unchanged afterwards.
  - **A scratch git repo** shaped like this one (`.claude-plugin/marketplace.json` → `./plugin`, a tiny plugin with one SessionStart hook that prints its own version). Added by its git URL, so it's cloned and cached like a GitHub one. A local folder would run in place (#2).
  - **The checks,** each with `claude plugin marketplace update` + `claude plugin update`, then reading `installed_plugins.json` and the cache folders:
    1. version set, new commit to `plugin/` without raising it: no update (expected);
    2. version raised: update;
    3. no version, a commit to `plugin/`: update, with what cache folder name;
    4. no version, a commit outside `plugin/` only: update or not? This decides how noisy (b) is;
    5. `extraKnownMarketplaces.<name>.autoUpdate: true` written into the scratch `settings.json` (as the hook will): does Claude Code honour it for a marketplace added by the CLI, and does `known_marketplaces.json` pick it up, at the next launch or at once?
    6. Does `claude plugin marketplace add` always write the `extraKnownMarketplaces` entry? (If not, the hook may find no entry to turn on.)
    7. Where the `/plugin` → Marketplaces toggle writes, on and off (`settings.json`, `known_marketplaces.json`, or both), so the hook can tell a host's choice from "never set".
  - **Auto-update timing** needs an interactive session (the docs say after the first message, then a random delay of up to 10 minutes). I'll try it in the scratch dir in a `tmux` pane: first message, wait, check the cache, watch for "Plugin updated", then relaunch.
    - If that needs a login the scratch dir doesn't have, it becomes a manual step for you (below), on your real install, after this branch's version bump is merged. That's also the "done when" check.
  - **If the git-URL marketplace behaves differently from a GitHub one** (it shouldn't: both are git), fall back to the `alihusseini07/tap-in#<branch>` form from #2. That needs a pushed branch, so I'd ask first.
  - **The answers go in `docs/claude-code-integration.md`,** under "Distributing the plugin", with the CLI version (2.1.341 today).
- **Verify:** each check's before and after (`installed_plugins.json`'s `version` and `gitCommitSha`, the cache folder, the hook's printed version) in the stage report.
- **Then you pick (a) or (b).**
- **Done (Dec 13).** Answers in `docs/claude-code-integration.md` ("Updates: what counts as one"). Ali's own install was unchanged (`0.1.0`, same `lastUpdated`).
  - **Deviation:** `claude plugin marketplace add` refuses `file://` URLs. So the scratch marketplace was added as a GitHub source (`spikeowner/spk`), with git's `url.insteadOf` (a scratch `GIT_CONFIG_GLOBAL`) pointing it at a local bare repo. That's the same source type as `alihusseini07/tap-in`, with no push.
  - **Checks 1–2:** the same version is not an update ("already at the latest version"); a raised one is.
  - **Checks 3–4:** with no version, every commit is an update, a `web/`-only one too (the repo's commit id). That settles it for **(a)**, the default Ali chose.
  - **Checks 5–7:**
    - `marketplace add` writes the `extraKnownMarketplaces` entry, with no `autoUpdate`.
    - `autoUpdate: true` written there by hand is copied into `known_marketplaces.json` at the next launch, `-p` included.
    - The CLI's own strings say the settings entry is what counts, and the toggle refuses when "set by another tier", so the toggle writes to settings. The hook still checks both files, as planned.
  - **Not tested:** the interactive auto-update pass (the scratch config isn't logged in, and there's no `tmux` here). A `-p` launch doesn't run it. Ali's post-merge check covers it.

### Stage 2: updates (the option you picked)

- **Goal:** a merged change to `plugin/` reaches hosts with auto-update on, and the install steps say how to get it.
- **Changes, for (a):**
  - `plugin.json` `version` → `0.2.0`, so this branch's merge is the first real update.
  - `scripts/check-plugin-version.mjs` (repo tooling, not shipped): compares `plugin.json`'s version with `origin/main`'s when `plugin/` changed. A `node --test` test for its comparison (semver, `0.10.0 > 0.9.0`, equal fails, lower fails, no `plugin/` change passes).
  - `ci.yml`: in `plugin-validate`, fetch `main` and run it on PRs.
- **Changes, for (b):** remove `version` from `plugin.json`, check `validate:plugin --strict` still passes, and drop the CI step.
- **Both: auto-update on at SessionStart.**
  - A new `scripts/auto-update.mjs` (`turnOnAutoUpdate`), called from SessionStart `startup` in `hook.mjs`, its line added to SessionStart's `systemMessage`.
  - **Tests first** (`auto-update.test.mjs`, against a temp `CLAUDE_CONFIG_DIR`, never the real `~/.claude`):
    - unset: sets `autoUpdate: true`, keeps every other key, and the host's line says so;
    - `true` or `false` already in `settings.json`, or set in `known_marketplaces.json`: changes nothing, says nothing;
    - no `tap-in` entry, no file, bad JSON: changes nothing, no error;
    - a `--plugin-dir` root (not under `plugins/cache/tap-in/`): changes nothing;
    - runs only at `startup`, not `resume`, `clear` or `compact`.
  - The plugin tests' shared spawn environment sets `CLAUDE_CONFIG_DIR` to a temp folder, so no hook test ever reaches the real settings.
- **Both: the install steps.**
  - README, `howToUse.ts` (a note on Install and an "Update the plugin" entry), `SetupSteps.tsx` (one line under the install command) and their tests (`howToUse.test.ts`, the Setup tests);
  - the UI wording goes through `clean-ui`: I show you screenshots (light and dark, desktop and phone) before `/clean-ui review`.
- **Verify:**
  - `npm test`, `npm run typecheck`, `npm run lint`, `npm run validate:plugin`. For (a), the script fails on this branch with the bump taken out, and passes with it.
  - The scratch install from Stage 1, updated to this branch's plugin: its next launch sets `autoUpdate: true` and shows the line once; the launch after shows nothing.
- **Done (Dec 13), option (a).**
  - **The version:** `plugin.json` is at `0.2.0`.
  - **The check:** `scripts/check-plugin-version.mjs` (4 tests in `check-plugin-version.test.mjs`) failed on this branch at `0.1.0` ("plugin/ changed … not higher than main's 0.1.0") and passed at `0.2.0`.
  - **CI:** `plugin-validate` runs the tests and the check on PRs. It fetches the base branch (`BASE_REF` through `env`, not inlined) and compares with `FETCH_HEAD`. Its filter adds `scripts/check-plugin-version*`, and actionlint is clean.
  - **Auto-update:** `scripts/auto-update.mjs` (`turnOnAutoUpdate`, `AUTO_UPDATE_LINE`), called at SessionStart `startup`. `auto-update.test.mjs` has 7 tests, seen failing before the module existed. They include two that run `hook.mjs` from a copy laid out like an installed one (`<config>/plugins/cache/tap-in/tap-in/0.2.0/scripts/`).
  - **Wording:** the README's Install, How to use (a note on Install and a new "Keep it up to date" entry with the command to copy; `HowToUsePage.test.tsx` lists the new Copy button), and Setup's Install step (one muted line).
  - **Checks:** `npm test` (plugin 488, web 559), `npm run typecheck`, `npm run lint` and `npm run validate:plugin` all pass.
  - **Deviation:** "an installed copy" is the hook script's own folder (`import.meta.url`), not `CLAUDE_PLUGIN_ROOT`. It's the same folder, and a test run from the repo can never reach the real settings, whatever its environment.
  - **Deviation:** the scratch-install check became the two hook tests above. The scratch config isn't logged in, and Ali's post-merge check runs the real one.
  - **For Ali:** How to use was checked rendered (dark, desktop). Setup's line needs a signed-in account on `/welcome`, so it wasn't screenshotted. It sits under the existing "Tap In needs Node 20…" line, in the same style. `/clean-ui review` waits for Ali's look (UI rule, Dec 10).

### Stage 3: copy the links

- **Goal:** the table above, tested.
- **Changes:** `clipboard.mjs` (moved from `account.mjs`, plus the headless check and `copy_links`), `headless()` in `text.mjs` (from `listen.mjs`), `hook.mjs` (`shareAndSend`, the brief's PostToolUse), `account.mjs` (imports it), `plugin.json` (`copy_links` in `userConfig`).
- **Tests first,** with a fake clipboard (as `connect.test.mjs` does):
  - `/tap-in:collaborate` copies the `/s/` link and says so;
  - run again while sharing, it copies again;
  - a brief copies its `/d/` link, and a brief that started sharing copies only the `/d/` one;
  - a brief delivered to a named teammate copies nothing; one that failed to send copies;
  - `CLAUDE_CODE_ENTRYPOINT=sdk-cli` copies nothing and says nothing;
  - `CLAUDE_PLUGIN_OPTION_COPY_LINKS=off` copies nothing, `/tap-in:connect` included;
  - no working clipboard command: no "Copied" line;
  - the shared test environment never reaches the real clipboard.
- **Verify:**
  - `npm test` (plugin on Node 24, and `npm test -w plugin` on Node 20 if it's installed), typecheck, `validate:plugin`;
  - a real session with `--plugin-dir plugin` against the local stack: `/tap-in:collaborate`, then `pbpaste`; `/tap-in:ask-teammate`, then `pbpaste`; and whether Claude's reply carries the `/d/` link (the `pbpaste` reasoning above).
- **Done (Dec 13).**
  - **Code:**
    - `clipboard.mjs` (`copyToClipboard`, `FOR_CLAUDE_COPIED`), moved from `account.mjs`, now refuses in headless runs, with `copy_links=off`, and under `node --test` without `TAP_IN_CLIPBOARD` (`NODE_TEST_CONTEXT`).
    - `headless()` moved to `text.mjs` (`listen.mjs` imports it), and `share.mjs` exports `optionOff`.
    - `sharingMessage` takes `copied`.
    - `hook.mjs` copies as the table says, and Claude's copy of `/tap-in:collaborate`'s message adds the clipboard line.
    - `plugin.json` has `copy_links`.
  - **Tests:**
    - 7 in `hook.test.mjs` (5 failed before the change; the 2 that check nothing is copied passed already);
    - 1 in `connect.test.mjs` (headless and off);
    - 1 in `teammates.test.mjs` (`/tap-in:collaborate <who>` copies only when the send failed).
  - **Results:** plugin 497 and web 560 tests pass, and typecheck, lint and `validate:plugin` pass.
  - **Deviation:** the "What Tap In does" and How to use wording moved here from Stage 4, since `whatTapInDoes.test.ts` and `howToUse.test.ts` fail on a new `userConfig` key until it's named. So this commit stays green.
    - `TERMS_VERSION` is 8, and `CHANGES[8]` has two lines: the copies, and auto-update.
    - The laptop section names the copies and the auto-update change, and the controls name `copy_links` and updates.
    - "What Tap In doesn't do" now says it never reads the clipboard, and names the one Claude Code setting it changes.
    - How to use notes the copies on `/tap-in:collaborate` and the brief entries, and adds a `copy_links` entry ("not on your Settings page yet", #128).
  - **Deviation, not run:** the real-session check. A `-p` run is headless, so it copies nothing, and an interactive session can't be driven here (no `tmux`). The hook tests cover each case. The `/d/` reasoning rests on `mcp.mjs` telling Claude to give the host the brief link. Ali's post-merge check covers "Copied to your clipboard." for real.

### Stage 4: consent, docs, status

- **Goal:** everything that describes the plugin says what it now does.
- **Changes:**
  - ~~`whatTapInDoes.ts` and `howToUse.ts`~~: done in Stage 3 (see its deviation).
  - **`CLAUDE.md`,** new bullets in their list's order (#115):
    - `clipboard.mjs` in Repo layout;
    - the update rule under "Distributed", and the SessionStart auto-update step;
    - `auto-update.mjs` in Repo layout;
    - the copies under `/collaborate` and briefs;
    - for (a), the CI step under `plugin-validate`.
  - **`docs/claude-code-integration.md`:** the spike's answers (Stage 1), SessionStart's new step in the hooks table, and the clipboard note.
  - **A line at the end of `docs/status.md`.**
- **Verify:**
  - `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run validate:plugin`;
  - `whatTapInDoes.test.ts` and `howToUse.test.ts` pass;
  - the Agree page rendered once with the new version's "What changed".
- **Then** I suggest you run `/pre-pr-audit` and `/pr-architecture-review`.
- **Done (Dec 13).**
  - **`CLAUDE.md`:** bullets for the copies (under `/collaborate`), the update rule and auto-update (under "Distributed"), `plugin.json`'s `version` and `copy_links`, `clipboard.mjs` and `auto-update.mjs` (Repo layout), `headless` (under `text.mjs`), the tests' clipboard and config guards, `scripts/check-plugin-version.mjs`, and the CI step.
  - **`docs/claude-code-integration.md`:** SessionStart's row, and "The host's clipboard".
  - **`docs/status.md`:** its line.
  - **Ali, Dec 13 (mid-run):** "What Tap In does" says at the top that the plugin keeps itself up to date. It's in the first section's summary ("…, and the plugin keeps itself up to date."), which shows on the public page and the Agree step before the section opens.
  - **Checks:** `npm test` (plugin 497, web 560), typecheck, lint, build, `validate:plugin`, and the version check (0.1.0 → 0.2.0) all pass. The Agree page was checked rendered (dark, desktop), with every new line shown.

### Pre-PR audit

- **Round 1 (Dec 13).**
  - **Fixed:**
    - `turnOnAutoUpdate` replaced a symlinked `settings.json` (dotfiles) with a plain file. It now resolves the real file first (`realpathSync`) and writes beside it. A new test, which failed before the fix, keeps the link and checks its target.
    - The two new sections in `claude-code-integration.md` sat in the middle of the "Distributing" list, above its "Network hosts" bullet. They're now below it.
    - A double blank line in `listen.mjs`.
  - **Ali's mid-run asks, done:** "When sharing stops" names `/exit` (also Ctrl+C and closing the terminal) in its first line, besides the summary line from Stage 4.
  - **Not worth acting on:** `clipboard.mjs`'s test guard is `NODE_TEST_CONTEXT`, so running a test file with plain `node` (no `--test`) could still copy. The repo always runs `node --test`.
  - **Ali's call:** the UI look and `/clean-ui review` (the Setup line and How to use's new entry), then `/pr-architecture-review`.
  - **Not run:** the Node 20 job and the gitleaks scan.
  - **Ali's mid-run ask (Dec 13):** "What someone with the link can do" now says which abilities the Settings page can turn off: in its summary, in a first line ("Everything below is on until you turn it off…"), and on each line (notes, skills, approvals, questions; watching and briefs "Always"; waking also from the Settings page). Rewording only, so no version raise.
  - **Round 2,** because round 1 changed code (`auto-update.mjs`).
- **Round 2 (Dec 13).** Every check passes. It also ran the Node 20 suite (Docker, `node:20`: 498 pass) and gitleaks over the branch's commits (no leaks), the two round 1 had left out.
  - **Fixed:** `turnOnAutoUpdate` didn't check `headless()`, so a host whose first launch was `-p` or an SDK run would have had `settings.json` changed without seeing the line, which the docs promise. It now waits for an interactive launch.
    - A new test, which failed before the fix, runs a headless SessionStart and then an interactive one.
    - The test file clears `CLAUDE_CODE_ENTRYPOINT`, so it passes even when started from a `-p` run.
    - The wording in `CLAUDE.md` and on the Agree page ("not a `-p` run") is updated.
  - **Notes, not acted on:**
    - `hook.mjs` is 900 lines;
    - `validate` prints a missing LICENSE and icon, both from before this branch;
    - the `NODE_TEST_CONTEXT` nit from round 1.
- **Round 3 (Dec 13), the last:**
  - **Results:** every check passes.
    - The headless test fails with the guard taken out.
    - `auto-update.test.mjs` passes on Node 20 with `CLAUDE_CODE_ENTRYPOINT=sdk-cli` set.
    - gitleaks finds nothing.
  - **Fixed** (docs only, so no round 4): the SessionStart row in `claude-code-integration.md` now says "not in a headless run".

### UI review (`/clean-ui review`, Dec 13)

Checked rendered in light and dark, at desktop width and at phone width (a 390 × 844 iframe; `scrollWidth` 388 = frame width on each page):
- How to use;
- `/welcome`'s Install step, signed in as a fake local account, `fake-review-127@example.com`;
- the Agree page.

No accessibility findings: the changes are text, and the one new Copy button uses the existing component, named for its command (pinned by `HowToUsePage.test.tsx`).

- **Fixed (Ali's picks):**
  1. **How to use, "Keep it up to date"** (sev 2, ux-heuristics): the command's purpose only showed in the note under it. The text now ends "To update by hand right now:", and the note keeps the restart and 0.2.0 lines.
  2. **Agree page, skills line** (sev 2): "Off with notes, on your Settings page" became "Turning off notes on your Settings page turns this off too."
  3. **Agree page, viewer intro** (sev 1): cut to two sentences ("Everything below is on until you turn it off on your Settings page (Live sessions)…"), since the summary and every line already say which can be turned off.
  5. **One menu-path style** (sev 1): `/plugin` → Marketplaces → `tap-in` in Setup, How to use and the Agree page, as in the README and the terminal line.
- **Follow-ups, not picked:**
  4. How to use's Install note repeats the "Keep it up to date" entry right under it; drop the note.
  6. Plainer words on How to use: "its plugin source" → "itself", and `copy_links`'s "Never in headless runs" → "Never in `-p` runs".

### Architecture review (`/pr-architecture-review`, Dec 13)

- **Strong, done:** "Copied to your clipboard." was built in four places (`hook.mjs` ×2, `share.mjs`, `account.mjs`). It's now one `copiedLine(copied)` in `text.mjs`, which imports nothing, since `share.mjs` can't import `clipboard.mjs` without a cycle. No behaviour change: plugin tests 499 pass, and typecheck and `validate:plugin` pass.
- **Speculative, left:** `clipboard.mjs` has two test-only hooks (`TAP_IN_CLIPBOARD` and `NODE_TEST_CONTEXT`). One would do, at the cost of touching each test file's runner.

## Tests first

- **Stage 1:** no tests; the spike's observations are the check.
- **Stage 2:** `auto-update.test.mjs`, and for (a) `check-plugin-version` tests, each seen failing before the code exists.
- **Stage 3:** the clipboard tests listed above, seen failing before `hook.mjs` changes.
- **Stage 4:** `whatTapInDoes.test.ts` fails until the page names `copy_links` (it pins every `userConfig` key); the clipboard and auto-update lines are checked on the rendered Agree page.

## Manual steps for Ali

1. **Nothing before Stage 1,** unless the scratch config dir can't run an interactive session without a login. Then: in a terminal of your own, `CLAUDE_CONFIG_DIR=<scratch path I give you> claude`, log in, send one message, and leave it open for 10 minutes. Done when: I see the scratch install updated.
2. **Don't turn auto-update on by hand before merging:** that would skip the check that Tap In turns it on itself.
3. **After merging this branch's PR** (your copy is `0.1.0`, which doesn't have the new code yet):
   1. Update by hand once: `claude plugin marketplace update tap-in && claude plugin update tap-in@tap-in`.
   2. Start Claude Code. Done when: the "Tap In turned on auto-update" line shows; `~/.claude/settings.json` has `"autoUpdate": true` under `extraKnownMarketplaces.tap-in`; `/plugin` shows tap-in `0.2.0` (for (a)); and `/tap-in:collaborate` says "Copied to your clipboard.".
   3. Start it again. Done when: the line doesn't show again.
4. **The issue's "done when", with the next plugin PR merged after this one** (#128, or any): start Claude Code, send any message, and keep the session open for up to 10 minutes, until "Plugin updated: tap-in · Run /reload-plugins to apply" shows. Quit and start again. Done when: `/plugin` shows the new version, with no reinstall.

## Risks and assumptions

- **The docs' update timing may not match the "done when" line** ("at his next launch"). If the spike confirms the up-to-10-minutes-then-next-launch behaviour, the line becomes "at the launch after the update downloads".
- **Two plugin PRs open at once (option (a))** both raise to the same version. Merging `main` in before merging (#115's rule) makes the second PR's check fail until it raises again.
- **Hosts on `0.1.0` don't have the auto-update code** until they update by hand once. The README and Setup say how. Hosts who turn auto-update off stay behind by choice; the plugin checking for itself is out of scope (it'd be a network call before sharing).
- **Writing the host's `settings.json`** while Claude Code may also write it: the write is atomic and once per host, but a write by Claude Code in the same moment could lose one side. Usage Pilot takes the same risk. The hook gives up rather than guess on anything unexpected.
- **`DISABLE_AUTOUPDATER`, `DISABLE_UPDATES` or managed settings** turn the whole update pass off. Then the key does nothing; the hook still only sets it.
- **Overwriting the host's clipboard can surprise them.** The block says it each time, nothing is copied in headless runs, and `copy_links=off` turns it off.
- **The `/s/` link copy when `/tap-in:collaborate` runs again** replaces whatever the host copied since. That's the point of running it again, so no setting for that case.

## Out of scope

- The plugin checking for a newer version itself (a network call before sharing starts).
- Tagging releases (`claude plugin tag`): it needs pushes, so it's Ali's, if wanted.
- Desktop or web notices that a host's plugin is behind.

## Decisions (Ali, Dec 13)

- **(a), raise the version,** as the default. The final pick comes after the Stage 1 spike.
- **Copying is a setting:** `copy_links` in `userConfig`, on by default. A follow-up ticket (#128) puts it on the Settings page.
- **Several briefs in one turn:** the last one wins; each block says "Copied".
- **The table's other cases, as planned:**
  - copy after a failed send to a named teammate;
  - copy nothing after a successful `/tap-in:collaborate <who>`;
  - `/tap-in:connect` stops copying in headless runs.
- **`TERMS_VERSION` becomes 8.**
- **The plugin turns auto-update on for its own marketplace,** once, as Usage Pilot does, and "What Tap In does" says so.

## Open questions

- None before Stage 1.
