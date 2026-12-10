import { describe, expect, test } from 'vitest'
import { leadingCommand, skillsFrom } from './skills.ts'

// The project's skills from the session row, and commands typed in the note
// bar (#78). All data is fake.
describe('skillsFrom', () => {
  test('keeps well-formed skills, in order, each name once', () => {
    expect(
      skillsFrom([
        { name: 'pre-pr-audit', description: ' Fake audit ' },
        { name: 'clean-ui' },
        { name: 'clean-ui', description: 'again' },
        { name: 'Bad Name' },
        { name: 'tap-in:collaborate' },
        { description: 'no name' },
        'just a string',
        null,
        { name: 'blank-description', description: '  ' },
      ]),
    ).toEqual([
      { name: 'pre-pr-audit', description: 'Fake audit' },
      { name: 'clean-ui', description: null },
      { name: 'blank-description', description: null },
    ])
  })

  test('anything but a list is no skills', () => {
    expect(skillsFrom(undefined)).toEqual([])
    expect(skillsFrom({ name: 'x' })).toEqual([])
    expect(skillsFrom('[]')).toEqual([])
  })
})

describe('leadingCommand', () => {
  test('a /name at the start, with the rest of the note', () => {
    expect(leadingCommand('/clear')).toEqual({ name: 'clear', rest: '' })
    expect(leadingCommand('  /pre-pr-audit  and the form \n too')).toEqual({ name: 'pre-pr-audit', rest: 'and the form \n too' })
    expect(leadingCommand('/tap-in:stop-sharing now')).toEqual({ name: 'tap-in:stop-sharing', rest: 'now' })
  })

  test('not a command: a path, a slash mid-note, a bare slash', () => {
    expect(leadingCommand('/api/users is slow')).toBeNull()
    expect(leadingCommand('use /clear later')).toBeNull()
    expect(leadingCommand('/')).toBeNull()
    expect(leadingCommand('/ clear')).toBeNull()
  })
})
