import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Screensaver } from './Screensaver'

// A static render runs no effects, so the real useIdle could never fire. This one is a wall
// nobody has touched for longer than any delay: idle whenever the screensaver allows it.
vi.mock('../hooks/useIdle', async (original) => ({
  ...(await original<typeof import('../hooks/useIdle')>()),
  useIdle: (timeoutMs: number, enabled = true) => enabled && timeoutMs > 0,
}))

beforeEach(() => {
  vi.stubGlobal('window', { innerWidth: 1920, innerHeight: 1080, location: { search: '?wall=1' } })
  vi.stubGlobal('localStorage', { getItem: () => '1', setItem: () => {}, removeItem: () => {} })
})
afterEach(() => vi.unstubAllGlobals())

// Asleep around the clock, so the test does not depend on when it runs.
const NIGHT = { sleep_enabled: true, sleep_start_hour: 0, sleep_end_hour: 24 }
const IDLE = { screensaver_enabled: true, screensaver_mode: 'clock', screensaver_delay_minutes: 1 }

const render = (settings: object, keep_awake: boolean) => {
  const client = new QueryClient()
  client.setQueryData(['settings'], settings)
  client.setQueryData(['wallNow'], { seq: 1, recipe_id: keep_awake ? 1 : null, keep_awake })
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Screensaver />
    </QueryClientProvider>,
  )
  client.clear()
  return html
}

describe('Screensaver', () => {
  it('blacks out at night when nobody is cooking', () => {
    expect(render(NIGHT, false)).toContain('saver--sleep')
  })

  it('does not sleep while a recipe keeps the wall awake', () => {
    expect(render(NIGHT, true)).toBe('')
  })

  it('shows the clock on an idle wall when nobody is cooking', () => {
    expect(render(IDLE, false)).toContain('saver__clockscreen')
  })

  it('does not cover a recipe on an idle wall', () => {
    expect(render(IDLE, true)).toBe('')
  })
})
