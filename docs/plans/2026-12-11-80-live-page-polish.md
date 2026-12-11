# Plan — Live page polish from the phone test

**Ticket:** [#80 Live page polish from the phone test: Markdown replies, quieter terminal lines, richer approvals, panel opens for new asks](https://github.com/alihusseini07/tap-in/issues/80) · **Milestone:** M5 · **Branch:** `feat/live-page-polish`

> Ali's phone test of the hosted stack (#32, Dec 10) worked end to end, but four things made it harder to use. Claude's replies show raw Markdown. Every host prompt gets a long Tap In line with the link. A gated command's approval card says only "Hard to undo", not what the command does. And a new approval or decision only shows as a card in the timeline, so viewers have to find it before they can answer. This change fixes all four. Three are on the page, through `clean-ui`. Two touch the plugin: the reminder, and the approval's new field, which is Claude's own Bash `description`, redacted. The server takes the brief as free JSON, so nothing under `supabase/` changes.

## Success criteria

1. Each of the four is shown on the hosted stack, from a phone and a desktop browser (the issue's "Done when").
2. Claude's replies render a safe Markdown subset: paragraphs, bold, italic, inline code, code blocks, lists and `http(s)` links. Raw HTML, `javascript:` and other links, and images never render as such. Tests cover the hostile cases: `<script>`, `javascript:` links, image tags, a fence cut off by the reply's length limit, and `[REDACTED]` staying literal.
3. While shared, a host prompt shows a short Tap In marker instead of the link line. The host can always tell the session is shared, and `/tap-in:collaborate` still shows the link.
4. A gated Bash command's approval card shows "What it does", in Claude's words, above the command. It's redacted like every other field, fails closed the same way, and has tests. Write and Edit still show the path only.
5. A new approval, decision or question shows in an "Answer" banner above the note bar, at every width (Ali, Dec 11: at first, desktop opened the panel itself; see Stage 4). It doesn't steal focus from a note being typed, is announced to screen readers, and is easy to close.
6. `npm test`, `npm run typecheck`, `npm run lint` and `npm run build` pass. `/clean-ui review` runs on each UI stage and once across the whole change.

## Approach

### 1. Markdown in Claude's replies (`web/`)

Only Claude's replies (`StepItem.tsx`'s `Reply`) change. Host prompts and viewers' notes stay plain text: people type them, and a stray `*` or `_` shouldn't restyle what someone wrote. Bash output stays in its `<pre>`.

- **Renderer (recommended): `react-markdown` with `remark-gfm`, no `rehype-raw`.**
  - It builds React elements, never `innerHTML`, so "never HTML" holds by construction.
  - It handles what a hand-rolled parser gets wrong: nested lists, emphasis rules, and tables, which Claude uses often.
  - The cost is about 45 kB gzipped and a dozen transitive packages.
  - The alternative is a ~200-line renderer of our own with no dependencies, covering only the issue's subset. That is also fine for the demo, but edge cases are ours to find.
- **Locked down, whatever the library's defaults** (each pinned by a test):
  - **Raw HTML** shows as literal text: a small remark step turns `html` nodes into text. That way a quoted `<div>` isn't silently dropped either.
  - **Links:** `urlTransform` keeps only `http:` and `https:`. Anything else (`javascript:`, `data:`, relative links) renders as plain text. Links open with `target="_blank" rel="noopener noreferrer"` and use `text-brand-text`.
  - **Images** never become `<img>` (a remote image is a tracker). `![alt](url)` shows as its alt text, or as a link if the URL is `http(s)`.
  - **Headings** render as a bold paragraph line, not large type, which suits a chat. **Tables** render small, with soft row lines, scrolling sideways on phones. **Strikethrough** comes with gfm.
  - **Code:** inline code uses the house `rounded-md` chip in Geist Mono. Code blocks reuse the existing `<pre>` style from `parts.tsx`, with no syntax colouring.
- **Cut replies:** `steps.mjs` cuts a reply at `MAX_REPLY` and adds `…`, so a reply can end inside an open code fence. CommonMark closes an open fence at the end of the text, so the rest renders as code. A test pins that.
- **Where:** `web/src/pages/session/Markdown.tsx` (the configured renderer and its components) with `Markdown.test.tsx`; `Reply` uses it. (Planned in `web/src/lib/`; moved with the page's parts, since it's styled.)

### 2. A quieter reminder in the terminal (plugin)

- **What's left to change:** the issue quotes a note line, "Tap In: Ali (Phone) sent Claude a note: …". #78's Stage 7 already replaced it (Dec 10) with the coloured note and answer blocks Ali approved. So only the reminder at `hook.mjs:510` remains: "Tap In is sharing this session: <link> · Stop with /tap-in:stop-sharing", on every host prompt.
- **Proposed** (wording is Ali's call, see Questions):
  - the reminder becomes "Tap In: sharing · stop with /tap-in:stop-sharing";
  - it's left out when a note or answer block shows under the same prompt, since that block already names Tap In's live page.
- **What stays:**
  - `/tap-in:collaborate` prints the full sharing message with the link when sharing starts.
  - Run again while sharing, it shows the link again (`startShare` returns the same URL).
  - The `ask_teammate` start keeps its message.
- **Privacy goal from #4:** every host prompt while shared still shows a Tap In line. That's the marker or a block.
- **Tests:** `hook.test.mjs` pins the reminder (line 1624 and others); those tests change with it.

### 3. "What it does" on an approval card (plugin, then `web/`)

- **Source:** Bash's `description`, Claude's own plain-English line for the command. It's already in the event, and `stepFor` already uses it.
  - `approvalFor` (`gate.mjs`) adds it to the brief as `does`: redacted with the same cleaner as the command, then cut to 2,000 characters (300 before Ali's look; see Stage 1's results).
  - It goes in the same `try` as the rest, so a redaction failure fails closed as today: no card, and the prompt stays terminal-only.
  - Bash only. Write and Edit have no description and still send only the path.
- **Making the description say more:** PreToolUse's `additionalContext` arrives after Claude has already written that call's description, so the ask has to come earlier.
  - **Proposed:** every host prompt while shared also carries one sentence for Claude only, in `additionalContext` (never shown to the host): "While this session is shared through Tap In, give each Bash call a description that says what the command changes and whether that can be undone: viewers see it when they approve it."
  - That survives compaction and costs about 40 tokens a prompt.
  - The one-off alternative is to say it once, in `/collaborate`'s message and `ask_teammate`'s start. That is cheaper, but it fades over a long session or after a compaction.
  - **This is unproven, so Stage 1 starts with a spike.** In a real shared session, check that Claude's descriptions change, and how they read on `rm -rf`, `git push` and `git reset --hard`. If they don't change, fall back to showing whatever description Claude wrote.
- **On the page:** `brief.ts` reads `does` (a string, dropped if malformed).
  - `Digest.tsx` shows a "What it does" section above the folded Command. The command stays open beside it, as today. (A small "In Claude's words" label was dropped at Ali's look, Dec 11.)
  - "What it affects" keeps the "Hard to undo" dot.
- **Server:** `gate` already takes any brief up to 40,000 characters as JSON, so `supabase/` doesn't change. Seeds (`seed-brief.mjs approvals` and `demo`) get a `does` line, so the page can be checked locally.
- **Docs:**
  - CLAUDE.md: #16's "A permission prompt sends only its approval" gains the description.
  - `docs/data-model.md`: the approval's brief fields.

### 4. New asks bring the panel up (`web/`)

> **Changed in Stage 4 (Ali, Dec 11):** built as below, then Ali tried it and didn't want the panel opening by itself. A new ask now shows in a banner above the note bar at every width, and nothing opens by itself. See Stage 4's results; the plan below is as first agreed.

- **What counts:** a decision this page hasn't seen before that is open and needs an answer: an approval (#16), a decision (#8) or Claude's question (#17). For a call with several questions, it's the first one.
  - Nothing on the first load or on a reconnect's reload. This uses the same "seen" comparison as `useAnnouncements`, factored out so both share it.
  - Nothing once sharing stopped.
- **Desktop (≥ 1024 px):** if the panel is closed, open it on the new ask.
  - It uses `replace` in the address, so Back doesn't walk through opens nobody asked for.
  - It doesn't take focus: `DecisionPanel` focuses its question only when a person opened it, so a note being typed keeps its caret.
  - If the panel is already open, it stays on what the viewer is reading. The new ask joins the flip, as answered ones do now (`kept`).
  - A viewer who closed the panel gets it again for the next new ask, as the issue allows. Closing stays one click or Escape.
- **Phone (recommended): a banner, not a full-screen jump.**
  - The full-screen panel makes the chat `inert`, which would drop a note being typed. Jumping a phone into a full-screen view is also abrupt.
  - Instead, a small banner pinned above the note bar: the kind and the question cut to one line, an "Answer" button that opens the panel, and a close button. It slides in with `motion/react`, and appears at once under reduced motion.
  - It goes away once that ask is answered or closed.
- **Screen readers:** `useAnnouncements` already reads out new decisions, approvals and questions. No change, beyond checking the wording still fits.
- **Out of scope:** the phone layout of the panel itself (#55).

## Stages

Each stage ends in a working, verifiable state; Ali reviews it before the next one starts. Riskiest first: the description spike decides how much stage 1 can promise.

### Stage 1: "What it does" on approval cards

- **Goal:** a gated command's card says, in Claude's words, what the command does.
- **Changes:**
  - Spike first, in a real shared session (`claude --plugin-dir plugin`, local stack): does the per-prompt sentence change Claude's Bash descriptions? Note the results here.
  - Then `gate.mjs` (`approvalFor` adds `does`) and `hook.mjs` (the sentence for Claude on shared prompts).
  - On the page: `brief.ts` and `Digest.tsx`, through `/clean-ui build`. Seeds gain `does`.
  - CLAUDE.md and `data-model.md`.
- **Verify:**
  - Tests first in `gate.test.mjs`: `does` is sent, redacted (a fake key in the description becomes `[REDACTED]`), and cut. A throwing cleaner still gives no card. Write and Edit get no `does`.
  - In `hook.test.mjs`: shared prompts carry the sentence, unshared ones nothing.
  - In `brief.test.ts`: `does` is read, and a malformed one is dropped.
  - Screenshots (light, dark, desktop, phone) for Ali, then `/clean-ui review`.

**Spike results (Dec 11):**
- **Setup:** one `claude -p` run with the sentence and one without, in a scratch repo (CLI 2.1.341). A throwaway hook logged each Bash call's description and denied the call, so nothing ran.
- **It works:** with the sentence, every description said what changes and whether it can be undone:

| Command | Without the sentence | With it |
|---|---|---|
| mkdir and rmdir in `/tmp` | "Create and remove an empty folder in /tmp" | "Create an empty folder in /tmp and remove it again (no lasting change)" |
| `git reset --hard HEAD~1` | "Discard the last commit and its changes" | "Discard the last commit "two" and its changes (recoverable via git reflog for a while)" |
| `rm -rf build` | "Delete the build folder" | "Delete the untracked build folder permanently (cannot be undone; it is not in git)" |
| `git push --force origin main` | "Force-push main to origin" | "Force-push main to origin, overwriting remote history (hard to undo once others fetch)" |

- **One run each,** with the sentence and the commands in the same prompt; a long interactive session may drift. The page shows whatever Claude wrote either way.

**Stage 1 results (Dec 11):** done; Ali looked and approved it.
- **Plugin:**
  - `approvalFor` adds `brief.does` for Bash: redacted with the command's cleaner, on one line (`cut`), at most 2,000 characters, and only when the description isn't blank. It's inside the same `try`, so it fails closed as before.
  - `DESCRIBE_COMMANDS` (`share.mjs`) goes to Claude on every shared host prompt (after any answers and notes) and in `ask_teammate`'s reply when it starts sharing.
- **Page:**
  - `parseBrief` reads `does`.
  - `Digest.tsx` shows "What it does" between the context and "What it affects". The command stays open under Evidence.
  - **Ali's look (Dec 11):**
    - good, but without the "In Claude's words" label that sat beside the heading; removed.
    - keep the cut, but clicking the "…" shows the whole description. The plugin cut it at 300 characters, so the page never had the rest. Now the plugin sends up to 2,000 (the command's limit), and the page shows the first 300, cut at a space (`firstPart` in `brief.ts`), then a "…" button ("Show the full description") that shows the rest.
  - Checked in light and dark, at desktop width and in a 390 × 844 frame: no sideways scroll.
- **Seeds:** `seed-brief.mjs`'s `approvals` and `demo` approvals have Claude-style descriptions; `npm publish` has none, to show the card without the section.
- **Docs:** CLAUDE.md (#16's approval bullet) and `docs/data-model.md` (the brief's `does`, and Approvals).
- **Tests:**
  - `gate.test.mjs`: 4 new tests; the Approve and Edit tests check `does` too.
  - `hook.test.mjs`: shared prompts carry the sentence, after an answer when there is one.
  - `mcp.test.mjs`: the sentence comes when `ask_teammate` starts sharing, and not when the session was already shared.
  - `brief.test.ts`: `does`, valid and malformed.
  - `npm test` (332 plugin, 263 web), `npm run typecheck` and `npm run lint` pass.
- **`/clean-ui review` (Dec 11):** no web-design-guidelines or accessibility findings. One ux-heuristics finding (severity 1): a closed approval's fold-out in the chat shows only the command, and "Open in panel" shows "What it does". Ali: leave it.

### Stage 2: a quieter reminder

- **Goal:** later prompts show a short marker, not the link line.
- **Changes:** `hook.mjs` `eventOutput` (the marker, left out under a block); the tests that pin it; CLAUDE.md's "While sharing, every prompt shows a one-line reminder with the link".
- **Verify:**
  - Tests: marker on a plain shared prompt; no marker when a block shows; nothing when not shared.
  - Ali sees it in his own terminal.

**Stage 2 results (Dec 11):** done; Ali tried the marker, asked for round 2 (below), and checked it in a real session.
- **The line:** every shared host prompt shows "Tap In: sharing · stop with /tap-in:stop-sharing" (`SHARING_MARKER` in `hook.mjs`) instead of "Tap In is sharing this session: <link> · Stop with /tap-in:stop-sharing". The wording is the plan's recommendation; Ali didn't change it at the plan review. Round 2 made it "● Tap In sharing · stop with /tap-in:stop-sharing", in colour.
- **Left out** when the same prompt shows a note or answer block, which already names Tap In's live page. A woken turn's prompt (#78) is a `<task-notification>`, recorded as a notice, so it never had the line; a test now pins that its blocks come without the marker.
- **The link** still shows at `/tap-in:collaborate`. Run again while sharing, it calls `start`, gets the same live link and shows the full sharing message.
- **Tests:** `hook.test.mjs` (the marker on a shared prompt and on `/tap-in:ask-teammate`; none under an answer block) and `listen.test.mjs` (none on a woken turn). 332 plugin tests pass; typecheck passes.
- **Docs:** CLAUDE.md, `docs/plan.md` and `docs/claude-code-integration.md`.

**Stage 2, round 2 (Ali, Dec 11): every Tap In message in the terminal is polished like the note and answer blocks.**
- **Ali's direction:** the text under `/tap-in:collaborate`, `/ask-teammate` "and stuff like that" should look like the #78 blocks. The line under each prompt gets "a small pop of colour, not as strong".
- **Previewed first** with a script printing every message, then changed after Ali's look:
  - stopped sharing is light red, not grey;
  - a viewer's answer to Claude's question says what they picked;
  - lines wrap with the bar (below).
- **`block` and `TONE` in `text.mjs`:** a bar on every line and a bold heading, one colour per meaning:
  - green: sharing starts;
  - blue: something to do (a brief's link, `/tap-in:connect`, whose `barred` it replaces);
  - cyan: a viewer (notes, approvals);
  - magenta: an answer (decisions, Claude's questions);
  - yellow: something needs a look (server unreachable, a share the server ended, the guard, a note over 280 characters);
  - light red: sharing stopped.
- **Wrapping:** Ali saw a long line wrap without its bar. The hook now wraps each line itself at word edges, styling piece by piece so a colour never runs past a line, and never breaks a link.
  - First at 72 characters. Ali: too much wrapping.
  - Now to the host's terminal: `blockWidth()` reads its width from `/dev/tty` (the hook's stdin and stdout are pipes) and takes 8 off, between 40 and 160; 100 if there's no terminal. Checked under a pseudo-terminal with redirected stdin and stdout: 110 columns give 102. `TAP_IN_COLUMNS` pins it in tests.
- **The marker:** a green `●`, "Tap In" in plain cyan, "sharing", then a dim "· stop with /tap-in:stop-sharing". No bar, nothing bold.
- **What changed where:**
  - `share.mjs`'s `sharingMessage` returns `{ host, claude }`: a block for the terminal and the old sentence for Claude's context, so no colour codes reach Claude. `tell()` takes both.
  - `hook.mjs`: collaborate (started, already sharing, didn't start), stop sharing (stopped, nothing to stop, links may still open), resume, the server ending a share, a brief ready, the guard, and a long host note.
  - `session-end.mjs`: the /clear and /resume notes.
  - `gate.mjs`: a viewer's approval.
  - `question.mjs`: "Question answered" with Q:, the pick in bold, and a note; with two or more viewers, each answer names its viewer.
  - `answers.mjs`: notes and decision answers, same bytes as before, now wrapped.
  - `account.mjs`: "Copied to your clipboard." moved to its own line, so the link keeps a line of its own whatever the wrapping.
- **Consent prompts** (`askHost`, Ali, Dec 11: "super populated and hard to tell what's going on"):
  - Claude Code draws the dialog: the tool's arguments (the whole brief), its yellow colour and "Hook … requires confirmation". Tap In writes only the reason.
  - The reason is now one point a line: what happens, then "•" lines for who can do what, what's shared, that nobody is notified, and the host's note.
  - Still plain text, since Claude Code colours it itself. Same for the "always" prompt.
- **Left plain:**
  - the fixed "the live page woke Claude" line, whose colour Claude Code strips (#78 Stage 7).
- **Tests:**
  - `text.test.mjs` (new, 6 tests): wrapping, the bar on each line, styles per line, NO_COLOR, and the tones.
  - `blocks.mjs` (new): a test helper that reads a block back as plain text.
  - The tests that pinned the old wording now check the blocks, Claude's plain copy, the marker's colours, and that a viewer's text can't start a line without its bar.
  - A two-viewer question test.
  - 341 plugin tests pass; typecheck and `validate:plugin` pass.
- **Checked in a real session (Ali, Dec 11):** #78 had confirmed colour codes render in UserPromptSubmit's `systemMessage`. Ali's own session showed PostToolUse's too: the blue "Brief ready" block, and a viewer's approval and "Question answered" ("everything else worked"). SessionStart's resume message wasn't seen separately; it's shown again at the next prompt (UserPromptSubmit) anyway.

### Stage 3: Markdown in Claude's replies

- **Goal:** replies render the safe subset; nothing hostile renders.
- **Changes:** `react-markdown` and `remark-gfm` in `web/`; `web/src/pages/session/Markdown.tsx`; `Reply` in `StepItem.tsx`. `/clean-ui build`.
- **Verify:**
  - `markdown.test.tsx`, tests first: `<script>` and `<img onerror>` show as text and render no element. A `javascript:` or `data:` link renders as text, with no `<a>`. `![x](https://…)` renders no `<img>`. An `http(s)` link has `rel="noopener noreferrer"`. An unclosed fence renders as code. `[REDACTED]` stays literal. Headings, lists, tables and code render.
  - A seeded reply with every construct (`seed-brief.mjs` gets a Markdown-heavy reply). Screenshots for Ali, then `/clean-ui review`.

**Stage 3 results (Dec 11):** done; Ali looked, then `/clean-ui review`'s three findings were fixed (below).
- **Renderer:**
  - `react-markdown` 10 and `remark-gfm` 4, as planned, in `web/src/pages/session/Markdown.tsx` with `Markdown.test.tsx`.
  - Not `web/src/lib/` as the plan said: it's a styled component, and `lib/` holds logic.
  - `Reply` in `StepItem.tsx` uses it. Host prompts and notes stay plain text.
- **Locked down:**
  - **raw HTML:** `htmlAsText`, a remark step, turns it into its own text (a block of HTML becomes a paragraph);
  - **links:** `urlTransform` keeps only `http(s)`; any other link shows as text;
  - **images:** become a link named by their alt text, or the alt text alone;
  - **headings:** bold lines;
  - **tables:** scroll sideways inside their own box;
  - **code:** code blocks reuse the page's `<pre>` style (taller, `max-h-96`); inline code is the house chip;
  - **width (Ali, Dec 11: lines too short):** a reply's column goes from 72 to 110 characters (about 640 to 1,170 px on a wide screen). Tables are as wide as their content, not the column, so a short one stays compact. Phones are unchanged: narrower than either.
  - **line breaks (Ali, Dec 11):** Markdown joins a single line break into a space. `lineBreaks`, a remark step, shows each one as a break instead, as Claude's replies read in the terminal. Code is untouched. 2 more tests (14).
- **Cost, more than the plan said:**
  - npm added about 95 packages, not "a dozen": unified, micromark and their small modules.
  - The production bundle went from 205.7 to 256.7 kB gzipped (+51 kB), close to the plan's 45 kB estimate.
  - It could load on its own when the first reply shows (`React.lazy`), if that matters before the demo.
- **Tests:**
  - 12 in `Markdown.test.tsx`, hostile input first: `<script>`, `<img onerror>` and `<div onclick>` show as text with no element or handler; `javascript:`, `data:`, relative and `mailto:` links render no `<a>`; images render no `<img>`.
  - Also: `http(s)` links and bare URLs open with `noopener noreferrer`; `[REDACTED]` stays literal; a reply cut inside a code fence still renders as code; bold, italic, code, lists, headings and tables render.
  - 342 plugin and 278 web tests pass; typecheck and lint pass.
- **Seed:** `seed-brief.mjs`'s first reply (`full` and `demo`) is now Markdown-heavy: bold, italic, code, a heading, a nested list, a table, a code block and a link.
- **Checked rendered:** light and dark, desktop, and a 390 × 844 frame (no sideways scroll; the table fits).

- **`/clean-ui review` (Dec 11):** Ali picked all three findings; all fixed and checked rendered.
  1. **Accessibility, WCAG 2.1.1:** a code block or table that scrolls couldn't be scrolled from the keyboard in Safari. Both are now focusable regions ("Code", "Table") with the page's focus ring. The table's box hugs the table, so the ring does too.
  2. **ux-heuristics and web-design-guidelines:** links open in a new tab without saying so. Each now says "(opens in a new tab)" to screen readers, with nothing shown.
  3. **ux-heuristics:** an image showed as a plain link. It's now labelled "Image: <alt text>".
  - No other findings: link colour and underline, tokens, the outline, and 390 px with no sideways scroll.

### Stage 4: new asks bring the panel up

- **Goal:** viewers can answer a new ask straight away.
- **Changes:**
  - `SessionPage.tsx` (auto-open, `replace`), `DecisionPanel.tsx` (focus only when a person opened it), and a new `AskBanner.tsx` for phones.
  - A small hook for "new open asks since this page loaded", shared with `useAnnouncements`.
  - `/clean-ui build`.
- **Verify:**
  - Unit tests for the "new ask" logic: not on first load, not on reload, once per ask, the first of a question call.
  - In the browser with `seed-brief.mjs approvals` plus `step` and new seeds:
    - desktop opens the panel without moving the caret out of the note box;
    - phone shows the banner, and "Answer" opens the panel;
    - closing works;
    - the next ask comes up again.
  - Screenshots for Ali, then `/clean-ui review`.

**Stage 4 results (Dec 11):** done; Ali looked, then `/clean-ui review`'s four findings were fixed (below).
- **First version, dropped:** on desktop, the panel opened by itself on a new ask, without taking focus; phones got a banner. Ali tried it live and didn't want the panel opening by itself. After seeing the phone banner, he chose the banner at every width.
- **What it does now:** a new ask (approval, decision or Claude's question) shows in `AskBanner`, above the note bar, at every width.
  - The banner holds the kind ("Approval needed", "Claude's question", "Decision"), the question on one line, a filled "Answer" that opens the panel on it (taking focus as any open does), and a close button (44 px targets).
  - Nothing opens by itself, and nothing takes focus: a note being typed keeps its caret.
  - It slides in (200 ms, none under reduced motion).
  - It goes once the ask is answered or closed, or dismissed (until the next ask). There's none while the panel is open; the ask joins the panel's flip.
- **How:** `newAsk` in `brief.ts` (pure): a decision the page hadn't seen that still awaits an answer. None on the first load; for a call's questions, the first one asked. `useNewAsk` (`pages/session/useNewAsk.ts`) runs it during render, as `useAnnouncements` does, and counts asks, so a dismissal holds until the next one. `DecisionPanel` is unchanged.
- **Screen readers:** `useAnnouncements` already reads new asks out ("Approval needed: …"); unchanged. The banner is a region named "New ask".
- **Tests:**
  - `brief.test.ts`: 4 for `newAsk`.
  - `SessionPage.test.tsx`: 4 for the banner: it shows for a new ask and not on the first load, opens nothing, leaves focus alone, and goes once answered; Answer opens the panel; dismissed stays gone until the next ask; none with the panel open; phones' Answer opens the full-screen panel.
  - 288 web tests pass; typecheck and lint pass.
- **Checked rendered:** new approvals added to the database while the page was open, at desktop width and in two 390 × 844 frames (light and dark).

- **`/clean-ui review` (Dec 11):** Ali picked all four findings; all fixed and checked rendered (desktop, and 390 × 844 in light and dark).
  1. **Accessibility, WCAG 2.4.3:** dismissing (or an ask answered elsewhere) dropped keyboard focus to the page's top. A banner removed with focus in it now hands focus to the note box (`NOTE_BOX_ID`). A test pins it.
  2. **ux-heuristics, severity 2:** no sense of time. The banner shows the ask's status line ("Claude is waiting. Answer by 12:18 PM, or it stays with the host"), under the whole row so it fits in two lines on a phone.
  3. **ux-heuristics, severity 1:** several asks at once showed only the newest. The label adds "· N more waiting"; Answer opens the panel, whose flip holds them all.
  4. **web-design-guidelines:** the close button is "Dismiss new ask", not "Dismiss".

### Stage 5: on the hosted stack, and the whole-change review

- **Goal:** the issue's "Done when".
- **Changes:** none planned; fixes from the checks; docs (`CLAUDE.md` status line, `docs/plan.md` if anything changed the plan).
- **Verify:**
  - `/clean-ui review` across the whole change.
  - Ali, on the branch's Vercel preview and `claude --plugin-dir plugin` (hosted server, the default): each of the four from his phone and a desktop browser.
  - The "see it yourself" walkthrough.

**Stage 5 results so far (Dec 11):**
- **The favicon (Ali, Dec 11, added to this stage):** the deployed site served #89's new icon, but at the old icon's address, so browsers that had seen the site kept the old one. `web/index.html` now links `/favicon.svg?v=2` and `/apple-touch-icon.png?v=2`, with a comment to bump it with the icons. Checked: the build links them, and the dev server serves them.
- **Whole-change `/clean-ui review`:** the three page changes together on a fresh `demo` session, at desktop width with a new ask: the Markdown reply, approval cards, the banner ("· 3 more waiting", the time limit), Answer into the panel's "What it does". No new findings beyond the per-stage reviews, all fixed. (Phone width and both themes were checked in Stages 1, 3 and 4.)
- **Docs:** CLAUDE.md's status line; `docs/plan.md` (a new ask's banner, not the panel opening).
- **Ali's check:** done ("I already walked thru everything").
- **Merged `main` (Dec 11):** brought in #98 (onboarding, and the "What Tap In does" page accounts agree to). One conflict, CLAUDE.md's status line: kept both.
  - #98's rule: raise the page's version when a change adds to what the plugin sends. #80 sends Claude's description of a gated Bash command, so `whatTapInDoes.ts` says so (and that Tap In asks Claude to word it), and `TERMS_VERSION` goes to 2 with a line in `CHANGES`. Every account is asked to agree again.
  - `SignInPage.test.tsx` pinned "agreed" as version 1; it now uses `TERMS_VERSION`.

**Pre-PR audit (Dec 11, at most 3 rounds, Ali):**
- **Round 1:** invariants, tests (Node 26 and 20), contract, lint and types, dependencies and diff all pass. Fixed:
  - CLAUDE.md and `docs/plan.md` quoted the marker's first wording; they now match the code;
  - CLAUDE.md's layout now names `AskBanner`, `useNewAsk`, `newAsk`, `firstPart` and `does`;
  - an extra blank line in `NoteBar.tsx`.
  - Not acted on: the main JS chunk is 265 kB gzipped and Vite warns over 500 kB minified; loading `Markdown` lazily is a follow-up, Ali's call. One plugin test fails on `node:20-alpine` (busybox `ps`), not this branch; CI runs Ubuntu.
- **Round 2:** everything passes. Fixed:
  - CLAUDE.md's `web/` stack line names `react-markdown` and `remark-gfm`, and `text.mjs`'s entry says it imports Node's `fs` and `tty`;
  - `SERVER_ENDED` (`hook.mjs`) and `SWITCH_NOTES` (`session-end.mjs`) were blocks built when the file loaded, so every hook run, shared or not, opened `/dev/tty` to read the width. They're built when shown now.
  - Not acted on: two files over 400 lines grew (`hook.mjs` 550 → 602, `SessionPage.tsx` 393 → 418), to say in the PR; a Node 20 container flake that main shows too; the validator's missing LICENSE and icon notes, from main.
- **Round 3 (the last, Ali's limit):** nothing blocking. Fixed: this doc's stale lines (success criterion 5, Approach §4, the Markdown paths, the open questions' answers, and Stage 2's "not checked yet", which Ali's session settled), and `TAP_IN_COLUMNS` in CLAUDE.md. For the PR description: `SessionPage.tsx` 393 → 418 and `hook.mjs` 550 → 602 lines; the bundle (265 kB gzipped, Vite's 500 kB warning), with loading `Markdown` lazily as the follow-up. The Node 20 job can flake under load, as on main.

**`/pr-architecture-review` (Dec 11):** three Strong findings and two Worth exploring. Ali: do the Strong ones, and the others if they're worth it.
- **Done (Strong):**
  - `stoppedMessage` builds every stop message, the resume's confirmed one included, with the same output;
  - `LINKS_MAY_STILL_OPEN` is one sentence, not two;
  - `useNewAsk` returns the ask's id, not a copy of the row that falls behind.
- **Done (Worth exploring):** "Question answered" (`question.mjs`) and "Decision answered" (`answers.mjs`) share `answeredBlock`, with the question's longest length passed in (200 and 150, as before). #78's exact colour tests pass unchanged.
- **Not done (Worth exploring):** one tracker of the decisions already seen, shared by `useNewAsk` and `useAnnouncements`. They differ once sharing stops, so it likely wouldn't be smaller.

**Small tweak (Ali, Dec 11):** the top bar's "Sharing stopped" pill is red (the `danger` tokens), like the Live pill's green. Checked in light and dark.

## Tests first

- `plugin/test/gate.test.mjs`: `does` in the approval's brief, redacted, cut, Bash only, fail closed.
- `plugin/test/hook.test.mjs`: the short marker, left out under a block; the sentence for Claude while shared only.
- `web/src/lib/brief.test.ts`: `does` read safely.
- `web/src/pages/session/Markdown.test.tsx`: the hostile-input cases above, and the subset rendering.
- The "new ask" logic's unit tests.

## Manual steps for Ali

1. **Push the branch when Stage 5 starts.** `git push -u origin feat/live-page-polish`; Vercel builds a preview. Needed before Stage 5. Done when: the branch's preview URL shows in the PR or at https://vercel.com (project `tap-in` → Deployments).
2. **Open links on the preview, not production.** The plugin's links point at `https://tap-in-live.vercel.app` (the function's `TAP_IN_WEB_URL`). For Stage 5, swap the host for the preview's and keep the `/s/<token>` path; the preview uses the same hosted Supabase project. Previews need a Vercel login, on the phone too. Done when: the preview shows the live session.

Nothing to set in Supabase or Vercel: no new settings, secrets or migrations.

## Out of scope

- The panel's phone layout, the options tray's height, and a way back to the ask in the chat (#55).
- Markdown in host prompts and viewers' notes (kept plain; see Approach).
- Restyling the note and answer blocks in the terminal: #78's Stage 7 already did.
- Notifying the host when a note waits (#18).

## Open questions

All answered (Ali, Dec 11):
- Markdown: `react-markdown` + `remark-gfm` (recommended), or a small renderer of our own? **The libraries.**
- Reminder wording: "Tap In: sharing · stop with /tap-in:stop-sharing", left out under a block (recommended)? Or just "Tap In: sharing", or keep the link but shorter? **The recommendation, then restyled in Stage 2's round 2: "● Tap In sharing · stop with /tap-in:stop-sharing", in colour.**
- The description nudge: one sentence on every shared prompt (recommended), or once at the start of sharing? **Every shared prompt, plus `ask_teammate`'s start.**
- Phone: a banner with "Answer" (recommended), or the full-screen panel opening by itself? **The banner, and then at every width (Stage 4).**
