import { describe, expect, it } from 'vitest'
import { matchReminder, nextSchoolDay, parseSchoolDay, reminderIcon, splitReminder, tickedOn, toggleTick } from './schoolDay'

describe('parseSchoolDay', () => {
  it('reads the structured description when there is one', () => {
    const day = parseSchoolDay({
      title: 'Day 1 · Oliver: Music, Violin 10:45 · Hazel: Art',
      description: JSON.stringify({
        day: 1,
        kids: {
          Oliver: { special: 'Music', lessons: [{ name: 'Violin', time: '10:45' }] },
          hazel: { special: 'Art', lessons: [] },
        },
      }),
    })
    expect(day).toEqual({
      day: 1,
      kids: {
        oliver: { special: 'Music', lessons: [{ name: 'Violin', time: '10:45' }] },
        hazel: { special: 'Art', lessons: [] },
      },
    })
  })

  it('falls back to the title when the description is missing or broken', () => {
    const day = parseSchoolDay({
      title: 'Day 1 · Oliver: Music, Violin 10:45 · Hazel: Art',
      description: '{not json',
    })
    expect(day?.day).toBe(1)
    expect(day?.kids.oliver).toEqual({
      special: 'Music',
      lessons: [{ name: 'Violin', time: '10:45' }],
    })
    expect(day?.kids.hazel).toEqual({ special: 'Art', lessons: [] })
  })

  it('accepts the school website spelling of a bare day', () => {
    expect(parseSchoolDay({ title: 'DAY 4', description: null })).toEqual({ day: 4, kids: {} })
  })

  it('ignores events that are not a Day', () => {
    expect(parseSchoolDay({ title: 'Pajama Day', description: null })).toBeNull()
    expect(parseSchoolDay({ title: 'Daylight saving', description: null })).toBeNull()
  })
})

describe('splitReminder', () => {
  const kids = ['Oliver', 'Hazel']

  it('files a reminder under the child it names', () => {
    expect(splitReminder('Oliver: bring violin', kids)).toEqual({
      kid: 'Oliver',
      text: 'bring violin',
    })
    expect(splitReminder('hazel: library books due', kids).kid).toBe('Hazel')
  })

  it('leaves Both: and unnamed reminders for everyone', () => {
    expect(splitReminder('Both: Pajama Day', kids)).toEqual({ kid: null, text: 'Pajama Day' })
    expect(splitReminder('Pajama Day', kids)).toEqual({ kid: null, text: 'Pajama Day' })
  })

  it('does not eat a colon that is not a name', () => {
    expect(splitReminder('Early dismissal: 12:25', kids)).toEqual({
      kid: null,
      text: 'Early dismissal: 12:25',
    })
  })
})

describe('ticks', () => {
  it('toggles an id for today and forgets earlier days', () => {
    const old = { '2026-12-01': [7] }
    const on = toggleTick(old, '2026-12-02', 9)
    expect(on).toEqual({ '2026-12-02': [9] })
    expect(toggleTick(on, '2026-12-02', 9)).toEqual({ '2026-12-02': [] })
  })

  it('treats junk config as nothing ticked', () => {
    expect(tickedOn(undefined, '2026-12-02')).toEqual([])
    expect(tickedOn({ '2026-12-02': ['x', 3] }, '2026-12-02')).toEqual([3])
  })
})

describe('matchReminder', () => {
  const items = [
    { id: 1, label: 'Hazel: wear pajamas to school' },
    { id: 2, label: 'Oliver: library books due' },
    { id: 3, label: 'Hazel: library book due' },
  ]

  it('finds the reminder that has every word said', () => {
    expect(matchReminder(items, 'pajamas')).toBe(1)
    expect(matchReminder(items, "Oliver's library books")).toBe(2)
    expect(matchReminder(items, 'the library book for Hazel')).toBe(3)
  })

  it('refuses to guess between two', () => {
    expect(matchReminder(items, 'library books')).toBeNull()
    expect(matchReminder(items, 'homework')).toBeNull()
    expect(matchReminder(items, 'the')).toBeNull()
  })
})

describe('nextSchoolDay', () => {
  const ev = (date: string, title: string) => ({ start_at: `${date}T00:00:00Z`, title, description: null })
  const events = [
    ev('2026-12-22', 'Day 5 · Charlie: Quest 10:00 · Audrey: Library 10:45, Chorus 8:15'),
    ev('2026-12-23', 'Day 1 · Charlie: Art 10:00, Violin 10:45 · Audrey: Art 2:55'),
    ev('2027-01-04', 'Day 2 · Charlie: Library 10:00 · Audrey: Gym 10:45'),
  ]

  it("finds tomorrow's school day, not today's", () => {
    const next = nextSchoolDay(events, '2026-12-22')
    expect(next?.date).toBe('2026-12-23')
    expect(next?.label).toBe('Tomorrow')
    expect(next?.school.day).toBe(1)
    expect(next?.school.kids.charlie).toEqual({
      special: 'Art 10:00',
      lessons: [{ name: 'Violin', time: '10:45' }],
    })
  })

  it('skips a weekend and names the weekday', () => {
    const fri = [ev('2027-01-08', 'Day 1 · Charlie: Art'), ev('2027-01-11', 'Day 2 · Charlie: Library')]
    const next = nextSchoolDay(fri, '2027-01-08')
    expect(next?.date).toBe('2027-01-11')
    expect(next?.label).toBe('Mon')
  })

  it('is empty over a long break, and when nothing is scheduled', () => {
    expect(nextSchoolDay(events, '2026-12-23')).toBeNull() // back Jan 4, 12 days away
    expect(nextSchoolDay([], '2026-12-22')).toBeNull()
  })

  it('ignores events that are not school days, and order does not matter', () => {
    const mixed = [ev('2026-12-24', 'Day 2 · Charlie: Gym'), ev('2026-12-23', 'Pajama day')]
    expect(nextSchoolDay(mixed, '2026-12-22')?.date).toBe('2026-12-24')
  })
})

describe('reminderIcon', () => {
  it('marks clothes with a shirt and everything else with a backpack', () => {
    expect(reminderIcon('Holiday Jammies: wear holiday PJs')).toBe('👕')
    expect(reminderIcon('Wear orange')).toBe('👕')
    expect(reminderIcon('Pajama day')).toBe('👕')
    expect(reminderIcon('Return Winter Break Reading Bingo sheet')).toBe('🎒')
    expect(reminderIcon('Bring a snack')).toBe('🎒')
  })
})
