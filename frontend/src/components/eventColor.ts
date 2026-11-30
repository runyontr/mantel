import type { CalendarEvent } from '../api/types'

/** An invitation shared by several people arrives as one event with each owner's colour.
 *  Hard stops rather than a blend, so each person's colour reads as theirs. */
export function eventBackground(e: Pick<CalendarEvent, 'color' | 'colors'>): string {
  const colors = e.colors ?? []
  if (colors.length < 2) return e.color
  const step = 100 / colors.length
  const stops = colors.map((c, i) => `${c} ${i * step}% ${(i + 1) * step}%`)
  return `linear-gradient(90deg, ${stops.join(', ')})`
}

/** Everyone an event belongs to. Older servers only send `user_id`. */
export function eventOwners(e: Pick<CalendarEvent, 'user_id' | 'user_ids'>): number[] {
  if (e.user_ids && e.user_ids.length > 0) return e.user_ids
  return e.user_id == null ? [] : [e.user_id]
}

/** Shown while any of its owners is shown. With no owner it is the household's, which
 *  the person filter never hides. */
export function eventIsVisible(
  e: Pick<CalendarEvent, 'user_id' | 'user_ids'>,
  isVisible: (userId: number | null | undefined) => boolean,
): boolean {
  const owners = eventOwners(e)
  return owners.length === 0 ? isVisible(null) : owners.some((id) => isVisible(id))
}
