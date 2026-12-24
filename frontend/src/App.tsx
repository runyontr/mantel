import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useSettings, useSyncStatus } from './api/hooks'
import { bookmarkLabel, safeBookmarkUrl } from './components/bookmark'
import { Screensaver } from './components/Screensaver'
import { OnScreenKeyboard } from './components/OnScreenKeyboard'
import { RailClock } from './components/RailClock'
import { VersionBadge } from './components/VersionBadge'
import { JarvisPanel, isWall } from './jarvis/JarvisPanel'
import { useBurnInShift } from './hooks/useIdle'
import { useOnline } from './hooks/useOnline'
import { WallNow } from './views/cook/WallNow'
import { useReviewItems } from './views/review/review'
import { useViewportFit } from './hooks/useViewportFit'
import { applyTheme, isThemeId } from './theme'

/** The four calendar views, each its own destination. A phone shows one entry for
 *  all of them instead — nine items plus a version badge do not fit across 390px,
 *  and the last one (Settings) was falling off the end. */
const CALENDAR_VIEWS = [
  { to: '/calendar/today', label: 'Today' },
  { to: '/calendar/3day', label: '3 Day' },
  { to: '/calendar/week', label: 'Week' },
  { to: '/calendar/month', label: 'Month' },
]

const NAV = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/lists', label: 'Lists' },
  { to: '/recipes', label: 'Recipes' },
  { to: '/review', label: 'Review' },
  { to: '/settings', label: 'Settings' },
]

export function App() {
  const { data: settings } = useSettings()
  const onCalendar = useLocation().pathname.startsWith('/calendar')
  // The voice panel is per device: only the kitchen wall opts in (see JarvisPanel).
  const [wall] = useState(isWall)

  // Keeps the app the height of the space actually available, so a phone keyboard
  // never covers the nav or a modal's Save button.
  useViewportFit()

  const shift = useBurnInShift(settings?.burn_in_shift ?? false)
  const online = useOnline()
  const reviewCount = useReviewItems().data?.length ?? 0
  // A Google or iCloud sign-in that stopped working leaves the screen quietly showing
  // old events, so say so where everyone can see it.
  const reauth = useSyncStatus().data?.accounts_needing_reauth ?? []

  // Optional shortcut to somewhere else in the house. No bookmark, no bar --
  // the grid row collapses, so nobody pays vertical space for a feature they
  // haven't set up. That matters on a wall display.
  const bookmark = safeBookmarkUrl(settings?.bookmark_url)

  useEffect(() => {
    document.documentElement.dataset.scale = settings?.display_scale ?? 'normal'
  }, [settings?.display_scale])

  useEffect(() => {
    // An unrecognised value (a newer server, a hand-edited row) keeps whatever is
    // already showing rather than blanking every token.
    if (isThemeId(settings?.theme)) applyTheme(settings.theme)
  }, [settings?.theme])

  return (
    <div
      className="shell"
      style={{ transform: `translate(${shift.x}px, ${shift.y}px)`, transition: 'transform 2s ease-in-out' }}
    >
      {bookmark && (
        <div className="topbar">
          <a className="topbar__link" href={bookmark} rel="noreferrer">
            <span aria-hidden>🔗</span>
            {bookmarkLabel(settings?.bookmark_label, bookmark)}
          </a>
        </div>
      )}
      <main className="shell__main">
        <Outlet />
      </main>
      <nav className="shell__nav">
        {/* One entry on a phone, four on anything larger. Both are rendered and the
            stylesheet picks -- a JS breakpoint would disagree with the CSS one that
            already decides whether this nav is a side rail or a bottom bar. */}
        <NavLink
          to="/calendar/today"
          className="navbtn navbtn--calendar"
          // Stays lit on every calendar view, not just Today, since it is now the
          // way back to all four.
          aria-current={onCalendar ? 'page' : undefined}
        >
          <span>Calendar</span>
        </NavLink>

        <span className="navviews">
          {CALENDAR_VIEWS.map((item) => (
            <NavLink key={item.to} to={item.to} className="navbtn">
              <span>{item.label}</span>
            </NavLink>
          ))}
        </span>

        {NAV.filter((item) => !(wall && item.to === '/settings')).map((item) => (
          <NavLink key={item.to} to={item.to} className="navbtn">
            <span>{item.label}</span>
            {item.to === '/review' && reviewCount > 0 && <span className="navbadge">{reviewCount}</span>}
          </NavLink>
        ))}
        <VersionBadge />
        <RailClock use24h={settings?.time_format_24h ?? false} />
      </nav>
      {!online && <div className="offline">Offline — showing the last known schedule</div>}
      {online && reauth.length > 0 && (
        <div className="offline offline--reauth" role="alert">
          Calendar sync stopped for {reauth.map((e) => e.split('@')[0]).join(', ')} — reconnect in Settings
        </div>
      )}
      <Screensaver />
      {wall && <WallNow />}
      {wall && <JarvisPanel />}
      {/* The wall has no physical keyboard and kiosk Chromium shows no system one. */}
      {wall && <OnScreenKeyboard />}
    </div>
  )
}
