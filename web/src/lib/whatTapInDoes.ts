// "What Tap In does" (#98): the Agree page's one source. The public page
// (/what-tap-in-does), the Agree step on /welcome and the account page all
// show these sections, and an account agrees to TERMS_VERSION
// (agree_to_terms). Plan: docs/plans/2026-12-11-98-onboarding.md.
//
// Keep it true. Update this file whenever a hook, tool, setting, local file
// or "what's sent" rule changes (CLAUDE.md). whatTapInDoes.test.ts reads the
// plugin and fails when it has a hook event, setting, tool, command or local
// file that PINNED doesn't list, or that the text doesn't name.
//
// Raise TERMS_VERSION, and say what changed in CHANGES, when a change adds to
// what the plugin does or sends: every account is then asked to agree again.
// Rewording alone doesn't need it.
//
// Text is plain: `backticks` mark code, rendered as text, never HTML.

/** The version of this page an account agrees to. */
export const TERMS_VERSION = 8

/** Has an account that agreed to `version` (null: never; undefined: not loaded) agreed to this page? */
export const isCurrent = (version: number | null | undefined): boolean =>
  version !== null && version !== undefined && version >= TERMS_VERSION

/** What changed in each version, for an account that agreed to an older one. */
export const CHANGES: Record<number, string[]> = {
  1: ['The first version.'],
  // #80: a gated Bash command's approval also sends Claude's description of it.
  2: ['A permission prompt for a Bash command now also sends Claude’s own description of what the command does, and while you share, Tap In asks Claude to make that description say what it changes and whether it can be undone.'],
  // #84: sending to a teammate or a team, roles, email invites.
  3: [
    'Sending to a teammate or a whole team: `/tap-in:collaborate <who>` and `/tap-in:ask-teammate <who>`, by name, role or team, look up your teammates and teams first, sending your device key, before anything is shared.',
    'When several match, Claude asks you which one, in the terminal only; their names and roles are in that question.',
    'A session or brief you send this way shows on that teammate’s (or the team’s) Tap In page, and the brief says it was sent.',
    'Teams: members have roles, and can be invited by email.',
    'Teams: your teammates see your account’s name.',
  ],
  // #100: file changes, sent while shared, for the live page's file panel.
  4: [
    'While you share, the files Claude writes or edits in your project are sent: each change and the whole file after it, redacted, so viewers can open them. Secret-named files, gitignored files and files outside the project never are. Turn it off with `share_files`.',
    'A decision brief also sends the current text of up to 5 project files it says it affects, with the same rules.',
    'The text of those files is deleted from Tap In’s server when sharing stops.',
    'A new tool, `set_context`: Claude keeps the task’s goal, the decisions so far and the constraints, on your laptop, and while you share they go with its questions and with briefs that have none of their own.',
    'A brief can say what saying yes does, and whether it can be undone.',
  ],
  // #105: a "why" beside "What it does".
  5: ['A permission prompt for a Bash command now also sends why Claude runs it: while you share, Tap In asks Claude to end its description of the command with why, and the page shows that part apart.'],
  // #71: share_with, `anyone`, sessions only their recipients open, no roles.
  6: [
    'A new tool, `share_with`: when you ask Claude to let someone else into a session you’re sharing (“let Noor see this too”, “open this for anyone”), Tap In asks you first, every time, in your terminal only, then sends it to them. It looks up your teammates and teams with your device key, as `/tap-in:collaborate <who>` does.',
    '`/tap-in:collaborate anyone` opens a session you’re sharing to anyone with its link.',
    'A session you send to a team or to people by name opens only for them and you. Sending it again adds people.',
    '`<who>` is now a teammate’s name or a team’s name, never a role.',
  ],
  // #117: Claude Code settings on the Settings page, sent to the plugin with `start`.
  7: [
    'Your Settings page (it was your account page) has Claude Code settings: don’t send file contents, notes wait for your next prompt, ask before every brief, and commands that always ask you first. When a linked Claude Code starts sharing, Tap In’s server sends it these, and it keeps them with that share on your laptop. They can only make Tap In stricter than its own settings under `/plugin`, never looser.',
    'A new last section, “What Tap In doesn’t do”, answers the usual worries about privacy and safety.',
  ],
  // #127: more links on the clipboard, and auto-update turned on for Tap In's own plugin source.
  8: [
    'Tap In now also puts `/tap-in:collaborate`’s link and a decision brief’s link on your clipboard, ready to pass on, as it already did for `/tap-in:connect`’s. Never in headless runs; turn it off with `copy_links`.',
    'The first time Claude Code starts with this version, Tap In turns on auto-update for its own plugin source in Claude Code’s settings, once, unless you already chose, and says so. Turn it off under `/plugin`, Marketplaces, `tap-in`.',
  ],
}

