import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { parseSession, type Session } from './castChange'
import { parseTimers, type Timers } from './timers'

/**
 * What the wall remembers about cooking, in localStorage so it survives the reload that every
 * deploy causes. The step and scale also live on the server; ticks and timers only here.
 */
const SESSION = 'mantel.cook.session'
const TIMERS = 'mantel.cook.timers'
const ticksKey = (recipeId: number) => `mantel.cook.ticks.${recipeId}`

const listeners = new Set<() => void>()

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: unknown) {
  const raw = value === null ? null : JSON.stringify(value)
  if (raw === read(key)) return
  try {
    if (raw === null) localStorage.removeItem(key)
    else localStorage.setItem(key, raw)
  } catch {
    /* full or blocked: cooking still works, it just doesn't survive a reload */
  }
  listeners.forEach((notify) => notify())
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => void listeners.delete(notify)
}

/** The raw text is the snapshot: unlike a parsed object, it is equal when nothing changed. */
function useRaw(key: string): string | null {
  const snapshot = () => read(key)
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export const getSession = (): Session => parseSession(read(SESSION))
export const setSession = (session: Session) => write(SESSION, session)
export function useSession(): Session {
  const raw = useRaw(SESSION)
  return useMemo(() => parseSession(raw), [raw])
}

// Putting a recipe back up takes two requests, and the poll can land between them. Until both
// are done, what the wall reports is neither news nor something to follow.
let switching = false
export const isSwitching = () => switching
export function setSwitching(on: boolean) {
  switching = on
  listeners.forEach((notify) => notify())
}
export const useSwitching = () => useSyncExternalStore(subscribe, isSwitching, isSwitching)

/** Marks the open recipe as in use, so a new one asks before taking its place. */
export function touchCurrent() {
  const session = getSession()
  if (session.current) {
    setSession({ ...session, current: { ...session.current, touchedAt: Date.now() } })
  }
}

export const getTimers = (): Timers => parseTimers(read(TIMERS), Date.now())
export const setTimers = (timers: Timers) => write(TIMERS, timers)
/** Every recipe's timers, and the time to show them against. Ticks only while there are any. */
export function useTimers(): { timers: Timers; now: number } {
  const raw = useRaw(TIMERS)
  const [now, setNow] = useState(() => Date.now())
  // Against the real time: `now` stands still while there are no timers, and on a wall that has
  // been up for days a new timer would look too far ahead to be real.
  const timers = useMemo(() => parseTimers(raw, Date.now()), [raw, now]) // eslint-disable-line react-hooks/exhaustive-deps
  const any = Object.keys(timers).length > 0
  useEffect(() => {
    if (!any) return
    setNow(Date.now())
    const t = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(t)
  }, [any])
  return { timers, now }
}

function parseTicks(raw: string | null): string[] {
  try {
    const data: unknown = JSON.parse(raw ?? '')
    return Array.isArray(data) ? data.filter((t) => typeof t === 'string') : []
  } catch {
    return []
  }
}

/** The position tells two "salt" lines apart; the text drops the tick if the recipe is edited. */
export const tickId = (index: number, line: string) => `${index}:${line}`

export function useTicks(recipeId: number): string[] {
  const raw = useRaw(ticksKey(recipeId))
  return useMemo(() => parseTicks(raw), [raw])
}

export function toggleTick(recipeId: number, tick: string) {
  const ticks = parseTicks(read(ticksKey(recipeId)))
  write(
    ticksKey(recipeId),
    ticks.includes(tick) ? ticks.filter((t) => t !== tick) : [...ticks, tick],
  )
  touchCurrent()
}

/** Finished with it: the next time it is cooked starts clean. */
export function forgetRecipe(recipeId: number) {
  write(ticksKey(recipeId), null)
  const { [recipeId]: _done, ...left } = getTimers()
  setTimers(left)
}
