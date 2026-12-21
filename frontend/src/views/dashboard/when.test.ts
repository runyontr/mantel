import { describe, expect, it } from 'vitest'
import type { CalendarEvent } from '../../api/types'
import { byStart, notOver, whenLabel } from './when'

// The wall's clock: Thursday Dec 3 2026, 8:30 am local.
const now = new Date(2026, 11, 3, 8, 30)

function ev(over: Partial<CalendarEvent>): CalendarEvent {
  return { id: 1, title: 'x', all_day: false, start_at: '', end_at: '', ...over } as CalendarEvent
}
const allDay = (start: string, end: string) =>
  ev({ all_day: true, start_at: `${start}T00:00:00Z`, end_at: `${end}T00:00:00Z` })

describe('whenLabel', () => {
  it('reads all-day events as dates, not UTC instants', () => {
    expect(whenLabel(allDay('2026-12-04', '2026-12-05'), now)).toBe('Tomorrow')
    expect(whenLabel(allDay('2026-12-05', '2026-12-06'), now)).toBe('Sat Dec 5')
    expect(whenLabel(allDay('2026-12-03', '2026-12-04'), now)).toBe('Today')
  })

  it('says Today for a multi-day all-day event already under way', () => {
    expect(whenLabel(allDay('2026-12-01', '2026-12-05'), now)).toBe('Today')
  })

  it('labels timed events in local time', () => {
    const start = new Date(2026, 11, 4, 11, 0)
    const end = new Date(2026, 11, 4, 15, 0)
    expect(whenLabel(ev({ start_at: start.toISOString(), end_at: end.toISOString() }), now)).toBe(
      'Tomorrow · 11:00 AM',
    )
  })
})

describe('notOver', () => {
  it('keeps an all-day event until its last date ends', () => {
    expect(notOver(allDay('2026-12-03', '2026-12-04'), new Date(2026, 11, 3, 23, 0))).toBe(true)
    expect(notOver(allDay('2026-12-02', '2026-12-03'), now)).toBe(false)
  })
})

describe('byStart', () => {
  it('puts Saturday all-day events after Friday evening ones', () => {
    const fridayEvening = ev({
      start_at: new Date(2026, 11, 4, 20, 0).toISOString(),
      end_at: new Date(2026, 11, 4, 21, 0).toISOString(),
    })
    const saturday = allDay('2026-12-05', '2026-12-06')
    expect([saturday, fridayEvening].sort(byStart)).toEqual([fridayEvening, saturday])
  })
})
