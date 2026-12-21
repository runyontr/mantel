import { describe, expect, it } from 'vitest'
import { otherReasons, possibleMatch, reviewDraft, type ReviewItem } from './review'

const base: ReviewItem = {
  id: 1, status: 'pending', title: 'Picture retake', day: '2026-12-09', end_day: null, all_day: true,
  start_time: null, end_time: null, location: null, calendar_id: 25, reason: 'not sure',
  source_quote: 'Retakes Wed 12/9', source_subject: 'Newsletter', source_link: null,
}

describe('reviewDraft', () => {
  it('fills an all-day event on the right local day', () => {
    const d = reviewDraft(base)
    expect([d.start.getFullYear(), d.start.getMonth(), d.start.getDate(), d.start.getHours()]).toEqual([2026, 11, 9, 0])
    expect(d.end.getDate()).toBe(9)
    expect(d.allDay).toBe(true)
    expect(d.calendarId).toBe(25)
    expect(d.description).toBe('“Retakes Wed 12/9”\nFrom: Newsletter')
  })

  it('timed events default to an hour', () => {
    const d = reviewDraft({ ...base, all_day: false, start_time: '09:30' })
    expect([d.start.getHours(), d.start.getMinutes()]).toEqual([9, 30])
    expect([d.end.getHours(), d.end.getMinutes()]).toEqual([10, 30])
  })

  it('multi-day all-day items end on their last day', () => {
    expect(reviewDraft({ ...base, end_day: '2026-12-11' }).end.getDate()).toBe(11)
  })
})

describe('possibleMatch', () => {
  it('pulls the existing title out of the reason', () => {
    const reason = 'not sure (60%); might be the same as “Oliver: Ugly Sweaters day”'
    expect(possibleMatch(reason)).toBe('Oliver: Ugly Sweaters day')
    expect(otherReasons(reason)).toBe('not sure (60%)')
  })

  it('is null when there is no match', () => {
    expect(possibleMatch('not sure (60%)')).toBeNull()
    expect(otherReasons('might be the same as “X”')).toBeNull()
  })
})
