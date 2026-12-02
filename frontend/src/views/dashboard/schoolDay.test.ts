import { describe, expect, it } from 'vitest'
import { matchReminder, parseSchoolDay, splitReminder, tickedOn, toggleTick } from './schoolDay'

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
