import { format } from 'date-fns'
import { useEffect, useState } from 'react'

/** The time as shown: "3:42 pm" or "15:42". */
export function clockText(now: Date, use24h: boolean) {
  return use24h ? format(now, 'HH:mm') : format(now, 'h:mm aaa')
}

/**
 * The current time and date at the bottom of the side menu, so the wall answers "what
 * time is it" from every page. Only the landscape side rail shows it; a phone's bottom bar
 * hides it (phones have a clock). Ticks on the minute boundary so it never lags the real
 * clock by most of a minute.
 */
export function RailClock({ use24h }: { use24h: boolean }) {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const d = new Date()
      setNow(d)
      timer = setTimeout(tick, 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 50)
    }
    tick()
    // A wall left asleep or a laptop waking: catch up as soon as the page is visible.
    const onVisible = () => document.visibilityState === 'visible' && setNow(new Date())
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  // "3:42 pm" -> digits big, am/pm small; wraps under the digits if the rail is narrow.
  const [digits, meridiem] = clockText(now, use24h).split(' ')
  return (
    <div className="railclock" aria-label={`${clockText(now, use24h)}, ${format(now, 'EEEE, MMMM d')}`}>
      <div className="railclock__time">
        <span className="railclock__digits">{digits}</span>
        {meridiem && <span className="railclock__meridiem">{meridiem}</span>}
      </div>
      <div className="railclock__day">{format(now, 'EEE')}</div>
      <div className="railclock__date">{format(now, 'MMM d')}</div>
    </div>
  )
}
