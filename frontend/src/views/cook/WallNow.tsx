import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { useUpdateWallNow, useWallNow } from '../../api/recipes'
import { beep } from './beep'
import { castChange, follow, isBusy, opened, sync } from './castChange'
import { getSession, setSession, useSession, useSwitching, useTimers } from './store'
import { TimerChip } from './TimerChip'
import { allTimers, isDone, latestEnd, MAX_AWAKE_MINUTES } from './timers'
import { useCooking } from './useCooking'

/** An unanswered alarm goes quiet after this, and keeps flashing. */
const LOUD_MS = 2 * 60_000

/**
 * Always mounted on the wall: opens a recipe the moment somebody shows it, unless that would
 * take the screen away from someone who is cooking. Also sounds the timers, which have to
 * ring whatever page the wall is on.
 */
export function WallNow() {
  const wall = useWallNow().data
  const session = useSession()
  const switching = useSwitching()
  const { showAgain, refuse, error } = useCooking()
  const navigate = useNavigate()
  const onCook = useLocation().pathname === '/cook'

  const reclaimed = useRef<number | null>(null)
  useEffect(() => {
    if (!wall || switching) return
    const now = Date.now()
    if (wall.seq === session.seq) return setSession(sync(session, wall, now))
    if (wall.recipe_id === null) {
      // The new recipe went away before anyone answered. Someone still cooking gets theirs back
      // on the server; tried once, or a server that is down would be asked in a loop.
      if (onCook && isBusy(session.current, now) && reclaimed.current !== wall.seq) {
        reclaimed.current = wall.seq
        void showAgain(session.current!, session.other)
      } else {
        setSession({ ...sync(session, wall, now), seq: wall.seq, asked: undefined })
      }
      return
    }
    if (session.asked === wall.seq) return
    const { seq: previousSeq, current } = session
    const decision = castChange({ previousSeq, wall, onCook, current, now })
    if (decision === 'banner') setSession({ ...session, asked: wall.seq })
    if (decision === 'navigate') {
      setSession(follow(session, wall, now))
      navigate('/cook')
    }
  }, [wall, switching, session, onCook]) // eslint-disable-line react-hooks/exhaustive-deps

  const { timers, now } = useTimers()
  const ended = allTimers(timers).filter((t) => isDone(t, now))
  const loud = ended.some((t) => now - t.endsAt < LOUD_MS)
  useEffect(() => {
    if (!loud) return
    beep()
    const t = window.setInterval(beep, 2000)
    return () => window.clearInterval(t)
  }, [loud])

  // Starting a timer already asks for this, but showing another recipe sets the time back to
  // two hours, which can be less than a roast needs.
  const { mutateAsync: patch } = useUpdateWallNow()
  const covered = useRef('')
  const end = latestEnd(timers)
  const minute = Math.floor(now / 60_000) // tries again if it failed
  useEffect(() => {
    if (!wall?.awake_until || end === null || end <= Date.parse(wall.awake_until)) return
    // Once for each, so a wall whose clock is off from the server's doesn't ask forever.
    const want = `${wall.seq}:${end}`
    if (covered.current === want) return
    covered.current = want
    const minutes = Math.ceil((end - Date.now()) / 60_000) + 5
    patch({ seq: wall.seq, keep_awake_minutes: Math.max(1, Math.min(minutes, MAX_AWAKE_MINUTES)) }).catch(
      () => (covered.current = ''),
    )
  }, [wall?.seq, wall?.awake_until, end, minute]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!wall) return null
  const isUp = wall.recipe_id !== null
  const waiting = isUp && wall.seq !== session.seq && session.asked === wall.seq && !switching

  const show = () => {
    setSession(follow(getSession(), wall, Date.now()))
    navigate('/cook')
  }
  const notNow = () => {
    const { current } = getSession()
    if (current) void showAgain(current, opened(wall))
    else void refuse(wall.seq)
  }

  return createPortal(
    <>
      {!onCook && ended.length > 0 && (
        <div className="cookalarm" role="alert">
          {ended.map((t) => (
            <TimerChip key={`${t.recipeId}-${t.step}-${t.seconds}`} timer={t} now={now} showTitle />
          ))}
        </div>
      )}
      {waiting && (
        <div className="cookbanner" role="alert">
          <span className="cookbanner__text">{error ?? `New recipe: ${wall.title}`}</span>
          <button className="cookbtn cookbtn--primary" onClick={show}>
            Show
          </button>
          <button className="cookbtn" onClick={notNow}>
            Not now
          </button>
        </div>
      )}
      {isUp && !waiting && !onCook && (
        <button className="cookpill" onClick={() => navigate('/cook')}>
          <span aria-hidden>🍳</span> Back to recipe
        </button>
      )}
    </>,
    document.body,
  )
}
