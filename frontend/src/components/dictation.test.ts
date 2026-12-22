import { describe, expect, it } from 'vitest'
import { SilenceDetector, TIMING, insertDictation, tidy } from './dictation'

const QUIET = 0.004 // a kitchen with the fridge running
const TALK = 0.08

/** Feed levels 100 ms apart; one answer per level. */
function run(levels: number[]) {
  const d = new SilenceDetector()
  return levels.map((l) => d.feed(l, 100))
}
const repeat = (level: number, ms: number) => Array<number>(ms / 100).fill(level)

describe('SilenceDetector', () => {
  it('waits for speech, then stops after 1.5 s of quiet', () => {
    const heard = run([...repeat(QUIET, 800), ...repeat(TALK, 1200), ...repeat(QUIET, 1500)])
    expect(heard.slice(0, 8).every((h) => h === 'waiting')).toBe(true)
    expect(heard[8]).toBe('speaking')
    expect(heard.at(-2)).toBe('speaking')
    expect(heard.at(-1)).toBe('done')
  })

  it('a pause between words does not end it', () => {
    const heard = run([...repeat(TALK, 500), ...repeat(QUIET, 1000), ...repeat(TALK, 500)])
    expect(heard).not.toContain('done')
  })

  it('gives up when nobody talks', () => {
    const heard = run(repeat(QUIET, TIMING.noSpeechMs))
    expect(heard.at(-2)).toBe('waiting')
    expect(heard.at(-1)).toBe('nothing')
  })

  it('stops at the time limit even mid-sentence', () => {
    const heard = run(repeat(TALK, TIMING.maxMs))
    expect(heard.at(-2)).toBe('speaking')
    expect(heard.at(-1)).toBe('done')
  })

  it('a loud room has to be beaten, not just the minimum level', () => {
    const noisy = 0.03 // over minLevel, but it is the background
    const heard = run([...repeat(noisy, 1000), ...repeat(noisy * 1.5, 1000)])
    expect(heard).not.toContain('speaking')
  })
})

describe('tidy', () => {
  it("drops Whisper's closing period in a one-line box", () => {
    expect(tidy(' Paper towels. ', false)).toBe('Paper towels')
  })
  it('keeps it in a multi-line note, and keeps other punctuation', () => {
    expect(tidy('Call the dentist.', true)).toBe('Call the dentist.')
    expect(tidy('Is it Day 3?', false)).toBe('Is it Day 3?')
    expect(tidy('Pick up from Dr. Low at 4.', false)).toBe('Pick up from Dr. Low at 4.')
  })
})

describe('insertDictation', () => {
  const empty = { value: '', start: 0, end: 0 }

  it('fills an empty box, capitalised', () => {
    expect(insertDictation(empty, 'paper towels.', false)).toEqual({
      value: 'Paper towels',
      start: 12,
      end: 12,
    })
  })

  it('adds a space after existing words and keeps names as written', () => {
    const e = { value: 'Violin with', start: 11, end: 11 }
    expect(insertDictation(e, 'Charlie', false).value).toBe('Violin with Charlie')
  })

  it('spaces off text after the caret', () => {
    const e = { value: 'Milk eggs', start: 5, end: 5 }
    expect(insertDictation(e, 'bread', false).value).toBe('Milk bread eggs')
  })

  it('replaces a selection', () => {
    const e = { value: 'Buy milk', start: 4, end: 8 }
    expect(insertDictation(e, 'oat milk.', false).value).toBe('Buy oat milk')
  })

  it('leaves the field alone when nothing was heard', () => {
    const e = { value: 'Milk', start: 4, end: 4 }
    expect(insertDictation(e, '  ', false)).toBe(e)
  })
})
