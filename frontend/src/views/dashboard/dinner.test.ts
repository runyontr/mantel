import { describe, expect, it } from 'vitest'
import { tonightAndTomorrow } from './dinner'

describe('tonightAndTomorrow', () => {
  const today = new Date(2026, 11, 2, 18, 30)

  it('pairs tonight and tomorrow with their dinners', () => {
    const rows = tonightAndTomorrow(today, [
      { day: '2026-12-03', text: 'Sausage' },
      { day: '2026-12-02', text: 'Pasta' },
      { day: '2026-12-04', text: 'Going out' },
    ])
    expect(rows.map((r) => [r.label, r.day, r.text])).toEqual([
      ['Dinner', '2026-12-02', 'Pasta'],
      ['Tomorrow', '2026-12-03', 'Sausage'],
    ])
  })

  it('marks unplanned nights as null', () => {
    expect(tonightAndTomorrow(today, []).map((r) => r.text)).toEqual([null, null])
  })

  it('carries the recipe of a night that has one', () => {
    const rows = tonightAndTomorrow(today, [
      { day: '2026-12-02', text: 'Tacos', recipe_id: 7 },
      { day: '2026-12-03', text: 'Leftovers', recipe_id: null },
    ])
    expect(rows.map((r) => r.recipeId)).toEqual([7, null])
  })

  it('uses the local date late in the evening', () => {
    const late = new Date(2026, 11, 2, 23, 50)
    expect(tonightAndTomorrow(late, [])[0].day).toBe('2026-12-02')
  })
})
