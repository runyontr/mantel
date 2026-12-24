import type { WallNow } from '../../api/recipes'

/**
 * What this wall is cooking, next to what the server says is on the wall. The two differ
 * while a new recipe waits for "Show" or "Not now": the server already has the new one, but
 * the cook is still reading the old one.
 */

const MINUTE = 60_000
/** Someone who touched the recipe this recently is still cooking it. */
const BUSY_MS = 10 * MINUTE
/** As long as the server keeps an untouched recipe up. */
const OPEN_MS = 120 * MINUTE

export interface OpenRecipe {
  id: number
  title: string
  step: number
  scale: number
  /** Last step change, tick or timer; 0 if it was only ever shown. Epoch ms. */
  touchedAt: number
  /** When another recipe took its place. */
  leftAt?: number
}

export interface Session {
  /** The `seq` that `current` came from; null before the first one. */
  seq: number | null
  current: OpenRecipe | null
  /** The one before it, to switch back to. */
  other: OpenRecipe | null
  /** The `seq` that is waiting for "Show" or "Not now". */
  asked?: number
}

export const EMPTY_SESSION: Session = { seq: null, current: null, other: null }

export const isBusy = (recipe: Pick<OpenRecipe, 'touchedAt'> | null, now: number) =>
  recipe !== null && now - recipe.touchedAt < BUSY_MS

/** Whether switching back to it still makes sense, or it was cooked and forgotten. */
export const isStillOpen = (recipe: OpenRecipe | null, now: number): recipe is OpenRecipe =>
  recipe !== null && now - Math.max(recipe.touchedAt, recipe.leftAt ?? 0) < OPEN_MS

/** What to do about what the wall is showing now. */
export function castChange({
  previousSeq,
  wall,
  onCook,
  current,
  now,
}: {
  previousSeq: number | null
  wall: Pick<WallNow, 'seq' | 'recipe_id'>
  onCook: boolean
  current: Pick<OpenRecipe, 'id' | 'touchedAt'> | null
  now: number
}): 'navigate' | 'banner' | 'nothing' {
  if (wall.recipe_id === null || wall.seq === previousSeq) return 'nothing'
  if (onCook && current && current.id !== wall.recipe_id && isBusy(current, now)) return 'banner'
  return 'navigate'
}

/** The wall's recipe as one to keep a place in. */
export const opened = (wall: WallNow): OpenRecipe | null =>
  wall.recipe_id === null
    ? null
    : { id: wall.recipe_id, title: wall.title ?? '', step: wall.step, scale: wall.scale, touchedAt: 0 }

/** Start cooking what the wall shows, keeping the place in the recipe it replaces. */
export function follow(session: Session, wall: WallNow, now: number): Session {
  const next = opened(wall)
  const { current, other } = session
  if (next && current?.id === next.id) next.touchedAt = current.touchedAt
  const left = current && current.id !== next?.id ? { ...current, leftAt: now } : other
  return { seq: wall.seq, current: next, other: left?.id === next?.id ? null : left }
}

/** Take over a change to the recipe already being cooked: a step by voice or from a phone, a
 *  title once the page is read, or the recipe going away. The same object if nothing changed. */
export function sync(session: Session, wall: WallNow, now: number): Session {
  const { current } = session
  const next = opened(wall)
  if (!next) {
    if (!current) return session
    return { ...session, current: null, other: { ...current, leftAt: now } }
  }
  if (!current) return follow(session, wall, now)
  const moved = current.step !== next.step || current.scale !== next.scale
  if (!moved && current.id === next.id && current.title === next.title) return session
  return {
    ...session,
    current: { ...next, touchedAt: moved ? now : current.touchedAt },
    other: session.other?.id === next.id ? null : session.other,
  }
}

/** More steps than a recipe can have (the API takes 300). */
const MAX_STEP = 500
/** The API's limit. The servings buttons stay well inside it, but anything it allows can come
 *  back from the server and be saved here. */
const MAX_SCALE = 100

/** A saved recipe, or null for none. Throws if it can't be used. */
function parseOpen(recipe: OpenRecipe | null | undefined): OpenRecipe | null {
  if (!recipe) return null
  const { id, title, step, scale, touchedAt } = recipe
  const usable =
    [id, step, scale, touchedAt].every(Number.isFinite) &&
    typeof title === 'string' &&
    scale > 0 &&
    scale <= MAX_SCALE
  if (!usable) throw new Error('damaged session')
  return { ...recipe, step: Math.max(0, Math.min(Math.trunc(step), MAX_STEP)) }
}

/** What localStorage holds. If any of it is damaged it is all dropped: the wall then opens
 *  what the server says is up, at the server's step and scale. */
export function parseSession(raw: string | null): Session {
  try {
    const data = JSON.parse(raw ?? '') as Session | null
    if (typeof data !== 'object' || data === null) return EMPTY_SESSION
    return {
      seq: typeof data.seq === 'number' ? data.seq : null,
      current: parseOpen(data.current),
      other: parseOpen(data.other),
      ...(typeof data.asked === 'number' ? { asked: data.asked } : {}),
    }
  } catch {
    return EMPTY_SESSION
  }
}
