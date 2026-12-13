# Plan — Tap In's plugin settings on the Settings page

**Ticket:** [#117 Configure Tap In's plugin settings from the account page](https://github.com/alihusseini07/tap-in/issues/117) · **Milestone:** none · **Branch:** `feat/settings-page`

> Today the plugin's settings (`gated_commands`, `wake_on_notes`, `share_files`, `server_url`, and `set_ask_prompt`) can only be changed in Claude Code. This adds a "Claude Code settings" section to the account page, next to "What viewers can do", for a linked host. The plugin gets the account's values with `start`, the call it already makes when sharing starts, and keeps them in the share file. That adds no network call per event (#107) and none before sharing. `/plugin` keeps working as it does now, and `server_url` stays local only. The page is renamed `/settings` ("Settings" in the top bar), and `/account` redirects to it. Ali's scope extension (issue comment, Dec 13) adds a "What Tap In doesn't do" section at the bottom of the Agree page, to clear up doubts about privacy and safety.

## Decisions (Ali, Dec 13)

- **Stricter wins.** What's set on the page applies to every linked Claude Code; neither side can loosen the other. "Synced" means the page applies to Claude Code. The page doesn't show the laptop's `/plugin` values, and the plugin sends nothing new to make it.
- **No SessionStart fetch** (a deviation from the issue): the account's values come only with `start`.
- **When a change applies:** from the next share, or at once in a shared session where the host types `/tap-in:collaborate` again.
- **`gated_commands`:** a switch that keeps Tap In's list on, plus an "Also ask before" field, both added to `/plugin`'s list.
- **"What Tap In doesn't do" is about privacy and the everyday worries about a plugin like this:** what's stored and for how long, redaction, what never leaves the laptop, what viewers can't do. No promises about selling data or training AI.

## Success criteria

1. **Done when (the issue):** a linked host turns file contents off on `/settings`, and the next share sends line counts only, without touching `/plugin`. For an unlinked host, `share_files=off` in `/plugin` still works.
2. **Same for the other settings:** notes waking Claude (`wake_on_notes`), being asked before every brief (`set_ask_prompt`), and the hard-to-undo commands (`gated_commands`), each from the account, for the next share.
3. **Unchanged for everyone else:**
   - an unlinked host;
   - a linked host who never touches the section;
   - an offline start, or a server older than this change.
   All of these keep today's behaviour, from `/plugin` and `settings.json` alone.
4. **The locks hold:**
   - Only the host's signed-in browser changes the account's values (`is_account()`). Claude, a viewer and the plugin can't.
   - Viewers never read them: own-row RLS, and they're never copied onto `sessions`.
   - The consent prompt `ask_teammate` shows before sharing never says less than what's then sent.
5. **The rename:**
   - `/settings` is the page; "Settings" is in the top bar and the viewer menu.
   - `/account` (with its query and router state) redirects there, so old links and the sign-in flow's `moved` notice keep working.
   - A first sign-in still reaches `/welcome`.
6. **The words:**
   - "What Tap In does" names the new way and goes to `TERMS_VERSION` 7, with a line in `CHANGES`.
   - "What Tap In doesn't do" is the page's last section.
   - How to use gives both ways for each setting.

## Approach

### Which wins: the stricter value (Ali, Dec 13)

Each setting on the account can only tighten what Claude Code's own setting does:

| Setting | Account control | Result |
|---|---|---|
| `share_files` | "Don't send file contents" | Off if either is off |
| `wake_on_notes` | "Notes wait for my next prompt" | Off if either is off |
| `set_ask_prompt` | "Ask me before every brief" | `always` if either says so |
| `gated_commands` | Keep Tap In's list on, plus extra commands | The union: this Claude Code's list (empty is Tap In's list, `none` is none), plus Tap In's list if the account keeps it on, plus the account's extra commands |

**Defaults:** all off or empty, which adds nothing, so a host who links changes nothing until they choose to.

**Why this over the alternatives:**

- **It needs no fetch before sharing.**
  - `ask_teammate`'s consent prompt (`hook.mjs:484-485`) is built before any share exists, from local values.
  - Under stricter-wins, the account can only make the session send less, so that prompt can over-state what's sent but never under-state it.
  - So the issue's "and at SessionStart if linked" fetch isn't needed. It would add a new exception to "nothing is sent before sharing", a new local file (`PINNED.localFiles`) and time on every launch. I propose dropping it (a deviation from the issue).
- **The page never needs the laptop's values.** Each control means "whatever Claude Code says, do the stricter thing", so the page is right without knowing them.
- **The locks are simple.** A stolen or forged `start` reply can only make the plugin stricter.
- **The cost:** the account can't loosen a setting that `/plugin` has tightened. The section says so: "Your Claude Code's own setting can make it stricter still."
- **Account wins when set** (the alternative): each control would have three states (Claude Code's setting, on, off). That needs a SessionStart fetch and a local cache so the consent prompt is right, and it adds a new pre-share exception.
- **Most recent change:** not possible. Claude Code gives hooks no time for a `/plugin` change, only the value.

### When a change applies: the next share (Ali, Dec 13)

- The values come with `start`. That covers `/tap-in:collaborate`, `ask_teammate` starting sharing, a send, and `share_with` (`startShare`), and each call rebuilds the share from the reply.
- **To apply a change to a session that's already shared:** type `/tap-in:collaborate` in it again. That calls `start` again and reloads the values.
- **The page says so:** unlike "What viewers can do", which reaches live sessions at once, these settings apply from the next share.
- **The alternative:** reach live sessions within a step, by adding the settings to the `event` reply. That means changing `record_and_claim` (#107's hot path) to read `plugin_settings` through `sessions.host_user`, with no copy onto `sessions`, and the hook updating the share file from each reply. It's possible, but it's a stage of its own.

### Server

- **New migration `plugin_settings`:**
  - One row per account: `user_id` (primary key, cascades with `auth.users`), `files_off`, `wake_off`, `ask_every_brief`, `gated_default` (booleans, default false), `gated_extra text[]` (default empty), `updated_at`.
  - Own-row `select` policy for `authenticated`. No other grants.
- **`set_plugin_settings(...)`:**
  - `is_account()` or `28000`. Every argument is required (`22023`).
  - `gated_extra`: at most 20 entries, each trimmed, 1–80 characters, no commas or control characters, no duplicates once lower-cased. Otherwise `22023`.
  - An upsert, like `set_viewer_permissions`.
- **The hook function's `start`:**
  - **The read:** with a linked host (`deviceAccount`), it reads the host's row before `start_sharing`.
  - **If the read fails,** `start` fails (500) before anything happens. Sharing doesn't start, rather than starting without the account's stricter values. The host sees today's "couldn't reach its server" line.
  - **The reply** adds `"settings": {"files_off", "wake_off", "ask_every_brief", "gated_default", "gated_extra"}`: all off and empty with no row, and left out with no host.

### Plugin

- **The share file:** `Share` gets `account?: AccountSettings`, from `accountSettingsFrom(reply.settings)` in `share.mjs`.
  - It checks the types.
  - It trims the list to 20 patterns of 80 characters, with control characters stripped (`viewerText`). A matched pattern shows in `why_you`.
  - Anything malformed is left out, so only local values apply.
- **One reader per setting, given the session:** `shareFiles(sessionId)`, `wakeOnNotes(sessionId)`, `askPrompt(sessionId)` and `gatedPatterns(env, account)` merge the local value with `liveShare(sessionId)?.account` by the rules above. Every caller moves to them:
  - `hook.mjs:795` (file changes);
  - `mcp.mjs:137` (a brief's files);
  - `listen.mjs:114` (the listener);
  - `gate.mjs:166` (the hard-to-undo list);
  - `hook.mjs:491` (`askPrompt`);
  - `sharedWhat` and `viewersCan` (the host's sharing message, and Claude's).
- **The consent prompt before sharing** keeps using local values only: no share exists yet. Under stricter-wins that's safe.
- **`whyAsked`:** a match from the account's extra commands reads "It's on the host's hard-to-undo list (matched …)", not "Tap In's list".
- **The sharing message:** when the account tightened something, one dim line on the host's block, e.g. "From your Tap In settings: no file contents; notes wait for your next prompt."
- **`set_ask_prompt`'s loosening lock** (`hook.mjs:438`) is unchanged. Claude loosening the local value can't loosen the account's.

### Web

- **`web/src/lib/pluginSettings.ts`:** `myPluginSettings` and `setPluginSettings`, like `permissions.ts`, tested with a fake client.
- **"Claude Code settings" section** on the Settings page, below "What viewers can do" (Ali, Dec 13). Shown only when a Claude Code is linked: without one, nothing reads it.
  - Three switches (the `Switch` from `ViewerPermissions`, moved out to share), each saved as it's flipped.
  - The commands: a "Tap In's list" switch, showing the list, and an "Also ask before" field (chips or a comma list; settled in `clean-ui build`), saved with a button.
  - Wording follows How to use.
  - Saved line: "Saved. Applies the next time you start sharing; to apply it now, type `/tap-in:collaborate` in a shared session."
  - It says this Claude Code's own setting can make each one stricter still.
- **The rename:**
  - `/settings` is the route, the page title is "Settings", and the top bar and viewer menu say "Settings".
  - `/account` becomes a `<Navigate>` to `/settings`, keeping the search and the router state.
  - Every literal `'/account'` moves: `auth/next.ts` (the default), `welcome.ts:43`, `SignInPage.tsx:111`, `WelcomePage`, `ConnectPage`.
  - "account page" becomes "Settings page" in `account.mjs`'s host lines, `whatTapInDoes.ts` and `howToUse.ts`.
  - `AccountPage.tsx` keeps its name and file. Only its route and words change, so the diff stays small.

### "What Tap In doesn't do" (Ali's scope extension)

- **It grows from what's there:** the existing "What it never does" section (`never-does`, second from last) becomes "What Tap In doesn't do", moved to the end, below "Your controls".
- **Every line is checked against the code** before it goes on the page, and keeps "reads on your laptop" apart from "sends". The hooks do read some things locally: `.env` values (to redact them), the project's skills, and the transcript for the reply's context.
- **Draft (Ali, Dec 13: privacy, and the everyday worries about a plugin like this).** Each line points to the section with the detail instead of repeating it:
  1. **Send anything before you share.** Nothing leaves your laptop until you share, except the three exceptions under "Always".
  2. **Look beyond Claude Code.** It sees only Claude Code's own events: never your screen, other apps, or your clipboard (it only writes `/tap-in:connect`'s link to it).
  3. **Send your whole project.** Files Claude only reads, your transcript, and Claude's text between actions never leave your laptop. Some things are read on your laptop only: `.env` values, to redact them.
  4. **Send or keep your secrets** (Ali, Dec 13: about secrets in general, not one kind of key).
     - Keys, tokens, passwords and `.env` values are redacted on your laptop before anything is sent.
     - Secret-named and gitignored files are never sent at all.
     - Tap In's server keeps no secret of yours: only a one-way hash of the device key that links your Claude Code, which Disconnect turns off.
     - Redaction is best effort, which is why only a short list of fields can be sent.
  5. **Keep it.**
     - Nothing is stored before you share.
     - The text of files is deleted when sharing stops; everything else 7 days later.
     - Once sharing stops, nobody can open it through a link.
  6. **Let anyone watch unseen.** You see who's watching on the live page, and a session you send to people by name opens only for them.
  7. **Give viewers your laptop.**
     - Viewers can't run commands or open your files themselves. They can only do what "What someone with the link can do" lists, and you can turn those off.
     - An approval answers only a prompt your own settings raised, runs that one call once, and adds no permission rules.
  8. **Let others run your commands or skills** (Ali, Dec 13).
     - Viewers can't type into your Claude Code.
     - They can't run Claude Code's commands, Tap In's commands, your personal skills or plugins' skills.
     - From the live page, they can only ask Claude to run one of the project's own skills: one Claude may run on its own (never one marked for you only). Claude gets it as that viewer's request, checked on your laptop first, and asks you before following one that goes against your plan.
     - Turning off notes on the Settings page turns these requests off too.
  9. **Change your Claude Code settings.** Its own choices live in `~/.claude/tap-in/`.
  10. **Let Claude or a viewer share for you.** Only you start sharing, stop it, or let more people in.
  11. **Send your session to an AI service,** or use anyone's Claude login. Claude Code runs under your own plan, and Tap In's server runs no model.
- **Not "none of your data is stored":** what's sent is stored on Tap In's server (Supabase, in Canada) while it's shared and for 7 days after. Line 5 says that plainly instead.
- **Checked before it goes on the page:** each line traced to the code.
  - Line 6's "see who's watching" covers only browsers on the page (presence, #15).
  - Line 3's "files Claude only reads" covers their text: their paths are in steps ("Reading `src/signup.tsx`").
- **Not a version bump on its own:** saying what it doesn't do adds nothing it does or sends, so this alone wouldn't raise `TERMS_VERSION`. The bump comes from the settings.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: The server — the account's settings and `start`'s reply

**Done (Dec 13).**
- `supabase test db`: 27 files and 1,007 tests pass, including the 25 in `plugin_settings.test.sql`, which failed before the migration.
- Edge Functions type-check passes (Deno 2.1.4 in Docker).
- Against the local function: a linked fake host gets `settings` (all off with no change; the seeded values after `settings files-off ask-always list "terraform apply, kubectl delete"`); an unlinked `start` gets none.
- `migration up` on the shared stack also applied #71's two migrations, which it was missing.

- **Goal:** the account's values exist, only the signed-in host writes or reads them, and `start` returns them for a linked host.
- **Changes:**
  - the `plugin_settings` migration (`supabase migration new plugin_settings`);
  - `supabase/functions/hook/index.ts`: `start`, and its header comment;
  - `web/src/lib/database.types.ts` (`npm run db:types`);
  - a `settings` seed mode in `seed-brief.mjs` (`settings [files-off] [wake-off] [ask-always] [list] ["extra, …"]` for the fake host "Ali (fake)"), in name order.
- **Verify:**
  - `supabase test db`, with a new `plugin_settings.test.sql`: own row only, anonymous and unconfirmed refused, the checks, defaults with no row;
  - `npm run typecheck:functions`;
  - a `start` against the local function for a linked fake host (with and without a row) and an unlinked one, checking the reply.

### Stage 2: The plugin — merging and reading the account's values

**Done (Dec 13).**
- `npm test -w plugin`: 479 pass, including the new `settings.test.mjs` (the merge rules, the reply's checks, the host's line) and #117 tests in `hook`, `listen` and `mcp`. Five of the six new hook and listen tests fail against the committed scripts; the sixth (an unlinked start) passed before too.
- `npm run typecheck -w plugin` and `npm run validate:plugin` pass.
- Node 20 isn't installed here, so CI's `plugin-node20` job covers it.
- **Real runs on the local stack** (`claude -p --model haiku`, stream-json input, so `/tap-in:collaborate` and an Edit share one session; a scratch `TAP_IN_HOME` and project):
  - **linked, account `files-off`:** shared "as Ali (fake)" with "From your Tap In settings: no file contents.", the Edit step sent (+1 −1), and no `files` row;
  - **linked, account all off:** one `files` row, and no account line;
  - **unlinked, `CLAUDE_PLUGIN_OPTION_SHARE_FILES=off`:** no `files` row, as before.
- **Deviation:** `whyAsked` is unchanged. An extra command from the account reads "It’s on Tap In’s list (matched …)", the same as one in the host's own `gated_commands` today, so a new wording would have split two cases the host sees as one.
- The readers take the session (`shareFiles(sessionId)`, `wakeOnNotes(sessionId)`, `askPrompt(sessionId)`), built on pure `filesOn`, `wakesOn` and `askPromptFor`. `sharedWhat` and `viewersCan` take the account.

- **Goal:** a linked host's share follows the stricter of the account and `/plugin`.
- **Changes:** `share.mjs` (`accountSettingsFrom`, `Share.account`, the readers, the sharing message's line), `gate.mjs`, `listen.mjs`, `hook.mjs`, `mcp.mjs`; tests in `plugin/test/`.
- **Verify:**
  - `npm test -w plugin` (on Node 20 too), with a test table for every merge rule, including `none` and empty with the account's list;
  - a malformed `settings` is ignored, and a reply without one keeps today's behaviour;
  - **a real run on the local stack:**
    1. link with `approve-device`;
    2. run seed `settings files-off`;
    3. run `claude -p "/tap-in:collaborate …"` and have Claude edit a file: no `file_texts` row, and the step has counts;
    4. then seed `settings` (all off) and `/tap-in:collaborate` again: file text is sent;
    5. unlinked, with `CLAUDE_PLUGIN_OPTION_SHARE_FILES=off`: counts only, as today.

### Stage 3: The Settings page's "Claude Code settings" section

**Done (Dec 13).**
- `npm test` (web: 500, including `pluginSettings.test.ts`, which pins `TAP_IN_LIST` to `gate.mjs`'s `DEFAULT_GATED`; the pin caught a missing `gh repo delete`), `npm run typecheck` and `npm run lint` pass.
- **In the browser, as Ali (fake):** light and dark, desktop and phone (390 × 844 iframes, `scrollWidth` 390).
  - A switch saves at once, with the saved line.
  - "See the list" opens Tap In's list.
  - A repeated command shows "Each command once." with Save disabled.
  - Saved commands reach `plugin_settings`.
- **The Stage 2 real run, with settings saved from the page:** "From your Tap In settings: no file contents; Tap In's hard-to-undo list and 3 more commands ask first", and no `files` row.
- **What was built:**
  - The section shows only once the Claude Code list has loaded with at least one linked (`onCount` from the Claude Code section).
  - `Switch` moved to its own file, shared with "What viewers can do".
  - Inline code in the section stays on one line, so `/tap-in:collaborate` doesn't break mid-word.
- **Ali's look (Dec 13):**
  - The section moved below "What viewers can do".
  - In the "doesn't do" draft: a line that viewers can't run your commands or skills, and the secrets line made general (no one kind of key).
- **`/clean-ui review`, fixed (Ali picked 1–5 and 7):**
  1. The saved or error line shows under the group that changed (it was at the section's end, off screen on phones).
  2. Clearer intro: "These can only make Tap In stricter than the settings under `/plugin` in Claude Code, never looser."
  3. The switch reads "Always use Tap In’s hard-to-undo list" (off read as "the list is off").
  4. "Not saved yet" beside Save and Cancel while typed commands differ.
  5. The commands' problem line is `aria-live="polite"`, not an alert on every keystroke.
  7. Inline code has `translate="no"`.
- **Not fixed:** 6, a placeholder ending with "…" (the house style's "e.g. Noor Khan" has none).
- **Follow-up, outside #117:** the account page's Teams section still says teammates send to each other "by name or role", though #71 removed roles.

- **Goal:** a linked host sets the four controls on the account page.
- **Changes:**
  - `web/src/lib/pluginSettings.ts` (with tests);
  - `web/src/pages/home/PluginSettings.tsx`;
  - `Switch` moved out of `ViewerPermissions.tsx` into its own file;
  - `Account.tsx`.
  - `/clean-ui build` while building.
- **Verify:**
  - `npm test`, `npm run typecheck` and `npm run lint`;
  - in the browser: light and dark, desktop width, and phone width (390 × 844 iframe);
  - linked and unlinked;
  - a save, then the real run from Stage 2 from the page instead of the seed.
  - **Then stop:** screenshots for Ali's look before `/clean-ui review`. Fix what he picks, and put the rest under follow-ups here.

### Stage 4: `/account` becomes `/settings`

**Done (Dec 13).**
- Web: 503 tests pass, including the new `AccountRedirect.test.tsx` and the `/account` cases in `next.test.ts` and `SignInPage.test.tsx`. Typecheck and lint pass; the plugin's 479 tests pass (`account.mjs`'s two lines now say "Settings page").
- **In the browser:** `/account?from=old` lands on `/settings?from=old`, titled "Settings", with "Settings" current in the top bar.
- **Deviation:** `safeNext` also turns an old `?next=/account` into `/settings`, so a first sign-in from an old link still reaches `/welcome`.
- **Words:** "Go to your account" became "Go to Settings" (`/welcome`, the approve page); the viewer menu says "Settings"; "account page" became "Settings page" in `whatTapInDoes.ts` and `howToUse.ts` (rewording only).

- **Goal:** the page is "Settings" everywhere, and old links still work.
- **Changes:**
  - `App.tsx` routes;
  - `SignedInNav`, `ViewerMenu`;
  - `auth/next.ts`, `welcome.ts`, `SignInPage.tsx`, `WelcomePage.tsx`, `ConnectPage.tsx`, `AccountPage.tsx`;
  - `plugin/scripts/account.mjs`'s lines ("Settings page") and their tests.
- **Verify:**
  - the tests for `safeNext` and `goesToWelcome`, and a new redirect test;
  - in the browser:
    - `/account?x` lands on `/settings?x`;
    - a first sign-in still reaches `/welcome`;
    - the `moved` notice still shows after signing in.

### Stage 5: The words — What Tap In does and doesn't do, How to use, docs

**Done (Dec 13).**
- **"What Tap In does", version 7** (`CHANGES[7]`): the Settings page's Claude Code settings in "Always" (`sharing/`), "With an account" and "Your controls".
- **"What Tap In doesn't do" is the last section** (pinned by a test). It replaces "What it never does", and so drops its Supabase-key line (Ali, Dec 13).
- **Line 8 says it as the code does:** a skill request is limited to the project's own skills, but a note is free text. So any note reaches Claude as the viewer's words, and Claude asks the host before going against their plan.
- **How to use:** the Settings section gives both ways, and each setting has a note naming its switch on the page.
- **Elsewhere:** `plugin.json`'s descriptions say the Settings page can tighten a setting; `CLAUDE.md`, `data-model.md`, `status.md` and `plan.md` are updated.
- **Checks:** `npm test` passes (plugin 479, web 504), as do typecheck, lint and `validate:plugin`.
- **`/clean-ui review` of the wording, fixed (Ali picked both):**
  1. Each "doesn't do" line is now a full negative statement ("Nothing is sent before you share.", "Your secrets aren’t sent or kept."), since a lead like "Send your secrets." read as something Tap In does. The page renders plain text, so there's no bold.
  2. How to use's Settings intro is one sentence; the two ways and when the page's values apply are an entry of their own.
- **Not this change:** How to use's "On this page" marks the section above the one in view (a scroll-spy offset, from #60).

- **Goal:** everything a host reads says what's true now.
- **Changes:**
  - **`whatTapInDoes.ts`:**
    - the Settings page way for each setting ("Your controls", "With an account");
    - `TERMS_VERSION` 7 and `CHANGES[7]`: the plugin now gets your account's Claude Code settings when sharing starts;
    - "What Tap In doesn't do", last.
  - **`howToUse.ts`:** both ways, in the Settings section's intro and on each entry.
  - **`plugin.json`:** each `userConfig` description adds that the Settings page can make it stricter.
  - **Docs:**
    - `CLAUDE.md` bullets (one line each, in list order, #115): the setting rules, the new test file, the seed mode, the page list;
    - `docs/data-model.md`;
    - `docs/plan.md` if it names `/account`;
    - a `docs/status.md` line.
- **Verify:**
  - `npm test` (`whatTapInDoes.test.ts`, `howToUse.test.ts`);
  - each "doesn't do" line traced to the code;
  - `/clean-ui review` on the changed pages, then once more across the whole change before the PR;
  - a "see it yourself" walkthrough with fresh seeded links.

## Pre-PR audit

**Round 1 (Dec 13):** no blockers; all gates passed (gitleaks over the branch, lint, typecheck, Deno check, `db:types` unchanged, `validate:plugin`, `npm test`, `supabase test db`, build). Fixed:
- **An untrue line on the Agree page:** "Nobody gets in without a link" now says a brief's own link still opens for anyone with it (#71's accepted behaviour).
- **Files Claude only reads:** a brief sends up to 5 it says it affects. "Never sent", its summary, and the new section now say so (the "Never sent" line predates this branch).
- **`set_ask_prompt("start")` while the Settings page asks before every brief:** the host's prompt now says they'll still be asked, and the tool's reply says the Settings page may still ask. A test failed before the fix.
- **`CLAUDE.md`:** the top bar says Settings (two lines), `settings` is in the seed list in Commands, and the web code line names the Settings page.
- **Tests the audit asked for:**
  - `PluginSettings.test.tsx`: a flip saves every setting and says when it applies; a failed save switches back and says why; commands' problem, save and Cancel.
  - `Account.test.tsx`: the section shows only once a Claude Code is linked, below what viewers can do.
  - `hook.test.mjs`: `/tap-in:collaborate` again reloads the account's settings. This pins existing behaviour, so it passed before too.
- **Left for Ali:**
  - `share.mjs` grew to 852 lines; the #117 block could be its own module (for `/pr-architecture-review`).
  - The Edge Function's `start` → `settings` path has no automatic test, only the Stage 1 local check and the real runs.

**Round 2 (Dec 13):** round 1's fixes changed code and tests, so it ran. No blockers; all gates passed (plugin 481, web 510, pgTAP 1,007). Fixed:
- **A double fetch of the device list:** `ClaudeCode` passed `Devices` a new `onLoaded` each render, and `Devices` loads again when it changes; it's a `useCallback` now. In the browser, `/settings` now makes two `devices` requests on load, both from StrictMode's double effect in development, and no more after the agreement loads.
- **Leftover "account page" wording:** in `CLAUDE.md` and `data-model.md`.
- **This plan:** the seed mode is `[list]`, not `[no-list]`.
- **Viewers and the settings:** "viewers never see the settings" became "only a matched extra command, on its approval card", as with `gated_commands`.
- **Not acted on:**
  - `CHANGES[7]` doesn't repeat that a brief can send files Claude only read: `CHANGES[4]` already told accounts so.
  - The `set_ask_prompt` prompt when not shared doesn't mention the Settings page; the page only makes Tap In ask more, so this is harmless.
  - A host on an older plugin ignores the account's settings silently; only the missing "From your Tap In settings" line shows it.

**No round 3:** round 2's only code fix is the `useCallback`, which the existing Account tests exercise; the rest is wording.

## Architecture review (Dec 13)

`/pr-architecture-review`: one Strong finding, one Worth exploring.
- **Fixed (Strong):** the linked count was kept twice, as `Account`'s `linked` and `ClaudeCode`'s `count`, synced through `onCount` and a `useCallback`; that mirror caused round 2's double fetch. `Account` now owns `count` and passes it and `setCount` to `ClaudeCode`, and `Devices` gets the stable `setCount`. Web tests (510), typecheck and lint pass. In the browser, `/settings` still makes two `devices` requests on load, both from StrictMode, and the section still shows below "What viewers can do".
- **Left for later (Worth exploring):** the stricter-wins rule is split between `share.mjs` and `gate.mjs`. One import-free `settings.mjs` would keep it in one place and trim `share.mjs`; worth doing when another setting is added, e.g. #121's switches.

## CI (Dec 13)

The PR's first run failed `plugin-node20` on one test, `SIGTERM (/exit): exit 0, nothing printed` (listen.test.mjs).
- **Cause:** a race from #78. The listener wrote its lock before setting its SIGTERM handler, and the test sends SIGTERM as soon as the lock shows, so a slow runner could kill it with no exit code. In use, a SIGTERM in that gap ended the listener anyway, only without exit 0.
- **Not caused by #117:** this PR's change to `listen.mjs` runs before the lock.
- **History:** it's the only time this test failed in the last 15 failed CI runs.
- **Fixed:** the handler is set before the lock is written. Plugin: 481 tests pass, and `listen.test.mjs` passed five runs in a row.

## Tests first

- **pgTAP `plugin_settings.test.sql`:**
  - own-row read;
  - refused anonymous, unconfirmed, and others' rows;
  - `set_plugin_settings`'s checks;
  - no grants beyond `select`.
- **Plugin:**
  - `accountSettingsFrom` (malformed input);
  - each merge rule;
  - the readers with and without `account`;
  - `startShare` keeping `settings` from the fake server's reply;
  - the sharing message's line;
  - `whyAsked` for an account pattern.
- **Web:**
  - `pluginSettings.ts` with a fake client;
  - the redirect;
  - `safeNext` and `goesToWelcome` with `/settings`.
- **The Agree page:** `whatTapInDoes.test.ts` still pins the settings. A section-order check: "What Tap In doesn't do" is last.

## Manual steps for Ali

1. **Local database:** I'll apply the migration with `supabase migration up` on the shared local stack (no reset), unless you'd rather I use a scratch stack. Needed before Stage 1's checks. Done when: `supabase migration list --local` shows `plugin_settings`.
2. **Hosted:** nothing by hand. On merge, `deploy-supabase.yml` pushes the migration and the function (#83), and Vercel deploys the page. After it deploys, open `https://tap-in-live.vercel.app/account` once. Done when: it lands on `/settings`.

## Out of scope

- **#121's notification switches:** they go on this page later.
- **`server_url`:** stays local only. The account can't say which server to use, since it lives on one.
- **Showing the laptop's own values on the page:** that would need the plugin to send them.

## Open questions

- None. Ali's answers (Dec 13) are under Decisions.
