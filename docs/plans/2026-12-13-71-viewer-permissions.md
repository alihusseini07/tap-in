# Plan — What viewers can do, and team-only sessions

**Ticket:** [#71 Host decides what viewers can do from the live session (permissions)](https://github.com/alihusseini07/tap-in/issues/71) · **Milestone:** none · **Branch:** `feat/viewer-permissions`

> Hosts choose what viewers may do on the live page: answer permission prompts, answer Claude's questions, send notes to Claude. Each is an on/off switch, set once on `/account` as the host's defaults, not per session (Ali's comment on #71, Dec 13). A change applies at once, live sessions included. The server enforces it, and the page shows viewers what they can't do instead of failing when they try. Ali added two more pieces while planning (Dec 13):
>
> - **Team-only sessions:** a live session sent to a team, or to one person, can be opened only by that team (or that person) and the host.
> - **Widening while live:** the host can let someone else in, or open the session to anyone, by command or by telling Claude. A Tap In tool asks the host in the terminal every time.
>
> How to use is updated for all of it.

## Success criteria

1. A host turns off one viewer action on `/account`, say permission prompts. Viewers of their live sessions can no longer do it. The page says so, and the server refuses it if tried directly (pgTAP). The other two actions keep working.
2. The change reaches sessions that are already live, and open pages update without a reload (Realtime).
3. Defaults are today's behaviour, everything on. A host with no linked account (no `/tap-in:connect`) keeps everything on.
4. The host's own account, signed in on its own session's page, can still do everything.
5. Once `/tap-in:collaborate <team or person>` sends a live session, only that team's members (or that person) and the host can open it or keep watching.
   - Anonymous viewers and other accounts are refused: by `join_session`, and for anyone already in, by RLS, Realtime's table events, the browser functions and new presence joins.
   - An open page hears the change, leaves presence, and shows why with a sign-in.
   - A presence join that's already made is cached until it reconnects (#15), so a page that ignores the hint can still see who's watching until then.
6. While live, the host widens a limited session without stopping it:
   - **By command:** `/tap-in:collaborate <who>` adds that person or team, and the others keep access. `/tap-in:collaborate anyone` opens it to anyone with the link.
   - **By telling Claude:** "let Noor see this too" or "open this for anyone". Claude calls Tap In's `share_with` tool, and the host's terminal asks first, every time, even in auto mode, naming who gets access. The prompt never shows on the live page.
   - A viewer's note can't widen access: at most it can get Claude to ask the host.
7. It adds no cost to a turn that doesn't use it: no extra hook call or model request per prompt, and the tool's definition loads only when Claude looks it up.
8. How to use (`/how-to-use`) explains the switches, team-only sessions, adding people and opening to anyone, by command and through Claude.

## Decisions (Ali, Dec 13)

- **Where it's set:** the account page only. No plugin setting and no new `userConfig` key, so the plugin doesn't change for the permissions. Claude can't loosen them: changing them needs the host's signed-in browser.
- **Three switches:**
  - **Answer permission prompts:** `answer_decision` on an `approval` (#16).
  - **Answer Claude's questions:** `answer_question` (#17).
  - **Send notes to Claude:** `send_steer`, skill requests included (#14, #78).
  - **Decision briefs (`choice`) are always answerable,** since the host sent them to be answered.
- **Levels:** on (anyone who can open the session) or off (nobody but the host). The "who can open it" rule below already narrows "anyone".
- **When a change applies:** at once, to live sessions too.
- **Team-only viewing:**
  - **Who:** a session's `/s/` link that has been sent to a team or to a person opens only for that team's members, that person, and the host. Sent to several, any of them.
  - **Who's cut off:** viewers already watching who don't qualify lose access when the send happens.
  - **Scope:** it's in #71, as its own stages.
  - **Not covered:** a brief's `/d/` link sent with `/tap-in:ask-teammate <who>` keeps today's rule (anyone with the link).
- **Already there:** `/tap-in:collaborate <team name>` already sends to a whole team (#84, Stage 9b). One exception: a team whose only member is the host can't be sent to.
- **Never by role (Ali, Dec 13, Stage 4):** `<who>` in `/tap-in:collaborate` and `/tap-in:ask-teammate` matches only a teammate's name or a team's name, since people the host didn't mean may have a role. Roles still show in labels ("Noor Khan, Designer (Design)").
- **Widening while live:**
  - **Adding people:** a send adds to who can open the link; it never removes anyone.
  - **`anyone`:** `/tap-in:collaborate anyone` opens the link to anyone who has it. It stays open until sharing stops: a later send adds the person to the dashboard but doesn't limit the link again.
  - **Through Claude:** a new Tap In tool, with the host's prompt every time (#8's consent model). Ali's condition: it mustn't add a per-prompt call or slow Claude down; otherwise commands only. It doesn't (see "Cost").

## Approach

### Viewer permissions

- **The host's defaults:** a new table, `viewer_permissions (user_id pk, answer_prompts, answer_questions, send_notes, updated_at)`. No row means all on.
  - Only `set_viewer_permissions(...)` writes it: an account function (`is_account()`) that writes the caller's own row.
  - RLS lets an account read its own row.
- **On the session:** three boolean columns on `sessions` (`viewers_answer_prompts`, `viewers_answer_questions`, `viewers_send_notes`, default `true`), granted to `authenticated` like `skills`.
  - `start_sharing` copies the host's row when it has a `host_user`.
  - A trigger on `viewer_permissions` updates the host's live sessions, so Realtime carries the change to open pages through the existing `sessions` subscription.
  - **Why copy it onto the session:** the server's check and the page then read the same columns, Realtime needs no new channel, and viewers never read the host's own row.
  - `session_last_seen` doesn't read `sessions`, so these writes don't count as the host being there (#43).
- **Enforced in the browser functions:** `answer_decision` (approvals only), `answer_question` and `send_steer` refuse with a Tap In errcode, `TI403`, and a plain message when the switch is off, unless `auth.uid()` is the session's `host_user`.
  - **Why a code of its own:** `answer.ts` reads P0001 as "taken" and P0002 as "stopped".
  - **Why not Postgres's `42501`:** a real grant or RLS bug would then show as "the host turned this off".
  - Team-only refusals get another code (below), since `answer.ts` and `steer.ts` send `join_session`'s errors through the same mapper.
- **Notes off doesn't silence every viewer text.** A brief's answer, or an answer to Claude's question, can still carry its note (`p_note`).
  - Intended (Ali, Dec 13): the note belongs to that answer, and when questions are off there's no answer to carry one.
- **Who's the host:** the page needs to know, to keep the host's own controls. `join_session` returns `is_host` too (dropped and recreated, since its return type changes). `host_user` itself stays hidden.
- **The plugin doesn't change.**
  - A permission prompt or question is still posted when viewers can't answer it: viewers see it read-only, the host's own account can answer it from another device, and the host answers in the terminal as always.
  - The hook's wait (3 or 5 minutes) ends as it does today when nobody answers.
- **On the page:**
  - **The note bar:** "The host turned off notes to Claude." The `/` skill picker goes with it.
  - **Approval and question cards:** a line in place of the buttons, e.g. "The host answers permission prompts in their terminal."
  - **The ask banner:** shows no banner for asks the viewer can't answer.
  - **The host's own account** sees its controls as before.
  - **`/account`:** a new "What viewers can do" section with three switches, saved as they're flipped, with a line that they apply to sessions shared from a linked Claude Code.

### Team-only viewing

- **One helper:** `link_open_to(p_token, p_user)` answers "may this user use this link?".
  - True for a `/d/` link, or for an `/s/` link with no `sends` or `team_sends` rows.
  - Otherwise true only for the session's `host_user`, a `sends.recipient` on that link, or a current member of a team in `team_sends` on that link.
  - Indexes on `sends (link_token)` and `team_sends (link_token)`.
- **`join_session`** refuses with another Tap In errcode, `TI401` (`this session is shared with a team`). That's distinct from `TI403` (a switch off) and from `28000` ("sign in first").
- **`viewer_name`** adds `link_open_to(l.token, v.user_id)` to its join.
  - Through `can_view_session`, every table's RLS, Realtime's table events, the presence policies and the browser functions use it.
  - So someone who doesn't qualify is cut off at once, and someone removed from the team loses access.
- **The dashboard:** its `my_joined_link` reads `viewers` and `links` directly. It gets the same check, so it never hands back a link the account can't use. (Its callers already filter with `can_view_session`, or list links sent to the account.)
- **Telling open pages:** an insert into `sends` or `team_sends` pushes a hint, `access`, on the session's public `session:<id>` topic (the same topic as #13's `ended`).
  - Open pages call `join_session` again and read its result: `TI401` means cut off ("shared with a team"); P0002 means the links are revoked (stopped).
    - A missing session row alone can't tell the two apart.
    - The page does the same on every reconnect, so a missed hint is caught there.
  - Like `ended`, it's only a hint: anyone can send it, and the page acts only on what `join_session` says.
  - `broadcast_session_ended` is the only trigger on `sessions`, and it fires only when `status` becomes `ended`. So the permissions trigger's updates don't set it off.
- **A sent `/s/` link stays limited until sharing stops.**
  - Plain `/tap-in:collaborate` while live reprints the same, limited link.
  - To get an open link again, the host stops sharing and shares again: `start_sharing` makes a new link after a stop.
  - The plain command's line then says who can open it (Ali, Dec 13).
- **On the page:** a refused join shows "This session is shared with a team." Signed out, Sign in leads back through `?next=`. Signed in, it says "Your account isn't on it."
- **The host's lines:** after `/tap-in:collaborate <who>`, the line says who can open the link (`collaborateRecipient` in `teammates.mjs`).
  - On a session that was open, the first send limits it, so the line says so and how to open it again: "Only Noor can open it now. /tap-in:collaborate anyone opens it to anyone with the link."

### Widening while live

- **By command:**
  - **`/tap-in:collaborate <who>`** while live already sends the same link again (`startShare` reuses it). Under the new rule, that adds the person or team. Only the wording changes.
  - **`/tap-in:collaborate anyone`:** a keyword matched before teammates' names, so it wins over a teammate called "Anyone".
    - The hook sends `start` with `open: true`.
    - `start_sharing` sets a new `links.open_to_anyone` column on the live `/s/` link (a timestamp), and `link_open_to` is true for that link.
    - Not shared yet, it starts sharing as plain `/tap-in:collaborate` does: the link is open anyway.
- **By telling Claude:** a new tool on Tap In's MCP server, `share_with({ who })`. `who` is a teammate's name, a role, a team's name, or `anyone`.
  - **Matching, at PreToolUse:**
    - The hook resolves `who` on the laptop, with the same lookup and `matchTeammate` as `/tap-in:collaborate <who>` (one `teammates` request, made only for this tool's calls).
    - It writes the resolved recipient into the call file (`calls/<tool_use_id>.json`, as `ask_teammate` does), then returns `ask` with a reason naming them: "Let Noor Khan, Designer (Design) open this live session?" or "Open this live session to anyone with the link?"
  - **The prompt is the consent:**
    - It's forced, even in auto mode, and every time, whatever `set_ask_prompt` says.
    - The tool goes into `gate.mjs`'s `NOT_SYNCED`, so its prompt stays in the terminal, and a viewer can't approve it from the page. A test pins this.
  - **Sending, in the MCP server:**
    - The server sends only the recipient the hook wrote in the call file, never one it matched from Claude's arguments again. So what the host approved is what's sent.
    - Without that call file (the hook failed open), it refuses, as `ask_teammate` refuses to start sharing without `may_start`.
  - **When it refuses, at PreToolUse (`deny`, with a reason for Claude):**
    - **Not shared:** have the host run `/tap-in:collaborate <who>`. The tool never starts sharing.
    - **Not linked:** have the host run `/tap-in:connect`.
    - **No match:** a reason for Claude.
    - **Several matches:** refused without their names (Ali, Dec 13, after the audit): Claude asks the host for the full name. Claude's reply reaches the live page, and a viewer's note could have prompted the call. So sign-up and the account page now ask for a full name.
  - **The host's line** after it's sent: the same "Sent to …" block as the command.
  - **What Claude gets:** a confirmation only, without the teammate's name (#84: teammates' names are untrusted).
- **Cost (Ali's condition):**
  - **Per turn:** nothing.
    - MCP tool definitions are deferred behind ToolSearch, about 0 tokens a turn (#107).
    - No instruction is added to `DESCRIBE_COMMANDS` or `KEEP_CONTEXT`.
    - PreToolUse already runs on every tool; for other tools this adds one comparison with the tool's name.
  - **When it's used:** a ToolSearch to load it, the call, the host's prompt, one `teammates` request at PreToolUse and one `start` request from the MCP server (about 170–260 ms each on the hosted function, #107).
  - **Why not Usage Pilot's way:**
    - Usage Pilot (Ali pointed at it) uses a skill Claude may invoke, whose long description sits in context every turn, and runs a script with Bash.
    - Here a skill costs tokens every turn.
    - Worse, a Bash call's permission prompt is synced to the live page (#16), so a viewer could approve it.
    - Tap In's skills also set `disable-model-invocation` (#14).
- **The plugin does something new,** so `TERMS_VERSION` goes up, with a `CHANGES` line: a new tool, and a new field sent with `start` (`open`). "What Tap In does" names the tool, and `whatTapInDoes.test.ts` fails until it does.

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts.

### Stage 1: Viewer permissions on the server

- **Goal:** the switches exist, `start_sharing` copies them, a change reaches live sessions, and the three functions refuse what's off, except for the host.
- **Changes:**
  - a migration (`supabase migration new viewer_permissions`): the table, `set_viewer_permissions`, the session columns and grant, `start_sharing`'s copy (same signature, `create or replace` from `sharing_steps`' body), the trigger, the three functions' checks, and `join_session` returning `is_host`;
  - `npm run db:types`;
  - `realtime-check.mjs` gets one check: a settings change reaches a viewer as a `sessions` update.
- **Verify:**
  - a new pgTAP file, `viewer_permissions.test.sql`;
  - `supabase test db` (all files), `realtime-check.mjs`, `npm test`, `npm run typecheck`.
- **Done (Dec 13):**
  - **Migration:** `20261213175449_viewer_permissions.sql`. Two helpers the plan didn't name: `sync_viewer_permissions` (the copy onto a session, writing only when something changed) and `viewer_may` (the check, with the host's exemption).
  - **Tests:** `viewer_permissions.test.sql`, 44 tests, seen failing before the migration; then all 25 files, 939 tests.
  - **Realtime:** `realtime-check.mjs`, 61 checks, 3 of them new.
  - **The rest:** `npm test` (plugin 440, web 456) and `npm run typecheck` pass.
  - **Local stack:** all of it ran on a stack of the branch's own, `tap-in-71` (a scratch copy of `supabase/`, ports 583xx), so the shared `tap-in` stack wasn't touched.

### Stage 2: Viewer permissions on the page

- **Goal:** the switches on `/account`, and the live page showing what a viewer can't do.
- **Changes:**
  - `account.ts`: `viewerPermissions` and `setViewerPermissions`;
  - `timeline.ts`'s `SESSION_COLUMNS`;
  - `liveSession.ts`: keeps `isHost` from `join_session`;
  - `answer.ts` and `steer.ts`: an `off` reason;
  - `NoteBar`, `DecisionControls` and `DecisionPanel`, `useNewAsk`/`AskBanner`;
  - a new account section;
  - a `seed-brief.mjs` mode, `limit <prompts|questions|notes>…`, that turns those off on the newest live session (and back on with no arguments), for the walkthrough.
- **Verify:**
  - Vitest for the lib changes and the components' off states;
  - `/clean-ui build` while building;
  - screenshots (light and dark, desktop and phone) for Ali before `/clean-ui review`;
  - a "see it yourself" walkthrough.
- **Built (Dec 13), waiting for Ali's look before `/clean-ui review`:**
  - **`lib/permissions.ts`:** `viewerCan`, `mayAnswer`, `offLine`, plus the account's `myViewerPermissions` and `setViewerPermissions`. They're here instead of `account.ts`, to keep the switches in one module; `account.ts` is already long.
  - **`/account`:** a "What viewers can do" section (`ViewerPermissions.tsx`), three switches saved as they're flipped, put back with a message if a save fails.
  - **The live page:**
    - **Notes off:** the note bar is one line instead of a box.
    - **Prompts or questions off:** the panel's choice area shows a line instead of Approve and Deny or the options.
    - **Found in the screenshots:** the waiting line ("Answer by 1:35 PM") still asked the viewer to answer. It now reads "Claude is waiting for the host to answer it in their terminal." (`decisionStatus`'s `hostOnly`, through a small `ViewerCanContext`), and the timeline card says "View" instead of "Answer".
    - **Counts:** the Decisions count and the banner's "more waiting" count only asks the viewer can answer, and the banner doesn't come up for the others.
  - **Seed mode:** `seed-brief.mjs limit [prompts] [questions] [notes]`.
  - **Ali's look (Dec 13):** it looks good, so the panel keeps its "Approve or deny" heading. He asked for the plugin's settings on `/account` (now #117) and for uninstall steps on How to use (Stage 6).
  - **`/clean-ui review` (Dec 13):** five findings. Ali picked 1–4, now fixed:
    1. When notes turn off, the line is read out (`role="status"`), and a note being written stays as text to copy.
    2. A "Saved" line after each switch saves.
    3. Each switch is named by its label alone, with its hint as its description.
    4. While one switch saves, the others are disabled, visibly.
    - **Left as is:** the Pool edge of an off switch in dark mode, which is what meets 3:1.
    - **Re-checked in the browser:** both themes, plus the real flow, a switch on `/account` updating an open viewer page within seconds (the viewer on a second address, so it isn't the host).
  - **Verified:**
    - Vitest: 480 tests after the fixes;
    - typecheck, lint and build;
    - in the browser on `tap-in-71`: light and dark, desktop and 390 × 844, no sideways scroll;
    - a switch flipped on `/account` is still off after a reload.

### Stage 3: Team-only viewing on the server

- **Goal:** a session sent to a team or a person opens only for them and the host, and everyone else is cut off at once.
- **Changes:**
  - a migration (`team_only_sessions`): `link_open_to`, the indexes, `join_session`'s refusal, `viewer_name`'s check, and the `access` hint trigger;
  - `links.open_to_anyone`, set by `start_sharing` on a new `p_open` argument (replaced, not overloaded, as before), and the hook function's `start` passing `open`;
  - the hook function's `start` reply adds who the link is limited to (team names, a person's name), so plain `/tap-in:collaborate` can say it. The names are untrusted: they go only on the host's line, through `viewerName`, as #84's do;
  - `db:types` if anything shows in the types;
  - `realtime-check.mjs`:
    - an anonymous viewer stops getting updates and can't join presence after a send;
    - a team member still gets them;
    - the hint reaches the topic.
- **Verify:**
  - a new pgTAP file, `team_only.test.sql`:
    - join refused and allowed;
    - an existing viewer cut off;
    - removal from the team;
    - two teams;
    - a send to one person;
    - a second send adds and keeps the first;
    - `open` opens it, and a send after `open` keeps it open;
    - `/d/` links unchanged;
    - a plain share unchanged;
  - the existing `access`, `teams`, `team_sends` and `dashboard` tests still pass;
  - `realtime-check.mjs`.
- **Done (Dec 13):**
  - **Migration:** `20261213183058_team_only_sessions.sql`.
    - `link_open_to`, used by `viewer_name`, `join_session` (TI401) and `my_joined_link`.
    - `links.open_to_anyone`.
    - The `access` hint triggers on `sends` and `team_sends`.
  - **Deviations:**
    - **Opening a link:** a server-only `open_link(token)`, which the Edge Function's `start` calls on `open: true`, instead of a new `start_sharing` argument. That keeps `start_sharing`'s signature.
    - **Who it's limited to:** `link_audience(token)` gives the names (teams and people), which `start` returns as `limited_to`.
    - **Indexes:** `sends` and `team_sends` were already indexed on `link_token` (#101).
    - **`realtime-check.mjs`:** Phase 5 (the dashboard's send to Noor) now opens session B's link first, so it keeps checking only its hint. Phase 7 checks the new rule on a session of its own.
  - **Verified:**
    - `team_only.test.sql`, 39 tests, seen failing first; then all 26 files, 978 tests.
    - `realtime-check.mjs`: 69 checks, 7 of them new.
    - `deno check` on the functions.
    - A local `start` smoke test (`limited_to: []`, and `open` marks the link).
    - `npm test` (440 and 480) and the typecheck.
  - **Side effect on the seed script:** its `sent` and `dashboard` modes send seeded sessions, which now limits them to their recipients, as intended. `watch`'s anonymous viewers can't watch a session that's been sent.

### Stage 4: Team-only viewing on the page and in the terminal

- **Goal:** a refused viewer sees why and can sign in; an open page that gets cut off says so; the host's line says who can open the link.
- **Changes:**
  - `liveSession.ts`: the refusal reason (`TI401` against P0002), and on the `access` hint or a reconnect, `join_session` again;
  - the session page's refused state (`/clean-ui build`);
  - the host's line in `teammates.mjs` after a send (adding, or limiting an open session), and plain `/tap-in:collaborate`'s line on a limited session (`share.mjs` or `hook.mjs`, wherever the link line is built), with their tests;
  - `/tap-in:collaborate anyone` in `hook.mjs` and `startShare` (`open`), with tests.
- **Verify:**
  - Vitest and `node --test`;
  - in the browser: an anonymous page, a signed-in non-member and a member on a session seeded as sent to "Design (fake)";
  - Ali looks before `/clean-ui review`.
- **Built (Dec 13), waiting for Ali's look before `/clean-ui review`:**
  - **Page:**
    - `liveSession.ts` has a `team-only` state: from a refused join, or when an `access` hint (or any reload) finds the session row gone and joining again is refused with TI401. A revoked link still reads as stopped.
    - `TeamOnly.tsx`: signed out, "Sign in to watch", back to this link; signed in, the account's email and "Ask the host to send it to you".
  - **Terminal:**
    - `startShare` sends `open` and reads `limited_to` (`audienceFrom`, cleaned with `viewerName`).
    - `sharingMessage` says "Only everyone on Design, Mia and you can open it", and how to open it to anyone; Claude's copy never names them.
    - `/tap-in:collaborate anyone` is matched before teammates' names.
  - **Found in the browser:** the seed script's links are `/d/` links (its "Live session" line opens `/s/` with the `/d/` token). A viewer who joined that way keeps watching a team-only session through it, which is the `/d/` gap Ali accepted. The check used a real `/s/` link.
  - **`/clean-ui review` (Dec 13):** three findings, all fixed at Ali's pick.
    1. A watching page that gets cut off moves focus to the refused page's heading, so it's read out.
    2. A visitor with no name is checked before the name form, through a new `link_status(token)` that writes nothing: they're refused at once, after "Connecting…", not after typing a name.
    3. Signed in as someone else, the page offers "Sign in with another account".
    - **Also decided (Ali, Dec 13):** the host's sharing line will say only what viewers can do under the `/account` switches, in Stage 5.
  - **Ali's look (Dec 13):**
    - **The refused page, reworded:** "Only the people the host sent this to can watch it", which also fits a send to one person.
    - **No more matching by role** (`matchTeammate`), changed in the two commands' skills, How to use and "What Tap In does". The pick tests now use a shared first name.
  - **Verified:**
    - Vitest: 485 tests (5 new).
    - `node --test`: 444 tests after dropping roles (the two role tests became one).
    - Typecheck, lint and build.
    - In the browser on `tap-in-71`: an anonymous viewer's open page switched to "This session is shared with a team" within seconds of the send, without a reload; the host's account still sees everything. Light and dark, desktop and 390 px.

### Stage 5: Widening through Claude, the `share_with` tool

- **Goal:** "let Noor see this too" works through Claude, always with the host's terminal prompt, and never from the page.
- **Changes:**
  - **The tool:** its schema in `brief.mjs`; the handler in `mcp.mjs`, which reads the call file and posts `start` with the recipient or `open`;
  - **The hook:** PreToolUse's branch in `hook.mjs` (the guard, the lookup, the call file and the forced `ask`); `NOT_SYNCED` in `gate.mjs`; PostToolUse's host line;
  - **Its name:** `SHARE_TOOL` in `share.mjs`.
- **Verify:**
  - **`node --test`:**
    - the prompt is forced in auto mode and names the recipient;
    - it never syncs to the page;
    - the server sends the call file's recipient even when Claude's arguments differ;
    - no call file means no send;
    - not shared, not linked, no match and several matches each deny with the right reason;
    - `anyone`;
  - **A real session on the local stack:** "let Noor (fake) see this too", then the prompt, then Noor can open the page and an anonymous browser can't;
  - `node scripts/bench/hooks.mjs --server fake` before and after: PreToolUse for other tools is unchanged.
- **Done (Dec 13):**
  - **`share_with`:**
    - `brief.mjs` has the schema.
    - The hook's async `shareWithPre`: not shared, not linked, no match, a role and several matches each deny with a reason. Otherwise it writes the call file and forces `ask`, naming who.
    - `shareWithRan` shows the host's line.
    - `NOT_SYNCED` includes the tool.
    - `mcp.mjs`'s `shareWithTool` sends only the call file's recipient, through `startShare`.
    - `shareWithRecipient` is in `teammates.mjs`.
  - **The host's line follows the switches (Ali, Dec 13):**
    - `start` also replies with `viewers`, the session's switches; the share file keeps them.
    - `viewersCan(switches)` says only what they allow, and everything when unknown.
    - A send while live keeps the share's `instructed` mark (#107).
  - **"What Tap In does":** names `share_with`, and `TERMS_VERSION` is 6, with its `CHANGES`: the tool, `anyone`, sessions only their recipients open, and no roles. It comes here, not in Stage 6, because its test fails while the plugin has a tool the page doesn't name.
  - **Verified:**
    - `node --test`: 459 tests (15 new, across `teammates`, `mcp` and `gate`).
    - Vitest: 487 tests.
    - Typecheck, lint, `validate:plugin` and `deno check`.
    - A local `start` smoke test returns `viewers`.
  - **Not done:**
    - **The real session:** a forced `ask` is declined in `-p` runs, so it needs an interactive session; that's in the Stage 6 walkthrough for Ali.
    - **The hook benchmark:** for other tools, PreToolUse adds one comparison with the tool's name and nothing else.
  - **Found:** the existing tools-list test failing made `node --test` hang. That's the known MCP test hang (memory); rerun with `--test-timeout`.

### Stage 6: Docs, How to use and the whole change

- **Changes:**
  - `CLAUDE.md`, a line at a time (#115):
    - the browser-functions list (`set_viewer_permissions`);
    - the plugin's tools (`share_with`);
    - Key behaviours (permissions, team-only links);
    - the pgTAP list (`team_only`, `viewer_permissions`);
    - seed modes (`limit`);
    - repo layout lines;
  - `docs/data-model.md`;
  - "What Tap In does" (`whatTapInDoes.ts`): the tool, `open`, the team-only rule; `TERMS_VERSION` and `CHANGES`;
  - **How to use (`howToUse.ts`), the page Ali asked for:**
    - `/tap-in:collaborate <who>`: who can open a sent session;
    - adding someone while live;
    - `/tap-in:collaborate anyone`;
    - asking Claude ("let Noor see this too"), and the prompt that follows;
    - the `/account` switches;
    - on the live page, what a viewer sees when an action is off or the session is limited to a team;
    - **turning Tap In off or uninstalling it** (Ali, Dec 13): the `/plugin` steps, and what happens to a session being shared then, checked in a real session first;
  - `howToUse.test.ts`'s pins for the new keyword and tool;
  - `docs/plan.md`'s #71 line;
  - `docs/status.md`'s line.
- **Built (Dec 13), waiting for Ali's look before the final `/clean-ui review`:**
  - **How to use:**
    - Start sharing explains who can open a sent session, with `anyone`, adding people while live, and no role examples.
    - New entries: "Let someone in by asking Claude" (`share_with`), what viewers see when the host turned something off, "When a link won't open", and "What viewers can do".
    - A new section, "Turn Tap In off or uninstall it": `claude plugin disable` and `enable`, `uninstall`, `marketplace remove` (checked against the pinned CLI's `--help`), the local folder and Disconnect.
    - Its Copy test lists the new commands.
  - **What Tap In does:** who can see a sent session, the switches, turning it off and removing it.
  - **`CLAUDE.md`:** a line at a time (#115). The browser function, the tool and no roles, Key behaviours (widening, the switches, sessions sent to someone), the pgTAP list, Realtime checks, the seed's `limit`, `start`'s reply and the repo layout.
  - **The other docs:** `docs/data-model.md`, the line in `docs/plan.md`, and `docs/status.md`.
  - **Not checked in a real session:** whether disabling the plugin takes effect in a session already open. So the page says to start a new session afterwards, and to stop sharing first.
- **Final `/clean-ui review` (Dec 13), across the whole change:** How to use in light and dark, at desktop and 390 px (no sideways scroll). Two minor findings, for Ali to pick:
  1. How to use's Settings section names only the plugin's options; the account switches sit under "Your dashboard and teams".
  2. A long command wraps at a hyphen on phones (`tap-` / `in@tap-in`).
- **Pre-PR audit, round 1 (Dec 13):** every invariant, test and gate passed, and the merge with `main` is clean.
  - **Fixed:** the `CLAUDE.md` lines this change made stale (roles, the MCP server's tools, `teammates.mjs`, `share.mjs`, a link sent to someone, the seed's `limit`), as new bullets per #115; the status line shortened to 302 characters.
  - **Merged `origin/main` locally** (#112, #118: no conflicts, no new migrations). On the merge, all of these passed:
    - plugin 464 tests and web 492;
    - typecheck, lint and build;
    - `validate:plugin`;
    - pgTAP, 982 tests across 26 files, on a fresh `db reset` of `tap-in-71`;
    - `realtime-check.mjs`, 69 checks.
  - **Ali's call:**
    - whether `share_with`'s several-matches refusal should name the matches;
    - a PR-description line for the 453-line viewer permissions migration (mostly copied function bodies);
    - `hook.mjs` grew to about 860 lines (`shareWithPre` and `shareWithRan` could move out).
  - **Ali's answers (Dec 13):**
    - `share_with`'s several-matches refusal no longer names them;
    - sign-up and the account page ask for a "Full name";
    - How to use's Settings section points to the account page's switches (review finding 1; finding 2 left as is).
    - Re-checked: plugin 464 tests, web 492, typecheck and lint.
  - **`/pr-architecture-review` (Dec 13):**
    - **Strong, fixed:** `DecisionControls` reads its "turned off" line from `ViewerCanContext` (`offLine`), and the `lockedFor` and `locked` props through `DecisionPanel` and `DecisionView` are gone.
    - **Worth exploring, skipped:** keeping `limited_to` in the share file next to `viewers`. It would store teammates' names in a file on the laptop and change `ask_teammate`'s line, for a small tidy-up.
    - Vitest 492, typecheck, lint and build pass.
  - **No round 2:** round 1 fixed only `CLAUDE.md` and the status line, and the merge brought in `main`'s own reviewed code, rechecked by every gate above.
  - **Still open:** an interactive `share_with` run, whether disabling the plugin takes effect in an open session, and the hook benchmark.
- **Verify:**
  - `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `supabase test db`, `realtime-check.mjs`;
  - `/clean-ui review` across the whole change;
  - then suggest Ali run `/pre-pr-audit` and `/pr-architecture-review`.

## Tests first

- **`viewer_permissions.test.sql`:**
  - **Defaults:** everything is on with no row.
  - **Who may change them:** only the account itself, and never an anonymous user.
  - **Copying:** `start_sharing` copies the host's row, and a change reaches live sessions but not ended ones.
  - **Refusals:**
    - with each switch off, a viewer's `answer_decision` on an approval, `answer_question` and `send_steer` (with and without a skill) are refused with `TI403`;
    - a `choice` brief is still answerable;
    - the host's own account isn't refused.
  - **Idle time:** a settings change doesn't move `session_last_seen`.
- **`team_only.test.sql`:** as in Stage 3. Each is seen failing before the migration.
- **Vitest:** `answer.ts` and `steer.ts` map `TI403` to `off` and `TI401` to `team-only`; `liveSession` keeps `isHost` and the refusal; the note bar, cards and banner have off states; the account switches.
- **`node --test`:** the host's line after a team or person send names who can open it; `anyone`; Stage 5's `share_with` tests.

## Manual steps for Ali

None. Merging deploys the migrations (#83). Nothing changes in the Supabase or Vercel dashboards.

## Out of scope

- A plugin setting for the switches (Ali, Dec 13: account page only).
- Per-person or per-link permissions beyond the team-only rule, e.g. a `/d/` link that can answer only its own decision.
- Limiting a brief's `/d/` link to its recipients (Ali, Dec 13: leave it open).
- Telling Claude or the host's terminal which switches are off.
- **Telling teammates when something is sent to them:** [#121](https://github.com/alihusseini07/tap-in/issues/121) (Ali, Dec 13), by email, with switches on the Settings page. #117 also renames `/account` to `/settings`.
- **The plugin's own settings on `/account`:** `gated_commands`, `wake_on_notes`, `share_files`, `server_url`, `set_ask_prompt`. Ali, Dec 13: [#117](https://github.com/alihusseini07/tap-in/issues/117), with the terminal way kept.
- Limiting an opened link again, or removing someone, while live: stop sharing and share again.
- `share_with` starting sharing: it works only on a shared session.

## Open questions

None. Ali answered these on Dec 13:

1. **The host's own account is never limited** by the switches.
2. **A brief's `/d/` link stays open** to anyone with it, even from a session limited to a team: it only gets out if the host passes it on.
3. **Plain `/tap-in:collaborate` on a limited session** reprints the same link, and its line says who can open it ("Only Design can open this link"). Stage 4.
4. **With notes off, answers keep their notes.** The note belongs to the answer; notes off stops only the note bar's notes and skill requests.
