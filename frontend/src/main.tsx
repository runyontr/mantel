import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Navigate, RouterProvider, createBrowserRouter } from 'react-router-dom'
import { App } from './App'
import './styles/global.css'
import './styles/calendar.css'
import './styles/settings.css'
import './styles/dashboard.css'
import './styles/screensaver.css'
import './styles/jarvis.css'
import './styles/osk.css'
import './styles/cook.css'
import './styles/recipes.css'
import { CalendarPage } from './views/calendar/CalendarPage'
import { CookPage } from './views/cook/CookPage'
import { DashboardPage } from './views/dashboard/DashboardPage'
import { ListsPage } from './views/lists/ListsPage'
import { RecipePage } from './views/recipes/RecipePage'
import { RecipesPage } from './views/recipes/RecipesPage'
import { SharePage } from './views/recipes/SharePage'
import { ReviewPage } from './views/review/ReviewPage'
import { SettingsPage } from './views/settings/SettingsPage'
import { isWall } from './device'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchInterval: 60_000, refetchOnWindowFocus: true, staleTime: 15_000, retry: 1 },
  },
})

const router = createBrowserRouter([
  {
    path: '/',
    element: <App />,
    children: [
      // Opening the app with no route lands on today. A week is what you plan with;
      // a day is what you came to check.
      { index: true, element: <Navigate to="/calendar/today" replace /> },
      { path: 'calendar/:view', element: <CalendarPage /> },
      { path: 'dashboard', element: <DashboardPage /> },
      // Follows what the wall is showing, which other devices don't ask about.
      { path: 'cook', element: isWall() ? <CookPage /> : <Navigate to="/dashboard" replace /> },
      { path: 'lists', element: <ListsPage /> },
      { path: 'recipes', element: <RecipesPage /> },
      // Android's share sheet opens this one; see share_target in manifest.webmanifest.
      { path: 'recipes/share', element: <SharePage /> },
      { path: 'recipes/:id', element: <RecipePage /> },
      { path: 'review', element: <ReviewPage /> },
      // The wall never opens Settings (see device.ts); configure from a phone or computer.
      { path: 'settings', element: isWall() ? <Navigate to="/dashboard" replace /> : <SettingsPage /> },
      // The API guide used to be its own page. Keep old bookmarks and kiosk
      // shortcuts working by sending them to the tab that replaced it.
      { path: 'docs', element: <Navigate to="/settings?tab=api" replace /> },
      { path: '*', element: <Navigate to="/calendar/today" replace /> },
    ],
  },
])

// Registered after load so the worker never competes with the first paint.
// The worker deliberately leaves /api/version alone -- see public/sw.js.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // The version is in the URL so a new release registers a new worker, whose
    // activate step purges the previous release's caches.
    const v = encodeURIComponent(import.meta.env.VITE_APP_VERSION ?? 'dev')
    void navigator.serviceWorker.register(`/sw.js?v=${v}`)
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
