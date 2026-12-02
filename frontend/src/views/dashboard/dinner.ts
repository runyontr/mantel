import { addDays, format } from 'date-fns'

export interface Dinner {
  day: string // YYYY-MM-DD, local
  text: string
}

export const dayKey = (d: Date) => format(d, 'yyyy-MM-dd')

/** Tonight and tomorrow, in that order, each with its dinner or null if unplanned. */
export function tonightAndTomorrow(today: Date, dinners: Dinner[]) {
  const byDay = new Map(dinners.map((d) => [d.day, d.text]))
  return [
    { label: 'Dinner', day: dayKey(today), text: byDay.get(dayKey(today)) ?? null },
    { label: 'Tomorrow', day: dayKey(addDays(today, 1)), text: byDay.get(dayKey(addDays(today, 1))) ?? null },
  ]
}
