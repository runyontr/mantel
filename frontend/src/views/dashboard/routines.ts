import type { Lesson } from './schoolDay'

/**
 * Daily checklists ("routines") shown in each child's School Day column: one for the
 * morning and one for after school. They are written in the widget's settings as plain
 * text, one item per line, so a parent can edit them on a phone:
 *
 *   Make bed
 *   Pack a snack (school days)
 *   Vacuum [Mon, Fri]
 *   Practice violin (Oliver only)
 *
 * A trailing (...) or [...] is read as conditions only when every word in it is one we
 * know -- "school", a weekday, a child's name, or filler like "only"/"and"/"days". So
 * "Eat breakfast (at the table)" keeps its brackets as text instead of vanishing.
 */

export type Part = 'morning' | 'evening'

export interface RoutineItem {
  key: string
  text: string
  schoolOnly: boolean
  /** 0 = Sunday ... 6 = Saturday; null = every day. */
  days: number[] | null
  /** Lower-cased first names; null = every child. */
  kids: string[] | null
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, sundays: 0,
  mon: 1, monday: 1, mondays: 1,
  tue: 2, tues: 2, tuesday: 2, tuesdays: 2,
  wed: 3, wednesday: 3, wednesdays: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, thursdays: 4,
  fri: 5, friday: 5, fridays: 5,
  sat: 6, saturday: 6, saturdays: 6,
}
const FILLER = new Set(['only', 'and', 'day', 'days', 'on', 'just', '&'])
const SCHOOL = new Set(['school', 'schoolday', 'schooldays'])
const TAGS = /\s*[[(]([^\])]*)[\])]\s*$/

export function keyOf(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

export function parseRoutine(text: unknown, kidNames: string[]): RoutineItem[] {
  if (typeof text !== 'string') return []
  const names = new Set(kidNames.map((n) => n.toLowerCase()))
  const items: RoutineItem[] = []
  const seen = new Set<string>()
  for (const raw of text.split('\n')) {
    let line = raw.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()
    if (!line || line.startsWith('#')) continue

    let schoolOnly = false
    let days: number[] | null = null
    let kids: string[] | null = null
    const m = line.match(TAGS)
    if (m) {
      const words = m[1].toLowerCase().split(/[\s,/]+/).filter(Boolean)
      const known = (w: string) => SCHOOL.has(w) || w in WEEKDAYS || names.has(w) || FILLER.has(w)
      if (words.length > 0 && words.every(known)) {
        line = line.slice(0, m.index).trim()
        for (const w of words) {
          if (SCHOOL.has(w)) schoolOnly = true
          else if (w in WEEKDAYS) days = [...(days ?? []), WEEKDAYS[w]]
          else if (names.has(w)) kids = [...(kids ?? []), w]
        }
      }
    }
    const key = keyOf(line)
    if (!line || seen.has(key)) continue
    seen.add(key)
    items.push({ key, text: line, schoolOnly, days, kids })
  }
  return items
}

export interface TodayItem {
  key: string
  text: string
  lesson?: boolean
}

/** The items one child has today. Lessons join the morning list ("Violin 10:45"). */
export function itemsFor(
  items: RoutineItem[],
  opts: { kid: string; weekday: number; schoolDay: boolean; lessons?: Lesson[] },
): TodayItem[] {
  const kid = opts.kid.toLowerCase()
  const out: TodayItem[] = items
    .filter((i) => !i.schoolOnly || opts.schoolDay)
    .filter((i) => !i.days || i.days.includes(opts.weekday))
    .filter((i) => !i.kids || i.kids.includes(kid))
    .map(({ key, text }) => ({ key, text }))
  for (const l of opts.lessons ?? []) {
    out.push({ key: `lesson-${keyOf(l.name)}`, text: l.time ? `${l.name} ${l.time}` : l.name, lesson: true })
  }
  return out
}

/** Morning until noon, after school from noon. */
export function partOf(now: Date): Part {
  return now.getHours() < 12 ? 'morning' : 'evening'
}

export const tickKey = (kidId: number, part: Part, itemKey: string) => `${kidId}:${part}:${itemKey}`

/** Same shape as reminder ticks, but string keys, and only today's survive. */
export function routineTickedOn(ticks: unknown, dateKey: string): string[] {
  if (!ticks || typeof ticks !== 'object') return []
  const v = (ticks as Record<string, unknown>)[dateKey]
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []
}

export function toggleRoutineTick(ticks: unknown, dateKey: string, key: string): Record<string, string[]> {
  const today = routineTickedOn(ticks, dateKey)
  return { [dateKey]: today.includes(key) ? today.filter((k) => k !== key) : [...today, key] }
}

/**
 * The reward for a finished list, chosen by date so it stays put all day, and offset by
 * the child's position so two children never get the same one on the same day. Walks the
 * whole list before repeating.
 */
export function pickFor<T>(list: readonly T[], dateKey: string, kidIndex: number, kidCount: number): T {
  const [y, mo, d] = dateKey.split('-').map(Number)
  const dayNumber = Math.floor(Date.UTC(y, mo - 1, d) / 86_400_000)
  const n = Math.max(kidCount, 1)
  return list[(((dayNumber * n + kidIndex) % list.length) + list.length) % list.length]
}
