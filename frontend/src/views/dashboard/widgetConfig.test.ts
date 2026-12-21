import { describe, expect, it } from 'vitest'
import { mergeConfig } from './widgetConfig'

describe('mergeConfig', () => {
  it('keeps changes made elsewhere and applies only what this screen changed', () => {
    const base = { calendar: 31, ticks: { '2026-12-14': [] } }
    const edited = { calendar: 31, ticks: { '2026-12-14': ['a'] } }
    const latest = { calendar: 66, ticks: { '2026-12-14': [] } }
    expect(mergeConfig(base, edited, latest)).toEqual({ calendar: 66, ticks: { '2026-12-14': ['a'] } })
  })

  it('removes a key this screen removed, and adds a new one', () => {
    expect(mergeConfig({ a: 1, b: 2 }, { a: 1, c: 3 }, { a: 1, b: 2, d: 4 })).toEqual({ a: 1, c: 3, d: 4 })
  })
})
