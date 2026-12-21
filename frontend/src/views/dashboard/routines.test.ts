import { describe, expect, it } from 'vitest'
import { FACTS, JOKES } from './rewards'
import { itemsFor, parseRoutine, partOf, pickFor, routineTickedOn, toggleRoutineTick } from './routines'

const KIDS = ['Oliver', 'Hazel']

describe('parseRoutine', () => {
  it('reads one item per line, skipping blanks, bullets and comments', () => {
    const items = parseRoutine('* Make bed\n\n- Get dressed\n# note\n3. Brush teeth\n', KIDS)
    expect(items.map((i) => i.text)).toEqual(['Make bed', 'Get dressed', 'Brush teeth'])
  })

  it('reads school-day, weekday and child conditions in brackets or parentheses', () => {
    const [snack, vacuum, violin, both] = parseRoutine(
      'Pack a snack (school day only)\nVacuum [Mon, Fri]\nPractice violin (Oliver only)\nRead (Mondays and Hazel)',
      KIDS,
    )
    expect(snack).toMatchObject({ text: 'Pack a snack', schoolOnly: true, days: null, kids: null })
    expect(vacuum).toMatchObject({ text: 'Vacuum', days: [1, 5] })
    expect(violin).toMatchObject({ text: 'Practice violin', kids: ['oliver'] })
    expect(both).toMatchObject({ text: 'Read', days: [1], kids: ['hazel'] })
  })

  it('keeps brackets that are not conditions as part of the text', () => {
    expect(parseRoutine('Eat breakfast (at the table)', KIDS)[0]).toMatchObject({
      text: 'Eat breakfast (at the table)',
      kids: null,
    })
  })

  it('ignores a repeated item and anything that is not text', () => {
    expect(parseRoutine('Teeth\nteeth', KIDS)).toHaveLength(1)
    expect(parseRoutine(undefined, KIDS)).toEqual([])
  })
})

describe('itemsFor', () => {
  const items = parseRoutine('Make bed\nPack a snack (school)\nVacuum (Mon, Fri)\nZyrtec (Oliver only)', KIDS)

  it('drops school-only items on a day off and weekday items on other days', () => {
    const sat = itemsFor(items, { kid: 'Hazel', weekday: 6, schoolDay: false })
    expect(sat.map((i) => i.text)).toEqual(['Make bed'])
    const mon = itemsFor(items, { kid: 'Hazel', weekday: 1, schoolDay: true })
    expect(mon.map((i) => i.text)).toEqual(['Make bed', 'Pack a snack', 'Vacuum'])
  })

  it("keeps one child's items off the other's list and adds today's lessons", () => {
    const o = itemsFor(items, {
      kid: 'Oliver',
      weekday: 2,
      schoolDay: true,
      lessons: [{ name: 'Violin', time: '10:45' }],
    })
    expect(o.map((i) => i.text)).toEqual(['Make bed', 'Pack a snack', 'Zyrtec', 'Violin 10:45'])
    expect(o[3]).toMatchObject({ key: 'lesson-violin', lesson: true })
  })
})

describe('ticks and timing', () => {
  it('switches to the after-school list at noon', () => {
    expect(partOf(new Date(2026, 11, 7, 11, 59))).toBe('morning')
    expect(partOf(new Date(2026, 11, 7, 12, 0))).toBe('evening')
  })

  it("toggles a tick and forgets yesterday's", () => {
    const t1 = toggleRoutineTick({ '2026-12-06': ['1:morning:make-bed'] }, '2026-12-07', '1:morning:make-bed')
    expect(t1).toEqual({ '2026-12-07': ['1:morning:make-bed'] })
    expect(routineTickedOn(toggleRoutineTick(t1, '2026-12-07', '1:morning:make-bed'), '2026-12-07')).toEqual([])
  })
})

describe('rewards', () => {
  it('gives two children different rewards, and the same one all day', () => {
    expect(pickFor(JOKES, '2026-12-07', 0, 2)).not.toEqual(pickFor(JOKES, '2026-12-07', 1, 2))
    expect(pickFor(FACTS, '2026-12-07', 1, 2)).toEqual(pickFor(FACTS, '2026-12-07', 1, 2))
  })

  it('walks through every joke before repeating', () => {
    const seen = new Set<string>()
    for (let d = 0; d < Math.ceil(JOKES.length / 2); d++) {
      const date = new Date(Date.UTC(2027, 0, 1 + d)).toISOString().slice(0, 10)
      seen.add(pickFor(JOKES, date, 0, 2).q)
      seen.add(pickFor(JOKES, date, 1, 2).q)
    }
    expect(seen.size).toBe(JOKES.length)
  })

  it('has no duplicate jokes or facts', () => {
    expect(new Set(JOKES.map((j) => j.q)).size).toBe(JOKES.length)
    expect(new Set(FACTS).size).toBe(FACTS.length)
  })
})
