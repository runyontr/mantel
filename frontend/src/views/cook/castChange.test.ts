import { describe, expect, it } from 'vitest'
import type { WallNow } from '../../api/recipes'
import { castChange, follow, isStillOpen, parseSession, sync, type Session } from './castChange'

const now = 1_800_000_000_000
const ago = (minutes: number) => now - minutes * 60_000

const wall = (over: Partial<WallNow> = {}): WallNow => ({
  seq: 5,
  recipe_id: 2,
  recipe_updated_at: null,
  title: 'Curry',
  step: 0,
  step_count: 4,
  scale: 1,
  keep_awake: true,
  awake_until: null,
  ...over,
})

const tacos = { id: 1, title: 'Tacos', step: 3, scale: 2, touchedAt: ago(3) }
const cooking: Session = { seq: 4, current: tacos, other: null }

describe('castChange', () => {
  const decide = (over: Partial<Parameters<typeof castChange>[0]> = {}) =>
    castChange({ previousSeq: 4, wall: wall(), onCook: true, current: tacos, now, ...over })

  it('does nothing when seq is unchanged', () => {
    expect(decide({ previousSeq: 5 })).toBe('nothing')
    expect(decide({ previousSeq: 5, onCook: false })).toBe('nothing')
  })

  it('opens a new recipe when the wall is not on /cook', () => {
    expect(decide({ onCook: false })).toBe('navigate')
  })

  it('asks when someone touched a different recipe on /cook 3 minutes ago', () => {
    expect(decide()).toBe('banner')
  })

  it('opens the new recipe when the last touch was 20 minutes ago', () => {
    expect(decide({ current: { ...tacos, touchedAt: ago(20) } })).toBe('navigate')
  })

  it('does not ask about the recipe already being cooked', () => {
    expect(decide({ wall: wall({ recipe_id: 1 }) })).toBe('navigate')
  })

  it('does nothing when the new recipe is already gone again', () => {
    expect(decide({ wall: wall({ recipe_id: null }), onCook: false })).toBe('nothing')
  })

  it('opens a recipe that was shown before this wall ever looked', () => {
    expect(decide({ previousSeq: null, onCook: false, current: null })).toBe('navigate')
  })
})

describe('follow', () => {
  it('keeps the place in the recipe it replaces, for switching back', () => {
    const next = follow(cooking, wall(), now)
    expect(next.seq).toBe(5)
    expect(next.current).toMatchObject({ id: 2, title: 'Curry', step: 0 })
    expect(next.other).toMatchObject({ id: 1, step: 3, scale: 2 })
  })

  it('does not count being shown as being touched', () => {
    expect(follow(cooking, wall(), now).current?.touchedAt).toBe(0)
  })

  it('does not list the same recipe twice', () => {
    const both = follow(cooking, wall(), now)
    const back = follow(both, wall({ seq: 6, recipe_id: 1 }), now)
    expect(back.current?.id).toBe(1)
    expect(back.other?.id).toBe(2)
    expect(follow(back, wall({ seq: 7, recipe_id: 1 }), now).other?.id).toBe(2)
  })
})

describe('sync', () => {
  const shown = wall({ seq: 4, recipe_id: 1, title: 'Tacos', step: 3, scale: 2 })

  it('changes nothing when the wall already agrees', () => {
    expect(sync(cooking, shown, now)).toBe(cooking)
  })

  it('counts a step taken by voice or phone as a touch', () => {
    const next = sync(cooking, { ...shown, step: 4 }, now)
    expect(next.current).toMatchObject({ step: 4, touchedAt: now })
  })

  it('follows a recipe that was merged into another, without calling it new', () => {
    const next = sync({ ...cooking, other: { ...tacos, id: 8 } }, { ...shown, recipe_id: 8 }, now)
    expect(next.current).toMatchObject({ id: 8, step: 3, touchedAt: tacos.touchedAt })
    expect(next.other).toBeNull()
  })

  it('remembers the place when the wall gives up on a recipe after two hours', () => {
    const next = sync(cooking, wall({ seq: 4, recipe_id: null }), now)
    expect(next.current).toBeNull()
    expect(next.other).toMatchObject({ id: 1, step: 3 })
  })
})

describe('isStillOpen', () => {
  it('drops a recipe nobody went back to', () => {
    expect(isStillOpen({ ...tacos, leftAt: ago(30) }, now)).toBe(true)
    expect(isStillOpen({ ...tacos, touchedAt: ago(200), leftAt: ago(180) }, now)).toBe(false)
    expect(isStillOpen(null, now)).toBe(false)
  })
})

describe('parseSession', () => {
  const stored = (over: object) =>
    parseSession(JSON.stringify({ ...cooking, current: { ...tacos, ...over } }))

  it('brings a saved step back to one that can exist', () => {
    expect(stored({ step: -3 }).current?.step).toBe(0)
    expect(stored({ step: 2.7 }).current?.step).toBe(2)
    expect(stored({ step: 1e9 }).current?.step).toBe(500)
  })

  it('drops the session when a saved scale or step is not usable', () => {
    // NaN is saved as null.
    for (const over of [{ scale: NaN }, { scale: 0 }, { scale: -1 }, { scale: 101 }, { step: NaN }]) {
      expect(stored(over), JSON.stringify(over)).toEqual({ seq: null, current: null, other: null })
    }
  })

  it('survives a reload, and broken storage', () => {
    expect(parseSession(JSON.stringify(cooking))).toEqual(cooking)
    for (const raw of [null, 'nonsense', '3', '{"current":{"id":"x"}}']) {
      expect(parseSession(raw)).toEqual({ seq: null, current: null, other: null })
    }
  })
})
