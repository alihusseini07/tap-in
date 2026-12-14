import type { StepIcon } from '../../lib/steps.ts'

// Small inline icons for the live page (#50), drawn on a 24px grid with a
// 1.75 stroke. Decorative: the row's words say what happened.

const PATHS: Record<StepIcon | 'group' | 'chevron' | 'shield' | 'mail' | 'plus' | 'dots' | 'users' | 'bell' | 'clock', string[]> = {
  // a page with a folded corner
  read: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M9 13h6', 'M9 17h4'],
  // a pencil
  edit: ['M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z', 'M13.5 6.5l4 4'],
  // a terminal prompt
  run: ['M5 7l5 5-5 5', 'M12 17h7'],
  // a magnifier
  search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-4-4'],
  // a globe
  web: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M3 12h18', 'M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z'],
  // two people
  agent: ['M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M3 20a6 6 0 0 1 12 0', 'M16 4.5a3.5 3.5 0 0 1 0 6.5', 'M18 14a6 6 0 0 1 3 6'],
  // a checklist
  todo: ['M4 6l1.5 1.5L8 5', 'M4 12l1.5 1.5L8 11', 'M4 18l1.5 1.5L8 17', 'M11 6.5h9', 'M11 12.5h9', 'M11 18.5h9'],
  // a spark
  skill: ['M12 3v4', 'M12 17v4', 'M3 12h4', 'M17 12h4', 'M12 9l1 2 2 1-2 1-1 2-1-2-2-1 2-1z'],
  // a speech bubble
  ask: ['M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z'],
  // a dot in a circle
  other: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 12h.01'],
  // stacked layers
  group: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'],
  chevron: ['M9 6l6 6-6 6'],
  // a shield: a permission prompt (#16)
  shield: ['M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z'],
  // an envelope: an email invite (#84)
  mail: ['M4 6h16v12H4z', 'M4 7l8 6 8-6'],
  plus: ['M12 5v14', 'M5 12h14'],
  // three dots: a row's menu (#84)
  dots: ['M6 12h.01', 'M12 12h.01', 'M18 12h.01'],
  // two people: a team (#84)
  users: ['M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z', 'M3 20a6 6 0 0 1 12 0', 'M16 4.5a3.5 3.5 0 0 1 0 6.5', 'M18 14a6 6 0 0 1 3 6'],
  // a bell: desktop notifications (#121)
  bell: ['M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z', 'M10 21h4'],
  // A viewer's note Claude hasn't read yet (#87).
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
}

export function Icon({ name, className = 'size-4' }: { name: keyof typeof PATHS; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}
