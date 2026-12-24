import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Screensaver } from './Screensaver'

beforeEach(() => {
  vi.stubGlobal('window', { innerWidth: 1920, innerHeight: 1080, location: { search: '?wall=1' } })
  vi.stubGlobal('localStorage', { getItem: () => '1', setItem: () => {}, removeItem: () => {} })
})
afterEach(() => vi.unstubAllGlobals())

const render = (keep_awake: boolean) => {
  const client = new QueryClient()
  // Asleep around the clock, so the test does not depend on when it runs.
  client.setQueryData(['settings'], { sleep_enabled: true, sleep_start_hour: 0, sleep_end_hour: 24 })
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
    expect(render(false)).toContain('saver--sleep')
  })

  it('does not sleep while a recipe keeps the wall awake', () => {
    expect(render(true)).toBe('')
  })
})
