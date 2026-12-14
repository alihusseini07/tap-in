// "How to use Tap In" (#60, Stage 5; Ali, Dec 12): one page that teaches and
// reminds: every command, what to type after it, what happens, and what
// teammates do on the web. "What Tap In does" (whatTapInDoes.ts) says what's
// sent; this says how to use it. Plan: docs/plans/2026-12-12-60-dashboard.md.
//
// Keep it true. howToUse.test.ts reads the plugin and fails when it has a
// slash command or setting this page doesn't name.
//
// Text is plain: `backticks` mark code, rendered as text, never HTML.

/** One thing you can do: what to type (if anything), what it does, and examples. */
export interface Entry {
  /** What to type, with its fields: "/tap-in:collaborate <who>". */
  usage?: string
  title: string
  /** What it does, in a sentence or two. */
  does: string
  /** The fields after the command, each explained. */
  fields?: { name: string; means: string }[]
  /** Commands to run as they are, with Copy. */
  copy?: string[]
  /** Examples with made-up names, roles or codes: shown, not copied (Ali, Dec 12). */
  examples?: string[]
  /** Worth knowing. */
  notes?: string[]
}

export interface Section {
  id: string
  title: string
  /** Who it's for, or what it covers, in a sentence. */
  intro: string
  entries: Entry[]
}

