import { expect, test } from 'vitest'
import type { DashSession } from './dashboard.ts'
import { summaryLine, teammatesFrom, watchingByUser } from './teammates.ts'
import type { Member, Team } from './teams.ts'

// All data is fake.
const member = (userId: string, name: string | null, over: Partial<Member> = {}): Member => ({
  userId,
  name,
  role: null,
  isOwner: false,
  isMe: false,
  joinedAt: '2026-12-11T10:00:00Z',
  ...over,
})
const team = (id: string, name: string, members: Member[]): Team => ({ id, name, mine: false, members })

test('teammates: each person once across teams, never you, by name', () => {
  const teams = [
    team('t1', 'Design (fake)', [member('me', 'Noor (fake)', { isMe: true }), member('u2', 'Sam (fake)'), member('u1', 'Ali (fake)')]),
    team('t2', 'Web (fake)', [member('u1', 'Ali (fake)', { role: 'Lead dev' }), member('u3', null)]),
  ]
  expect(teammatesFrom(teams)).toEqual([
    { userId: 'u3', name: 'A teammate', role: null, teams: ['Web (fake)'] },
    { userId: 'u1', name: 'Ali (fake)', role: 'Lead dev', teams: ['Design (fake)', 'Web (fake)'] },
    { userId: 'u2', name: 'Sam (fake)', role: null, teams: ['Design (fake)'] },
  ])
})

test('who is watching which listed session', () => {
  const session = (id: string) => ({ id, project: id }) as DashSession
  const map = watchingByUser([session('s1'), session('s2')], {
    s1: [{ userId: 'u1', name: 'Ali (fake)' }],
    s2: [
      { userId: 'u1', name: 'Ali (fake)' },
      { userId: 'u2', name: 'Sam (fake)' },
    ],
    gone: [{ userId: 'u9', name: 'Old (fake)' }],
  })
  expect([...map.keys()].sort()).toEqual(['u1', 'u2'])
  expect(map.get('u1')?.map((s) => s.id)).toEqual(['s1', 's2'])
})

test('the summary line', () => {
  expect(summaryLine(0, 0, 0)).toBe('Nothing needs you · no live sessions')
  expect(summaryLine(1, 1, 1)).toBe('1 decision needs you · 1 live session · 1 person watching')
  expect(summaryLine(2, 4, 3)).toBe('2 decisions need you · 4 live sessions · 3 people watching')
})
