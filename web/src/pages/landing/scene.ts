/**
 * The homepage's loop (#91; Ali, Dec 12: one surface, simple, looping,
 * starting in Claude Code). For each teammate, one view at a time:
 * - Sam's Claude Code: Sam asks for a feature and Claude works on it, until
 *   Claude needs a call that isn't Sam's and says so. Sam sends it to the
 *   right teammate with `/tap-in:ask-teammate <name>` (#11, #84), and Claude
 *   keeps working;
 * - the teammate's screen: the brief on Tap In, and one tap;
 * - Sam's Claude Code again: what Claude did meanwhile, the answer arriving,
 *   and Claude carrying on.
 *
 * Then the next teammate: a designer, an architect, a team lead, round and
 * round. All of it is fake (CLAUDE.md, Rules). Tap In's lines follow the
 * plugin's own wording (hook.mjs's "Brief sent to …", answers.mjs's
 * "Decision answered").
 */

/** The fake host. */
export const HOST = 'Sam'

export type SceneDecision = {
  role: string
  teammate: string
  /** What Sam asks Claude for. */
  request: string
  /** Claude's work before the question: each a call and its result. */
  work: [string, string][]
  /** Claude's question to Sam: the decision, and why it isn't Sam's. */
  question: string
  /** The brief's question, as the teammate sees it. */
  brief: string
  options: [string, string]
  /** Claude's pick, and the teammate's answer. */
  recommended: string
  answer: string
  /** What Claude does while the teammate decides, and once it has the answer. */
  meanwhile: [string, string]
  then: [string, string]
}

export const DECISIONS: SceneDecision[] = [
  {
    role: 'designer',
    teammate: 'Noor',
    request: 'Add a sign-up page with email, name and an avatar.',
    work: [
      ['Read(src/App.tsx)', 'Read 120 lines'],
      ['Update(api/users.ts)', '+24 −6'],
    ],
    question: 'Should the form be one step or two? That’s a design call.',
    brief: 'One-step or two-step sign-up form?',
    options: ['One step', 'Two steps'],
    recommended: 'Two steps',
    answer: 'Two steps',
    meanwhile: ['Write(src/Avatar.tsx)', '+42'],
    then: ['Update(src/Signup.tsx)', '+38 −4'],
  },
  {
    role: 'architect',
    teammate: 'Priya',
    request: 'Let users save a profile: a bio, an avatar, links.',
    work: [
      ['Read(db/schema.sql)', 'Read 86 lines'],
      ['Bash(npm test)', '42 passed'],
    ],
    question: 'Profiles could go on the users table or in their own. That’s the architect’s call.',
    brief: 'Where should profiles live?',
    options: ['On the users table', 'In their own table'],
    recommended: 'In their own table',
    answer: 'In their own table',
    meanwhile: ['Write(src/ProfileForm.tsx)', '+57'],
    then: ['Write(db/profiles.sql)', '+31'],
  },
  {
    role: 'team lead',
    teammate: 'Jordan',
    request: 'Get sign-up ready to ship.',
    work: [
      ['Read(src/flags.ts)', 'Read 40 lines'],
      ['Bash(npm run build)', 'Built in 4.2s'],
    ],
    question: 'Ship it to everyone today, or behind a flag? Your lead should decide.',
    brief: 'Ship sign-up to everyone, or behind a flag?',
    options: ['Everyone today', 'Behind a flag'],
    recommended: 'Behind a flag',
    answer: 'Behind a flag',
    meanwhile: ['Update(CHANGELOG.md)', '+6'],
    then: ['Update(src/flags.ts)', '+3 −1'],
  },
]

/**
 * The phases of one decision, in order:
 * - `typing`: Sam types the request;
 * - `working`: Claude works on it;
 * - `question`: Claude needs a call that isn't Sam's, and says so;
 * - `command`: Sam types `/tap-in:ask-teammate <name>`;
 * - `asking`: Claude writes the brief, and Tap In sends it ("Brief sent to");
 * - `opened`, `answered`: the teammate's screen, and their tap;
 * - `back`: what Claude did meanwhile, then the answer arrives;
 * - `moving`: Claude carries on with it.
 */
export const PHASES = ['typing', 'working', 'question', 'command', 'asking', 'opened', 'answered', 'back', 'moving'] as const
export type Phase = (typeof PHASES)[number]

/** How long each phase lasts, in ms: about 20 s a decision. */
export const PHASE_MS: Record<Phase, number> = {
  typing: 2400,
  working: 1800,
  question: 2400,
  command: 2000,
  asking: 2600,
  opened: 2000,
  answered: 2200,
  back: 2800,
  moving: 1800,
}

/** Which view a phase shows: Sam's Claude Code, or the teammate's screen. */
export function viewFor(phase: Phase): 'claude-code' | 'teammate' {
  return phase === 'opened' || phase === 'answered' ? 'teammate' : 'claude-code'
}

/** Has the scene reached `from` yet, at `phase`? */
export function reached(phase: Phase, from: Phase): boolean {
  return PHASES.indexOf(phase) >= PHASES.indexOf(from)
}

/** What Sam types in Claude Code's input box, sent when the phase ends. */
export function typingIn(d: SceneDecision, phase: Phase): string | null {
  if (phase === 'typing') return d.request
  if (phase === 'command') return `/tap-in:ask-teammate ${d.teammate.toLowerCase()}`
  return null
}

/**
 * When a line shows: from its phase, `delay` seconds in (0.3 when unset). Lines
 * that arrive in the same phase come in one after another.
 */
type Timing = { key: string; from: Phase; delay?: number }

/** A line of the conversation in Claude Code. */
export type Line = Timing &
  (
    | { kind: 'you'; text: string }
    | { kind: 'tool'; call: string; result: string }
    | { kind: 'claude'; text: string }
    | { kind: 'block'; tone: 'blue' | 'magenta'; heading: string; lines: string[] }
  )

/** Sam's conversation with Claude for one decision. */
export function conversationFor(d: SceneDecision): Line[] {
  return [
    { key: 'request', from: 'working', kind: 'you', text: d.request },
    ...d.work.map(
      ([call, result], i): Line => ({ key: `work-${i}`, from: 'working', delay: 0.6 + 0.3 * i, kind: 'tool', call, result }),
    ),
    { key: 'question', from: 'question', kind: 'claude', text: d.question },
    { key: 'command', from: 'asking', kind: 'you', text: `/tap-in:ask-teammate ${d.teammate.toLowerCase()}` },
    { key: 'ask', from: 'asking', delay: 0.6, kind: 'tool', call: 'tap-in · ask_teammate', result: 'Brief ready' },
    {
      key: 'sent',
      from: 'asking',
      delay: 0.9,
      kind: 'block',
      tone: 'blue',
      heading: `Brief sent to ${d.teammate}`,
      lines: ['It’s on their Tap In pages.'],
    },
    { key: 'meanwhile', from: 'back', kind: 'tool', call: d.meanwhile[0], result: d.meanwhile[1] },
    {
      key: 'answer',
      from: 'back',
      // A beat after what Claude did meanwhile.
      delay: 1.1,
      kind: 'block',
      tone: 'magenta',
      heading: `Decision answered · ${d.teammate}`,
      lines: [`A: ${d.answer}`],
    },
    { key: 'then', from: 'moving', kind: 'tool', call: d.then[0], result: d.then[1] },
  ]
}
