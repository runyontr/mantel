import { useEffect, useState } from 'react'
import { getTimers, setTimers } from './store'
import { durationLabel, isDone, remainingText, stopTimer, type Timer } from './timers'

/** A running or ended timer. An ended one stops on one tap; a running one asks first, because
 *  a stray tap must not lose it. */
export function TimerChip({ timer, now, showTitle }: { timer: Timer; now: number; showTitle: boolean }) {
  const [asking, setAsking] = useState(false)
  const done = isDone(timer, now)

  useEffect(() => {
    if (!asking) return
    const t = window.setTimeout(() => setAsking(false), 4000)
    return () => window.clearTimeout(t)
  }, [asking])

  const tap = () => {
    if (done || asking) setTimers(stopTimer(getTimers(), timer))
    else setAsking(true)
  }

  return (
    <button className="cooktimer" data-done={done || undefined} onClick={tap}>
      <span className="cooktimer__time">
        {done ? `${durationLabel(timer.seconds)} is up` : remainingText(timer.endsAt - now)}
      </span>
      <span className="cooktimer__what">
        {done || asking ? 'Tap to stop' : showTitle ? timer.title : `Step ${timer.step}`}
      </span>
    </button>
  )
}
