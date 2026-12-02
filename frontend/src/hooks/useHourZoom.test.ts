import { describe, expect, it } from 'vitest'
import { MAX_ZOOM, clampZoom, hoursAt, scrollTopFor } from './useHourZoom'

describe('clampZoom', () => {
  it('stops zooming out once the whole day fits', () => {
    expect(clampZoom(0.1, 0.6)).toBe(0.6)
  })

  it('never forces a zoom-in when the day already fits at 1', () => {
    // A tall screen: everything fits at 1.4, but 1 is still allowed.
    expect(clampZoom(1, 1.4)).toBe(1)
    expect(clampZoom(0.5, 1.4)).toBe(1)
  })

  it('caps zooming in', () => {
    expect(clampZoom(9, 0.6)).toBe(MAX_ZOOM)
  })

  it('has a floor when the fit is unknown', () => {
    expect(clampZoom(0.01, 0)).toBe(0.25)
  })
})

describe('pinch anchoring', () => {
  it('keeps the time under the fingers in place', () => {
    const gridTop = 80 // sticky header above the first hour
    const focusY = 300
    // 64 px hours, scrolled 200 px: the fingers are on (200 + 300 - 80) / 64 hours in.
    const h = hoursAt(200, focusY, gridTop, 64)
    expect(h).toBeCloseTo(6.5625)
    // Twice as tall: the same time must land under the fingers again.
    const top = scrollTopFor(h, focusY, gridTop, 128)
    expect(hoursAt(top, focusY, gridTop, 128)).toBeCloseTo(h)
  })

  it('does not scroll above the top', () => {
    expect(scrollTopFor(0.2, 400, 0, 32)).toBe(0)
  })
})
