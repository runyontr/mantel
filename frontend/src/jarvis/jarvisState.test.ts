import { describe, expect, it } from 'vitest'
import {
  IDLE, clock, commandRoute, describeWhen, expire, reduce, type AddProposal, type JarvisReply,
} from './jarvisState'

const T = 1_000_000
const proposal: JarvisReply = {
  kind: 'proposal',
  id: 'p1',
  speech: 'Sam piano, Tuesday the 8th at 5 pm. Save it?',
  proposal: {
    kind: 'add', title: 'Sam piano', date: '2026-12-08', all_day: false,
    start_time: '17:00', end_time: null, location: null,
  },
  calendars: [{ id: 27, name: 'Family', color: '#22c55e' }],
  default_calendar_id: 27,
}

describe('jarvis panel state', () => {
  it('goes listening -> thinking -> answer and fades', () => {
    let s = reduce(IDLE, { type: 'listening' }, T)
    expect(s.phase).toBe('listening')
    s = reduce(s, { type: 'heard', text: 'what day is it' }, T + 2000)
    expect(s).toMatchObject({ phase: 'thinking', heard: 'what day is it' })
    s = reduce(s, { type: 'reply', kind: 'answer', speech: 'Today is Day 5.' }, T + 2500)
    expect(s).toMatchObject({ phase: 'answer', heard: 'what day is it', speech: 'Today is Day 5.' })
    expect(expire(s, T + 5000).phase).toBe('answer')
    expect(expire(s, T + 13000)).toBe(IDLE)
  })

  it('drops the listening bar when nobody spoke', () => {
    const s = reduce(IDLE, { type: 'listening' }, T)
    expect(reduce(s, { type: 'idle' }, T + 4000)).toBe(IDLE)
  })

  it('keeps a proposal card up while somebody answers it by voice', () => {
    let s = reduce(IDLE, { type: 'reply', ...proposal }, T)
    expect(s.phase).toBe('proposal')
    s = reduce(s, { type: 'listening' }, T + 3000)
    s = reduce(s, { type: 'heard', text: 'hmm' }, T + 4000)
    s = reduce(s, { type: 'idle' }, T + 5000)
    expect(s.phase).toBe('proposal')
    s = reduce(s, { type: 'reply', kind: 'answer', speech: "There's nothing waiting to save." }, T + 6000)
    expect(s.phase).toBe('proposal')
    s = reduce(s, { type: 'reply', kind: 'saved', speech: 'Saved.' }, T + 7000)
    expect(s).toMatchObject({ phase: 'done', speech: 'Saved.' })
    expect(expire(s, T + 11000)).toBe(IDLE)
  })

  it('lets a proposal lapse with the server', () => {
    const s = reduce(IDLE, { type: 'reply', ...proposal }, T)
    expect(expire(s, T + 119_000).phase).toBe('proposal')
    expect(expire(s, T + 121_000)).toBe(IDLE)
  })

  it('clears for commands, which act instead of showing', () => {
    const s = reduce(IDLE, { type: 'heard', text: 'show the week' }, T)
    expect(reduce(s, { type: 'reply', kind: 'command', command: 'view', arg: 'week' }, T)).toBe(IDLE)
  })
})

describe('commands and formatting', () => {
  it('maps view commands to routes', () => {
    expect(commandRoute({ kind: 'command', command: 'view', arg: 'three_day' })).toBe('/calendar/3day')
    expect(commandRoute({ kind: 'command', command: 'view', arg: 'dashboard' })).toBe('/dashboard')
    expect(commandRoute({ kind: 'command', command: 'screen', arg: 'off' })).toBeNull()
  })

  it('says times the way people do', () => {
    expect(clock('17:00')).toBe('5 pm')
    expect(clock('08:15')).toBe('8:15 am')
    expect(clock('00:30')).toBe('12:30 am')
    expect(clock('12:00')).toBe('12 pm')
  })

  it('describes when', () => {
    expect(describeWhen(proposal.proposal!)).toBe('Tuesday, Dec 8 · 5 pm')
    expect(describeWhen({ ...(proposal.proposal as AddProposal), all_day: true, start_time: null })).toBe(
      'Tuesday, Dec 8 · all day',
    )
    expect(
      describeWhen({
        kind: 'move', title: 'Sam ortho', event_id: 1, new_date: '2026-12-10',
        new_start_time: '15:30', new_end_time: null,
        original: { start_at: '', end_at: '', all_day: false },
      }),
    ).toBe('→ Thursday, Dec 10 · 3:30 pm')
  })
})
