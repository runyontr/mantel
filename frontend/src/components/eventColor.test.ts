import { describe, expect, it } from 'vitest'
import { eventBackground, eventIsVisible, eventOwners } from './eventColor'

describe('eventBackground', () => {
  it('uses the single colour for an ordinary event', () => {
    expect(eventBackground({ color: '#f97316', colors: ['#f97316'] })).toBe('#f97316')
    expect(eventBackground({ color: '#f97316' })).toBe('#f97316')
  })

  it('splits a shared event into hard-edged halves', () => {
    expect(eventBackground({ color: '#f97316', colors: ['#f97316', '#ef4444'] })).toBe(
      'linear-gradient(90deg, #f97316 0% 50%, #ef4444 50% 100%)',
    )
  })
})

describe('eventIsVisible', () => {
  const only = (shown: number[]) => (id: number | null | undefined) =>
    id == null || shown.includes(id)

  it('keeps a shared event while either owner is shown', () => {
    const date = { user_id: 1, user_ids: [1, 2] }
    expect(eventIsVisible(date, only([2]))).toBe(true)
    expect(eventIsVisible(date, only([3]))).toBe(false)
  })

  it('falls back to user_id from an older server', () => {
    expect(eventOwners({ user_id: 4 })).toEqual([4])
    expect(eventIsVisible({ user_id: null }, only([]))).toBe(true)
  })
})
