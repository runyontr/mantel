import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canDelete, isWall } from './device'

// No DOM in these tests: just enough window and localStorage for the flag.
let store: Record<string, string>
const at = (search: string) => vi.stubGlobal('window', { location: { search } })

beforeEach(() => {
  store = {}
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => void (store[k] = v),
    removeItem: (k: string) => void delete store[k],
  })
  at('')
})
afterEach(() => vi.unstubAllGlobals())

describe('wall device flag', () => {
  it('is off until ?wall=1, then sticks without the parameter', () => {
    expect(isWall()).toBe(false)
    expect(canDelete()).toBe(true)
    at('?wall=1')
    expect(isWall()).toBe(true)
    at('')
    expect(isWall()).toBe(true)
    expect(canDelete()).toBe(false)
  })

  it('?wall=0 turns it off again', () => {
    at('?wall=1')
    isWall()
    at('?wall=0')
    expect(isWall()).toBe(false)
    expect(canDelete()).toBe(true)
  })

  it('fails open to a normal device when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
    })
    expect(isWall()).toBe(false)
  })
})
