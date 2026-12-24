import { addDays, format } from 'date-fns'

export interface Dinner {
  day: string // YYYY-MM-DD, local
  text: string
  recipe_id?: number | null
}

export const dayKey = (d: Date) => format(d, 'yyyy-MM-dd')

/** Tonight and tomorrow, in that order, each with its dinner (null if unplanned) and the
 *  recipe for it, if it has one. */
export function tonightAndTomorrow(today: Date, dinners: Dinner[]) {
  const byDay = new Map(dinners.map((d) => [d.day, d]))
  const night = (label: string, day: string) => ({
    label,
    day,
    text: byDay.get(day)?.text ?? null,
    recipeId: byDay.get(day)?.recipe_id ?? null,
  })
  return [night('Dinner', dayKey(today)), night('Tomorrow', dayKey(addDays(today, 1)))]
}