/** A line, or a line with its own list under it. */
export type Item = string | { text: string; items: string[] }

export interface Section {
  id: string
  title: string
  /** One plain sentence, shown before the section folds open. */
  summary: string
  items: Item[]
  /** Read this one carefully: shown open, and marked. */
  important?: boolean
}

export const SECTIONS: Section[] = [
  {
    id: 'always',
    title: 'Always, in every Claude Code session',
    summary: 'A small local script runs on Claude Code’s events, and the plugin keeps itself up to date. Nothing leaves your laptop until you share.',
    items: [
      'Hooks: a small local Node script runs on Claude Code’s events: when a session starts or ends, each prompt you type, before and after each tool call, a tool call that fails, permission prompts, and when Claude finishes a turn.',
      'While you share, a hook can hand what it sends to a short-lived background copy of the same script, so Claude doesn’t wait for it: it sends only what the hook would have sent, then exits.',
      {
        text: 'Nothing leaves your laptop until you share, with three exceptions:',
        items: [
          '`/tap-in:connect` sends a device key, your platform (`macos`, `linux` or `windows`) and, if you typed one, a code from the web;',
          'once your Claude Code is linked, typing `/tap-in:collaborate` or `/tap-in:ask-teammate` with words after it sends the device key to look up your teammates’ names, so the first words can be matched to one of them on your laptop. Nothing you typed is sent for it;',
          'when a shared session ends, or is resumed, its id is sent to stop the share.',
        ],
      },
      'The guard: it blocks Claude’s tool calls that name Tap In’s local folder or its server, in every project. For example, a `curl` to the server or an `ls` of the folder is denied, with a line telling you why. It reads Bash commands, file paths and web addresses, so it’s best effort: starting and stopping sharing don’t depend on it.',
      {
        text: 'Local files in `~/.claude/tap-in/`, each readable only by you:',
        items: [
          '`sharing/`: which sessions are shared, with the Claude Code settings from your Settings page while one is;',
          '`calls/`, `prompts/` and `questions/`: short-lived notes for each brief Claude writes, each permission prompt and each question;',
          '`commands/`: your `/tap-in:ask-teammate` words, and the teammate you named, until that turn ends;',
          '`notices/`: one-time messages for you;',
          '`listeners/`: the background listener’s lock;',
          '`wakes/`: after the live page wakes Claude, who sent what (their notes included), until your next prompt;',
          '`settings.json`: whether you’re asked before every brief;',
          '`context/`: the goal, decisions and constraints Claude keeps with `set_context`, for a day;',
          '`device.json`: the device key, once you connect an account.',
        ],
      },
      'The links you pass on go on your clipboard, ready to paste: `/tap-in:collaborate`’s session link, a decision brief’s link (not one Tap In sent to the teammate you named), and `/tap-in:connect`’s link. It uses `pbcopy`, `wl-copy`, `xclip`, `xsel` or `clip`, whichever your computer has, never in headless runs (`-p`, the SDKs), and says so each time. `copy_links` set to `off` turns it off. It never reads your clipboard.',
      'Updates: the first time you start Claude Code with it (not a `-p` run), Tap In turns on auto-update for its own plugin source (`autoUpdate` on the `tap-in` entry under `extraKnownMarketplaces` in Claude Code’s `settings.json`), once, only if you never set it, and tells you. Claude Code then fetches new versions itself. It changes no other setting, and never turns it back on once you turn it off.',
      'Commands it adds: `/tap-in:collaborate`, `/tap-in:stop-sharing`, `/tap-in:ask-teammate` and `/tap-in:connect`. They work only when you type them: Claude can’t run them.',
      {
        text: 'Sending to a teammate or a whole team, with `/tap-in:collaborate <who>` or `/tap-in:ask-teammate <who>`, where <who> is a teammate’s name or a team’s name (never a role):',
        items: [
          'only what you type there counts, never Claude’s or a viewer’s words;',
          'when a brief sent this way asks you first (it starts sharing, or you chose to be asked before every brief), the prompt names the teammate or team;',
          'when more than one matches, Claude asks you which one with a multiple-choice question that stays in your terminal: viewers never see it, and only your answer there picks. The matches’ names and roles are in Claude’s question.',
        ],
      },
      {
        text: 'Tools Claude gets:',
        items: [
          '`ask_teammate` writes a decision brief. Claude can call it on its own. If the session isn’t shared yet, you’re asked first, even in auto mode. Once it’s shared, Claude writes briefs without asking, unless you’ve asked to be asked every time.',
          '`set_ask_prompt` chooses when you’re asked before a brief. Claude can make it ask more on its own; asking less needs your OK.',
          '`set_context` keeps the task’s goal, the decisions so far and the constraints, on your laptop, so viewers see them with Claude’s questions and briefs. While you share, Tap In asks Claude to update it just before it asks you a question or writes a brief, when something changed.',
          '`share_with` lets a teammate, a team or anyone into a session you’re sharing, when you ask Claude to. You’re asked first every time, even in auto mode, and the prompt stays in your terminal, so a viewer can’t approve it. Only who Tap In matched on your laptop is sent, never Claude’s words.',
        ],
      },
    ],
  },
  {
    id: 'sent',
    title: 'When you share: what’s sent',
    summary: 'A line per action, the text of your prompts and Claude’s replies, the files Claude changes, and what you’re asked to decide.',
    items: [
      {
        text: 'One line per action (“Reading `src/signup.tsx`”, “Running `npm test`”), with counts (“3 lines”, “+24 −6”), timings and ids. A line can hold:',
        items: [
          'a file’s path, relative to the project;',
          'the whole Bash command;',
          'what Claude searched the code or the web for;',
          'the site of a page Claude fetched;',
          'a subagent’s task, and the name of a skill or tool Claude used.',
        ],
      },
      'The full text of your prompts, Bash output, a failed tool’s error, and Claude’s final reply each turn.',
      {
        text: 'The files Claude writes or edits in the project, so viewers can open them: each change (the lines added and removed, with 3 lines around them) and the whole file after it. Turn it off with `share_files`.',
        items: [
          'never secret-named files (`.env` files, keys, certificates, credentials), gitignored files, or files outside the project;',
          'a file over 200 KB or 5,000 lines sends its change only, and one over 1 MB nothing;',
          'files Claude only reads are never sent.',
        ],
      },
      'The project’s folder name, and the names and descriptions of its own skills (never your personal skills or other plugins’).',
      'Permission prompts: the question, why you’re asked (Tap In’s hard-to-undo list, or which of your settings asked: a rule or your permission mode), and for Bash the whole command and Claude’s own description of what it does and why it runs it (only the path for file edits). While you share, Tap In asks Claude to make that description say what the command changes, what it deletes or overwrites, whether it can be undone, and why, unless the only reason is that you asked.',
      'Claude’s multiple-choice questions and their options, with the goal, decisions and constraints Claude keeps (`set_context`), and which options you picked if you answer in the terminal.',
      'Decision briefs (with what saying yes does, and Claude’s kept context when the brief has none of its own), and your note from `/tap-in:ask-teammate`. A brief also sends the current text of up to 5 project files it says it affects, with the same rules as the files Claude changes.',
      'When you send to a teammate or a team: which teammate (or team) gets the link, with your device key so the server can check you share that team. With `/tap-in:collaborate anyone`, that the link should open to anyone.',
    ],
  },
  {
    id: 'never-sent',
    title: 'Never sent',
    summary: 'Files Claude only reads (unless a brief names them), secret and gitignored files, your transcript, or Claude’s text between actions.',
    items: [
      'The text of files Claude only reads, unless a brief says it affects them (up to 5, with the same rules as the files Claude changes).',
      'Secret-named files (`.env*`, `*.pem`, `*.key`, `id_rsa` and the like), gitignored files and files outside the project, even when Claude changes them.',
      'Your transcript.',
      'Claude’s text between actions.',
      'Other tools’ full input and output.',
      'Background-task notices.',
    ],
  },
  {
    id: 'secrets',
    title: 'Secrets',
    summary: 'Everything is redacted on your laptop before it’s sent.',
    items: [
      'Key shapes, tokens, private keys, passwords in web addresses, `.env` values and secret-named environment variables become `[REDACTED]`. Your home folder becomes `~`.',
      'Files Claude changes are redacted the same way, each as a whole. Secret-named and gitignored files are never sent at all.',
      'Redaction is best effort. The short list of fields that can be sent at all is the main protection.',
    ],
  },
  {
    id: 'who-sees',
    title: 'Who can see it',
    summary: 'Anyone with the link, with no sign-in, until you send it to someone.',
    items: [
      'Anyone with the link, with no sign-in.',
      'Once you send a session to a team or to people by name (`/tap-in:collaborate <who>`, or Claude’s `share_with` after you approve it), only they and you can open its link, signed in; anyone else watching is cut off. Sending it again adds people. `/tap-in:collaborate anyone` opens it to anyone with the link again, until you stop sharing. A brief’s own link still opens for anyone with it.',
      'Tap In sends links to nobody you didn’t name: you pass them on yourself. A session or brief you send to a teammate or a team also shows on their Tap In pages while it’s shared (the teammate’s home page, or every member’s, and the team’s page). If they turned on desktop notifications, an open Tap In tab in their browser also shows a notification on their computer, and so does a new brief for anyone already watching the session, from what their page already loads. No email goes out, and nothing more leaves your laptop.',
    ],
  },
  {
    id: 'viewers-can',
    title: 'What someone with the link can do',
    summary: 'Watch, send notes, and answer your permission prompts and Claude’s questions in your place. You can turn off notes and both kinds of answers on your Settings page.',
    important: true,
    items: [
      'You choose what they can do. Everything below is on until you turn it off: on your Settings page, under Live sessions, you can turn off sending notes (skill requests too), answering permission prompts and answering Claude’s questions. That applies to every session you share from a linked Claude Code, and the server refuses what you turned off. You, signed in, can always do all of it.',
      'Watch every action live, and see who else is watching. Always, while they have a working link.',
      'Send Claude notes, labelled as theirs. Claude asks you before following one that goes against your plan. You can turn this off on your Settings page.',
      'Ask Claude to run one of your project’s skills. Off with notes, on your Settings page.',
      'Approve or deny your permission prompts in your place. The first answer wins, whether it’s theirs or yours; they have 3 minutes. Approve runs that command on your laptop once. Your own deny rules still win. You can turn this off on your Settings page.',
      'Answer Claude’s multiple-choice questions in your place (5 minutes). You can turn this off on your Settings page.',
      'Answer decision briefs. Always: a brief is a question you asked them.',
      'Wake Claude when it’s idle, with a note or an answer. This is on by default; turn it off with `wake_on_notes`, or on your Settings page (“Notes wait for my next prompt”). While a session is shared and idle, a background listener checks for notes for up to 55 minutes.',
    ],
  },
  {
    id: 'stops',
    title: 'When sharing stops',
    summary: 'When you stop it, quit, or after an hour with no activity. What was sent is deleted 7\u00a0days later; the text of files as soon as it stops.',
    items: [
      'You run `/tap-in:stop-sharing`, quit (`/exit`, Ctrl+C or closing the terminal), `/clear` or `/resume`; or 60 minutes pass with no activity from your Claude Code.',
      'Every link stops working at once. If Tap In’s server can’t be reached just then, the links stay open until the stop goes through (run `/tap-in:stop-sharing` again, or it’s retried when Claude Code next starts) or the hour runs out.',
      'What was sent is kept on Tap In’s server (Supabase, in Canada) until 7\u00a0days after sharing stops, then deleted. Once sharing stops, nobody can open it through a link. Sharing the same session again within those 7\u00a0days keeps it, and the 7\u00a0days start again when sharing next stops.',
      'The text of the files Claude changed is deleted from the server when sharing stops; the line counts stay.',
    ],
  },
  {
    id: 'account',
    title: 'With an account',
    summary: 'Linking keeps a device key on your laptop; sessions you share show your name.',
    items: [
      'Linking keeps a device key on your laptop. It’s sent each time you start sharing, so the session shows as yours; the server keeps only a one-way hash of it.',
      'Sessions you share show your name as host.',
      'When a linked Claude Code starts sharing, Tap In’s server sends it the Claude Code settings from your Settings page. They can only make it stricter than its own settings.',
      {
        text: 'Teams:',
        items: [
          'any member can invite someone by email: an address with no account gets an invite email from Tap In, and an account sees the invite on its home page;',
          'anyone with an account and a team’s invite link can join it;',
          'members see each other’s account names and roles, never emails; pending invites show the address the inviter typed;',
          'teammates send each other sessions and decisions by name or to a whole team;',
          'the team’s owner can remove members or delete the team.',
        ],
      },
      'Disconnect from your Settings page.',
    ],
  },
  {
    id: 'controls',
    title: 'Your controls',
    summary: 'Settings, stopping, and removing it.',
    items: [
      'Settings, under `/plugin`, then Tap In’s options: `gated_commands` (commands that always ask you first), `wake_on_notes`, `share_files` (`off` sends only line counts for the files Claude changes), `copy_links` (`off` puts no links on your clipboard) and `server_url`.',
      'Updates: auto-update for Tap In’s plugin source is under `/plugin`, Marketplaces, `tap-in`. To update by hand: `claude plugin marketplace update tap-in`, then `claude plugin update tap-in@tap-in`.',
      'Ask Claude to change `set_ask_prompt` if you want to be asked before every brief.',
      'Or, with a linked Claude Code, on your Settings page: no file contents, notes that wait for your next prompt, being asked before every brief, Tap In’s hard-to-undo list and more commands. These apply from the next time you start sharing, and only ever make Tap In stricter than `/plugin`; `server_url` stays in Claude Code.',
      'Stopping: `/tap-in:stop-sharing`, and Disconnect on your Settings page.',
      'What viewers can do: on your Settings page, under Live sessions.',
      'Turning it off for now: `claude plugin disable tap-in@tap-in` (`enable` turns it back on).',
      'Removing it: `claude plugin uninstall tap-in@tap-in` (or `/plugin uninstall tap-in@tap-in` in Claude Code), then delete `~/.claude/tap-in/`, which uninstalling leaves behind.',
    ],
  },
  // #117 (Ali, Dec 13): last, the usual worries about privacy and safety,
  // each pointing to the section with the detail. Keep every line true.
  {
    id: 'doesnt-do',
    title: 'What Tap In doesn’t do',
    summary: 'Nothing is sent before you share, your secrets aren’t sent, what’s sent isn’t kept for long, and nobody else runs things on your laptop.',
    items: [
      'Nothing is sent before you share. Until you do, nothing from your sessions leaves your laptop, apart from the three exceptions under “Always”.',
      'It doesn’t look beyond Claude Code. It runs only on Claude Code’s own events: never your screen or other apps, and it never reads your clipboard (it only puts the links you pass on there). The one Claude Code setting it changes is auto-update for its own plugin source, once, if you never set it.',
      'Your project isn’t sent wholesale. Your transcript, Claude’s text between actions and files Claude only reads stay on your laptop, apart from up to 5 files a brief says it affects (see “Never sent”).',
      {
        text: 'Your secrets aren’t sent or kept.',
        items: [
          'Keys, tokens, passwords and `.env` values are redacted on your laptop before anything is sent; secret-named and gitignored files are never sent at all.',
          'Tap In’s server keeps no secret of yours: only a one-way hash of the device key that links your Claude Code, which Disconnect turns off.',
          'Redaction is best effort, which is why only a short list of things can be sent at all.',
        ],
      },
      {
        text: 'What’s sent isn’t kept for long.',
        items: [
          'Nothing from a session is stored until you share it.',
          'The text of the files Claude changed is deleted when sharing stops, and everything else 7\u00a0days later.',
          'Once sharing stops, nobody can open the session through a link.',
        ],
      },
      'Nobody gets in without a link. Only someone with a session’s link or one of its briefs’ links can open it. Once you send the session to people by name, only they and you can open its session link; a brief’s own link still opens for anyone with it.',
      {
        text: 'Viewers can’t use your laptop.',
        items: [
          'Viewers can’t run commands themselves or look through your files: they see only what’s sent.',
          'Approving one of your permission prompts runs that one call, once, and adds no permission rules.',
          'You can turn off what viewers can do on your Settings page.',
        ],
      },
      {
        text: 'Others can’t run your commands or skills.',
        items: [
          'Nobody but you can type into your Claude Code, or run Claude Code’s commands or Tap In’s commands.',
          'From the live page, a viewer can ask Claude to run one of the project’s own skills, never your personal skills, plugins’ skills or skills only you can run. Tap In checks it on your laptop first.',
          'A request, like any note, reaches Claude as that viewer’s words. Claude follows it only when it fits your task, and asks you first when it goes against your plan. Turning off notes turns requests off too.',
        ],
      },
      'Your Claude Code settings aren’t changed. Tap In keeps its own choices in `~/.claude/tap-in/`.',
      'Claude and viewers can’t share for you. Only you start sharing, stop it, or let more people in.',
      'Your session isn’t sent to an AI service, and nobody else’s Claude login is used. Claude Code runs under your own plan, and Tap In’s server runs no AI model.',
    ],
  },
]

