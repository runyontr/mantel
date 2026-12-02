/**
 * What the voice panel shows, driven by the events the voice server streams.
 *
 * Kept free of React so the rules (what replaces what, when it fades) are testable. The
 * panel itself only renders this state and sends taps back.
 */

export interface JarvisCalendar {
  id: number
  name: string
  color: string
}

export interface AddProposal {
  kind: 'add'
  title: string
  date: string
  all_day: boolean
  start_time: string | null
  end_time: string | null
  location: string | null
}

export interface MoveProposal {
  kind: 'move'
  title: string
  event_id: number
  new_date: string
  new_start_time: string | null
  new_end_time: string | null
  original: { start_at: string; end_at: string; all_day: boolean }
}

export interface JarvisReply {
  kind: 'command' | 'answer' | 'proposal' | 'saved' | 'cancelled'
  speech?: string
  command?: string
  arg?: string | null
  id?: string
  proposal?: AddProposal | MoveProposal
  calendars?: JarvisCalendar[]
  default_calendar_id?: number | null
}

export type JarvisEvent =
  | { type: 'listening' }
  | { type: 'idle' }
  | { type: 'heard'; text: string }
  | ({ type: 'reply' } & JarvisReply)

export interface JarvisState {
  phase: 'idle' | 'listening' | 'thinking' | 'answer' | 'proposal' | 'done'
  heard: string | null
  speech: string | null
  reply: JarvisReply | null
  /** When to fall back to idle on its own (ms since epoch); null = stay. */
  until: number | null
}

export const IDLE: JarvisState = { phase: 'idle', heard: null, speech: null, reply: null, until: null }

const SECONDS = 1000
const HOLD = {
  listening: 15 * SECONDS, // the listener gives up after a few seconds of nobody talking
  thinking: 30 * SECONDS,
  answer: 10 * SECONDS,
  proposal: 120 * SECONDS, // the server forgets an unanswered proposal after two minutes
  done: 3 * SECONDS,
}

export function reduce(state: JarvisState, event: JarvisEvent, now: number): JarvisState {
  switch (event.type) {
    case 'listening':
      // A new "Hey Jarvis" while a proposal waits keeps the card: the person may be answering it.
      if (state.phase === 'proposal') return { ...state, until: now + HOLD.proposal }
      return { ...IDLE, phase: 'listening', until: now + HOLD.listening }
    case 'idle':
      return state.phase === 'listening' || state.phase === 'thinking' ? keepProposal(state) : state
    case 'heard':
      if (state.phase === 'proposal') return { ...state, heard: event.text }
      return { ...IDLE, phase: 'thinking', heard: event.text, until: now + HOLD.thinking }
    case 'reply':
      return fromReply(state, event, now)
  }
}

function keepProposal(state: JarvisState): JarvisState {
  return state.reply?.kind === 'proposal' ? { ...state, phase: 'proposal' } : IDLE
}

function fromReply(state: JarvisState, reply: JarvisReply, now: number): JarvisState {
  const heard = state.heard
  switch (reply.kind) {
    case 'command':
      return IDLE
    case 'answer':
      if (!reply.speech) return keepProposal(state)
      // "There's nothing waiting" etc. while a card is up: say it, keep the card.
      if (state.phase === 'proposal') return { ...state, speech: reply.speech }
      return { ...IDLE, phase: 'answer', heard, speech: reply.speech, until: now + HOLD.answer }
    case 'proposal':
      return { phase: 'proposal', heard, speech: reply.speech ?? null, reply, until: now + HOLD.proposal }
    case 'saved':
    case 'cancelled':
      return { ...IDLE, phase: 'done', speech: reply.speech ?? null, reply, until: now + HOLD.done }
  }
}

/** Fade out whatever has been up long enough. */
export function expire(state: JarvisState, now: number): JarvisState {
  return state.until !== null && now >= state.until ? IDLE : state
}

/** Where a spoken view command goes. */
export function commandRoute(reply: JarvisReply): string | null {
  if (reply.command !== 'view') return null
  return (
    {
      today: '/calendar/today',
      three_day: '/calendar/3day',
      week: '/calendar/week',
      month: '/calendar/month',
      dashboard: '/dashboard',
    }[reply.arg ?? ''] ?? null
  )
}

// ------------------------------------------------------------------- formatting

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function dayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  return `${DAYS[date.getDay()]}, ${MONTHS[m - 1]} ${d}`
}

/** "17:00" -> "5 pm", "15:30" -> "3:30 pm" */
export function clock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  const suffix = h < 12 ? 'am' : 'pm'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, '0')} ${suffix}`
}

/** One line for the card: when the event will be. */
export function describeWhen(p: AddProposal | MoveProposal): string {
  if (p.kind === 'add') {
    if (p.all_day || !p.start_time) return `${dayLabel(p.date)} · all day`
    const end = p.end_time ? `–${clock(p.end_time)}` : ''
    return `${dayLabel(p.date)} · ${clock(p.start_time)}${end}`
  }
  const time = p.new_start_time ? ` · ${clock(p.new_start_time)}` : ''
  return `→ ${dayLabel(p.new_date)}${time}`
}