export const SECTIONS: Section[] = [
  {
    id: 'set-up',
    title: 'Set up',
    intro: 'Once per laptop, in a terminal. You need Claude Code and Node 20 or later.',
    entries: [
      {
        title: 'Install the plugin',
        does: 'Adds Tap In to Claude Code. Nothing is shared until you choose to share a session.',
        copy: ['claude plugin marketplace add alihusseini07/tap-in && claude plugin install tap-in@tap-in'],
        notes: [
          'Inside Claude Code, the same is `/plugin marketplace add alihusseini07/tap-in`, then `/plugin install tap-in@tap-in`.',
          'Tap In turns on auto-update for itself the first time it runs, so you get its fixes without reinstalling.',
        ],
      },
      {
        title: 'Keep it up to date',
        does: 'Tap In turns on auto-update for its plugin source the first time Claude Code starts with it, unless you already chose. Claude Code then fetches new versions a few minutes into a session, says “Plugin updated”, and loads them the next time it starts (or after `/reload-plugins`).',
        copy: ['claude plugin marketplace update tap-in && claude plugin update tap-in@tap-in'],
        notes: [
          'That command updates it by hand, at once; start a new Claude Code session afterwards. A copy older than version 0.2.0 needs it once, to get the version that turns auto-update on.',
          'To turn auto-update off: `/plugin`, then Marketplaces, then `tap-in`. Tap In never turns it back on.',
        ],
      },
      {
        usage: '/tap-in:connect [<code>]',
        title: 'Link Claude Code to your account',
        does: 'Makes the sessions you share yours: they show on your dashboard, you can send them to teammates by name, and the page says who’s hosting. Optional: links work without an account.',
        fields: [
          {
            name: '<code>',
            means: 'Leave it out to get a link and a code in your terminal: open the link, check the code matches, and approve. Or make a code on your Settings page and type it here.',
          },
        ],
        copy: ['/tap-in:connect'],
        examples: ['/tap-in:connect ABCD-EFGH'],
      },
    ],
  },
  {
    id: 'share',
    title: 'Share a session',
    intro: 'In Claude Code, while you work. You stay in charge: only you start or stop sharing, from your own terminal.',
    entries: [
      {
        usage: '/tap-in:collaborate [<who>]',
        title: 'Start sharing',
        does: 'Shares this session and prints its link. Anyone with the link sees what Claude does as it does it, and can send Claude a note, answer its questions and approve or deny what it asks you, unless you’ve turned those off in your settings. Run it again while sharing to see the link again. The link goes on your clipboard too, ready to paste.',
        fields: [
          {
            name: '<who>',
            means: 'Optional, once Claude Code is linked: a teammate’s name or a team’s name (never a role: someone you didn’t mean may have it). The session shows on their dashboard too, and from then on only the people and teams you’ve sent it to, and you, can open the link. A unique first name is enough; if several people match, Claude asks you which one. `anyone` opens the link to anyone with it instead.',
          },
        ],
        copy: ['/tap-in:collaborate'],
        examples: ['/tap-in:collaborate Noor', '/tap-in:collaborate Design', '/tap-in:collaborate anyone'],
        notes: [
          'Already sharing? Run it again with another name to let them in too: everyone you sent it to before keeps access.',
          'Once a session is sent to someone, anyone else who was watching is cut off. `/tap-in:collaborate anyone` lets anyone with the link back in, until you stop sharing.',
        ],
      },
      {
        title: 'Let someone in by asking Claude',
        does: 'While you share, ask Claude in your own words to let a teammate, a team or anyone in. Claude Code asks you first, every time, naming who, even in auto mode, and the question stays in your terminal: a viewer can’t approve it, and a viewer’s note can’t get anyone in without you.',
        examples: ['Let Noor Khan see this too.', 'Share this with the Design team.', 'Open this session for anyone.'],
        notes: ['Claude uses its `share_with` tool. It works only while the session is shared; to start sharing with someone, type `/tap-in:collaborate <who>`.'],
      },
      {
        usage: '/tap-in:stop-sharing',
        title: 'Stop sharing',
        does: 'Turns off every link to this session at once. Viewers can no longer read, steer or answer.',
        copy: ['/tap-in:stop-sharing'],
        notes: [
          'Sharing also stops when you quit Claude Code, `/clear` or `/resume`, and after an hour with no activity from your Claude Code.',
          'Everything sent in a session is deleted 7 days after sharing stops.',
        ],
      },
    ],
  },
  {
    id: 'decide',
    title: 'Ask a teammate for a decision',
    intro: 'When a choice belongs to someone else, send them a short brief. Claude keeps working on what doesn’t depend on it.',
    entries: [
      {
        title: 'Let Claude ask',
        does: 'Claude writes a decision brief with its `ask_teammate` tool when a choice is someone else’s: the question, the options with their trade-offs, its recommendation, why that person, and what it affects. You get the brief’s link to pass on, on your clipboard too. Ask for it in your own words, too.',
        examples: ['Ask the designer whether sign-up should be one page or a wizard.'],
        notes: [
          'The first brief in a session that isn’t shared yet starts sharing it, so Claude Code asks you first.',
          'The answer reaches Claude at its next step, labelled as the teammate’s, not yours.',
        ],
      },
      {
        usage: '/tap-in:ask-teammate [<who>] [<note>]',
        title: 'Send the current decision yourself',
        does: 'Claude turns the decision open right now into a brief, with your words attached as a note from you.',
        fields: [
          {
            name: '<who>',
            means: 'Optional, once Claude Code is linked: a teammate’s name or a team’s name. The brief then shows on their dashboard as “for you”.',
          },
          { name: '<note>', means: 'Optional: anything you want them to read first. Up to 280 characters; secrets are hidden.' },
        ],
        copy: ['/tap-in:ask-teammate'],
        examples: ['/tap-in:ask-teammate Noor mobile drop-off was bad last time', '/tap-in:ask-teammate Design one page or a wizard?'],
        notes: ['The brief’s link goes on your clipboard, unless Tap In sent it to the teammate or team you named.'],
      },
    ],
  },
  {
    id: 'live-page',
    title: 'On the live page',
    intro: 'For anyone with a session’s link. No account or install needed.',
    entries: [
      { title: 'Watch', does: 'Each step shows as it happens: “Reading `src/signup.tsx`”, “Running `npm test`”, with Claude’s replies and your prompts.' },
      {
        title: 'Send Claude a note',
        does: 'Type in the box at the bottom. Claude reads it after its current step, or right away if it’s idle, labelled with your name. If it changes the host’s plan, Claude asks the host first.',
        notes: ['Type `/` (or press the `/` button) to ask Claude to run one of the project’s own skills.'],
      },
      { title: 'Answer a decision', does: 'Open Decisions, pick an option, add a note if you like, and confirm. The panel shows the brief, what it affects and the files it names.' },
      {
        title: 'Approve or deny, and answer Claude’s questions',
        does: 'While shared, the host’s permission prompts and Claude’s multiple-choice questions show here too. Whoever answers first decides: you on the page, or the host in their terminal.',
        notes: [
          'The host chooses in their settings whether viewers may answer permission prompts, answer Claude’s questions or send notes. What they turned off says so on the page; decision briefs can always be answered.',
        ],
      },
      {
        title: 'When a link won’t open',
        does: 'If the host sent the session to a team or to people by name, only they and the host can open it. Sign in with your Tap In account if that’s you; otherwise ask the host to send it to you.',
      },
      { title: 'Open files', does: 'Open a changed file’s diff and the whole file from a Write or Edit step, or from Files.' },
      { title: 'See who’s watching', does: 'The avatars in the top bar are everyone else on the page right now.' },
    ],
  },
  {
    id: 'account',
    title: 'Your dashboard and teams',
    intro: 'With an account (sign in with an email code).',
    entries: [
      {
        title: 'Dashboard',
        does: 'Your home page: what needs you (briefs sent to you first), your live sessions with who’s watching, and your teammates.',
      },
      {
        title: 'Teams',
        does: 'Make a team, invite people by link or email, and give each person a role. Hosts send sessions and decisions to a teammate by name, or to a team.',
      },
      {
        title: 'Desktop notifications',
        does: 'On your Settings page (or the dashboard’s prompt), turn them on for this browser. While a Tap In tab is open, even in the background, your computer shows a notification when a brief needs you, a session is sent to you or your team, or you’re invited to a team. Choose which there; sent to your teams is off at first.',
      },
      {
        title: 'What viewers can do',
        does: 'On your Settings page, under Live sessions, turn off answering permission prompts, answering Claude’s questions or sending notes, for every session you share from a linked Claude Code. A change reaches sessions you’re sharing now. You can always do all of it yourself, signed in.',
      },
    ],
  },
  {
    id: 'settings',
    title: 'Settings',
    intro: 'Two ways: under `/plugin` in Claude Code, or on your Settings page. The stricter of the two wins.',
    entries: [
      {
        title: 'Two ways to set them',
        does: 'In Claude Code: `/plugin`, then Tap In’s options; leave them empty for the defaults. On your Settings page, with a linked Claude Code: “Claude Code settings”, for every Claude Code you link.',
        notes: [
          'The Settings page’s apply from the next time you start sharing. To apply them to a session you’re sharing now, type `/tap-in:collaborate` in it again.',
          'What viewers can do is on your Settings page only, under Live sessions.',
        ],
      },
      {
        title: 'Hard-to-undo commands: `gated_commands`',
        does: 'While shared, Bash commands that contain one of these always ask you first, even in auto mode, and you or a viewer can answer. Comma-separated; empty for Tap In’s own list; `none` turns it off.',
        examples: ['git push, rm -rf'],
        notes: ['On your Settings page: “Always use Tap In’s hard-to-undo list” keeps it on even if this says `none`, and “Also ask before” adds more. Both add to this list, never take from it.'],
      },
      {
        title: 'Notes wake Claude: `wake_on_notes`',
        does: 'On by default: a viewer’s note or a teammate’s answer wakes Claude when it’s idle. `off` makes them wait for your next prompt.',
        notes: ['On your Settings page: “Notes wait for my next prompt”.'],
      },
      {
        title: 'Share file changes: `share_files`',
        does: 'On by default: viewers can open the files Claude changes. `off` sends only line counts.',
        notes: ['On your Settings page: “Don’t send file contents”.'],
      },
      {
        title: 'Copy links to your clipboard: `copy_links`',
        does: 'On by default: `/tap-in:collaborate`’s link, a brief’s link and `/tap-in:connect`’s link go on your clipboard, ready to paste, and the terminal says so. Never in headless runs. `off` turns it off.',
        notes: ['Not on your Settings page yet: only under `/plugin`.'],
      },
      {
        title: 'Server: `server_url`',
        does: 'Tap In’s hosted server by default. Change it only to run your own. Only in Claude Code: your account lives on a server, so it can’t say which one to use.',
      },
      {
        title: 'When briefs ask you first: `set_ask_prompt`',
        does: 'By default Claude Code asks you only when a brief would start sharing. Tell Claude “ask me before every brief” to change it, or “only when it starts sharing” to change it back.',
        notes: ['On your Settings page: “Ask me before every brief”.'],
      },
    ],
  },
  {
    id: 'turn-off',
    title: 'Turn Tap In off or uninstall it',
    intro: 'In a terminal, or under `/plugin` in Claude Code. Stop sharing first with `/tap-in:stop-sharing`: a share left on ends by itself after an hour with no activity from your Claude Code.',
    entries: [
      {
        title: 'Turn it off for now',
        does: 'Disables the plugin: no hooks run and nothing is shared or sent until you turn it on again. Start a new Claude Code session afterwards.',
        copy: ['claude plugin disable tap-in@tap-in'],
        notes: ['To turn it back on: `claude plugin enable tap-in@tap-in`.'],
      },
      {
        title: 'Uninstall it',
        does: 'Removes the plugin from Claude Code. Remove its marketplace too, so it doesn’t offer updates.',
        copy: ['claude plugin uninstall tap-in@tap-in', 'claude plugin marketplace remove tap-in'],
        notes: [
          'Tap In keeps a few files on your laptop in `~/.claude/tap-in`: this Claude Code’s link to your account, your choice for `set_ask_prompt`, and notes about sessions. Delete that folder to remove them.',
          'On your Settings page, Disconnect this Claude Code, so its link to your account stops working.',
        ],
      },
    ],
  },
]

/** Every word on the page, for tests. */
export function pageText(): string {
  return SECTIONS.flatMap((section) => [
    section.title,
    section.intro,
    ...section.entries.flatMap((entry) => [
      entry.usage ?? '',
      entry.title,
      entry.does,
      ...(entry.fields ?? []).flatMap((f) => [f.name, f.means]),
      ...(entry.copy ?? []),
      ...(entry.examples ?? []),
      ...(entry.notes ?? []),
    ]),
  ]).join('\n')
}