/**
 * What the page names for each part of the plugin, so the test can check
 * the plugin against it. Hook events map to the words the page uses for
 * them; the rest the page names as code.
 */
export const PINNED = {
  hookEvents: {
    SessionStart: 'when a session starts or ends',
    SessionEnd: 'when a session starts or ends',
    UserPromptSubmit: 'each prompt you type',
    PreToolUse: 'before and after each tool call',
    PostToolUse: 'before and after each tool call',
    PostToolUseFailure: 'a tool call that fails',
    PermissionRequest: 'permission prompts',
    Stop: 'when Claude finishes a turn',
  },
  settings: ['copy_links', 'gated_commands', 'server_url', 'set_ask_prompt', 'share_files', 'wake_on_notes'],
  tools: ['ask_teammate', 'set_ask_prompt', 'set_context', 'share_with'],
  commands: ['/tap-in:ask-teammate', '/tap-in:collaborate', '/tap-in:connect', '/tap-in:stop-sharing'],
  localFiles: [
    'calls/',
    'commands/',
    'context/',
    'device.json',
    'listeners/',
    'notices/',
    'prompts/',
    'questions/',
    'settings.json',
    'sharing/',
    'wakes/',
  ],
} as const

/** Every line on the page, as plain text: what the test searches. */
export function pageText(sections: Section[] = SECTIONS): string {
  return sections
    .flatMap((s) => [s.title, s.summary, ...s.items.flatMap((i) => (typeof i === 'string' ? [i] : [i.text, ...i.items]))])
    .join('\n')
}

/** What changed since `agreed` (exclusive), newest last; empty if nothing did. */
export function changesSince(agreed: number): string[] {
  const lines: string[] = []
  for (let v = agreed + 1; v <= TERMS_VERSION; v++) lines.push(...(CHANGES[v] ?? []))
  return lines
}
