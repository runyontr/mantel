import { addDays, format, isSameDay } from 'date-fns'
import type { CalendarEvent } from '../../api/types'

/**
 * All-day events are stored on UTC-midnight boundaries and mean whole calendar dates.
 * Read as instants they land the evening before for anyone west of UTC (a Saturday
 * event shows as "Tomorrow" on Thursday), so the dashboard reads them as dates.
 */
function utcDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** When the event starts on the wall's clock: local midnight of its date if all-day. */
export function eventStart(e: CalendarEvent): Date {
  return e.all_day ? utcDate(e.start_at) : new Date(e.start_at)
}

/** When it ends: local midnight after its last date if all-day. */
export function eventEnd(e: CalendarEvent): Date {
  return e.all_day ? utcDate(e.end_at) : new Date(e.end_at)
}

/** Still worth listing as upcoming: not yet over. */
export function notOver(e: CalendarEvent, now: Date): boolean {
  return eventEnd(e) > now
}

/** "Today", "Tomorrow" or "Sat Dec 5", plus the time for a timed event. An all-day
 *  event that is already under way (a multi-day trip) says "Today". */
export function whenLabel(e: CalendarEvent, now: Date = new Date()): string {
  const start = eventStart(e)
  const underway = e.all_day && start <= now && eventEnd(e) > now
  const dayPart =
    underway || isSameDay(start, now)
      ? 'Today'
      : isSameDay(start, addDays(now, 1))
        ? 'Tomorrow'
        : format(start, 'EEE MMM d')
  return e.all_day ? dayPart : `${dayPart} · ${format(start, 'h:mm a')}`
}

/** Upcoming order: by when each starts on the wall's clock, all-day first within a day. */
export function byStart(a: CalendarEvent, b: CalendarEvent): number {
  return eventStart(a).getTime() - eventStart(b).getTime() || Number(b.all_day) - Number(a.all_day)
}
