import { describe, expect, it } from 'vitest'
import {
  durationLabel,
  findDurations,
  isDone,
  latestEnd,
  parseTimers,
  remainingText,
  startTimer,
  stopTimer,
} from './timers'

const minutes = (text: string) => findDurations(text).map((s) => s / 60)

describe('findDurations', () => {
  it.each([
    ['Simmer for 10 minutes.', [10]],
    ['Bake 8-10 min', [8]],
    ['Bake 8 – 10 minutes', [8]],
    ['Bake for 8 to 10 minutes', [8]],
    ['Roast for 1 hour 15 minutes', [75]],
    ['Roast for 1 hour and 15 minutes', [75]],
    ['Roast for 1 hr, 15 mins', [75]],
    ['Chill 1½ hours', [90]],
    ['Chill 1 1/2 hours', [90]],
    ['Chill 1 to 1 1/2 hours', [60]],
    ['A 10-minute rest', [10]],
    ['Fry for 30 seconds', [0.5]],
    ['Knead for five minutes', [5]],
    ['Rest for half an hour', [30]],
    ['Rest for an hour', [60]],
    ['Cook 5 more minutes', [5]],
  ])('%s', (text, expected) => {
    expect(minutes(text)).toEqual(expected)
  })

  it('starts a range that changes unit at its shorter end', () => {
    expect(minutes('Bake 45 minutes to 1 hour')).toEqual([45])
  })

  it('finds each different duration once, in order', () => {
    expect(minutes('Boil 10 minutes, rest 5 minutes, then 10 minutes more')).toEqual([10, 5])
  })

  it('ignores numbers that are not durations', () => {
    expect(findDurations('Heat the oven to 350 degrees and add 2 eggs and 3 minced shallots')).toEqual([])
  })

  it('offers no timer longer than the wall can stay awake for', () => {
    expect(findDurations('Marinate for 24 hours')).toEqual([])
  })
})

describe('labels', () => {
  it('names a duration', () => {
    expect(durationLabel(600)).toBe('10 min')
    expect(durationLabel(4500)).toBe('1 hr 15 min')
    expect(durationLabel(30)).toBe('30 sec')
  })

  it('counts down, and never below zero', () => {
    expect(remainingText(600_000)).toBe('10:00')
    expect(remainingText(3_661_000)).toBe('1:01:01')
    expect(remainingText(-5_000)).toBe('0:00')
  })
})

describe('stored timers', () => {
  const now = 1_800_000_000_000
  const stored = () => {
    const seven = startTimer({}, { recipeId: 7, title: 'Tacos', step: 2, seconds: 600 }, now)
    return startTimer(seven, { recipeId: 9, title: 'Rice', step: 1, seconds: 1200 }, now)
  }

  it('restores the same end times after a reload', () => {
    const restored = parseTimers(JSON.stringify(stored()), now + 60_000)
    expect(restored[7].map((t) => t.endsAt)).toEqual([now + 600_000])
    expect(restored[9].map((t) => t.endsAt)).toEqual([now + 1_200_000])
  })

  it('keeps a timer that ended during the reload, so it still rings', () => {
    const later = now + 11 * 60_000
    const [timer] = parseTimers(JSON.stringify(stored()), later)[7]
    expect(isDone(timer, later)).toBe(true)
  })

  it('forgets a timer that ended long ago', () => {
    expect(parseTimers(JSON.stringify(stored()), now + 12 * 3_600_000)).toEqual({})
  })

  it('does not start the same timer twice on a double tap', () => {
    const once = stored()
    const twice = startTimer(once, { recipeId: 7, title: 'Tacos', step: 2, seconds: 600 }, now + 300)
    expect(twice).toEqual(once)
  })

  it('starts again once it has rung, in place of the ended one', () => {
    const later = now + 601_000
    const again = startTimer(stored(), { recipeId: 7, title: 'Tacos', step: 2, seconds: 600 }, later)
    expect(again[7].map((t) => t.endsAt)).toEqual([later + 600_000])
    expect(again[9]).toHaveLength(1)
  })

  it('drops a timer with an impossible end or length', () => {
    const good = stored()[7][0]
    const bad = [
      { ...good, endsAt: now + 25 * 3_600_000 },
      { ...good, seconds: 0 },
      { ...good, seconds: -60 },
      { ...good, seconds: null },
      { ...good, title: {} },
    ]
    expect(parseTimers(JSON.stringify({ 7: [...bad, good] }), now)).toEqual({ 7: [good] })
  })

  it('stops one timer and leaves the other recipe alone', () => {
    const all = stored()
    const left = stopTimer(all, all[7][0])
    expect(left[7]).toBeUndefined()
    expect(left[9]).toHaveLength(1)
  })

  it('knows when the last one ends', () => {
    expect(latestEnd(stored())).toBe(now + 1_200_000)
    expect(latestEnd({})).toBeNull()
  })

  it('survives broken storage', () => {
    for (const raw of [null, 'nonsense', '[]', '{"7":[{"endsAt":"x"}]}', '{"7":3}']) {
      expect(parseTimers(raw, now)).toEqual({})
    }
  })
})
