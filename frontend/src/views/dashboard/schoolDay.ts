import type { CalendarEvent } from '../../api/types'

export interface Lesson {
  name: string
  time: string | null
}

export interface KidDay {
  special: string | null
  lessons: Lesson[]
}

export interface SchoolDay {
  day: number
  /** Keyed by lower-cased first name, which is how both sources name a child. */
  kids: Record<string, KidDay>
}

const DAY_TITLE = /^day\s*(\d)\b/i

/**
 * The School Day calendar is written by an automation that puts the same facts in two
 * places: a title people can read on a phone ("Day 1 · Oliver: Music, Violin 10:45"),
 * and a JSON description for this widget. The description wins when it parses; the title
 * is the fallback so a hand-made "Day 3" event still shows its number.
 */
export function parseSchoolDay(event: Pick<CalendarEvent, 'title' | 'description'>): SchoolDay | null {
  const fromJson = parseDescription(event.description)
  if (fromJson) return fromJson

  const m = event.title.trim().match(DAY_TITLE)
  if (!m) return null
  const kids: Record<string, KidDay> = {}
  for (const part of event.title.split('·').slice(1)) {
    const [name, rest] = splitOnce(part, ':')
    if (!rest) continue
    const items = rest.split(',').map((s) => s.trim()).filter(Boolean)
    const lessons = items.slice(1).map(parseLesson)
    kids[name.trim().toLowerCase()] = { special: items[0] ?? null, lessons }
  }
  return { day: Number(m[1]), kids }
}

function parseDescription(description: string | null): SchoolDay | null {
  if (!description) return null
  // Google keeps the description as typed, but a person editing it on a phone can wrap
  // it in other text, so only the outermost {...} is read.
  const start = description.indexOf('{')
  const end = description.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const raw = JSON.parse(description.slice(start, end + 1)) as {
      day?: unknown
      kids?: Record<string, { special?: unknown; lessons?: unknown }>
    }
    if (typeof raw.day !== 'number' || raw.day < 1 || raw.day > 9) return null
    const kids: Record<string, KidDay> = {}
    for (const [name, k] of Object.entries(raw.kids ?? {})) {
      const lessons = Array.isArray(k?.lessons)
        ? k.lessons
            .map((l: unknown) =>
              typeof l === 'string'
                ? parseLesson(l)
                : l && typeof l === 'object' && typeof (l as Lesson).name === 'string'
                  ? { name: (l as Lesson).name, time: (l as Lesson).time ?? null }
                  : null,
            )
            .filter((l): l is Lesson => l !== null)
        : []
      kids[name.toLowerCase()] = {
        special: typeof k?.special === 'string' && k.special ? k.special : null,
        lessons,
      }
    }
    return { day: raw.day, kids }
  } catch {
    return null
  }
}

/** "Violin 10:45" -> { name: "Violin", time: "10:45" } */
function parseLesson(text: string): Lesson {
  const m = text.trim().match(/^(.*?)\s+(\d{1,2}:\d{2})$/)
  return m ? { name: m[1], time: m[2] } : { name: text.trim(), time: null }
}

function splitOnce(s: string, sep: string): [string, string | undefined] {
  const i = s.indexOf(sep)
  return i < 0 ? [s, undefined] : [s.slice(0, i), s.slice(i + 1)]
}

export interface UpcomingSchoolDay {
  /** YYYY-MM-DD, the date of the all-day School Day event. */
  date: string
  /** "Tomorrow", or the weekday when a weekend or a day off comes first ("Mon"). */
  label: string
  school: SchoolDay
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 86_400_000
}

/**
 * The next school day after today, for "what's tomorrow" the evening before (or all
 * weekend). Only a few days ahead: Friday finds Monday, but the last day before winter
 * break finds nothing, and the widget's own "Next: Day 2 on Mon" covers the gap.
 * All-day events are UTC-midnight dates, so the date is the first ten characters.
 */
export function nextSchoolDay(
  events: Pick<CalendarEvent, 'start_at' | 'title' | 'description'>[],
  todayKey: string,
  maxDays = 4,
): UpcomingSchoolDay | null {
  const today = dayNumber(todayKey)
  const upcoming = events
    .map((e) => ({ date: e.start_at.slice(0, 10), school: parseSchoolDay(e) }))
    .filter((e): e is { date: string; school: SchoolDay } => {
      const ahead = dayNumber(e.date) - today
      return e.school !== null && ahead >= 1 && ahead <= maxDays
    })
    .sort((a, b) => a.date.localeCompare(b.date))[0]
  if (!upcoming) return null
  const ahead = dayNumber(upcoming.date) - today
  const weekday = WEEKDAY[new Date(dayNumber(upcoming.date) * 86_400_000).getUTCDay()]
  return { ...upcoming, label: ahead === 1 ? 'Tomorrow' : weekday }
}

/** Something to wear gets a shirt, anything else (a form, a snack, books) a backpack. */
export function reminderIcon(text: string): string {
  return /\b(wear|dress|shirt|jersey|pj|pjs|pajama|pajamas|jammies|hat|socks|costume|outfit|colou?rs?)\b/i.test(text)
    ? '👕'
    : '🎒'
}

const EVERYONE = new Set(['both', 'everyone', 'all', 'family'])

/**
 * Reminders name the child as a prefix ("Hazel: library books due"). A prefix that is not
 * one of the children -- or "Both:" -- leaves the reminder for everyone, untouched.
 */
export function splitReminder(
  title: string,
  kidNames: string[],
): { kid: string | null; text: string } {
  const [prefix, rest] = splitOnce(title, ':')
  if (rest === undefined) return { kid: null, text: title.trim() }
  const who = prefix.trim().toLowerCase()
  if (EVERYONE.has(who)) return { kid: null, text: rest.trim() }
  const kid = kidNames.find((n) => n.toLowerCase() === who)
  return kid ? { kid, text: rest.trim() } : { kid: null, text: title.trim() }
}

/** Ticks only mean anything for the day they were made, so only today's are kept. */
export function toggleTick(
  ticks: unknown,
  dateKey: string,
  eventId: number,
): Record<string, number[]> {
  const today = tickedOn(ticks, dateKey)
  const next = today.includes(eventId) ? today.filter((id) => id !== eventId) : [...today, eventId]
  return { [dateKey]: next }
}

export function tickedOn(ticks: unknown, dateKey: string): number[] {
  if (!ticks || typeof ticks !== 'object') return []
  const v = (ticks as Record<string, unknown>)[dateKey]
  return Array.isArray(v) ? v.filter((n): n is number => typeof n === 'number') : []
}

export function localDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const FILLER = new Set(['the', 'a', 'an', 'my', 'our', 'for', 'to', 's', 'off', 'is'])

function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/s$/, '')) // "books" and "book" are the same reminder
    .filter((w) => w && !FILLER.has(w))
}

/**
 * Which of today's reminders a spoken "tick off ..." means: the one containing every word
 * said ("pajamas" -> "Hazel: wear pajamas to school"). Nothing when no reminder, or more than
 * one, matches -- ticking the wrong one is worse than saying nothing.
 */
export function matchReminder(items: { id: number; label: string }[], said: string): number | null {
  const want = words(said)
  if (want.length === 0) return null
  const hits = items.filter((r) => {
    const have = new Set(words(r.label))
    return want.every((w) => have.has(w))
  })
  return hits.length === 1 ? hits[0].id : null
}
