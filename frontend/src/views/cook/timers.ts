import { AMOUNT, amountValue, RANGE } from './scale'

/** The longest the wall can be asked to stay awake (the API's limit on keep_awake_minutes). */
export const MAX_AWAKE_MINUTES = 720
/** How long an ended timer waits for someone to stop it. */
const FORGET_AFTER_MS = 30 * 60_000
/** Further off than any timer that can be started, so it can only be damaged storage. */
const MAX_AHEAD_MS = 24 * 60 * 60_000

const WORDS: Record<string, number> = {
  'half an': 0.5, 'half a': 0.5, an: 1, a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30,
  forty: 40, 'forty-five': 45, sixty: 60,
}
// Longest first, or "forty" would win over "forty-five".
const WORD = Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')
const NUMBER = `(?:${AMOUNT}|\\b(?:${WORD})\\b)`
const GAP = String.raw`\s*-?\s*(?:(?:more|additional|full)\s+)?`
const HOURS = String.raw`(?:hours?|hrs?|h)\b\.?`
const MINUTES = String.raw`(?:minutes?|mins?)\b\.?`
const SECONDS = String.raw`(?:seconds?|secs?)\b\.?`
const JOIN = String.raw`\s*,?\s*(?:and\s+)?`

const DURATION = new RegExp(
  `(?<![\\d.,/])(${NUMBER})(?:(?:${RANGE})${NUMBER})?${GAP}` +
    `(?:(${HOURS})(?:${JOIN}(${AMOUNT})${GAP}${MINUTES})?|(${MINUTES})|(${SECONDS}))`,
  'gi',
)

const value = (text: string) => WORDS[text.toLowerCase()] ?? amountValue(text)

/** The durations in a step, in seconds, each once and in reading order. A range counts as its
 *  shorter end: too early to check beats too late. */
export function findDurations(text: string): number[] {
  const found: number[] = []
  let previousEnd: number | null = null
  for (const m of text.matchAll(DURATION)) {
    // "45 minutes to 1 hour" is one range, not two timers.
    const sameRange =
      previousEnd !== null && new RegExp(`^(?:${RANGE})$`, 'i').test(text.slice(previousEnd, m.index))
    previousEnd = m.index + m[0].length
    if (sameRange) continue
    const unit = m[2] ? 3600 : m[4] ? 60 : 1
    const seconds = Math.round(value(m[1]) * unit + (m[3] ? amountValue(m[3]) * 60 : 0))
    if (seconds > 0 && seconds <= MAX_AWAKE_MINUTES * 60 && !found.includes(seconds)) {
      found.push(seconds)
    }
  }
  return found
}

export function durationLabel(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  return [h && `${h} hr`, m && `${m} min`, s && `${s} sec`].filter(Boolean).join(' ')
}

/** 9:59, or 1:09:59 with an hour or more left. */
export function remainingText(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(total % 60)}` : `${m}:${pad(total % 60)}`
}

export interface Timer {
  recipeId: number
  title: string
  step: number
  seconds: number
  endsAt: number // epoch ms, so a reload loses no time
}

/** Keyed by recipe id. */
export type Timers = Record<number, Timer[]>

export const isDone = (timer: Timer, now: number) => timer.endsAt <= now

const same = (a: Timer, b: Pick<Timer, 'recipeId' | 'step' | 'seconds'>) =>
  a.recipeId === b.recipeId && a.step === b.step && a.seconds === b.seconds

export const allTimers = (timers: Timers): Timer[] =>
  Object.values(timers)
    .flat()
    .sort((a, b) => a.endsAt - b.endsAt)

export const latestEnd = (timers: Timers): number | null => allTimers(timers).at(-1)?.endsAt ?? null

/** The same button tapped again while its timer runs changes nothing; once it has rung, the
 *  new one takes its place. */
export function startTimer(timers: Timers, timer: Omit<Timer, 'endsAt'>, now: number): Timers {
  const mine = timers[timer.recipeId] ?? []
  if (mine.some((t) => same(t, timer) && !isDone(t, now))) return timers
  const others = mine.filter((t) => !same(t, timer))
  return { ...timers, [timer.recipeId]: [...others, { ...timer, endsAt: now + timer.seconds * 1000 }] }
}

export function stopTimer(timers: Timers, timer: Timer): Timers {
  const { [timer.recipeId]: mine = [], ...others } = timers
  const left = mine.filter((t) => !same(t, timer))
  return left.length ? { ...others, [timer.recipeId]: left } : others
}

/** What localStorage holds, minus anything broken or that ended long ago. */
export function parseTimers(raw: string | null, now: number): Timers {
  let data: unknown
  try {
    data = JSON.parse(raw ?? '')
  } catch {
    return {}
  }
  if (typeof data !== 'object' || data === null) return {}
  const out: Timers = {}
  for (const [id, list] of Object.entries(data)) {
    if (!Array.isArray(list)) continue
    const good = (list as Timer[]).filter(
      (t) =>
        typeof t?.title === 'string' &&
        Number.isFinite(t.seconds) &&
        t.seconds > 0 &&
        Number.isFinite(t.endsAt) &&
        t.endsAt + FORGET_AFTER_MS > now &&
        t.endsAt <= now + MAX_AHEAD_MS,
    )
    if (good.length) out[Number(id)] = good
  }
  return out
}
