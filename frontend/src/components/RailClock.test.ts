import { describe, expect, it } from 'vitest'
import { clockText } from './RailClock'

describe('clockText', () => {
  const t = new Date(2026, 11, 2, 15, 7)
  it('12-hour by default', () => expect(clockText(t, false)).toBe('3:07 pm'))
  it('24-hour when set', () => expect(clockText(t, true)).toBe('15:07'))
  it('midnight reads 12:00 am', () => expect(clockText(new Date(2026, 11, 2, 0, 0), false)).toBe('12:00 am'))
})
