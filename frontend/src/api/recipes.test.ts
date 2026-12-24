import { describe, expect, it } from 'vitest'
import { pollMs } from './recipes'

const now = Date.parse('2026-12-24T12:00:00Z')
const at = (secondsAgo: number) => new Date(now - secondsAgo * 1000).toISOString()

describe('pollMs', () => {
  it('looks again soon while a link is being read', () => {
    expect(pollMs([{ status: 'fetching', updated_at: at(5) }], now)).toBe(1500)
  })

  // One row left behind by a restart used to keep every open list asking for ever.
  it('slows down once a link has been loading for two minutes', () => {
    const stuck = { status: 'fetching', updated_at: at(120) } as const
    expect(pollMs([stuck], now)).toBe(60_000)
    expect(pollMs([stuck, { status: 'fetching', updated_at: at(5) }], now)).toBe(1500)
  })

  it('is slow when nothing is loading', () => {
    expect(pollMs([], now)).toBe(60_000)
    expect(pollMs([{ status: 'ready', updated_at: at(1) }], now)).toBe(60_000)
  })
})
