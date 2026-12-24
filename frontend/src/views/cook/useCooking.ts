import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError } from '../../api/client'
import {
  useDismissWallNow,
  useShowOnWall,
  useUpdateWallNow,
  type WallNow,
} from '../../api/recipes'
import { isStillOpen, type OpenRecipe } from './castChange'
import { forgetRecipe, getSession, isSwitching, setSession, setSwitching, touchCurrent } from './store'

const KEY = ['wallNow']
const status = (e: unknown) => (e instanceof ApiError ? e.status : null)

export interface Change {
  step_delta?: number
  scale?: number
  keep_awake_minutes?: number
}

/** Everything the cooking screen and its banner can do to what is on the wall. */
export function useCooking() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { mutateAsync: patch } = useUpdateWallNow()
  const { mutateAsync: put } = useShowOnWall()
  const { mutateAsync: dismiss } = useDismissWallNow()
  const [error, setError] = useState<string | null>(null)

  const wallNow = () => qc.getQueryData<WallNow>(KEY)
  /** Use an answer at once. A poll already on its way was sent before it, so drop that. */
  const accept = async (wall: WallNow) => {
    await qc.cancelQueries({ queryKey: KEY })
    qc.setQueryData(KEY, wall)
  }

  /** `lastStep` is only for while a new recipe waits, when the server can't clamp. */
  const change = async (what: Change, lastStep: number) => {
    const wall = wallNow()
    const session = getSession()
    if (!wall || !session.current || isSwitching()) return
    if (wall.seq !== session.seq) {
      // A new recipe is waiting for an answer, and the server's step and scale are already
      // that one's. Keep this place here; "Not now" sends it back.
      const { current } = session
      const step = Math.max(0, Math.min(current.step + (what.step_delta ?? 0), lastStep))
      setSession({
        ...session,
        current: { ...current, step, scale: what.scale ?? current.scale, touchedAt: Date.now() },
      })
      const { keep_awake_minutes } = what
      await patch({ seq: wall.seq, keep_awake_minutes }).catch(() => {}) // only keeps it awake
      return
    }
    touchCurrent()
    try {
      await accept(await patch({ seq: wall.seq, ...what }))
      setError(null)
    } catch (e) {
      // Something else was shown, or this was taken down: WallNow deals with the fresh answer.
      if (status(e) === 409) void qc.invalidateQueries({ queryKey: KEY })
      else setError("That didn't work. Try again.")
    }
  }

  /** Put a recipe back up at the place it was left. */
  const showAgain = async (target: OpenRecipe, other: OpenRecipe | null) => {
    if (isSwitching()) return
    setSwitching(true)
    try {
      let wall = await put(target.id)
      if (target.step > 0 || target.scale !== 1) {
        wall = await patch({ seq: wall.seq, step: target.step, scale: target.scale })
      }
      await accept(wall)
      setSession({
        seq: wall.seq,
        current: {
          ...target,
          id: wall.recipe_id ?? target.id,
          title: wall.title ?? target.title,
          step: wall.step,
          scale: wall.scale,
        },
        other: other && { ...other, leftAt: Date.now() },
      })
      setError(null)
    } catch (e) {
      if (status(e) === 404) {
        const session = getSession()
        const keep = (r: OpenRecipe | null) => (r?.id === target.id ? null : r)
        setSession({ ...session, current: keep(session.current), other: keep(session.other) })
        setError('That recipe has been deleted.')
      } else if (status(e) === 409) void qc.invalidateQueries({ queryKey: KEY })
      else setError("That didn't work. Try again.")
    } finally {
      setSwitching(false)
    }
  }

  /** Take `seq` off the wall; false if that didn't reach the server. */
  const takeDown = async (seq: number): Promise<boolean> => {
    try {
      await dismiss(seq)
    } catch {
      setError("That didn't work. Try again.")
      return false
    }
    const wall = wallNow()
    if (wall?.seq === seq) {
      await accept({
        seq,
        recipe_id: null,
        recipe_updated_at: null,
        title: null,
        step: 0,
        step_count: 0,
        scale: 1,
        keep_awake: false,
        awake_until: null,
      })
    }
    return true
  }

  /** Finished cooking. Deletes nothing but this wall's ticks and timers for the recipe. */
  const done = async () => {
    const { current, other, seq } = getSession()
    if (isSwitching()) return
    setSwitching(true)
    try {
      if (seq !== null && !(await takeDown(seq))) return
      if (current) forgetRecipe(current.id)
      setSession({ ...getSession(), current: null })
    } finally {
      setSwitching(false)
    }
    navigate('/dashboard')
    // Two dishes on the go: finishing one must not lose the place in the other. It goes back
    // up behind the "Back to recipe" button, unless a newly shared one is there already.
    if (wallNow()?.recipe_id === null && other?.touchedAt && isStillOpen(other, Date.now())) {
      await showAgain(other, null)
    }
  }

  /** Done for a page that failed to draw: always leaves it, even if the server can't be told. */
  const abandon = async () => {
    const { seq: followed, current, asked } = getSession()
    // Kept, or the recipe would look newly shown and open the broken page again.
    const seq = followed ?? wallNow()?.seq ?? null
    setSwitching(true)
    try {
      if (current) forgetRecipe(current.id)
      setSession({ seq, current: null, other: null, asked })
      navigate('/dashboard')
      if (seq !== null) await takeDown(seq)
    } finally {
      setSwitching(false)
    }
  }

  /** "Not now" with nothing else being cooked. */
  const refuse = async (seq: number) => {
    if (await takeDown(seq)) setSession({ ...getSession(), seq, asked: undefined })
  }

  return { change, showAgain, done, abandon, refuse, error }
}
